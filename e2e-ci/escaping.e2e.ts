import { test, expect, openTab } from "./fixtures";
import type { ApiMock } from "./fixtures";

/* ============================================================================
   Server ids passed to inline onclick handlers are JS string arguments, so
   they go through jsArg() (JSON.stringify, then escapeHtml). escapeHtml alone
   is not enough there: the browser decodes &#039; back to ' before the
   handler runs, and a quote in an id would end the string.
   ========================================================================= */

const EVIL_ID = "u-1');window.__xss=1;('";

function mockUniversity(api: ApiMock) {
  api
    .json("GET", "/admin/shared/contact-status", { statuses: [] })
    .json("POST", "/admin/shared/import", { success: true, imported: {}, skipped: {} })
    .json("GET", "/contacts/university", {
      requests: [{ id: EVIL_ID, universityName: "Northfield College", name: "Dana", role: "Dean", email: "dana@example.test", phone: "1", message: "Hi", createdAt: "2026-12-01T00:00:00.000Z" }],
      total: 1,
    });
}

test("a quote in a server id cannot break out of an onclick argument", async ({ page, api, signIn, pageErrors }) => {
  mockUniversity(api);
  await signIn();
  await page.goto("/");
  await openTab(page, "university");

  const row = page.locator("#university-contact-list tr", { hasText: "Northfield College" });
  await row.getByTitle("Delete Request").click();
  // The handler got the whole id as one string and asked to confirm the delete.
  const dialog = page.getByRole("dialog", { name: "Delete record?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(api.count("DELETE", `/contacts/university/${EVIL_ID}`)).toBe(0);
  expect(api.count("DELETE", `/contacts/university/${encodeURIComponent(EVIL_ID)}`)).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  expect(pageErrors).toEqual([]);
});
