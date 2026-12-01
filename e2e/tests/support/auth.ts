// Shared sign-in steps, test users and checks for the auth specs.
import path from "node:path";
import {
  expect,
  request as playwrightRequest,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

export const INCORRECT_MESSAGE =
  "Email or password is incorrect. Check both and try again.";
export const GENERIC_MESSAGE = "Could not sign in. Try again in a moment.";
export const SESSION_COOKIE = "better-auth.session_token";
export const SIGN_IN_PATH = "/api/auth/sign-in/email";

// Saved by auth.setup.ts. Gitignored: these files hold session tokens.
// Tests using them must never sign out, since that revokes the shared session.
export const storageStatePath = {
  admin: path.resolve(import.meta.dirname, "../../.auth/admin.json"),
  agent: path.resolve(import.meta.dirname, "../../.auth/agent.json"),
};

export type Credentials = { email: string; password: string };

/**
 * For clients and browser contexts created by hand. Without it, Playwright gives
 * them the storageState that the test opted in to with test.use.
 */
export const signedOutState = { cookies: [], origins: [] };

// Read lazily: the values come from server/.env.test via the config.
export function sharedUser(role: "admin" | "agent") {
  const prefix = `E2E_${role.toUpperCase()}`;
  return {
    email: process.env[`${prefix}_EMAIL`]!,
    password: process.env[`${prefix}_PASSWORD`]!,
    name: `E2E ${role}`,
    role,
  };
}

export function loginForm(page: Page) {
  return {
    email: page.getByLabel("Work email"),
    password: page.getByLabel("Password"),
    submit: page.getByRole("button", { name: "Sign in", exact: true }),
  };
}

/** Fills and submits the form on the current /login page. */
export async function submitLogin(page: Page, { email, password }: Credentials) {
  const form = loginForm(page);
  await form.email.fill(email);
  await form.password.fill(password);
  await form.submit.click();
}

export async function expectSignedIn(page: Page) {
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
}

export async function expectOnLogin(page: Page) {
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
}

export async function signInViaUi(page: Page, credentials: Credentials) {
  await page.goto("/login");
  await submitLogin(page, credentials);
  await expectSignedIn(page);
}

/**
 * Signs in without the UI; the context keeps the session cookie. Pass
 * page.request to sign the page in. The Origin header is what a browser sends.
 */
export async function signInViaApi(
  context: APIRequestContext,
  { email, password }: Credentials,
  origin: string,
) {
  const response = await context.post(SIGN_IN_PATH, {
    headers: { origin },
    data: { email, password },
  });
  expect(response.status()).toBe(200);
  return response;
}

/** Status of GET /api/me for a client that sends exactly these headers. */
export async function meStatusWith(baseURL: string, headers: Record<string, string>) {
  // A new client has its own, empty cookie jar.
  const client = await playwrightRequest.newContext({ baseURL, storageState: signedOutState });
  const response = await client.get("/api/me", { headers });
  const status = response.status();
  await client.dispose();
  return status;
}

/** Counts the sign-in requests the page sends. */
export function trackSignInRequests(page: Page) {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === SIGN_IN_PATH) requests.push(request.url());
  });
  return requests;
}

/**
 * Holds matching requests until release() is called, to observe in-flight UI.
 */
export async function holdRequests(page: Page, urlPath: string) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**${urlPath}`, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}
