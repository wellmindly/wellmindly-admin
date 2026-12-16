import { test, expect, openTab } from "./fixtures";
import type { ApiMock } from "./fixtures";

/* ============================================================================
   Findings from the pilot rehearsal: names without an invented "Dr.", the
   session date (not the feedback date), Pending Review counting new
   applications, the phone shown once, and honest moderation badges.
   ========================================================================= */

test.use({ timezoneId: "UTC", viewport: { width: 1440, height: 900 } });

function mockShared(api: ApiMock) {
  api
    .json("GET", "/admin/shared/contact-status", { statuses: [] })
    .json("GET", "/admin/shared/contact-notes", { notes: [] })
    .json("GET", "/admin/shared/moderation-log", { entries: [] })
    .json("POST", "/admin/shared/import", { success: true, imported: {}, skipped: {} });
}

test("Dual feedback: no invented Dr. prefix, and Session Date is the session's date", async ({ page, api, signIn, pageErrors }) => {
  mockShared(api);
  const session = { startTime: "2026-12-14T10:00:00.000Z", student: { firstName: "Sam", lastName: "Student" } };
  const counselor = { user: { firstName: "Casey", lastName: "Counselor" } };
  api.json("GET", "/v1/admin/feedback", {
    success: true,
    data: {
      studentToCounselor: [{ id: "sf1", rating: 5, comments: "Helpful", createdAt: "2026-12-15T09:00:00.000Z", session, counselor }],
      counselorToStudent: [{ id: "cf1", rating: 4, summaryNote: "Engaged", createdAt: "2026-12-16T09:00:00.000Z", session, counselor }],
    },
  });
  await signIn();
  await page.goto("/");
  await openTab(page, "dual-feedback");

  const studentRow = page.locator("#student-to-counselor-table-body tr").first();
  await expect(studentRow).toContainText("Casey Counselor");
  await expect(studentRow).not.toContainText("Dr.");
  await expect(studentRow).toContainText("Dec 14, 2026");
  await expect(studentRow).not.toContainText("Dec 15, 2026");

  await page.locator("#btn-dual-view-counselor").click();
  const counselorRow = page.locator("#counselor-to-student-table-body tr").first();
  await expect(counselorRow).toContainText("Casey Counselor");
  await expect(counselorRow).not.toContainText("Dr.");
  await expect(counselorRow).toContainText("Dec 14, 2026");
  await expect(counselorRow).not.toContainText("Dec 16, 2026");
  expect(pageErrors).toEqual([]);
});

test("an invalid date is never echoed into the page", async ({ page, api, signIn }) => {
  mockShared(api);
  // No digits: Chrome parses "...=1" as a year and would print a date.
  const evil = `<img src=x onerror="window.__xss=true">`;
  api.json("GET", "/v1/admin/feedback", {
    success: true,
    data: {
      studentToCounselor: [{ id: "sf1", rating: 5, comments: "", createdAt: evil, session: { startTime: evil, student: { firstName: "Sam", lastName: "S" } }, counselor: { user: { firstName: "C", lastName: "C" } } }],
      counselorToStudent: [],
    },
  });
  await signIn();
  await page.goto("/");
  await openTab(page, "dual-feedback");
  const row = page.locator("#student-to-counselor-table-body tr").first();
  await expect(row).toContainText("Date unavailable");
  await expect(row.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__xss)).toBeUndefined();
});

test("Counselor Apps: Pending Review counts a new application, and the phone appears once", async ({ page, api, signIn, pageErrors }) => {
  mockShared(api);
  api
    // Profiles awaiting approval come from the server's total (status=UNDER_REVIEW), as on Overview.
    .on("GET", "/v1/admin/counselors", (route) => {
      const underReview = new URL(route.request().url()).searchParams.get("status") === "UNDER_REVIEW";
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [], meta: { total: underReview ? 2 : 0 } }) });
    })
    .json("GET", "/contacts/counselor", {
      requests: [{ id: "app-1", name: "Avery Applicant", email: "avery@example.test", phone: "+1 555 0100", credentials: "MSW", createdAt: "2026-12-10T10:00:00.000Z" }],
      total: 1,
    });
  await signIn();
  await page.goto("/");
  await openTab(page, "counselors");

  // 1 new application + 2 profiles awaiting approval (server total; the directory page is empty).
  await expect(page.locator("#kpi-counselor-apps-pending")).toHaveText("3");
  const row = page.locator("#counselor-contact-list tr", { hasText: "Avery Applicant" });
  await expect(row.getByText("+1 555 0100")).toHaveCount(1);
  await expect(row).not.toContainText("Phone pending");
  await expect(row).not.toContainText("N/A");
  expect(pageErrors).toEqual([]);
});

