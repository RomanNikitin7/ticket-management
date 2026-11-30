// What the server enforces, without going through the UI. Requests go through
// the web server's /api proxy, like the browser's. Anything that could change
// a user uses a throwaway user, never the shared ones.
import { expect, test } from "@playwright/test";
import {
  SESSION_COOKIE,
  SIGN_IN_PATH,
  sharedUser,
  signInViaApi,
} from "./support/auth";
import { createThrowawayUser, getDbUser, setActive, throwawayEmail } from "./support/db";

const UPDATE_USER_PATH = "/api/auth/update-user";

/** Stack traces, file paths and library internals that errors must not show. */
const INTERNALS =
  /node_modules|prisma|postgres|SyntaxError|TypeError|stack|\bat .+:\d+:\d+|[A-Z]:\\|server[\\/]src|<!DOCTYPE|<pre>/i;

test("GET /api/me returns 401 and nothing else when signed out", async ({ request }) => {
  const response = await request.get("/api/me");
  expect(response.status()).toBe(401);
  expect(await response.json()).toEqual({ error: "Not authenticated" });
});

test("GET /api/me does not return the session token", async ({ request, baseURL }) => {
  const user = createThrowawayUser();
  await signInViaApi(request, user, baseURL!);
  const response = await request.get("/api/me");
  expect(response.status()).toBe(200);
  const token = (await getDbUser(user.email))!.sessions[0]!.token;
  const body = await response.text();

  // Known gap (CLAUDE.md, Security): /api/me returns the whole session, so
  // script on the page can read the token that HttpOnly keeps from it.
  test.fail(true, "/api/me returns session.token");
  expect(body).not.toContain(token);
});

test("public sign-up is rejected and creates no account, even asking for admin", async ({ request, baseURL }) => {
  const email = throwawayEmail();
  const password = "Valid-password-123";

  const response = await request.post("/api/auth/sign-up/email", {
    headers: { origin: baseURL! },
    data: { email, password, name: "Intruder", role: "admin", active: true },
  });

  expect(response.status()).toBe(400);
  expect((await response.json()).code).toBe("EMAIL_PASSWORD_SIGN_UP_DISABLED");
  expect(response.headers()["set-cookie"]).toBeUndefined();
  expect(await getDbUser(email)).toBeNull();
  const signIn = await request.post(SIGN_IN_PATH, {
    headers: { origin: baseURL! },
    data: { email, password },
  });
  expect(signIn.status()).toBe(401);
});

test("a user cannot give themselves the admin role", async ({ request, baseURL }) => {
  const user = createThrowawayUser("agent");
  await signInViaApi(request, user, baseURL!);

  const response = await request.post(UPDATE_USER_PATH, {
    headers: { origin: baseURL! },
    data: { role: "admin", name: "Escalated" },
  });

  expect(response.status()).toBe(400);
  expect(await getDbUser(user.email)).toMatchObject({ role: "agent", name: user.name });
  expect((await (await request.get("/api/me")).json()).user.role).toBe("agent");
});

test("a deactivated user cannot reactivate themselves", async ({ request, baseURL }) => {
  const user = createThrowawayUser();
  await signInViaApi(request, user, baseURL!);
  await setActive(user.email, false);

  const response = await request.post(UPDATE_USER_PATH, {
    headers: { origin: baseURL! },
    data: { active: true },
  });

  expect(response.status()).toBe(400);
  expect((await getDbUser(user.email))!.active).toBe(false);
});

test("sign-in from an untrusted Origin is rejected", async ({ request }) => {
  const user = createThrowawayUser();

  const response = await request.post(SIGN_IN_PATH, {
    headers: { origin: "https://evil.example.com" },
    data: { email: user.email, password: user.password },
  });

  expect(response.status()).toBe(403);
  expect((await response.json()).code).toBe("INVALID_ORIGIN");
  expect(response.headers()["set-cookie"]).toBeUndefined();
  expect((await getDbUser(user.email))!.sessions).toHaveLength(0);
});

test("a request with cookies from an untrusted Origin changes nothing", async ({ request, baseURL }) => {
  const user = createThrowawayUser();
  await signInViaApi(request, user, baseURL!);

  const response = await request.post(UPDATE_USER_PATH, {
    headers: { origin: "https://evil.example.com" },
    data: { name: "Changed by attacker" },
  });

  expect(response.status()).toBe(403);
  expect((await response.json()).code).toBe("INVALID_ORIGIN");
  expect((await getDbUser(user.email))!.name).toBe(user.name);
});

test("the API error handler answers malformed JSON with a plain 400", async ({ request }) => {
  const response = await request.post("/api/me", {
    headers: { "content-type": "application/json" },
    data: Buffer.from("{not json"),
  });

  expect(response.status()).toBe(400);
  expect(await response.json()).toEqual({ error: "Invalid request" });
  expect(await response.text()).not.toMatch(INTERNALS);
});

test("the recorded client IP cannot be spoofed with headers", async ({ request, baseURL }) => {
  await request.post(SIGN_IN_PATH, {
    headers: {
      origin: baseURL!,
      "x-client-ip": "203.0.113.7",
      "x-forwarded-for": "203.0.113.8",
      "x-real-ip": "203.0.113.9",
    },
    data: { email: sharedUser("agent").email, password: sharedUser("agent").password },
  });

  const me = await request.get("/api/me");

  expect(me.status()).toBe(200);
  expect((await me.json()).session.ipAddress).toBe("127.0.0.1");
  expect(
    (await request.storageState()).cookies.some((c) => c.name === SESSION_COOKIE),
  ).toBe(true);
});
