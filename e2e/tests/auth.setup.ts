// Saves one signed-in session per role for specs that only need to be signed in.
// Signing in through the UI is tested in login.spec.ts.
import { test as setup } from "@playwright/test";
import { sharedUser, signInViaApi, storageStatePath } from "./support/auth";

for (const role of ["admin", "agent"] as const) {
  setup(`save ${role} session`, async ({ request, baseURL }) => {
    await signInViaApi(request, sharedUser(role), baseURL!);
    await request.storageState({ path: storageStatePath[role] });
  });
}
