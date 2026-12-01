import { Badge } from "@/components/ui/badge";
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
export type User = {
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

export function UsersSkeleton() {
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

export default function UsersTable({ users }: { users: User[] }) {
  return (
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
  );
}
