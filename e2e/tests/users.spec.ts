// The /users page: the user list, its loading, error and empty states, and its
// caching. create-user.spec.ts covers the New user dialog; users-api.spec.ts and
// create-user-api.spec.ts cover the server rules; access-control.spec.ts covers
// routing and the header link.
import { expect, test, type Page } from "@playwright/test";
import {
  expectOnLogin,
  expectSignedIn,
  holdRequests,
  sharedUser,
  signInViaUi,
  storageStatePath,
  submitLogin,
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

// In-app navigation. page.goto would reload the page and empty the cache.
const openUsers = (page: Page) =>
  page.getByRole("link", { name: "Users", exact: true }).click();

async function openDashboard(page: Page) {
  await page.getByRole("link", { name: "Ticket Management", exact: true }).click();
  await expectSignedIn(page);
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
    await expect(page.getByRole("button", { name: "New user" })).toHaveCount(0);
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

  test("has New user as its only control: rows cannot be edited or deactivated", async ({ page }) => {
    await page.goto("/users");
    await expectUserList(page);

    const main = page.getByRole("main");
    const table = main.getByRole("table");
    // Control: the scope holds the list, so the empty counts below mean something.
    await expect(table).toBeVisible();
    for (const role of [
      "button",
      "link",
      "textbox",
      "checkbox",
      "switch",
      "combobox",
      "menuitem",
    ] as const) {
      await expect(table.getByRole(role), `${role} in the table`).toHaveCount(0);
      // The only control on the whole page content is the New user button.
      await expect(main.getByRole(role), role).toHaveCount(role === "button" ? 1 : 0);
    }
    const newUser = main.getByRole("button", { name: "New user", exact: true });
    await expect(newUser).toBeVisible();
    // It sits above the list.
    const buttonBox = (await newUser.boundingBox())!;
    const tableBox = (await table.boundingBox())!;
    expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(tableBox.y);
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

// The client keeps the fetched list in memory. These tests move around with
// links and forms only, because a page load would empty that cache.
test.describe("the cached list", () => {
  for (const { name, sameAccount } of [
    { name: "another admin", sameAccount: false },
    // The cache key holds the user id, so only clearing the cache on sign-out
    // keeps this case from showing the old list.
    { name: "the same admin", sameAccount: true },
  ]) {
    test(`is not shown after sign out, when ${name} signs in in the same tab`, async ({ page }) => {
      const first = createThrowawayUser("admin");
      const second = sameAccount ? first : createThrowawayUser("admin");

      await signInViaUi(page, first);
      // Lost on a page load, so it shows that the app kept running.
      await page.evaluate(() => Object.assign(window, { sameDocument: true }));
      await openUsers(page);
      await expectUserList(page);

      await page.getByRole("button", { name: "Sign out" }).click();
      await expectOnLogin(page);
      await submitLogin(page, second);
      await expectSignedIn(page);

      const release = await holdRequests(page, USERS_PATH);
      const requested = page.waitForRequest(`**${USERS_PATH}`);
      await openUsers(page);
      await requested;

      await expect(loading(page)).toBeVisible();
      await expect(usersTable(page)).toHaveCount(0);
      await expect(page.getByText(sharedUser("admin").email)).toHaveCount(0);

      release();
      await expectUserList(page);
      await expect(userRow(page, second.email)).toBeVisible();
      expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);
    });
  }

  test.describe("with a saved admin session", () => {
    test.use({ storageState: storageStatePath.admin });

    test("shows at once on return, and the refetched list replaces it", async ({ page }) => {
      await page.goto("/users");
      await expectUserList(page);
      await openDashboard(page);
      // Exists only on the server until the refetch is answered.
      const added = createThrowawayUser();

      const release = await holdRequests(page, USERS_PATH);
      const refetched = page.waitForRequest(`**${USERS_PATH}`);
      await openUsers(page);
      await refetched;

      await expectUserList(page);
      await expect(userRow(page, added.email)).toHaveCount(0);

      release();
      await expect(userRow(page, added.email)).toBeVisible();
    });
  });

  // Not mocked: the refetch is refused because the admin was deactivated.
  test("is hidden when the refetch fails, and Try again recovers", async ({ page }) => {
    const admin = createThrowawayUser("admin");
    await signInViaUi(page, admin);
    await openUsers(page);
    await expectUserList(page);
    await openDashboard(page);
    await setActive(admin.email, false);

    const release = await holdRequests(page, USERS_PATH);
    const refused = page.waitForResponse(`**${USERS_PATH}`);
    await openUsers(page);
    // Control: the cached list is on screen while the refetch is in flight.
    await expectUserList(page);

    release();
    expect((await refused).status()).toBe(403);
    await expectLoadError(page);
    await expect(page.getByText(sharedUser("admin").email)).toHaveCount(0);

    await setActive(admin.email, true);
    await retryButton(page).click();
    await expectUserList(page);
  });
});

test.describe("failed requests", () => {
  test.use({ storageState: storageStatePath.admin });

  // An automatic retry would keep the loading message up until the last attempt
  // failed, so it would be counted by the time the error shows.
  test("are not retried: one request per visit and per Try again click", async ({ page }) => {
    // Counts the requests that leave the page. StrictMode's double mount in
    // development does not add to the count.
    let sent = 0;
    await page.route(`**${USERS_PATH}`, (route) => {
      sent += 1;
      return route.fulfill({ status: 500, json: { error: "Internal server error" } });
    });
    const nextResponse = () => page.waitForResponse(`**${USERS_PATH}`);

    let answered = nextResponse();
    await page.goto("/users");
    await answered;
    await expectLoadError(page);
    expect(sent).toBe(1);

    answered = nextResponse();
    await retryButton(page).click();
    await answered;
    await expectLoadError(page);
    expect(sent).toBe(2);

    // A second visit in the same page, with nothing cached to show.
    await openDashboard(page);
    answered = nextResponse();
    await openUsers(page);
    await answered;
    await expectLoadError(page);
    expect(sent).toBe(3);
  });
});
