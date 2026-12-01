// The "New user" dialog on /users against the real API. The component tests
// (client/src/components/CreateUserDialog.test.tsx) cover the form states in
// detail; create-user-api.spec.ts covers the server rules. users.spec.ts checks
// that agents and signed-out visitors never reach the page.
import { expect, test, type Page } from "@playwright/test";
import { expectSignedIn, holdRequests, signInViaUi, signedOutState, storageStatePath } from "./support/auth";
import { createThrowawayUser, getDbUser, setActive, throwawayEmail } from "./support/db";

const USERS_PATH = "/api/users";
const TAKEN_MESSAGE = "A user with this email already exists.";
const FAILED_MESSAGE = "Could not create the user. Try again in a moment.";

const newUserButton = (page: Page) =>
  page.getByRole("button", { name: "New user", exact: true });
const usersTable = (page: Page) => page.getByRole("table", { name: "Users", exact: true });
const userRow = (page: Page, email: string) =>
  usersTable(page)
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: email, exact: true }) });

function createDialog(page: Page) {
  const dialog = page.getByRole("dialog", { name: "New user", exact: true });
  return {
    dialog,
    name: dialog.getByLabel("Name", { exact: true }),
    email: dialog.getByLabel("Email", { exact: true }),
    password: dialog.getByLabel("Password", { exact: true }),
    submit: dialog.getByRole("button", { name: "Create user", exact: true }),
    close: dialog.getByRole("button", { name: "Close", exact: true }),
    alerts: dialog.getByRole("alert"),
  };
}

type NewUser = { name: string; email: string; password: string };

const newUser = (): NewUser => ({
  name: "Dialog User",
  email: throwawayEmail(),
  password: "dialog-user-password",
});

async function fillForm(page: Page, { name, email, password }: NewUser) {
  const form = createDialog(page);
  await form.name.fill(name);
  await form.email.fill(email);
  await form.password.fill(password);
}

async function openDialog(page: Page) {
  await newUserButton(page).click();
  await expect(createDialog(page).dialog).toBeVisible();
}

async function expectEmptyForm(page: Page) {
  const form = createDialog(page);
  await expect(form.name).toHaveValue("");
  await expect(form.email).toHaveValue("");
  await expect(form.password).toHaveValue("");
  await expect(form.alerts).toHaveCount(0);
  await expect(form.submit).toBeEnabled();
}

/** Opens /users with the list loaded. */
async function gotoUsers(page: Page) {
  await page.goto("/users");
  await expect(usersTable(page)).toBeVisible();
}

/** Collects the bodies of the create requests the page sends. */
function trackCreateRequests(page: Page) {
  const bodies: unknown[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === USERS_PATH) {
      bodies.push(request.postDataJSON());
    }
  });
  return bodies;
}

const createResponse = (page: Page) =>
  page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === USERS_PATH,
  );

