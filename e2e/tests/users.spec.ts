// The /users page: the read-only user list and its loading, error and empty
// states. users-api.spec.ts covers the server rules; access-control.spec.ts
// covers routing and the header link.
import { expect, test, type Page } from "@playwright/test";
import {
  expectOnLogin,
  expectSignedIn,
  holdRequests,
  sharedUser,
  signInViaUi,
  storageStatePath,
} from "./support/auth";
import { createThrowawayUser, setActive, setSortKeys } from "./support/db";

const USERS_PATH = "/api/users";

const usersTable = (page: Page) => page.getByRole("table", { name: "Users", exact: true });
const loading = (page: Page) =>
  page.getByRole("status").filter({ hasText: "Loading users..." });
const errorAlert = (page: Page) => page.getByRole("alert");
const retryButton = (page: Page) => page.getByRole("button", { name: "Try again" });

const userRow = (page: Page, email: string) =>
  usersTable(page)
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: email, exact: true }) });

/** Collects the requests the page sends to /api/users. */
function trackUsersRequests(page: Page) {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === USERS_PATH) requests.push(request.url());
  });
  return requests;
}

async function expectLoadError(page: Page) {
  await expect(errorAlert(page)).toContainText("Could not load users.");
  await expect(retryButton(page)).toBeVisible();
  await expect(usersTable(page)).toHaveCount(0);
  await expect(loading(page)).toHaveCount(0);
  await expect(page.getByText("No users yet.")).toHaveCount(0);
}

async function expectUserList(page: Page) {
  await expect(userRow(page, sharedUser("admin").email)).toBeVisible();
  await expect(errorAlert(page)).toHaveCount(0);
  await expect(retryButton(page)).toHaveCount(0);
  await expect(loading(page)).toHaveCount(0);
}

test("a signed-out visitor is sent to /login without requesting the user list", async ({ page }) => {
  const requests = trackUsersRequests(page);

  await page.goto("/users");

  await expectOnLogin(page);
  await expect(page.getByRole("table")).toHaveCount(0);
  expect(requests).toEqual([]);
});

test.describe("as an agent", () => {
  test.use({ storageState: storageStatePath.agent });

  test("/users redirects without requesting or showing the user list", async ({ page }) => {
    // The admin test "lists users" proves that this tracker sees the request.
    const requests = trackUsersRequests(page);

    await page.goto("/users");

    await expectSignedIn(page);
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(page.getByText(sharedUser("admin").email)).toHaveCount(0);
    expect(requests).toEqual([]);
  });
});

