import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// The same rules as server/src/user-schema.ts, which enforces them.
const newUserSchema = z.object({
  name: z.string().trim().min(3, "Name must be at least 3 characters."),
  email: z.string().trim().pipe(z.email("Enter a valid email address.")),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password must be at most 128 characters."),
});

type NewUser = z.infer<typeof newUserSchema>;

const fields = [
  { name: "name", label: "Name", type: "text", autoComplete: "off" },
  { name: "email", label: "Email", type: "email", autoComplete: "off" },
  // Keeps password managers from filling in the admin's own password.
  { name: "password", label: "Password", type: "password", autoComplete: "new-password" },
] as const;

function errorMessage(error: Error) {
  return axios.isAxiosError(error) && error.response?.status === 409
    ? "A user with this email already exists."
    : "Could not create the user. Try again in a moment.";
}

// Mounted only while the dialog is open, so it starts empty every time.
function CreateUserForm({ onCreated }: { onCreated: () => void }) {
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<NewUser>({
    resolver: zodResolver(newUserSchema),
    defaultValues: { name: "", email: "", password: "" },
  });
  const { mutate, isPending, error } = useMutation({
    mutationFn: (user: NewUser) => axios.post("/api/users", user),
    // Runs even if the dialog was closed while saving.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["users"] });
    },
  });

  return (
    <form
      // The callback passed to mutate is skipped once the form is gone, so a
      // late response cannot close a dialog that was opened again.
      onSubmit={handleSubmit((user) => mutate(user, { onSuccess: onCreated }))}
      noValidate
      className="space-y-4"
    >
      {fields.map(({ name, label, type, autoComplete }) => (
        <div key={name} className="space-y-2">
          <Label htmlFor={`new-user-${name}`} className="font-semibold">
            {label}
          </Label>
          <Input
            id={`new-user-${name}`}
            type={type}
            autoComplete={autoComplete}
            aria-invalid={!!errors[name]}
            aria-describedby={errors[name] ? `new-user-${name}-error` : undefined}
            className="h-10 border-ink/25 bg-white"
            {...register(name)}
          />
          {errors[name] && (
            <p id={`new-user-${name}-error`} role="alert" className="font-medium text-alert">
              {errors[name].message}
            </p>
          )}
        </div>
      ))}
      {error && (
        <p
          role="alert"
          className="rounded-md border border-alert/30 bg-alert/5 px-3 py-2.5 font-medium text-alert"
        >
          {errorMessage(error)}
        </p>
      )}
      <Button
        type="submit"
        disabled={isPending}
        className="h-10 w-full bg-ink font-semibold text-paper hover:bg-ink/90"
      >
        {isPending ? "Creating user" : "Create user"}
      </Button>
    </form>
  );
}

export default function CreateUserDialog() {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button className="h-10 bg-ink px-4 font-semibold text-paper hover:bg-ink/90" />}>
        New user
      </DialogTrigger>
      <DialogContent className="bg-paper p-6 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-xl font-extrabold tracking-tight">New user</DialogTitle>
          <DialogDescription>The account is created with the Agent role.</DialogDescription>
        </DialogHeader>
        <CreateUserForm onCreated={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
