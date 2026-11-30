import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

type State =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; users: User[] };

const roleLabels: Record<User["role"], string> = {
  admin: "Admin",
  agent: "Agent",
};

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export default function Users() {
  const [state, setState] = useState<State>({ status: "loading" });
  // Changing this runs the request again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });

    async function load() {
      try {
        const response = await fetch("/api/users", { signal: controller.signal });
        if (!response.ok) throw new Error(`GET /api/users: ${response.status}`);
        const { users }: { users: User[] } = await response.json();
        setState({ status: "ready", users });
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error(error);
        setState({ status: "error" });
      }
    }
    load();

    return () => controller.abort();
  }, [attempt]);

  return (
    <section>
      <h1 className="text-4xl font-extrabold tracking-tight">Users</h1>
      <p className="mt-2 text-lg text-ink/70">Everyone with an account.</p>

      <div className="mt-8">
        {state.status === "loading" && (
          <p role="status" className="text-sm text-ink/70">
            Loading users...
          </p>
        )}

        {state.status === "error" && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-md border border-alert/30 bg-alert/5 px-4 py-3"
          >
            <p className="text-sm font-medium text-alert">Could not load users.</p>
            <Button type="button" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        )}

        {state.status === "ready" &&
          (state.users.length === 0 ? (
            <p className="text-sm text-ink/70">No users yet.</p>
          ) : (
            <div className="overflow-hidden rounded-xl bg-paper ring-1 ring-ink/10">
              <Table aria-label="Users">
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-4">Name</TableHead>
                    <TableHead className="px-4">Email</TableHead>
                    <TableHead className="px-4">Role</TableHead>
                    <TableHead className="px-4">Status</TableHead>
                    <TableHead className="px-4">Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {state.users.map((user) => (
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
          ))}
      </div>
    </section>
  );
}
