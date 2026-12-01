# Ticket Management

AI-powered support ticket system: receives support emails, creates tickets, classifies and summarizes them with AI, and drafts replies from a knowledge base. See `project-scope.md` (requirements), `tech-stack.md` (stack decisions) and `implementation-plan.md` (phases and tasks).

## Structure

Independent projects, no workspaces, each with its own `package.json` and `bun.lock` (`client/`, `server/`, and `e2e/` for tests, see below):

- `client/`: React + TypeScript + React Router + Tailwind CSS + shadcn/ui, built with Vite (dev server on :5173, proxies `/api` to :3000)
- `server/`: Express + TypeScript, run directly by Bun (`src/index.ts`, port from `PORT`, default 3000)

## Commands

Run in two separate terminals:

```
cd server && bun run dev      # API on http://127.0.0.1:3000
cd client && bun run dev      # web on http://localhost:5173
```

- Needs Node 24: Vite, `tsc` and Playwright run under Node. This machine uses nvm and also has Node 12, which fails with "Cannot use import statement outside a module"; run `nvm use 24.18.0`.
- The Vite proxy targets `127.0.0.1:3000` (not `localhost`, which may resolve to `::1`, where the API does not listen). Open the app at `http://localhost:5173`, the origin the API trusts. `API_URL` overrides the proxy target.
- Install dependencies per folder: `bun install` inside `server/`, `client/` and `e2e/`. The root `package.json` is not a project; it provides the `test:e2e` and `test:components` shortcuts.
- Typecheck: `bun run typecheck` in each of the three folders
- Build client: `cd client && bun run build`

## Component tests (Vitest + React Testing Library)

Component tests check one page or component in jsdom, with the API mocked. Server behavior, access rights, routing and real browser flows belong in e2e tests. Write component tests in the main session; the `e2e-test-writer` rules below apply only to e2e tests.

Config: `client/vitest.config.ts` (jsdom, reuses the Vite config); setup: `client/src/test/setup.ts` (jest-dom matchers, cleanup).

### Writing tests

- Put the file next to the code as `<Name>.test.tsx`. `client/src/pages/Users.test.tsx` is the reference example.
- Vitest globals are off: import `describe`, `it`, `expect` and `vi` from `vitest`.
- Render components that use React Query with `renderWithQuery` from `@/test/render-with-query`. Each call gets a new `QueryClient` with `retry: false`; to test caching, pass one client from `createTestQueryClient()` to both renders. Put other shared test helpers in `client/src/test/`.
- Mock the API with `vi.spyOn(axios, "get").mockImplementation(get)`, where `const get = vi.fn()`; reset `get` in `beforeEach` (`restoreMocks` restores the spy after each test). With `vi.mock("axios")` instead, `vi.mocked(axios)` does not type nested methods such as `axios.get`.
- Mock the session with `vi.mock("@/lib/auth-client")`.
- Query by role or accessible name first, then text. Elements with neither, such as skeletons, can be found by `data-slot`.
- Use `findBy*` for content that appears after a request and `queryBy*` to assert absence. Use `userEvent` for interactions. To check an in-between state, keep the response pending and settle it in the test; do not use fixed delays.
- Cover the states the component has (loading, data, empty, error and retry), not styling or library behavior. Make expected values such as dates independent of the machine's locale.
- Check that a new test fails when the behavior it covers is broken, then restore the code.

### Running tests

```
cd client && bun run test              # all, once
cd client && bun run test:watch        # rerun on changes (does not exit on its own)
cd client && bun run test Users        # files whose path contains "Users"
cd client && bun run test -t "caching" # tests whose name matches
bun run test:components                # all, from the repo root
```

- Use `bun run test`, not `bun test`, which starts Bun's own test runner instead of Vitest.
- No server or database is needed.
- After changing a component or its tests, run the tests, then `bun run typecheck` in `client/`: Vitest does not check types.
- If a test fails, find the cause: fix the app if it is wrong, or update the test if the behavior changed on purpose. Do not weaken or skip tests to make them pass.

## E2E tests (Playwright)