test.describe("as an admin", () => {
  test.use({ storageState: storageStatePath.admin });

  test("creates a user, who appears in the table without a reload and can sign in", async ({
    page,
    browser,
  }) => {
    const user = newUser();
    await gotoUsers(page);
    // Lost on a page load, so it shows that the list updated in place.
    await page.evaluate(() => Object.assign(window, { sameDocument: true }));
    await expect(userRow(page, user.email)).toHaveCount(0);

    await openDialog(page);
    await expectEmptyForm(page);
    const form = createDialog(page);
    await expect(form.password).toHaveAttribute("type", "password");
    await fillForm(page, {
      ...user,
      name: `  ${user.name}  `,
      email: `  ${user.email.toUpperCase()}  `,
    });
    const created = createResponse(page);
    await form.submit.click();

    expect((await created).status()).toBe(201);
    await expect(form.dialog).toHaveCount(0);
    await expect(userRow(page, user.email).getByRole("cell")).toHaveText([
      user.name,
      user.email,
      "Agent",
      "Active",
      /\S/,
    ]);
    // The list is oldest first.
    await expect(usersTable(page).getByRole("row").last()).toContainText(user.email);
    expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);

    // The new user signs in through the login form, in a browser of their own.
    const context = await browser.newContext({ storageState: signedOutState });
    const theirPage = await context.newPage();
    await signInViaUi(theirPage, user);
    await expect(theirPage.getByRole("link", { name: "Users", exact: true })).toHaveCount(0);
    await theirPage.goto("/users");
    await expectSignedIn(theirPage);
    await expect(newUserButton(theirPage)).toHaveCount(0);
    await context.close();
  });

  test("can be submitted with the Enter key", async ({ page }) => {
    const user = newUser();
    await gotoUsers(page);
    await openDialog(page);
    await fillForm(page, user);

    await createDialog(page).password.press("Enter");

    await expect(createDialog(page).dialog).toHaveCount(0);
    await expect(userRow(page, user.email)).toBeVisible();
  });

  test("shows the validation messages and sends nothing until the input is valid", async ({
    page,
  }) => {
    const requests = trackCreateRequests(page);
    const user = newUser();
    await gotoUsers(page);
    await openDialog(page);
    const form = createDialog(page);

    await fillForm(page, { name: "  Al  ", email: "someone@", password: "p".repeat(7) });
    await form.submit.click();

    await expect(form.alerts).toHaveText([
      "Name must be at least 3 characters.",
      "Enter a valid email address.",
      "Password must be at least 8 characters.",
    ]);
    expect(requests).toEqual([]);

    await fillForm(page, user);
    await form.submit.click();

    await expect(form.dialog).toHaveCount(0);
    await expect(userRow(page, user.email)).toBeVisible();
    // Also proves that the tracker sees create requests.
    expect(requests).toEqual([user]);
  });

  test("shows Creating user, disabled, while saving, and sends one request", async ({ page }) => {
    const requests = trackCreateRequests(page);
    const user = newUser();
    await gotoUsers(page);
    await openDialog(page);
    await fillForm(page, user);
    // Set after the list has loaded. It also holds the refetch until released.
    const release = await holdRequests(page, USERS_PATH);
    const form = createDialog(page);

    await form.submit.click();

    const saving = form.dialog.getByRole("button", { name: "Creating user", exact: true });
    await expect(saving).toBeDisabled();
    await expect(form.submit).toHaveCount(0);
    await form.password.press("Enter");
    await expect(saving).toBeDisabled();

    release();
    await expect(form.dialog).toHaveCount(0);
    await expect(userRow(page, user.email)).toBeVisible();
    expect(requests).toHaveLength(1);
  });

  test("keeps the dialog open for a taken email, and a free one then works", async ({ page }) => {
    const existing = createThrowawayUser();
    const user = newUser();
    await gotoUsers(page);
    await openDialog(page);
    const form = createDialog(page);
    await fillForm(page, { ...user, email: existing.email.toUpperCase() });

    const refused = createResponse(page);
    await form.submit.click();

    expect((await refused).status()).toBe(409);
    await expect(form.alerts).toHaveText([TAKEN_MESSAGE]);
    await expect(form.dialog).toBeVisible();
    // The input is kept, so it can be corrected.
    await expect(form.name).toHaveValue(user.name);
    await expect(form.password).toHaveValue(user.password);
    await expect(form.submit).toBeEnabled();
    expect(await getDbUser(existing.email)).toMatchObject({ name: existing.name });

    await form.email.fill(user.email);
    await form.submit.click();

    await expect(form.dialog).toHaveCount(0);
    await expect(userRow(page, user.email)).toBeVisible();
    await expect(userRow(page, existing.email).getByRole("cell").first()).toHaveText(
      existing.name,
    );
  });

  for (const { how, dismiss } of [
    { how: "the Close button", dismiss: (page: Page) => createDialog(page).close.click() },
    { how: "the Escape key", dismiss: (page: Page) => page.keyboard.press("Escape") },
  ]) {
    test(`closed with ${how}, creates nothing and reopens empty`, async ({ page }) => {
      const requests = trackCreateRequests(page);
      const user = newUser();
      await gotoUsers(page);
      await openDialog(page);
      await fillForm(page, { ...user, name: "Al" });
      await createDialog(page).submit.click();
      await expect(createDialog(page).alerts).toHaveCount(1);
      await createDialog(page).name.fill(user.name);

      await dismiss(page);

      await expect(createDialog(page).dialog).toHaveCount(0);
      await openDialog(page);
      await expectEmptyForm(page);
      expect(requests).toEqual([]);
      expect(await getDbUser(user.email)).toBeNull();
    });
  }

  test("reopens empty after a refused request and after a success", async ({ page }) => {
    const existing = createThrowawayUser();
    await gotoUsers(page);
    await openDialog(page);
    const form = createDialog(page);
    await fillForm(page, { ...newUser(), email: existing.email });
    await form.submit.click();
    await expect(form.alerts).toHaveText([TAKEN_MESSAGE]);
    await form.close.click();
    await expect(form.dialog).toHaveCount(0);

    await openDialog(page);
    await expectEmptyForm(page);

    await fillForm(page, newUser());
    await form.submit.click();
    await expect(form.dialog).toHaveCount(0);

    await openDialog(page);
    await expectEmptyForm(page);
  });
});

// Not mocked: the client does not check user.active, so an admin deactivated
// with the page open can still submit, and the API refuses.
test("a real 403 keeps the dialog open with a general error and creates no user", async ({
  page,
}) => {
  const admin = createThrowawayUser("admin");
  await signInViaUi(page, admin);
  await page.getByRole("link", { name: "Users", exact: true }).click();
  await expect(usersTable(page)).toBeVisible();
  await openDialog(page);
  const user = newUser();
  await fillForm(page, user);
  await setActive(admin.email, false);

  const refused = createResponse(page);
  const form = createDialog(page);
  await form.submit.click();

  expect((await refused).status()).toBe(403);
  await expect(form.alerts).toHaveText([FAILED_MESSAGE]);
  await expect(form.dialog).toBeVisible();
  await expect(form.submit).toBeEnabled();
  expect(await getDbUser(user.email)).toBeNull();
});
