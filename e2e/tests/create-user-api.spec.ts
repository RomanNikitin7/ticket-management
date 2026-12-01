// POST /api/users: admin only, creates an active agent. New accounts use unique
// throwaway emails and are left for the next run's database reset; the user
// list specs allow for users they do not know about. create-user.spec.ts covers
// the dialog.
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";
import {
  SIGN_IN_PATH,
  signInViaApi,
  signedOutState,
  storageStatePath,
  type Credentials,
} from "./support/auth";
import { createThrowawayUser, getDbUser, setActive, throwawayEmail } from "./support/db";

const USERS_PATH = "/api/users";

type ListedUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  createdAt: string;
};

/** A valid body with an email no other test uses. */
const newUser = () => ({
  name: "Created User",
  email: throwawayEmail(),
  password: "created-user-password",
});

const createUser = (client: APIRequestContext, data: object) =>
  client.post(USERS_PATH, { data });

/** 201 with an empty body. */
async function expectCreated(response: APIResponse) {
  expect(response.status()).toBe(201);
  expect(await response.text()).toBe("");
}

/** Exact bodies, so an error response cannot carry anything else. */
async function expectError(response: APIResponse, status: number, error: string) {
  expect(response.status()).toBe(status);
  expect(await response.json()).toEqual({ error });
}

const expectUnauthenticated = (response: APIResponse) =>
  expectError(response, 401, "Not authenticated");
const expectForbidden = (response: APIResponse) => expectError(response, 403, "Forbidden");
const expectInvalid = (response: APIResponse) => expectError(response, 400, "Invalid request");
const expectTaken = (response: APIResponse) =>
  expectError(response, 409, "A user with this email already exists");

async function listUsers(client: APIRequestContext) {
  const response = await client.get(USERS_PATH);
  expect(response.status()).toBe(200);
  return ((await response.json()) as { users: ListedUser[] }).users;
}

/** Signs in with a client of its own, so the caller's session is not replaced. */
async function signInStatus(baseURL: string, { email, password }: Credentials) {
  const client = await playwrightRequest.newContext({ baseURL, storageState: signedOutState });
  const response = await client.post(SIGN_IN_PATH, {
    headers: { origin: baseURL },
    data: { email, password },
  });
  const status = response.status();
  await client.dispose();
  return status;
}

test.describe("access", () => {
  test("without a session creating a user is refused with 401", async ({ request }) => {
    const user = newUser();

    await expectUnauthenticated(await createUser(request, user));

    expect(await getDbUser(user.email)).toBeNull();
  });

  // The answer must not depend on the body, or it would show which emails are
  // taken and how the input is checked.
  test("without a session, invalid input and a taken email also get 401", async ({ request }) => {
    const existing = createThrowawayUser();

    await expectUnauthenticated(await createUser(request, {}));
    await expectUnauthenticated(
      await createUser(request, { ...newUser(), email: existing.email }),
    );
  });

  test.describe("as an agent", () => {
    test.use({ storageState: storageStatePath.agent });

    test("creating a user is refused with 403, whatever the body", async ({ request }) => {
      // Control: the saved session is valid, so the refusal is about the role.
      expect((await request.get("/api/me")).status()).toBe(200);
      const user = newUser();
      const existing = createThrowawayUser();

      await expectForbidden(await createUser(request, user));
      await expectForbidden(
        await createUser(request, { ...user, role: "admin", active: true }),
      );
      await expectForbidden(await createUser(request, {}));
      await expectForbidden(await createUser(request, { ...user, email: existing.email }));

      expect(await getDbUser(user.email)).toBeNull();
    });
  });

  for (const role of ["admin", "agent"] as const) {
    test(`a deactivated ${role} with an existing session gets 403`, async ({
      request,
      baseURL,
    }) => {
      const actor = createThrowawayUser(role);
      await signInViaApi(request, actor, baseURL!);
      await setActive(actor.email, false);
      const user = newUser();

      await expectForbidden(await createUser(request, user));

      expect(await getDbUser(user.email)).toBeNull();
      // Control: for the admin, only the active flag stood in the way.
      await setActive(actor.email, true);
      if (role === "admin") await expectCreated(await createUser(request, user));
      else await expectForbidden(await createUser(request, user));
    });
  }

  test("an admin deactivated before signing in gets 403", async ({ request, baseURL }) => {
    const admin = createThrowawayUser("admin");
    await setActive(admin.email, false);
    // Sign-in itself does not check active (deactivated-user.spec.ts). If that
    // is fixed, there is no session to get here and this setup needs to change.
    await signInViaApi(request, admin, baseURL!);
    const user = newUser();

    await expectForbidden(await createUser(request, user));

    expect(await getDbUser(user.email)).toBeNull();
  });
});