Tests live in `e2e/`. Setup, commands and testing rules are in `.claude/agents/e2e-test-writer.md`. Read that file before running tests or changing the e2e setup, including `server/.env.test` and `server/prisma/reset-test-db.ts`.

### Writing tests

E2e tests are written, updated and fixed only by the `e2e-test-writer` subagent (Agent tool, `subagent_type: "e2e-test-writer"`), never in the main session. For the cases under **When**, this is a standing request to spawn it.

- **When:** only for a new page or a change to access rights (who may open a page or call an API route: sign-in requirements, roles, deactivated users), or when the user asks for e2e tests. For a new page, run it after the page works. This overrides the broader triggers in the agent's own description.
- **Not for:** refactoring (such as switching the HTTP or data-fetching library) or other changes. Run the existing tests to check them; if a test fails because the app broke, fix the app. If the test itself needs changing, tell the user and ask before spawning the subagent.
- **Prompt:** it does not see the conversation, so include the feature or flow, the changed files, the expected behavior (including who may access it and what should fail), and the error output when fixing a test.
- **One at a time:** do not run several in parallel; they share the test database and ports.
- **Afterwards:** it does not change application code. Check its changes, then tell the user what it added, the test results and any app bugs it found. Fix app bugs outside the subagent, then run it again to verify.

## Conventions

- Use Bun, not npm/yarn/pnpm, for installs and scripts.
- Client HTTP requests to our API use Axios, not `fetch` (auth calls go through `authClient`).
- Client server data goes through React Query, now called TanStack Query (`@tanstack/react-query`, `useQuery`/`useMutation`), not `useEffect` + state. Pass the query's `signal` to Axios. The `QueryClient` in `client/src/main.tsx` turns automatic retries off. Include the user id in the query key of data that needs a sign-in; sign-out (`Layout.tsx`) clears the cache.
- UI: shadcn/ui (style `base-nova`, built on Base UI) in `client/src/components/ui/`. Prefer these components over hand-rolled markup. Add more with `cd client && bunx --bun shadcn@latest add <name>`. The `@/` alias maps to `client/src/`.
- After `shadcn add`, check that `client/src/lib/utils.ts` still defines `cn` with `clsx` + `tailwind-merge` (the CLI may regenerate it as `export { cn } from "cn"` and install an unrelated `cn` package; remove it) and that new files import `cn` from `@/lib/utils`.
- Theme: shadcn CSS variables plus project colors (`ink`, `desk`, `paper`, `highlight`, `alert`) live in `client/src/index.css`.
- TypeScript 7: do not set `baseUrl` in `tsconfig.json`; the `@/*` alias uses `paths` only.
- TypeScript strict mode. API routes live under `/api`.
- Express 5 passes errors thrown in `async` handlers and middleware to the error handler, so do not wrap them in `try/catch` only to forward errors or return a 500. Use `try/catch` only when a specific error needs a different response, such as 409 or 503, and rethrow all others.
- Validate input with Zod. On the server, check every request body with a schema (`safeParse`) and respond 400 if it is invalid. Client forms use react-hook-form with `zodResolver`. Client checks do not replace server checks.
- Ticket statuses: `open`, `resolved`, `closed`. Categories: general question, technical question, refund request. Roles: `admin`, `agent`.
- In server code, never write a role as a string literal. Use the `Role` enum that Prisma generates from `server/prisma/schema.prisma` (`Role.admin`, `Role.agent`, `Object.values(Role)` for all of them), imported from `generated/client`.

## Authentication

Better Auth (email + password) with Prisma/PostgreSQL. Config in `server/src/auth.ts`; handler mounted at `/api/auth/*splat` in `server/src/index.ts`.

