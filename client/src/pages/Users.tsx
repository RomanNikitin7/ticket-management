import { useQuery } from "@tanstack/react-query";
import axios from "axios";
import { authClient } from "@/lib/auth-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// Shape returned by GET /api/users.
type User = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "agent";
  active: boolean;
  createdAt: string;
};

const roleLabels: Record<User["role"], string> = {
  admin: "Admin",
  agent: "Agent",
};

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

async function fetchUsers(signal: AbortSignal) {
  const { data } = await axios.get<{ users: User[] }>("/api/users", { signal });
  // Axios does not reject a body that is not valid JSON.
  if (!Array.isArray(data.users)) throw new Error("GET /api/users: unexpected response");
  return data.users;
}

function UsersTableHeader() {
  return (
    <TableHeader>
      <TableRow>
        <TableHead className="px-4">Name</TableHead>
        <TableHead className="px-4">Email</TableHead>
        <TableHead className="px-4">Role</TableHead>
        <TableHead className="px-4">Status</TableHead>
        <TableHead className="px-4">Created</TableHead>
      </TableRow>
    </TableHeader>
  );
}

// Placeholder widths, one per column. The badge columns are pill-shaped.
const skeletonCells = ["w-28", "w-44", "w-14 rounded-full", "w-14 rounded-full", "w-24"];

function UsersSkeleton() {
  return (
    <div role="status">
      {/* Screen readers get this text instead of the placeholder table. */}
      <span className="sr-only">Loading users...</span>
      <div aria-hidden="true" className="overflow-hidden rounded-xl bg-paper ring-1 ring-ink/10">
        <Table>
          <UsersTableHeader />
          <TableBody>
            {Array.from({ length: 5 }, (_, row) => (
              <TableRow key={row}>
                {skeletonCells.map((width, column) => (
                  <TableCell key={column} className="px-4 py-3">
                    {/* The default bg-muted is barely visible on paper. */}
                    <Skeleton className={`h-5 bg-ink/10 ${width}`} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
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

      <div className="mt-8">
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
            <div className="overflow-hidden rounded-xl bg-paper ring-1 ring-ink/10">
              <Table aria-label="Users">
                <UsersTableHeader />
                <TableBody>
                  {users.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell className="px-4 py-3 font-semibold">{user.name}</TableCell>
                      <TableCell className="px-4 py-3">{user.email}</TableCell>
                      <TableCell className="px-4 py-3">
                        <Badge
                          variant="outline"
                          className={user.role === "admin" ? "border-transparent bg-highlight text-ink" : ""}
                        >
                          {roleLabels[user.role]}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-4 py-3">
                        <Badge variant={user.active ? "secondary" : "destructive"}>
                          {user.active ? "Active" : "Inactive"}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-4 py-3 text-ink/70">
                        {dateFormat.format(new Date(user.createdAt))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
        )}
      </div>
    </section>
  );
}
