// Routes under /api/users, mounted in index.ts.
import { Router } from "express";
import { Role } from "../../generated/client";
import { createUser } from "../../prisma/create-user";
import { prisma } from "../db";
import { requireAdmin } from "../middleware/require-admin";
import { requireAuth } from "../middleware/require-auth";
import { newUserSchema } from "../user-schema";

export const usersRouter = Router();

// Admin only. Select fields explicitly so credentials and sessions never leak.
usersRouter.get("/", requireAuth, requireAdmin, async (_req, res) => {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      active: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  res.json({ users });
});

// Admin only. New accounts are always active agents.
usersRouter.post("/", requireAuth, requireAdmin, async (req, res) => {
  const body = newUserSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }

  let created: boolean;
  try {
    created = await createUser({ ...body.data, role: Role.agent });
  } catch (err) {
    // Another request took the email after createUser checked it.
    if ((err as { code?: unknown }).code !== "P2002") throw err;
    created = false;
  }
  if (!created) {
    res.status(409).json({ error: "A user with this email already exists" });
    return;
  }
  res.status(201).end();
});
