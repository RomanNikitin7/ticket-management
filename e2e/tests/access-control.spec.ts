// Client-side routing and roles. These checks cannot prove any server-side
// role enforcement: users-api.spec.ts covers that for GET /api/users, and
// create-user-api.spec.ts for POST /api/users.
import { expect, test, type Page } from "@playwright/test";
import {
  expectOnLogin,
  expectSignedIn,
  holdRequests,
  storageStatePath,
} from "./support/auth";

const usersHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Users", exact: true });
const usersLink = (page: Page) => page.getByRole("link", { name: "Users" });

/** Records protected content that appears at any moment, however briefly. */
async function recordProtectedContent(page: Page) {
  const seen = new Set<string>();
  await page.exposeFunction("reportProtected", (label: string) => seen.add(label));
  await page.addInitScript(() => {
    const report = (window as unknown as { reportProtected: (label: string) => void })
      .reportProtected;
    new MutationObserver(() => {
      for (const heading of document.querySelectorAll("h1")) {
        const text = heading.textContent?.trim();
        if (text === "Users" || text === "Dashboard") report(`${text} heading`);
      }
      if (document.querySelector('a[href="/users"]')) report("Users link");
    }).observe(document, { childList: true, subtree: true });
  });
  return seen;
}

test.describe("signed out", () => {
  for (const path of ["/", "/users"]) {
    test(`${path} redirects to /login without showing protected content`, async ({ page }) => {
      const seen = await recordProtectedContent(page);
      await page.goto(path);

      await expectOnLogin(page);
      expect([...seen]).toEqual([]);
    });
  }

  test("the header is not shown on the login page at /login/", async ({ page }) => {
    await page.goto("/login/");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

    // BUG: client/src/components/Layout.tsx compares pathname === "/login"
    // exactly, but the route also matches /login/ and /LOGIN.
    test.fail(true, "Layout shows the header on other spellings of /login");
    await expect(page.getByRole("banner")).toHaveCount(0);
  });
});

test.describe("agent", () => {
  test.use({ storageState: storageStatePath.agent });

  test("is redirected from /users to the dashboard without seeing it", async ({ page }) => {
    const seen = await recordProtectedContent(page);
    await page.goto("/users");

    await expectSignedIn(page);
    await expect(usersHeading(page)).toHaveCount(0);
    await expect(usersLink(page)).toHaveCount(0);
    expect([...seen]).toEqual(["Dashboard heading"]);
  });

  test("sees only the loading text on /users while the session loads", async ({ page }) => {
    const release = await holdRequests(page, "/api/auth/get-session");
    await page.goto("/users");

    await expect(page.getByText("Loading...")).toBeVisible();
    await expect(page).toHaveURL("/users");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toHaveCount(0);
    await expect(usersHeading(page)).toHaveCount(0);
    await expect(usersLink(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);

    release();
    await expect(page.getByText("Loading...")).toHaveCount(0);
    await expect(page).toHaveURL("/");
  });
});

test.describe("admin", () => {
  test.use({ storageState: storageStatePath.admin });

  test("reaches Users through the header link", async ({ page }) => {
    // Also proves that the recorder used above does detect this content.
    const seen = await recordProtectedContent(page);
    await page.goto("/");
    await expectSignedIn(page);

    await usersLink(page).click();

    await expect(page).toHaveURL("/users");
    await expect(usersHeading(page)).toBeVisible();
    await expect(usersLink(page)).toHaveAttribute("aria-current", "page");
    await expect
      .poll(() => [...seen].sort())
      .toEqual(["Dashboard heading", "Users heading", "Users link"]);
  });
});
