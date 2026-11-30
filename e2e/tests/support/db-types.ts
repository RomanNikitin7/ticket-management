// Shared by db.ts (Node, in the tests) and db-cli.ts (Bun).
export const THROWAWAY_DOMAIN = "throwaway.example.com";

export type Role = "admin" | "agent";

export type DbUser = {
  name: string;
  email: string;
  role: Role;
  active: boolean;
  sessions: { token: string; expiresAt: string }[];
};

export type DbCommand =
  | { action: "createUser"; email: string; name: string; password: string; role: Role }
  | { action: "getUser"; email: string }
  | { action: "setActive"; email: string; active: boolean }
  | { action: "setSortKeys"; email: string; createdAt: string; id?: string }
  | { action: "setSessionExpiry"; email: string; expiresInSeconds: number };
