import { test, expect } from "./fixtures";

/* ============================================================================
   Admins are on desktop, but nothing may break on a phone: filters stay inside
   their card, and every search box and filter has an accessible name.
   ========================================================================= */

// Mock every /admin/shared call the page makes, so a 404 never switches it to the browser-only fallback.
test.beforeEach(({ api }) => {
  api
    .json("GET", "/admin/shared/contact-status", { statuses: [] })
    .json("GET", "/admin/shared/moderation-log", { entries: [], nextBefore: null })
    .json("POST", "/admin/shared/import", { success: true, imported: {}, skipped: {} });
});

test("at 375 px the Student Registry filters stay inside their card", async ({ page, api, signIn }) => {
  // A long university name widens the university select (its options come from the rows).
  api.json("GET", "/admin/students", {
    students: [{ id: "st-1", firstName: "Riley", lastName: "Example", email: "riley@example.test", createdAt: "2026-11-01T00:00:00.000Z", dailyCheckins: [], quizResults: [], university: { name: "Northfield College of Engineering and Applied Sciences" } }],
    total: 1,
  });
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn();
  await page.goto("/");
  // The sidebar is behind the menu button at this width.
  await page.evaluate(() => (window as unknown as { switchTab: (t: string) => void }).switchTab("students"));
  await expect(page.locator("#tab-students")).toBeVisible();

  const bar = (await page.locator("#tab-students .filter-bar").first().boundingBox())!;
  for (const id of ["#search-student", "#filter-student-university", "#filter-student-risk"]) {
    const box = (await page.locator(id).boundingBox())!;
    expect(box.x + box.width, id).toBeLessThanOrEqual(bar.x + bar.width + 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("every search box and filter select has an accessible name", async ({ page, api, signIn }) => {
  await signIn();
  await page.goto("/");
  const unnamed = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('input[id^="search-"], select[id^="filter-"], #input-test-access-email'))
      .filter((el) => !el.getAttribute("aria-label") && !(el as HTMLInputElement).labels?.length)
      .map((el) => el.id),
  );
  expect(unnamed).toEqual([]);
  expect(await page.content()).not.toContain("gmail.com");
  expect(api.calls.filter((c) => c.includes("/admin/shared/")).every((c) => /contact-status|moderation-log|import/.test(c))).toBe(true);
});
