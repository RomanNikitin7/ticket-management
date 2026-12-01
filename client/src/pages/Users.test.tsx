// Component tests for the user list page. The API (Axios) and the session are
// mocked; e2e/tests/users*.spec.ts cover the real server and access rules.
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axios from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestQueryClient, renderWithQuery } from "@/test/render-with-query";
import Users from "./Users";

const session = vi.hoisted(() => ({ userId: "admin-1" }));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: session.userId } }, isPending: false }),
  },
}));

const users = [
  {
    id: "1",
    name: "Ada Admin",
    email: "ada@example.com",
    role: "admin",
    active: true,
    createdAt: "2026-01-15T12:00:00.000Z",
  },
  {
    id: "2",
    name: "Alex Agent",
    email: "alex@example.com",
    role: "agent",
    active: false,
    createdAt: "2026-03-20T12:00:00.000Z",
  },
];

// The same format as the page, so the tests pass in any locale.
const formatDate = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(iso));

// Every test sets the responses it needs; an unexpected request fails.
const get = vi.fn();

beforeEach(() => {
  session.userId = "admin-1";
  get.mockReset().mockRejectedValue(new Error("Unexpected request"));
  vi.spyOn(axios, "get").mockImplementation(get);
});

const respondWith = (list: unknown) => ({ data: { users: list } });

/** A response that stays pending until the test settles it. */
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const findTable = () => screen.findByRole("table", { name: "Users" });
const queryTable = () => screen.queryByRole("table", { name: "Users" });
// Skeletons have no role or text, so they are found by shadcn's data-slot.
const skeletons = (container: HTMLElement) =>
  container.querySelectorAll('[data-slot="skeleton"]');
const cellTexts = (row: HTMLElement) =>
  within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);

