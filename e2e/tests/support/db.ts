// Test-side wrapper around db-cli.ts, for data the app cannot create yet.
import { execSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { THROWAWAY_DOMAIN, type DbCommand, type DbUser, type Role } from "./db-types";

const serverDir = path.resolve(import.meta.dirname, "../../../server");
const cli = path.resolve(import.meta.dirname, "db-cli.ts");

function run<T>(command: DbCommand): T {
  // The command goes through stdin, so no value is ever part of the shell line.
  // --no-env-file keeps the development server/.env out of the process.
  const output = execSync(`bun --no-env-file "${cli}"`, {
    cwd: serverDir,
    env: process.env,
    input: JSON.stringify(command),
    encoding: "utf8",
    // Keeps library warnings out of the report; errors are still thrown.
    stdio: "pipe",
  });
  return JSON.parse(output.trim().split("\n").at(-1)!) as T;
}

export function throwawayEmail() {
  return `tmp-${randomUUID()}@${THROWAWAY_DOMAIN}`;
}

export function createThrowawayUser(role: Role = "agent") {
  const user = {
    email: throwawayEmail(),
    name: "Throwaway User",
    password: randomBytes(18).toString("base64url"),
    role,
  };
  const created = run<boolean>({ action: "createUser", ...user });
  if (!created) throw new Error("The throwaway user already exists.");
  return user;
}

export const getDbUser = (email: string) =>
  run<DbUser | null>({ action: "getUser", email });

export const setActive = (email: string, active: boolean) =>
  run<boolean>({ action: "setActive", email, active });

/** Sets a user's createdAt and, optionally, id: what the user list sorts by. */
export const setSortKeys = (email: string, createdAt: string, id?: string) =>
  run<boolean>({ action: "setSortKeys", email, createdAt, id });

/** Returns the number of sessions changed. */
export const setSessionExpiry = (email: string, expiresInSeconds: number) =>
  run<number>({ action: "setSessionExpiry", email, expiresInSeconds });