- Sessions are stored in the database (no cookie cache or secondary storage); they last 7 days and are extended at most once a day.
- Rate limiting is enabled only when `NODE_ENV=production` (3 requests per 10s on sign-in). `bun run start` sets it; any other way of running in production must set it too. The client IP comes from `x-client-ip`, which `index.ts` sets from the socket address. This assumes direct connections (or the local Vite proxy); behind a reverse proxy, reconfigure it or all users share one limit.
- The API listens on `127.0.0.1` unless `HOST` is set. The error handler at the end of `index.ts` must stay after all routes so errors never expose internals.
- Public sign-up is disabled (`disableSignUp: true`). Accounts are created only by scripts (the first-admin seed and the e2e database reset) or by an admin through `POST /api/users`. Both use `createUser` in `server/prisma/create-user.ts`, which does not validate its input: the route does, the scripts do not.
- `user.role` (`admin` | `agent`, default `agent`) and `user.active` (default `true`) are extra fields with `input: false`, so clients can never set them. `active` is checked only by `requireAuth`: sign-in, `/api/auth/*` and `/api/me` do not enforce it yet.
- First admin: set `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` in `server/.env`, then `cd server && bun run db:seed` (idempotent). Other env vars (see `server/.env.example`): `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `CLIENT_URL` (trusted origin, default `http://localhost:5173`), `HOST` and `PORT`.
- `GET /api/me` returns the current session or 401. Protect new API routes with the middleware in `server/src/middleware/`: `requireAuth` (401 without a session, 403 if `user.active` is false, sets `req.user`), then `requireAdmin` (403 unless admin) for admin routes: `app.get(path, requireAuth, requireAdmin, handler)`.
- Client: `client/src/lib/auth-client.ts` (`authClient`, same origin via the Vite proxy). `ProtectedRoute` redirects unauthenticated users to `/login`; the login page (`client/src/pages/Login.tsx`) uses react-hook-form + Zod and redirects signed-in users to `/`. `Layout` hides the header on `/login`.
- Admin-only features (user management) must check `role === "admin"` on the server; hiding UI is not enough.
- `/users` (`client/src/pages/Users.tsx`) is admin-only. `AdminRoute` (`client/src/components/AdminRoute.tsx`, nested inside `ProtectedRoute` in `App.tsx`) redirects non-admins to `/`, and `Layout` shows the "Users" nav link only to admins. This is client-side only; every user-management API must enforce the role on the server.
- The `/api/users` routes are an Express `Router` in `server/src/routes/users.ts`, mounted in `index.ts` after `express.json()` and before the error handler. Add new user routes there.
- `GET /api/users` (`requireAuth` + `requireAdmin`) returns `{ users }` with only `id`, `name`, `email`, `role`, `active` and `createdAt`, oldest first, without pagination. `Users.tsx` loads it and shows it with `client/src/components/UsersTable.tsx` (the table and its loading skeleton); editing and deactivating users is not built yet. Keep the explicit `select` so credentials and sessions are never returned.
- `POST /api/users` (`requireAuth` + `requireAdmin`) creates an active `agent` from `{ name, email, password }`; other fields such as `role` are ignored. It responds 201 (no body), 400 for invalid input or 409 if the email is taken. The rules (name at least 3 characters after trimming, valid email, password 8 to 128 characters) are in `server/src/user-schema.ts` and repeated in `client/src/components/CreateUserDialog.tsx` (the "New user" dialog on `/users`); change both together.
- `authClient` uses `inferAdditionalFields` (`client/src/lib/auth-client.ts`) so `session.user.role` is typed. When adding extra user fields on the server, mirror them there.

## Security

- `.claude/agents/security-reviewer.md` is a report-only subagent for security reviews.
- Known gaps: `/api/me` returns the whole session, including its token (it does not use `requireAuth` yet), and `user.active` is only partly enforced (see Authentication).

## Keeping docs current

After a change that affects architecture, auth, routes, commands, env vars or conventions, update the relevant section of this file in the same change. Do not log routine edits or things visible in the code.

## Documentation: use Context7

Always use the Context7 MCP server to fetch current documentation before writing or changing code that depends on a library, framework, SDK, API or CLI tool (Express, React, React Router, Vite, Tailwind, Bun, Zod, Prisma, the Anthropic SDK, etc.). This applies to API syntax, configuration, setup, version migration and library-specific debugging, even for well-known libraries, because training data may be out of date.

1. Call `resolve-library-id` with the library name and what to look up (skip if the user gives an exact `/org/project` ID).
2. Pick the best match by name, reputation and benchmark score; use a version-specific ID when the project pins a version.
3. Call `query-docs` with that ID and a specific question, one concept per call.

Do not use it for general programming concepts or code that does not depend on a library API.