describe("while loading", () => {
  it("shows a skeleton of five rows and announces loading to screen readers", () => {
    get.mockReturnValue(deferred().promise);

    const { container } = renderWithQuery(<Users />);

    expect(screen.getByRole("heading", { level: 1, name: "Users" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading users...");
    // Five rows of five columns.
    expect(skeletons(container)).toHaveLength(25);
    // The placeholder table is hidden from assistive technology.
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("No users yet.")).not.toBeInTheDocument();
  });

  it("requests /api/users once, with a signal that is aborted on unmount", () => {
    get.mockReturnValue(deferred().promise);

    const { unmount } = renderWithQuery(<Users />);

    expect(get).toHaveBeenCalledExactlyOnceWith("/api/users", {
      signal: expect.any(AbortSignal),
    });
    const { signal } = get.mock.calls[0]![1] as { signal: AbortSignal };
    expect(signal.aborted).toBe(false);

    unmount();

    expect(signal.aborted).toBe(true);
  });
});

describe("with users", () => {
  it("replaces the skeleton with a table of all columns", async () => {
    get.mockResolvedValue(respondWith(users));

    const { container } = renderWithQuery(<Users />);
    const table = await findTable();

    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Name", "Email", "Role", "Status", "Created"]);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(skeletons(container)).toHaveLength(0);
  });

  it("shows each user's details, with readable role and status", async () => {
    get.mockResolvedValue(respondWith(users));

    renderWithQuery(<Users />);
    const [, ...rows] = within(await findTable()).getAllByRole("row");

    expect(rows.map(cellTexts)).toEqual([
      ["Ada Admin", "ada@example.com", "Admin", "Active", formatDate(users[0]!.createdAt)],
      ["Alex Agent", "alex@example.com", "Agent", "Inactive", formatDate(users[1]!.createdAt)],
    ]);
  });

  it("keeps the order the API returns", async () => {
    // Newest first and reverse alphabetical: any client-side sort would show.
    get.mockResolvedValue(respondWith([...users].reverse()));

    renderWithQuery(<Users />);
    const [, ...rows] = within(await findTable()).getAllByRole("row");

    expect(rows.map((row) => cellTexts(row)[0])).toEqual(["Alex Agent", "Ada Admin"]);
  });

  it("offers only creating users: the rows are read-only", async () => {
    get.mockResolvedValue(respondWith(users));

    renderWithQuery(<Users />);
    const table = await findTable();

    expect(screen.getByRole("button", { name: "New user" })).toBeInTheDocument();
    for (const role of ["button", "link", "textbox", "checkbox", "combobox"]) {
      expect(within(table).queryByRole(role)).not.toBeInTheDocument();
    }
  });

  it("shows an empty message instead of a table when there are none", async () => {
    get.mockResolvedValue(respondWith([]));

    renderWithQuery(<Users />);

    expect(await screen.findByText("No users yet.")).toBeInTheDocument();
    expect(queryTable()).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("New user dialog", () => {
  const queryDialog = () => screen.queryByRole("dialog", { name: "New user" });

  async function openDialog() {
    get.mockResolvedValue(respondWith(users));
    const user = userEvent.setup();
    renderWithQuery(<Users />);
    await findTable();
    expect(queryDialog()).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "New user" }));
    await screen.findByRole("dialog", { name: "New user" });
    return user;
  }

  const expectClosed = () => waitFor(() => expect(queryDialog()).not.toBeInTheDocument());

  it("is shown when New user is clicked", async () => {
    await openDialog();

    expect(queryDialog()).toBeInTheDocument();
  });

  it("is hidden when Escape is pressed", async () => {
    const user = await openDialog();

    await user.keyboard("{Escape}");

    await expectClosed();
  });

  it("is hidden by a click outside it", async () => {
    const user = await openDialog();
    // The backdrop has no role or text, so it is found by shadcn's data-slot.
    const backdrop = document.querySelector('[data-slot="dialog-overlay"]');

    await user.click(backdrop!);

    await expectClosed();
  });

  it("stays open on a click inside it", async () => {
    const user = await openDialog();

    await user.click(screen.getByRole("heading", { name: "New user" }));

    expect(queryDialog()).toBeInTheDocument();
  });
});

describe("when the request fails", () => {
  it.each([
    { when: "the request is rejected", arrange: () => get.mockRejectedValue(new Error("500")) },
    {
      when: "the response holds no list of users",
      // What Axios returns for a body that is not valid JSON.
      arrange: () => get.mockResolvedValue({ data: "<html></html>" }),
    },
    {
      when: "users is not a list",
      // React Query rejects undefined by itself, but would accept this.
      arrange: () => get.mockResolvedValue(respondWith(null)),
    },
  ])("shows an error when $when", async ({ arrange }) => {
    arrange();

    renderWithQuery(<Users />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load users.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(queryTable()).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText("No users yet.")).not.toBeInTheDocument();
  });

  it("requests again on Try again, showing the skeleton and then the list", async () => {
    const user = userEvent.setup();
    const retry = deferred();
    get.mockRejectedValueOnce(new Error("500")).mockReturnValueOnce(retry.promise);

    renderWithQuery(<Users />);
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Loading users...");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);

    retry.resolve(respondWith(users));

    expect(await findTable()).toHaveTextContent("ada@example.com");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("caching", () => {
  it("shows the cached list at once on return, then the refetched one", async () => {
    const client = createTestQueryClient();
    const refetch = deferred();
    get.mockResolvedValueOnce(respondWith([users[0]])).mockReturnValueOnce(refetch.promise);
    const firstVisit = renderWithQuery(<Users />, client);
    await findTable();
    firstVisit.unmount();

    renderWithQuery(<Users />, client);

    // No waiting: the cached list is there on the first render.
    expect(queryTable()).toHaveTextContent("ada@example.com");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(2);

    refetch.resolve(respondWith(users));

    expect(await screen.findByText("alex@example.com")).toBeInTheDocument();
  });

  it("hides the cached list when the refetch fails", async () => {
    const client = createTestQueryClient();
    const refetch = deferred();
    get.mockResolvedValueOnce(respondWith(users)).mockReturnValueOnce(refetch.promise);
    const firstVisit = renderWithQuery(<Users />, client);
    await findTable();
    firstVisit.unmount();

    renderWithQuery(<Users />, client);
    expect(queryTable()).toBeInTheDocument();
    refetch.reject(new Error("403"));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load users.");
    expect(queryTable()).not.toBeInTheDocument();
    expect(screen.queryByText("ada@example.com")).not.toBeInTheDocument();
  });

  it("does not show one account's cached list to another", async () => {
    const client = createTestQueryClient();
    get.mockResolvedValueOnce(respondWith(users)).mockReturnValueOnce(deferred().promise);
    const firstVisit = renderWithQuery(<Users />, client);
    await findTable();
    firstVisit.unmount();

    session.userId = "admin-2";
    renderWithQuery(<Users />, client);

    expect(screen.getByRole("status")).toHaveTextContent("Loading users...");
    expect(queryTable()).not.toBeInTheDocument();
    expect(screen.queryByText("ada@example.com")).not.toBeInTheDocument();
  });
});
