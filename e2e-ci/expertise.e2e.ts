import { test, expect, openTab } from "./fixtures";
import type { ApiMock } from "./fixtures";
import { readFileSync } from "node:fs";

/* ============================================================================
   Counselor areas of expertise (C-24): shown as chips from `expertise`
   ([{key,label}], the fixed list) in the API's order, falling back to
   `specializations` on an older backend. Every label is escaped.
   ========================================================================= */

const XSS = `<img src=x onerror="window.__xss=1">`;
const soon = new Date(Date.now() + 3 * 3600_000).toISOString();

const REVIEW = {
  id: "c-review",
  status: "UNDER_REVIEW",
  credentials: "MA Counseling",
  bio: "Bio",
  createdAt: soon,
  user: { firstName: "Rae", lastName: "Review", email: "rae@example.test", timezone: "UTC" },
  // Older free text in the old field; `expertise` wins and its order is kept.
  specializations: ["Depression", "Something private"],
  expertise: [
    { key: "low_mood", label: "Low mood & depression" },
    { key: "sleep", label: "Sleep" },
    { key: "anxiety", label: "Anxiety" },
  ],
};

const OLDER = {
  id: "c-older",
  status: "ACTIVE",
  credentials: "MSW",
  createdAt: soon,
  user: { firstName: "Olly", lastName: "Older", email: "olly@example.test", timezone: "UTC" },
  // An older backend: no `expertise`, so `specializations` is shown, escaped.
  specializations: ["Grief & loss", XSS],
};

function mockShared(api: ApiMock) {
  api
    .json("GET", "/admin/shared/contact-status", { statuses: [] })
    .json("POST", "/admin/shared/import", { success: true, imported: {}, skipped: {} });
}

test("Counselor Apps: a profile awaiting approval shows its areas as chips, also in the approve dialog", async ({ page, api, signIn, pageErrors }) => {
  mockShared(api);
  api
    .json("GET", "/v1/admin/counselors", { data: [REVIEW, OLDER], meta: { total: 2 } })
    .json("GET", "/contacts/counselor", { requests: [], total: 0 });
  await signIn();
  await page.goto("/");
  await openTab(page, "counselors");

  const row = page.locator("#under-review-body tr", { hasText: "Rae Review" });
  await expect(row.locator(".expertise-chip")).toHaveText(["Low mood & depression", "Sleep", "Anxiety"]);
  await expect(row).not.toContainText("Something private");

  await row.getByRole("button", { name: /Review details and approve/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Areas of expertise", { exact: true })).toBeVisible();
  await expect(dialog.locator(".expertise-chip")).toHaveText(["Low mood & depression", "Sleep", "Anxiety"]);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(api.count("PUT", "/v1/admin/counselors/c-review/status")).toBe(0);
  expect(pageErrors).toEqual([]);
});

test("Master Calendar: capacity cards show areas as chips, escaped, with the older field as fallback", async ({ page, api, signIn, pageErrors }) => {
  mockShared(api);
  api
    .json("GET", "/v1/admin/counselors", { data: [{ ...REVIEW, id: "c-active", status: "ACTIVE" }, OLDER], meta: { total: 2 } })
    .json("GET", "/v1/admin/calendar", { data: [] })
    .json("GET", "/v1/admin/analytics", { data: {} });
  await signIn();
  await page.goto("/");
  await openTab(page, "master-calendar");

  const grid = page.locator("#counselor-slots-grid");
  const active = grid.locator(":scope > div", { hasText: "Rae Review" });
  await expect(active.locator(".expertise-chip")).toHaveText(["Low mood & depression", "Sleep", "Anxiety"]);
  const older = grid.locator(":scope > div", { hasText: "Olly Older" });
  await expect(older.locator(".expertise-chip")).toHaveText(["Grief & loss", XSS]);
  await expect(grid.locator("img[src='x']")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  expect(pageErrors).toEqual([]);
});

test("Counselor roster CSV lists the area labels in order", async ({ page, api, signIn }) => {
  mockShared(api);
  api.json("GET", "/v1/admin/counselors", { data: [REVIEW, OLDER], meta: { total: 2 } });
  await signIn();
  await page.goto("/");
  await openTab(page, "counselor-mgmt");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#tab-counselor-mgmt").getByRole("button", { name: /export/i }).first().click(),
  ]);
  const csv = readFileSync((await download.path())!, "utf8");
  expect(csv).toContain('"Areas of Expertise"');
  expect(csv).toContain('"Low mood & depression; Sleep; Anxiety"');
  expect(csv).not.toContain("Something private");
  expect(csv).toContain(`"Grief & loss; ${XSS.replace(/"/g, '""')}"`);
});
