// The dashboard's "API status:" line, which reports GET /api/health.
import { expect, test, type Page, type Route } from "@playwright/test";
import { holdRequests, storageStatePath } from "./support/auth";

const HEALTH_PATH = "/api/health";

test.use({ storageState: storageStatePath.agent });

const apiStatus = (page: Page, status: string) =>
  page.getByRole("main").getByText(`API status: ${status}`, { exact: true });

test("shows checking while the request is in flight, then ok", async ({ page }) => {
  const release = await holdRequests(page, HEALTH_PATH);

  await page.goto("/");

  await expect(apiStatus(page, "checking")).toBeVisible();

  const answered = page.waitForResponse(`**${HEALTH_PATH}`);
  release();
  // Not mocked: the real API and test database.
  expect((await answered).status()).toBe(200);
  await expect(apiStatus(page, "ok")).toBeVisible();
});

// The real API cannot be put into these states, so the responses are mocked.
const failures: { when: string; status: string; respond: (route: Route) => Promise<void> }[] = [
  {
    when: "the API reports an unreachable database with a 503",
    status: "error",
    respond: (route) =>
      route.fulfill({ status: 503, json: { status: "error", db: "unreachable" } }),
  },
  {
    when: "a 502 has a body that is not JSON",
    status: "unreachable",
    respond: (route) =>
      route.fulfill({ status: 502, contentType: "text/html", body: "<h1>Bad Gateway</h1>" }),
  },
  {
    when: "the request fails on the network",
    status: "unreachable",
    respond: (route) => route.abort("connectionrefused"),
  },
];

for (const { when, status, respond } of failures) {
  test(`shows ${status} when ${when}`, async ({ page }) => {
    await page.route(`**${HEALTH_PATH}`, respond);

    await page.goto("/");

    await expect(apiStatus(page, status)).toBeVisible();
  });
}
