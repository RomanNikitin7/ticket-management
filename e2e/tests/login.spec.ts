import { expect, test } from "@playwright/test";
import {
  GENERIC_MESSAGE,
  INCORRECT_MESSAGE,
  SIGN_IN_PATH,
  expectSignedIn,
  loginForm,
  sharedUser,
  submitLogin,
  trackSignInRequests,
} from "./support/auth";
import { throwawayEmail } from "./support/db";

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
});

for (const role of ["admin", "agent"] as const) {
  test(`${role} signs in and lands on the dashboard`, async ({ page }) => {
    const user = sharedUser(role);
    await submitLogin(page, user);

    await expectSignedIn(page);
    await expect(page.getByRole("banner")).toContainText(user.name);
    await expect(page.getByRole("link", { name: "Users" })).toHaveCount(
      role === "admin" ? 1 : 0,
    );
    expect((await page.request.get("/api/me")).status()).toBe(200);
  });
}

test("empty fields show both messages and send nothing", async ({ page }) => {
  const requests = trackSignInRequests(page);
  const form = loginForm(page);
  await form.submit.click();

  await expect(page.getByRole("alert")).toHaveText(["Enter your email.", "Enter your password."]);
  await expect(form.email).toHaveAttribute("aria-invalid", "true");
  await expect(form.password).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL("/login");
  expect(requests).toHaveLength(0);
});

test("an invalid email is reported and sends nothing", async ({ page }) => {
  const requests = trackSignInRequests(page);
  await submitLogin(page, { email: "plainaddress", password: "some-password" });

  await expect(page.getByRole("alert")).toHaveText(["Enter a valid email address."]);
  await expect(loginForm(page).email).toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL("/login");
  expect(requests).toHaveLength(0);
});

test("a wrong password and an unknown email look the same", async ({ page }) => {
  const attempts = [
    { email: sharedUser("agent").email, password: "definitely-wrong-password" },
    { email: throwawayEmail(), password: "definitely-wrong-password" },
  ];
  const seen: { status: number; body: unknown; message: string }[] = [];

  for (const attempt of attempts) {
    await page.goto("/login");
    const responsePromise = page.waitForResponse(`**${SIGN_IN_PATH}`);
    await submitLogin(page, attempt);
    const response = await responsePromise;
    await expect(page.getByRole("alert")).toHaveText(INCORRECT_MESSAGE);
    await expect(page).toHaveURL("/login");
    expect(await response.headerValue("set-cookie")).toBeNull();
    seen.push({
      status: response.status(),
      body: await response.json(),
      message: await page.getByRole("alert").innerText(),
    });
  }

  expect(seen[0]!.status).toBe(401);
  expect(seen[1]).toEqual(seen[0]);
  expect((await page.request.get("/api/me")).status()).toBe(401);
});

test("a server error shows the generic message without details", async ({ page }) => {
  await page.route(`**${SIGN_IN_PATH}`, (route) =>
    route.fulfill({ status: 500, json: { message: "internal detail: do not show" } }),
  );
  await submitLogin(page, sharedUser("agent"));

  await expect(page.getByRole("alert")).toHaveText(GENERIC_MESSAGE);
  await expect(page.getByText("internal detail")).toHaveCount(0);
  await expect(page).toHaveURL("/login");
  await expect(loginForm(page).submit).toBeEnabled();
});

test("a network failure shows the generic message", async ({ page }) => {
  await page.route(`**${SIGN_IN_PATH}`, (route) => route.abort("connectionrefused"));
  const failed = page.waitForEvent("requestfailed");
  await submitLogin(page, sharedUser("agent"));
  await failed;
  await expect(loginForm(page).submit).toBeEnabled();

  // BUG: authClient.signIn.email throws when fetch itself fails (it only
  // returns { error } for HTTP responses), and onSubmit in
  // client/src/pages/Login.tsx does not catch it, so nothing is shown.
  test.fail(true, "Login.tsx does not handle a rejected sign-in request");
  await expect(page.getByRole("alert")).toHaveText(GENERIC_MESSAGE);
});
