// Known gaps (CLAUDE.md, Authentication): user.active is checked only by
// requireAuth, not by sign-in, /api/auth/* or /api/me. These tests state the
// correct behaviour, one per defect. test.fail() comes after the setup, so a
// broken setup still fails. users-api.spec.ts covers a route using requireAuth.
import { expect, test } from "@playwright/test";
import { SIGN_IN_PATH, expectOnLogin, signInViaApi, submitLogin } from "./support/auth";
import { createThrowawayUser, getDbUser, setActive } from "./support/db";

test("a deactivated user cannot sign in", async ({ request, baseURL }) => {
  const user = createThrowawayUser();
  await setActive(user.email, false);
  expect((await getDbUser(user.email))!.active).toBe(false);

  const response = await request.post(SIGN_IN_PATH, {
    headers: { origin: baseURL! },
    data: { email: user.email, password: user.password },
  });

  test.fail(true, "sign-in does not check user.active");
  expect([401, 403]).toContain(response.status());
});

test("a deactivated user cannot get into the app through the login form", async ({ page }) => {
  const user = createThrowawayUser();
  await setActive(user.email, false);
  await page.goto("/login");
  const response = page.waitForResponse(`**${SIGN_IN_PATH}`);
  await submitLogin(page, user);
  await response;

  test.fail(true, "a deactivated user reaches the dashboard");
  await expectOnLogin(page);
  await expect(page.getByRole("alert")).toBeVisible();
});

test("a deactivated user loses access to /api/me with an existing session", async ({ request, baseURL }) => {
  const user = createThrowawayUser();
  await signInViaApi(request, user, baseURL!);
  expect((await request.get("/api/me")).status()).toBe(200);
  await setActive(user.email, false);

  const status = (await request.get("/api/me")).status();

  test.fail(true, "/api/me does not use requireAuth");
  expect([401, 403]).toContain(status);
});
