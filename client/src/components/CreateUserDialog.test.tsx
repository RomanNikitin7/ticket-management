// The API (Axios) is mocked; server validation and access rules are e2e tests.
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axios, { AxiosError, type AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestQueryClient, renderWithQuery } from "@/test/render-with-query";
import CreateUserDialog from "./CreateUserDialog";

const post = vi.fn();

beforeEach(() => {
  post.mockReset().mockRejectedValue(new Error("Unexpected request"));
  vi.spyOn(axios, "post").mockImplementation(post);
});

const valid = { name: "Nina New", email: "nina@example.com", password: "password" };

async function openDialog(client = createTestQueryClient()) {
  const user = userEvent.setup();
  renderWithQuery(<CreateUserDialog />, client);
  await user.click(screen.getByRole("button", { name: "New user" }));
  await screen.findByRole("dialog", { name: "New user" });
  return user;
}

async function fill(user: ReturnType<typeof userEvent.setup>, values: typeof valid) {
  for (const [label, value] of [
    ["Name", values.name],
    ["Email", values.email],
    ["Password", values.password],
  ] as const) {
    const input = screen.getByLabelText(label);
    await user.clear(input);
    if (value) await user.type(input, value);
  }
}

const submit = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Create user" }));

const expectClosed = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

const httpError = (status: number) =>
  new AxiosError("failed", undefined, undefined, undefined, { status } as AxiosResponse);

describe("CreateUserDialog", () => {
  it("shows the dialog only after New user is clicked", async () => {
    const user = userEvent.setup();
    renderWithQuery(<CreateUserDialog />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "New user" }));

    expect(await screen.findByRole("dialog", { name: "New user" })).toBeInTheDocument();
    for (const label of ["Name", "Email", "Password"]) {
      expect(screen.getByLabelText(label)).toHaveValue("");
    }
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
  });

  it.each([
    {
      when: "the name has 2 characters",
      values: { ...valid, name: "Al" },
      message: "Name must be at least 3 characters.",
    },
    {
      when: "the name is padded to 3 characters with spaces",
      values: { ...valid, name: " Al " },
      message: "Name must be at least 3 characters.",
    },
    {
      when: "the email is invalid",
      values: { ...valid, email: "nina@" },
      message: "Enter a valid email address.",
    },
    {
      when: "the password has 7 characters",
      values: { ...valid, password: "1234567" },
      message: "Password must be at least 8 characters.",
    },
    {
      when: "the password has 129 characters",
      values: { ...valid, password: "p".repeat(129) },
      message: "Password must be at most 128 characters.",
    },
  ])("does not submit when $when", async ({ values, message }) => {
    const user = await openDialog();

    await fill(user, values);
    await submit(user);

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(post).not.toHaveBeenCalled();
  });

  it("shows all three messages when the empty form is submitted", async () => {
    const user = await openDialog();

    await submit(user);

    await waitFor(() =>
      expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
        "Name must be at least 3 characters.",
        "Enter a valid email address.",
        "Password must be at least 8 characters.",
      ]),
    );
    expect(post).not.toHaveBeenCalled();
  });

  it("creates the user, refreshes the list and closes", async () => {
    post.mockResolvedValue({ status: 201 });
    const client = createTestQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const user = await openDialog(client);

    // The shortest valid name and password, with spaces around name and email.
    await fill(user, { name: " Ann ", email: " ann@example.com ", password: "12345678" });
    await submit(user);

    await expectClosed();
    expect(post).toHaveBeenCalledExactlyOnceWith("/api/users", {
      name: "Ann",
      email: "ann@example.com",
      password: "12345678",
    });
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["users"] });
  });

  it("disables the button while saving", async () => {
    post.mockReturnValue(new Promise(() => {}));
    const user = await openDialog();

    await fill(user, valid);
    await submit(user);

    expect(await screen.findByRole("button", { name: "Creating user" })).toBeDisabled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it.each([
    { error: httpError(409), message: "A user with this email already exists." },
    { error: httpError(500), message: "Could not create the user. Try again in a moment." },
  ])("stays open and shows: $message", async ({ error, message }) => {
    post.mockRejectedValue(error);
    const user = await openDialog();

    await fill(user, valid);
    await submit(user);

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByLabelText("Email")).toHaveValue(valid.email);
    expect(screen.getByRole("button", { name: "Create user" })).toBeEnabled();
  });

  it("can be corrected and sent again after a taken email", async () => {
    post.mockRejectedValueOnce(httpError(409)).mockResolvedValueOnce({ status: 201 });
    const user = await openDialog();
    await fill(user, valid);
    await submit(user);
    await screen.findByRole("alert");

    const email = screen.getByLabelText("Email");
    await user.clear(email);
    await user.type(email, "free@example.com");
    await submit(user);

    await expectClosed();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith("/api/users", {
      ...valid,
      email: "free@example.com",
    });
  });

  it("is not closed by a late response after being closed and opened again", async () => {
    let respond!: (value: unknown) => void;
    post.mockReturnValue(new Promise((resolve) => (respond = resolve)));
    const client = createTestQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const user = await openDialog(client);
    await fill(user, valid);
    await submit(user);
    await screen.findByRole("button", { name: "Creating user" });
    await user.click(screen.getByRole("button", { name: "Close" }));
    await expectClosed();
    await user.click(screen.getByRole("button", { name: "New user" }));
    await user.type(await screen.findByLabelText("Name"), "Next");

    await act(async () => respond({ status: 201 }));

    // The user was still created, so the list is refreshed.
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["users"] }));
    expect(screen.getByRole("dialog", { name: "New user" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Next");
  });

  it("opens empty again after being closed", async () => {
    const user = await openDialog();
    await fill(user, valid);

    await user.click(screen.getByRole("button", { name: "Close" }));
    await expectClosed();
    await user.click(screen.getByRole("button", { name: "New user" }));

    expect(await screen.findByLabelText("Name")).toHaveValue("");
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(post).not.toHaveBeenCalled();
  });
});