test.describe("as an admin", () => {
  test.use({ storageState: storageStatePath.admin });

  test("creates an active agent who can sign in with that password", async ({
    request,
    baseURL,
  }) => {
    const user = newUser();

    await expectCreated(await createUser(request, user));

    expect(await getDbUser(user.email)).toEqual({
      name: user.name,
      email: user.email,
      role: "agent",
      active: true,
      // Creating the account does not sign it in.
      sessions: [],
    });
    expect((await listUsers(request)).filter((u) => u.email === user.email)).toEqual([
      expect.objectContaining({ name: user.name, role: "agent", active: true }),
    ]);

    const client = await playwrightRequest.newContext({ baseURL, storageState: signedOutState });
    await signInViaApi(client, user, baseURL!);
    const me = await client.get("/api/me");
    expect(me.status()).toBe(200);
    expect((await me.json()).user).toMatchObject({
      name: user.name,
      email: user.email,
      role: "agent",
      active: true,
    });
    // The new account has no admin rights.
    await expectForbidden(await client.get(USERS_PATH));
    await expectForbidden(await createUser(client, newUser()));
    await client.dispose();

    // The admin is still signed in as before.
    await listUsers(request);
  });

  test("responds 201 with no body", async ({ request }) => {
    const user = newUser();

    const response = await createUser(request, user);

    expect(response.status()).toBe(201);
    expect(await getDbUser(user.email)).not.toBeNull();
    expect(await response.text()).toBe("");
  });

  test("trims the name and email and stores the email in lowercase", async ({
    request,
    baseURL,
  }) => {
    const user = newUser();

    await expectCreated(
      await createUser(request, {
        ...user,
        name: "  Spaced  Name \t",
        email: `  ${user.email.toUpperCase()}  `,
      }),
    );

    // getDbUser looks up the lowercase address, so a mixed-case one is not found.
    expect(await getDbUser(user.email)).toMatchObject({
      // Only the ends are trimmed.
      name: "Spaced  Name",
      email: user.email,
    });
    expect(await signInStatus(baseURL!, user)).toBe(200);
  });

  test("ignores role, active and other extra fields", async ({ request }) => {
    const user = newUser();
    const extra = {
      role: "admin",
      active: false,
      id: `chosen-id-${user.email}`,
      createdAt: "2000-01-01T00:00:00.000Z",
    };

    await expectCreated(await createUser(request, { ...user, ...extra }));

    expect(await getDbUser(user.email)).toMatchObject({ role: "agent", active: true });
    const [listed] = (await listUsers(request)).filter((u) => u.email === user.email);
    expect(listed).toMatchObject({ role: "agent", active: true });
    expect(listed!.id).not.toBe(extra.id);
    expect(listed!.createdAt).not.toBe(extra.createdAt);
  });

  test("does not trim the password", async ({ request, baseURL }) => {
    // 8 characters, but only 4 without the spaces.
    const user = { ...newUser(), password: "  pw42  " };

    await expectCreated(await createUser(request, user));

    expect(await signInStatus(baseURL!, user)).toBe(200);
    expect(await signInStatus(baseURL!, { ...user, password: user.password.trim() })).toBe(401);
  });

  for (const { label, change } of [
    { label: "a name of 3 characters", change: { name: "Ann" } },
    { label: "a password of 8 characters", change: { password: "p".repeat(8) } },
    { label: "a password of 128 characters", change: { password: "p".repeat(128) } },
  ]) {
    test(`accepts ${label}`, async ({ request, baseURL }) => {
      const user = { ...newUser(), ...change };

      await expectCreated(await createUser(request, user));

      expect(await getDbUser(user.email)).toMatchObject({ name: user.name });
      expect(await signInStatus(baseURL!, user)).toBe(200);
    });
  }

  test("rejects invalid or missing fields with 400 and creates no user", async ({ request }) => {
    const valid = newUser();
    const invalid: Record<string, object> = {
      "empty name": { ...valid, name: "" },
      "name of 2 characters": { ...valid, name: "Al" },
      "name of 2 characters between spaces": { ...valid, name: "   Al   " },
      "name of spaces only": { ...valid, name: "     " },
      "name that is not a string": { ...valid, name: 12345 },
      "empty email": { ...valid, email: "" },
      "email without @": { ...valid, email: "not-an-email" },
      "email without a domain": { ...valid, email: "someone@" },
      "email with a space inside": { ...valid, email: `some one@throwaway.example.com` },
      "email that is not a string": { ...valid, email: [valid.email] },
      "empty password": { ...valid, password: "" },
      "password of 7 characters": { ...valid, password: "p".repeat(7) },
      "password of 129 characters": { ...valid, password: "p".repeat(129) },
      "password that is not a string": { ...valid, password: 123456789 },
      "no name": { email: valid.email, password: valid.password },
      "no email": { name: valid.name, password: valid.password },
      "no password": { name: valid.name, email: valid.email },
      "empty object": {},
      "array": [valid],
    };
    const before = await listUsers(request);

    for (const [label, data] of Object.entries(invalid)) {
      await test.step(label, async () => {
        await expectInvalid(await createUser(request, data));
      });
    }
    await test.step("no body", async () => {
      await expectInvalid(await request.post(USERS_PATH));
    });
    await test.step("malformed JSON", async () => {
      await expectInvalid(
        await request.post(USERS_PATH, {
          headers: { "content-type": "application/json" },
          data: Buffer.from(`{"name":`),
        }),
      );
    });

    expect(await listUsers(request)).toEqual(before);
    // Control: the body that each case above changes is accepted.
    await expectCreated(await createUser(request, valid));
  });

  for (const { label, role, active, spell } of [
    { label: "the same email", role: "agent", active: true, spell: (e: string) => e },
    {
      label: "the email in capitals with spaces around it",
      role: "admin",
      active: true,
      spell: (e: string) => `  ${e.toUpperCase()}  `,
    },
    {
      label: "the email of a deactivated user",
      role: "agent",
      active: false,
      spell: (e: string) => e,
    },
  ] as const) {
    test(`refuses ${label} with 409 and leaves the account unchanged`, async ({
      request,
      baseURL,
    }) => {
      const existing = createThrowawayUser(role);
      if (!active) await setActive(existing.email, false);
      const before = await listUsers(request);
      const password = "a-different-password";

      await expectTaken(
        await createUser(request, {
          name: "Replacement Name",
          email: spell(existing.email),
          password,
        }),
      );

      // No new user, and no change to the name, role or status of any user.
      expect(await listUsers(request)).toEqual(before);
      expect(await signInStatus(baseURL!, { email: existing.email, password })).toBe(401);
      expect(await signInStatus(baseURL!, existing)).toBe(200);
    });
  }

  // Overlapping requests can all pass the "email is free" check, which leaves
  // the database's unique constraint to refuse all but one.
  test("simultaneous requests for one email create one user; the rest get 409", async ({
    request,
    baseURL,
  }) => {
    const user = newUser();
    const passwords = [1, 2, 3, 4, 5].map((n) => `simultaneous-password-${n}`);

    const responses = await Promise.all(
      passwords.map((password) => createUser(request, { ...user, password })),
    );

    expect(responses.map((r) => r.status()).sort()).toEqual([201, 409, 409, 409, 409]);
    for (const response of responses.filter((r) => r.status() === 409)) {
      await expectTaken(response);
    }
    expect((await listUsers(request)).filter((u) => u.email === user.email)).toHaveLength(1);
    // Only the accepted request's password works.
    for (const [index, password] of passwords.entries()) {
      expect(await signInStatus(baseURL!, { email: user.email, password })).toBe(
        responses[index]!.status() === 201 ? 200 : 401,
      );
    }
  });
});
