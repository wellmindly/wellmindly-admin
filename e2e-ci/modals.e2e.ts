import { test, expect, openTab } from "./fixtures";

/* ============================================================================
   Static modals (index.html): each is a labelled dialog, focus moves in on
   open, Tab stays inside, Escape closes it and focus returns to the opener.
   ========================================================================= */

// Mock every /admin/shared call the page makes, so a 404 never switches it to the browser-only fallback.
test.beforeEach(({ api }) => {
  api
    .json("GET", "/admin/shared/contact-status", { statuses: [] })
    .json("GET", "/admin/shared/moderation-log", { entries: [], nextBefore: null })
    .json("POST", "/admin/shared/import", { success: true, imported: {}, skipped: {} });
});

const STUDENT = { id: "st-1", firstName: "Riley", lastName: "Example", email: "riley@example.test", createdAt: "2026-11-01T00:00:00.000Z", dailyCheckins: [], quizResults: [] };

test("student profile: focus in, Tab trapped, Escape closes and returns focus", async ({ page, api, signIn, pageErrors }) => {
  api.json("GET", "/admin/students", { students: [STUDENT], total: 1 });
  api.json("GET", "/admin/students/st-1", { student: STUDENT });
  await signIn();
  await page.goto("/");
  await openTab(page, "students");

  const opener = page.getByRole("button", { name: "View Profile" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: /Riley Example/ });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);

  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Shift+Tab");
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  expect(pageErrors).toEqual([]);
  await expect(page.locator(".local-only-banner")).toHaveCount(0);
});

test("access control: Escape cancels the remove-rule modal without deleting", async ({ page, api, signIn }) => {
  api.json("GET", "/admin/access-control", {
    domains: [{ id: "d1", domain: "example.edu", name: "Example University", createdAt: "2026-11-01T00:00:00.000Z" }],
    bypassEmails: [],
  });
  await signIn();
  await page.goto("/");
  await openTab(page, "access-control");

  const remove = page.getByRole("button", { name: "Remove allowed domain" });
  await remove.click();
  const dialog = page.getByRole("dialog", { name: /Remove/ });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(remove).toBeFocused();
  expect(api.calls.filter((c) => c.startsWith("DELETE"))).toEqual([]);
});
