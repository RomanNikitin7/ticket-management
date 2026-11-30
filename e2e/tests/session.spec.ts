// Session persistence, sign out and cookies. Tests that sign out or change a
// session use their own session, never the saved ones.
import { expect, test, type BrowserContext } from "@playwright/test";
import {
  SESSION_COOKIE,
  expectOnLogin,
  expectSignedIn,
  meStatusWith,
  sharedUser,
  signInViaApi,
  signInViaUi,
  storageStatePath,
} from "./support/auth";
import { createThrowawayUser, getDbUser, setSessionExpiry } from "./support/db";

const DAY = 60 * 60 * 24;

async function sessionCookie(context: BrowserContext) {
  const cookie = (await context.cookies()).find((c) => c.name === SESSION_COOKIE);
  expect(cookie, "session cookie").toBeDefined();
  return cookie!;
}

const cookieHeader = (value: string) => ({ cookie: `${SESSION_COOKIE}=${value}` });

/** The parts of the signed session cookie, which is "token.signature". */
function splitCookie(value: string) {
  const decoded = decodeURIComponent(value);
  const dot = decoded.lastIndexOf(".");
  return { token: decoded.slice(0, dot), signature: decoded.slice(dot + 1) };
}

test("the session survives a reload and is shared with a new tab", async ({ page, context }) => {
  await signInViaUi(page, sharedUser("agent"));

  await page.reload();
  await expectSignedIn(page);

  const tab = await context.newPage();
  await tab.goto("/");
  await expectSignedIn(tab);
});

test.describe("with a saved session", () => {
  test.use({ storageState: storageStatePath.agent });

  test("visiting /login redirects to the dashboard", async ({ page }) => {
    await page.goto("/login");

    await expectSignedIn(page);
    await expect(page.getByRole("heading", { name: "Sign in" })).toHaveCount(0);
  });
});

test("sign out returns to /login and keeps protected pages closed, including Back", async ({ page, context }) => {
  await signInViaUi(page, createThrowawayUser("admin"));
  await page.getByRole("link", { name: "Users" }).click();
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expectOnLogin(page);
  expect((await context.cookies()).find((c) => c.name === SESSION_COOKIE)).toBeUndefined();

  // Back leads to the earlier "/" entry, which must redirect again.
  await page.goBack();
  await expectOnLogin(page);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toHaveCount(0);

  for (const path of ["/", "/users"]) {
    await page.goto(path);
    await expectOnLogin(page);
  }
});

test("sign out revokes the session on the server, so a replayed cookie gets 401", async ({ page, context, baseURL }) => {
  const user = createThrowawayUser();
  await signInViaUi(page, user);
  const { value } = await sessionCookie(context);
  expect(await meStatusWith(baseURL!, cookieHeader(value))).toBe(200);
  expect((await getDbUser(user.email))!.sessions).toHaveLength(1);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expectOnLogin(page);

  expect(await meStatusWith(baseURL!, cookieHeader(value))).toBe(401);
  expect((await getDbUser(user.email))!.sessions).toHaveLength(0);

  // Putting the old cookie back in the browser does not restore access.
  await context.addCookies([
    { name: SESSION_COOKIE, value, domain: "localhost", path: "/" },
  ]);
  await page.goto("/");
  await expectOnLogin(page);
});

test("the session cookie is HttpOnly, SameSite=Lax, site-wide and lasts about 7 days", async ({ page, context }) => {
  const before = Date.now() / 1000;
  await signInViaUi(page, sharedUser("agent"));
  const cookie = await sessionCookie(context);

  expect(cookie.httpOnly).toBe(true);
  expect(cookie.sameSite).toBe("Lax");
  expect(cookie.path).toBe("/");
  // Host-only: no leading dot that would share it with subdomains.
  expect(cookie.domain).toBe("localhost");
  // The e2e stack is plain HTTP, so Secure is expected to be off here.
  expect(cookie.secure).toBe(false);
  expect(cookie.expires - before).toBeGreaterThan(7 * DAY - 120);
  expect(cookie.expires - before).toBeLessThan(7 * DAY + 120);

  expect(await page.evaluate(() => document.cookie)).not.toContain(SESSION_COOKIE);
});

test("a cookie with a changed signature is rejected", async ({ page, context, baseURL }) => {
  await signInViaUi(page, sharedUser("agent"));
  const { value } = await sessionCookie(context);
  const { token, signature } = splitCookie(value);
  const changed =
    signature.slice(0, 5) + (signature[5] === "A" ? "B" : "A") + signature.slice(6);

  // Control: the untouched cookie is accepted.
  expect(await meStatusWith(baseURL!, cookieHeader(value))).toBe(200);
  expect(
    await meStatusWith(baseURL!, cookieHeader(encodeURIComponent(`${token}.${changed}`))),
  ).toBe(401);
});

test("a real session token without a signature is rejected", async ({ page, context, baseURL }) => {
  await signInViaUi(page, sharedUser("agent"));
  const { value } = await sessionCookie(context);
  const { token } = splitCookie(value);

  // Control: the signed cookie holding the same token is accepted.
  expect(await meStatusWith(baseURL!, cookieHeader(value))).toBe(200);
  expect(await meStatusWith(baseURL!, cookieHeader(encodeURIComponent(token)))).toBe(401);
});

test("GET /api/me sends the renewed cookie when it extends a session", async ({ request, baseURL }) => {
  const user = createThrowawayUser();
  await signInViaApi(request, user, baseURL!);
  expect(await setSessionExpiry(user.email, 5 * DAY)).toBe(1);

  const response = await request.get("/api/me");
  expect(response.status()).toBe(200);
  // Precondition: the session really was extended in the database.
  const expiresAt = (await getDbUser(user.email))!.sessions[0]!.expiresAt;
  expect((Date.parse(expiresAt) - Date.now()) / 1000).toBeGreaterThan(6 * DAY);

  // BUG: /api/me in server/src/index.ts calls getSession without
  // returnHeaders, so the browser cookie keeps its old expiry
  // (requireAuth forwards it correctly).
  test.fail(true, "/api/me drops the renewed Set-Cookie header");
  expect(response.headers()["set-cookie"] ?? "").toContain(`${SESSION_COOKIE}=`);
});