test.describe("moderation badges and totals", () => {
  const base = { room: { name: "Study Stress" }, createdAt: "2026-12-01T10:00:00.000Z" };
  const reportedNote = { ...base, id: "n-rep", content: "a note", nickname: "Reported", status: "APPROVED", isReported: true, isCrisis: false, moderationReason: null };
  const heldReply = { ...base, id: "r-held", content: "a reply", nickname: "Held", status: "PENDING", isCrisis: false, moderationReason: null, note: { content: "parent", room: base.room } };
  const crisisReply = { ...base, id: "r-crisis", content: "another reply", nickname: "CrisisReply", status: "FLAGGED", isCrisis: true, moderationReason: null, note: { content: "parent", room: base.room } };

  function mockQueue(api: ApiMock, body: unknown) {
    mockShared(api);
    api
      .json("GET", "/talk/rooms", [{ id: "room-1", name: "Study Stress", description: "" }])
      .json("GET", "/admin/talk/metrics", { totalCostUsd: 0, totalNotes: 3, totalReplies: 2, flaggedNotes: 1, flaggedReplies: 2, totalRooms: 1 })
      .json("GET", "/admin/talk/flagged", body);
  }

  test("a report without a recorded reason is not called a safety violation; held replies are not user reports; reply badges use isCrisis", async ({ page, api, signIn, pageErrors }) => {
    mockQueue(api, { flaggedNotes: [reportedNote], flaggedReplies: [heldReply, crisisReply], totals: { notes: 1, replies: 2 } });
    await signIn();
    await page.goto("/");
    await openTab(page, "moderation");

    const rows = page.locator("#flagged-content-list > tr");
    const note = rows.filter({ hasText: "Reported" }).first();
    await expect(note).toContainText("User Reported");
    await expect(note).toContainText("Reported by a student");
    await expect(note).not.toContainText("Violates safety boundaries");

    const held = rows.filter({ hasText: "Held" });
    await expect(held).toContainText("Pending review");
    await expect(held).not.toContainText("User Reported");

    const crisis = rows.filter({ hasText: "CrisisReply" });
    await expect(crisis).toContainText("Crisis flag");
    // One queue: the crisis reply first, then the reported note, then the held reply.
    await expect(rows.nth(0)).toContainText("CrisisReply");
    await expect(rows.nth(1)).toContainText("User Reported");
    await expect(rows.nth(2)).toContainText("Held");

    // "User Reported" filter: the reported note only, never a held reply.
    await page.locator("#filter-mod-reason").selectOption("USER");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Reported");

    // Every post is loaded: no "showing N of M".
    await expect(page.locator("#flagged-showing")).toBeHidden();
    expect(pageErrors).toEqual([]);
  });

  test("a crisis reply comes before every non-crisis note, however many there are", async ({ page, api, signIn }) => {
    const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    // Review repro: reported notes waiting longer than the crisis reply used to fill the top.
    const plain = Array.from({ length: 40 }, (_, i) => ({ ...reportedNote, id: `n-${i}`, nickname: `Plain${i}`, createdAt: ago(100 - i) }));
    mockQueue(api, { flaggedNotes: plain, flaggedReplies: [{ ...crisisReply, createdAt: ago(1) }], totals: { notes: 40, replies: 1 } });
    await signIn();
    await page.goto("/");
    await openTab(page, "moderation");
    const rows = page.locator("#flagged-content-list > tr");
    await expect(rows).toHaveCount(41);
    await expect(rows.nth(0)).toContainText("CrisisReply");
    await expect(rows.nth(0)).toContainText("Crisis flag");
    await expect(rows.nth(1)).toContainText("Plain0");
  });

  test('a capped list says "showing N of M"', async ({ page, api, signIn }) => {
    mockQueue(api, { flaggedNotes: [reportedNote], flaggedReplies: [heldReply], totals: { notes: 700, replies: 20 } });
    await signIn();
    await page.goto("/");
    await openTab(page, "moderation");
    await expect(page.locator("#flagged-showing")).toBeVisible();
    await expect(page.locator("#flagged-showing")).toContainText("Showing the first 2 of 720 posts");
  });
});
