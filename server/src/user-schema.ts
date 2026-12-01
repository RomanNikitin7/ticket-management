import { z } from "zod";

// Body of POST /api/users. client/src/components/CreateUserDialog.tsx has the
// same rules. Unknown keys such as `role` are dropped.
export const newUserSchema = z.object({
  name: z.string().trim().min(3),
  email: z.string().trim().pipe(z.email()),
  // 128 is Better Auth's default maximum. Passwords are not trimmed.
  password: z.string().min(8).max(128),
});
