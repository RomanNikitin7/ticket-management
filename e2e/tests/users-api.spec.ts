// GET /api/users: admin only, an explicit set of fields, oldest first. Tests
// that sign out or change a user use throwaway users, never the shared ones.
// Other specs leave throwaway users behind, so the list may hold more users
// than a test knows about.
import { randomUUID } from "node:crypto";
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";
import {
  SESSION_COOKIE,
  sharedUser,
  signInViaApi,
  storageStatePath,
} from "./support/auth";
import { createThrowawayUser, setActive, setSessionExpiry, setSortKeys } from "./support/db";

const USERS_PATH = "/api/users";
const USER_KEYS = ["active", "createdAt", "email", "id", "name", "role"];

type ListedUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  createdAt: string;
};

/** Exact bodies, so an error response cannot carry any user data. */
async function expectUnauthenticated(response: APIResponse) {
  expect(response.status()).toBe(401);
  expect(await response.json()).toEqual({ error: "Not authenticated" });
}

async function expectForbidden(response: APIResponse) {
  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({ error: "Forbidden" });
}

async function listUsers(client: APIRequestContext) {
  const response = await client.get(USERS_PATH);
  expect(response.status()).toBe(200);
  return ((await response.json()) as { users: ListedUser[] }).users;
}

/** The given users' emails, in the order the list returns them. */
const orderOf = (users: ListedUser[], emails: string[]) =>
  users.map((u) => u.email).filter((email) => emails.includes(email));

test("without a session the list is refused with 401", async ({ request }) => {
  await expectUnauthenticated(await request.get(USERS_PATH));
});

test("forged and altered session cookies get 401", async ({ request, baseURL }) => {
  const admin = createThrowawayUser("admin");
  await signInViaApi(request, admin, baseURL!);
  const cookie = (await request.storageState()).cookies.find(
    (c) => c.name === SESSION_COOKIE,
  );
  expect(cookie, "session cookie").toBeDefined();
  // The signed cookie is "token.signature".
  const decoded = decodeURIComponent(cookie!.value);
  const dot = decoded.lastIndexOf(".");
  const token = decoded.slice(0, dot);
  const signature = decoded.slice(dot + 1);
  const changed =
    signature.slice(0, 5) + (signature[5] === "A" ? "B" : "A") + signature.slice(6);

  // A new client has its own, empty cookie jar.
  const client = await playwrightRequest.newContext({ baseURL });
  const get = (value: string) =>
    client.get(USERS_PATH, { headers: { cookie: `${SESSION_COOKIE}=${value}` } });

  // Control: the untouched cookie of this admin is accepted.
  expect((await get(cookie!.value)).status()).toBe(200);

  const forged = {
    "made-up value": "forged",
    "made-up token and signature": encodeURIComponent(`${randomUUID()}.${signature}`),
    "real token without a signature": encodeURIComponent(token),
    "real token with a changed signature": encodeURIComponent(`${token}.${changed}`),
  };
  for (const [label, value] of Object.entries(forged)) {
    await test.step(label, async () => {
      await expectUnauthenticated(await get(value));
    });
  }
  await client.dispose();
});

test("an expired admin session gets 401", async ({ request, baseURL }) => {
  const admin = createThrowawayUser("admin");
  await signInViaApi(request, admin, baseURL!);
  expect((await request.get(USERS_PATH)).status()).toBe(200);

  expect(await setSessionExpiry(admin.email, -60)).toBe(1);

  await expectUnauthenticated(await request.get(USERS_PATH));
});

test.describe("as an agent", () => {
  test.use({ storageState: storageStatePath.agent });

  test("the list is refused with 403", async ({ request }) => {
    // Control: the saved session is valid, so the refusal is about the role.
    expect((await request.get("/api/me")).status()).toBe(200);

    await expectForbidden(await request.get(USERS_PATH));
  });
});

for (const role of ["admin", "agent"] as const) {
  test(`a deactivated ${role} gets 403 with an existing session`, async ({ request, baseURL }) => {
    const user = createThrowawayUser(role);
    await signInViaApi(request, user, baseURL!);
    expect((await request.get(USERS_PATH)).status()).toBe(role === "admin" ? 200 : 403);

    await setActive(user.email, false);

    await expectForbidden(await request.get(USERS_PATH));
  });
}

test("an admin deactivated before signing in gets 403", async ({ request, baseURL }) => {
  const admin = createThrowawayUser("admin");
  await setActive(admin.email, false);
  // Sign-in itself does not check active (deactivated-user.spec.ts). If that
  // is fixed, there is no session to get here and this setup needs to change.
  await signInViaApi(request, admin, baseURL!);

  await expectForbidden(await request.get(USERS_PATH));

  // Control: only the active flag stood in the way.
  await setActive(admin.email, true);
  expect((await request.get(USERS_PATH)).status()).toBe(200);
});

test.describe("as an admin", () => {
  test.use({ storageState: storageStatePath.admin });

  test("returns every user with exactly the public fields", async ({ request, baseURL }) => {
    // A user with a password and a session, so there is something to leak.
    const inactive = createThrowawayUser("agent");
    const other = await playwrightRequest.newContext({ baseURL });
    await signInViaApi(other, inactive, baseURL!);
    await other.dispose();
    await setActive(inactive.email, false);

    const response = await request.get(USERS_PATH);
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { users: ListedUser[] };

    expect(Object.keys(body)).toEqual(["users"]);
    for (const user of body.users) {
      expect(Object.keys(user).sort()).toEqual(USER_KEYS);
      expect(user).toEqual({
        id: expect.any(String),
        name: expect.any(String),
        email: expect.any(String),
        role: expect.stringMatching(/^(admin|agent)$/),
        active: expect.any(Boolean),
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      });
    }

    for (const expected of [sharedUser("admin"), sharedUser("agent")]) {
      expect(body.users.filter((u) => u.email === expected.email)).toEqual([
        expect.objectContaining({ name: expected.name, role: expected.role, active: true }),
      ]);
    }
    expect(body.users.filter((u) => u.email === inactive.email)).toEqual([
      expect.objectContaining({ name: inactive.name, role: "agent", active: false }),
    ]);
  });

  test("orders users by createdAt, oldest first", async ({ request }) => {
    const created = [1, 2, 3, 4].map(() => createThrowawayUser().email);
    // Dates run against the order of insertion, so neither insertion order nor
    // the random ids can produce the expected result.
    for (const [index, email] of created.entries()) {
      await setSortKeys(email, `2001-01-0${4 - index}T12:00:00.000Z`);
    }

    const users = await listUsers(request);

    expect(orderOf(users, created)).toEqual([...created].reverse());
    const times = users.map((u) => Date.parse(u.createdAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  test("orders users with the same createdAt by id", async ({ request }) => {
    const emails = [1, 2, 3, 4].map(() => createThrowawayUser().email);
    // Ids differ only in the last digit, so every collation agrees on them.
    const prefix = `tie-${randomUUID()}`;
    // Written out of id order, so that unsorted rows would not match.
    for (const n of [3, 1, 4, 2]) {
      await setSortKeys(emails[n - 1]!, "2002-02-02T12:00:00.000Z", `${prefix}-${n}`);
    }

    const users = await listUsers(request);

    expect(orderOf(users, emails)).toEqual(emails);
  });
});
