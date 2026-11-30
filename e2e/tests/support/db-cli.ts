// Test-only database helper. Run by Bun (see db.ts), because it reuses the
// server's Prisma client. Reads one JSON command from stdin, prints JSON.
//
// Safeguards: it works only on a database whose name ends in _test, and only
// on throwaway users, so it can never change the shared test users.
import { text } from "node:stream/consumers";
import { Role } from "../../../server/generated/client";
import { createUser } from "../../../server/prisma/create-user";
import { prisma } from "../../../server/src/db";
import { THROWAWAY_DOMAIN, type DbCommand } from "./db-types";

if (!new URL(process.env.DATABASE_URL ?? "").pathname.endsWith("_test")) {
  throw new Error("DATABASE_URL must name a database ending in _test.");
}
const [row] = await prisma.$queryRaw<{ name: string }[]>`
  SELECT current_database()::text AS name`;
if (!row?.name.endsWith("_test")) {
  throw new Error(`Refusing to use "${row?.name}": name must end in _test.`);
}

const command = JSON.parse(await text(process.stdin)) as DbCommand;
const email = command.email.toLowerCase();
if (!email.endsWith(`@${THROWAWAY_DOMAIN}`)) {
  throw new Error("The database helper only works on throwaway users.");
}

async function run() {
  switch (command.action) {
    case "createUser":
      return createUser({
        email,
        name: command.name,
        password: command.password,
        role: command.role === "admin" ? Role.admin : Role.agent,
      });
    case "getUser": {
      const user = await prisma.user.findUnique({
        where: { email },
        include: { sessions: true },
      });
      if (!user) return null;
      return {
        name: user.name,
        email: user.email,
        role: user.role,
        active: user.active,
        sessions: user.sessions.map((s) => ({
          token: s.token,
          expiresAt: s.expiresAt.toISOString(),
        })),
      };
    }
    case "setActive":
      await prisma.user.update({
        where: { email },
        data: { active: command.active },
      });
      return true;
    // Sets what the user list is ordered by. Sessions and accounts follow a
    // new id (ON UPDATE CASCADE).
    case "setSortKeys":
      await prisma.user.update({
        where: { email },
        data: { createdAt: new Date(command.createdAt), id: command.id },
      });
      return true;
    // Moves the expiry of all of this user's sessions.
    case "setSessionExpiry": {
      const { count } = await prisma.session.updateMany({
        where: { user: { email } },
        data: { expiresAt: new Date(Date.now() + command.expiresInSeconds * 1000) },
      });
      return count;
    }
  }
}

console.log(JSON.stringify(await run()));
await prisma.$disconnect();
