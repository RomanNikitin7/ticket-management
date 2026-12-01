import type { RequestHandler } from "express";
import { Role } from "../../generated/client";

// Must run after requireAuth, which sets req.user.
export const requireAdmin: RequestHandler = (req, res, next) => {
  if (req.user?.role !== Role.admin) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  next();
};
