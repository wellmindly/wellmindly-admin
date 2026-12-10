import { test, expect } from "./fixtures";
import type { ApiMock } from "./fixtures";

/* ============================================================================
   Overview "Today" strip: counts what is waiting, from existing endpoints only.
   A failed request must read as "couldn't load", never as zero.
   ========================================================================= */

const soon = new Date(Date.now() + 3 * 3600_000).toISOString();

function mockToday(api: ApiMock) {
  api
    .json("GET", "/admin/metrics", { totalSubmissions: 5 })
    .json("GET", "/admin/talk/metrics", { totalCostUsd: 0, totalNotes: 3, totalReplies: 2, flaggedNotes: 2, flaggedReplies: 1, totalRooms: 1 })
    .json("GET", "/admin/students", { students: [], total: 4 })
    .json("GET", "/v1/admin/counselors", { data: [], meta: { total: 1 } })
    .json("GET", "/contacts/counselor", { requests: [{ id: "k1", name: "Applicant One", createdAt: soon }], total: 1 })
    .json("GET", "/contacts/university", { requests: [{ id: "u1", institutionName: "<b>Sample College</b>", createdAt: soon }], total: 1 })
    .json("GET", "/contacts/general", { contacts: [{ id: "g1", name: "Visitor", email: "v@example.test", createdAt: soon }], total: 1 })
    .json("GET", "/v1/admin/calendar", {
      data: [
        { id: "s1", status: "CONFIRMED", startTime: soon, endTime: soon },
        { id: "s2", status: "CANCELLED_BY_STUDENT", startTime: soon, endTime: soon },
        { id: "s3", status: "EXPIRED", startTime: soon, endTime: soon },
      ],
    });
}

test("Today strip counts what is waiting and links to the right tab", async ({ page, api, signIn, pageErrors }) => {
  mockToday(api);
  await signIn();
  await page.goto("/");

  const tile = (label: string) => page.locator("#today-grid .today-tile", { hasText: label });
  await expect(tile("Flagged TalkMindly posts").locator(".today-count")).toHaveText("3");
  await expect(tile("Flagged TalkMindly posts")).toContainText("2 notes, 1 reply");
  await expect(tile("Counselor applications").locator(".today-count")).toHaveText("2")  // 1 new application + 1 profile under review;
  await expect(tile("Sessions today").locator(".today-count")).toHaveText("1");
  await expect(tile("Partnership requests")).toContainText("<b>Sample College</b>");
  await expect(page.locator("#today-grid b")).toHaveCount(0);
  await expect(tile("Contact messages").locator(".today-count")).toHaveText("1");
  await expect(page.locator("#today-summary")).toContainText("need you");

  await tile("Flagged TalkMindly posts").click();
  await expect(page.locator("#tab-moderation")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("Today strip says 'couldn't load' instead of showing zero when a request fails", async ({ page, api, signIn }) => {
  mockToday(api);
  api.json("GET", "/v1/admin/calendar", { error: "boom" }, 500);
  api.down("GET", "/admin/talk/metrics");
  await signIn();
  await page.goto("/");

  const sessions = page.locator("#today-grid .today-tile", { hasText: "Sessions today" });
  await expect(sessions).toContainText("Couldn't load");
  await expect(sessions.locator(".today-count")).toHaveText("—");
  await expect(page.locator("#today-grid .today-tile", { hasText: "Flagged TalkMindly posts" })).toContainText("Couldn't load");
});

test("Today strip shows an all-clear state", async ({ page, api, signIn }) => {
  mockToday(api);
  api
    .json("GET", "/admin/talk/metrics", { totalCostUsd: 0, totalNotes: 0, totalReplies: 0, flaggedNotes: 0, flaggedReplies: 0, totalRooms: 1 })
    .json("GET", "/v1/admin/counselors", { data: [], meta: { total: 0 } })
    .json("GET", "/contacts/counselor", { requests: [], total: 0 })
    .json("GET", "/contacts/university", { requests: [], total: 0 })
    .json("GET", "/contacts/general", { contacts: [], total: 0 })
    .json("GET", "/v1/admin/calendar", { data: [] });
  await signIn();
  await page.goto("/");
  await expect(page.locator("#today-summary")).toHaveText("Nothing is waiting on you.");
  await expect(page.locator("#today-grid .today-tile.is-clear")).toHaveCount(5);
});
