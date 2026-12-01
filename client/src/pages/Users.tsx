import { useQuery } from "@tanstack/react-query";
import axios from "axios";
import { authClient } from "@/lib/auth-client";
import CreateUserDialog from "@/components/CreateUserDialog";
import UsersTable, { UsersSkeleton, type User } from "@/components/UsersTable";
import { Button } from "@/components/ui/button";

async function fetchUsers(signal: AbortSignal) {
  const { data } = await axios.get<{ users: User[] }>("/api/users", { signal });
  // Axios does not reject a body that is not valid JSON.
  if (!Array.isArray(data.users)) throw new Error("GET /api/users: unexpected response");
  return data.users;
}

export default function Users() {
  const { data: session } = authClient.useSession();
  const {
    data: users,
    isPending,
    isError,
    refetch,
  } = useQuery({
    // The user id keeps one account from seeing another's cached list.
    queryKey: ["users", session?.user.id],
    queryFn: ({ signal }) => fetchUsers(signal),
  });

  return (
    <section>
      <h1 className="text-4xl font-extrabold tracking-tight">Users</h1>
      <p className="mt-2 text-lg text-ink/70">Everyone with an account.</p>

      <div className="mt-8 flex justify-end">
        <CreateUserDialog />
      </div>

      <div className="mt-4">
        {isPending ? (
          <UsersSkeleton />
        ) : isError ? (
          // Checked before the data, so a failed refetch hides the cached list.
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-md border border-alert/30 bg-alert/5 px-4 py-3"
          >
            <p className="text-sm font-medium text-alert">Could not load users.</p>
            <Button type="button" variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : users.length === 0 ? (
          <p className="text-sm text-ink/70">No users yet.</p>
        ) : (
          <UsersTable users={users} />
        )}
      </div>
    </section>
  );
}