test.describe("as an admin", () => {
  test.use({ storageState: storageStatePath.admin });

  test("lists users with their name, email, role and status", async ({ page }) => {
    const inactive = createThrowawayUser("agent");
    await setActive(inactive.email, false);
    const requests = trackUsersRequests(page);

    await page.goto("/users");

    await expect(
      page.getByRole("heading", { level: 1, name: "Users", exact: true }),
    ).toBeVisible();
    await expect(usersTable(page).getByRole("columnheader")).toHaveText([
      "Name",
      "Email",
      "Role",
      "Status",
      "Created",
    ]);
    const rows = [
      { ...sharedUser("admin"), roleLabel: "Admin", status: "Active" },
      { ...sharedUser("agent"), roleLabel: "Agent", status: "Active" },
      { ...inactive, roleLabel: "Agent", status: "Inactive" },
    ];
    for (const row of rows) {
      // The Created column is checked exactly in "the Created column" below.
      await expect(userRow(page, row.email).getByRole("cell")).toHaveText([
        row.name,
        row.email,
        row.roleLabel,
        row.status,
        /\S/,
      ]);
    }
    expect(requests.length).toBeGreaterThan(0);
  });

  test("shows every user the API returns, in the same order", async ({ page }) => {
    // Gives the list a user whose position differs from the order of creation.
    const oldest = createThrowawayUser();
    await setSortKeys(oldest.email, "2000-06-15T12:00:00.000Z");
    const response = await page.request.get(USERS_PATH);
    expect(response.status()).toBe(200);
    const { users } = (await response.json()) as { users: { email: string }[] };

    await page.goto("/users");

    // One header row, then one row per user.
    await expect(usersTable(page).getByRole("row")).toHaveText([
      /Name.*Email/,
      ...users.map((u) => new RegExp(u.email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))),
    ]);
  });

  for (const { locale, expected } of [
    { locale: "en-US", expected: "Mar 5, 2001" },
    { locale: "de-DE", expected: "05.03.2001" },
  ]) {
    test.describe(`in ${locale}`, () => {
      test.use({ locale, timezoneId: "UTC" });

      test("the Created column shows a medium date in that locale", async ({ page }) => {
        const user = createThrowawayUser();
        await setSortKeys(user.email, "2001-03-05T12:00:00.000Z");

        await page.goto("/users");

        await expect(userRow(page, user.email).getByRole("cell").last()).toHaveText(expected);
      });
    });
  }

  test("offers no way to create, edit or deactivate users", async ({ page }) => {
    await page.goto("/users");
    await expectUserList(page);

    const main = page.getByRole("main");
    // Control: the scope holds the list, so the empty counts below mean something.
    await expect(main.getByRole("table")).toBeVisible();
    for (const role of [
      "button",
      "link",
      "textbox",
      "checkbox",
      "switch",
      "combobox",
      "menuitem",
    ] as const) {
      await expect(main.getByRole(role), role).toHaveCount(0);
    }
  });

  test("shows a loading message while the request is in flight", async ({ page }) => {
    const release = await holdRequests(page, USERS_PATH);

    await page.goto("/users");

    await expect(loading(page)).toBeVisible();
    await expect(usersTable(page)).toHaveCount(0);
    await expect(page.getByText("No users yet.")).toHaveCount(0);
    await expect(errorAlert(page)).toHaveCount(0);

    release();
    await expectUserList(page);
  });

  // The remaining states cannot be produced by the real API for an active
  // admin, so these responses are mocked.
  test("shows an empty message when the list has no users", async ({ page }) => {
    await page.route(`**${USERS_PATH}`, (route) => route.fulfill({ json: { users: [] } }));

    await page.goto("/users");

    await expect(page.getByText("No users yet.")).toBeVisible();
    await expect(usersTable(page)).toHaveCount(0);
    await expect(loading(page)).toHaveCount(0);
    await expect(errorAlert(page)).toHaveCount(0);
  });

  test("after a server error, Try again repeats the request until it succeeds", async ({ page }) => {
    let failing = true;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${USERS_PATH}`, async (route) => {
      if (failing) {
        await route.fulfill({ status: 500, json: { error: "Internal server error" } });
        return;
      }
      await released;
      await route.continue();
    });
    const requests = trackUsersRequests(page);

    await page.goto("/users");
    await expectLoadError(page);

    // A retry that fails again sends a new request and shows the error again.
    let sent = requests.length;
    const failedAgain = page.waitForResponse(`**${USERS_PATH}`);
    await retryButton(page).click();
    expect((await failedAgain).status()).toBe(500);
    await expectLoadError(page);
    expect(requests).toHaveLength(sent + 1);

    failing = false;
    sent = requests.length;
    await retryButton(page).click();
    await expect(loading(page)).toBeVisible();
    await expect(errorAlert(page)).toHaveCount(0);

    release();
    await expectUserList(page);
    expect(requests).toHaveLength(sent + 1);
  });

  test("shows the error when the request fails on the network", async ({ page }) => {
    let failing = true;
    await page.route(`**${USERS_PATH}`, (route) =>
      failing ? route.abort("connectionrefused") : route.continue(),
    );

    await page.goto("/users");
    await expectLoadError(page);

    failing = false;
    await retryButton(page).click();
    await expectUserList(page);
  });
});

// Not mocked: the client does not check user.active, so a deactivated admin
// still reaches the page, where the API refuses the list.
test("a real 403 shows the error and no user data, and Try again recovers", async ({ page }) => {
  const admin = createThrowawayUser("admin");
  await signInViaUi(page, admin);
  await setActive(admin.email, false);

  const refused = page.waitForResponse(`**${USERS_PATH}`);
  await page.getByRole("link", { name: "Users", exact: true }).click();

  expect((await refused).status()).toBe(403);
  await expectLoadError(page);
  await expect(page.getByText(sharedUser("admin").email)).toHaveCount(0);

  await setActive(admin.email, true);
  await retryButton(page).click();
  await expectUserList(page);
});
