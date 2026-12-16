import { test, expect, openTab } from "./fixtures";
import type { ApiMock } from "./fixtures";
import type { Page } from "@playwright/test";

/* ============================================================================
   TalkMindly flagged queue: the place a distress post is acted on. Actions
   must be reachable, a failed load must never look like an empty queue, and
   student-written text must never run as HTML.
   ========================================================================= */

const XSS = "<img src=x onerror=alert(1)>";

const NOTE = {
  id: "note-1",
  content: "I can't cope with exams any more",
  nickname: "QuietOwl",
  room: { name: "Study Stress" },
  createdAt: "2026-12-01T10:00:00.000Z",
  isCrisis: true,
  moderationReason: "Crisis language detected",
};
const REPLY = {
  id: "reply-1",
  content: "Hang in there",
  nickname: "KindFox",
  status: "PENDING",
  note: { content: "parent post", room: { name: "Study Stress" } },
  createdAt: "2026-12-01T11:00:00.000Z",
  moderationReason: "Reported by a peer",
};
const METRICS = { totalCostUsd: 0.5, totalNotes: 10, totalReplies: 5, flaggedNotes: 1, flaggedReplies: 1, totalRooms: 1 };

function mockQueue(api: ApiMock, flagged: unknown = { flaggedNotes: [NOTE], flaggedReplies: [REPLY] }) {
  api
    .json("GET", "/talk/rooms", [{ id: "room-1", name: "Study Stress", description: "Exam worries" }])
    .json("GET", "/admin/talk/metrics", METRICS)
    .json("GET", "/admin/talk/flagged", flagged);
}

/** Crisis-flagged approvals ask for an outreach note first; fill it in and confirm. */
async function confirmOutreachNote(page: Page, text = "Counselor team emailed the student today.") {
  await page.locator(".app-dialog-input textarea, .app-dialog-input input").first().fill(text);
  await page.getByRole("button", { name: "Approve with note" }).click();
}

async function openModeration(page: Page) {
  await page.goto("/");
  await openTab(page, "moderation");
}

for (const vp of [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]) {
  test.describe(`flagged queue at ${vp.width}`, () => {
    test.use({ viewport: vp });

    test("rows render and every action is visible, unclipped and clickable", async ({ page, api, signIn, pageErrors }) => {
      mockQueue(api);
      await signIn();
      await openModeration(page);

      const rows = page.locator("#flagged-content-list > tr");
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText("QuietOwl");
      await expect(rows.nth(1)).toContainText("KindFox");

      const container = page.locator("#tab-moderation .table-container").first();
      const cBox = (await container.boundingBox())!;
      const actions = ["Approve", "Reject", "Escalate: Counselor", "Escalate: Crisis", "Escalation history"];
      for (let i = 0; i < 2; i++) {
        for (const name of actions) {
          const btn = rows.nth(i).getByRole("button", { name });
          await expect(btn, `${name} in row ${i}`).toBeVisible();
          await expect(btn).toBeEnabled();
          const b = (await btn.boundingBox())!;
          // Inside both the queue card and the viewport: nothing cut off at the right edge.
          expect(b.x, `${name} left edge`).toBeGreaterThanOrEqual(cBox.x - 1);
          expect(b.x + b.width, `${name} right edge vs queue`).toBeLessThanOrEqual(cBox.x + cBox.width + 1);
          expect(b.x + b.width, `${name} right edge vs viewport`).toBeLessThanOrEqual(vp.width);
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

      // Clickable for real (Playwright refuses a click another element would catch).
      api.json("POST", "/admin/talk/flagged/note/note-1/resolve", { success: true });
      await rows.nth(0).getByRole("button", { name: "Approve" }).click();
      await confirmOutreachNote(page);
      await expect.poll(() => api.count("POST", "/admin/talk/flagged/note/note-1/resolve")).toBe(1);
      expect(api.lastBody("POST", "/admin/talk/flagged/note/note-1/resolve")).toEqual({ action: "APPROVE", outreachNote: "Counselor team emailed the student today." });

      api.json("POST", "/admin/talk/flagged/reply/reply-1/resolve", { success: true });
      await rows.filter({ hasText: "KindFox" }).getByRole("button", { name: "Reject" }).click();
      await expect.poll(() => api.count("POST", "/admin/talk/flagged/reply/reply-1/resolve")).toBe(1);
      expect(api.lastBody("POST", "/admin/talk/flagged/reply/reply-1/resolve")).toEqual({ action: "REJECT" });
      expect(pageErrors).toEqual([]);
    });
  });
}

test.describe("triage order", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("crisis first, then longest waiting; resolving a row removes it at once and ignores a double click", async ({ page, api, signIn, pageErrors }) => {
    const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    mockQueue(api, {
      flaggedNotes: [
        { ...NOTE, id: "n-new", nickname: "NewestReport", isCrisis: false, moderationReason: "Reported", createdAt: ago(1) },
        { ...NOTE, id: "n-old", nickname: "OldestReport", isCrisis: false, moderationReason: "Reported", createdAt: ago(30) },
        { ...NOTE, id: "n-crisis", nickname: "CrisisPost", isCrisis: true, createdAt: ago(2) },
      ],
      flaggedReplies: [],
    });
    await signIn();
    await openModeration(page);

    const rows = page.locator("#flagged-content-list > tr");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("CrisisPost");
    await expect(rows.nth(1)).toContainText("OldestReport");
    await expect(rows.nth(1)).toContainText("waiting 30h");
    await expect(rows.nth(2)).toContainText("NewestReport");

    // The server never answers the refetch the same way twice here; the row must still vanish immediately.
    api.on("POST", "/admin/talk/flagged/note/n-crisis/resolve", async (route) => {
      await new Promise((r) => setTimeout(r, 300));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true }) });
    });
    api.json("GET", "/admin/talk/flagged", { flaggedNotes: [], flaggedReplies: [] });
    const approve = rows.nth(0).getByRole("button", { name: "Approve" });
    await approve.dblclick();
    await confirmOutreachNote(page);
    await expect(page.locator("#flagged-content-list")).not.toContainText("CrisisPost");
    expect(api.count("POST", "/admin/talk/flagged/note/n-crisis/resolve")).toBe(1);
    expect(pageErrors).toEqual([]);
  });
});

test.describe("triage order, recall first", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("an AI-style reason without the word crisis, and isCrisis:true, outrank older ordinary reports; bad dates do not break the sort", async ({ page, api, signIn, pageErrors }) => {
    const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    mockQueue(api, {
      flaggedNotes: [
        { ...NOTE, id: "a", nickname: "OldReport", status: "APPROVED", isCrisis: false, isReported: true, moderationReason: "Reported by a peer", createdAt: ago(40) },
        { ...NOTE, id: "b", nickname: "AiRisk", isCrisis: undefined, isReported: false, moderationReason: "Student may be at risk of self-harm", createdAt: ago(2) },
        { ...NOTE, id: "c", nickname: "FlagTrue", isCrisis: true, moderationReason: "Flagged", createdAt: ago(1) },
        { ...NOTE, id: "d", nickname: "BadDate", status: "APPROVED", isCrisis: false, isReported: true, moderationReason: "Reported", createdAt: "not-a-date" },
        { ...NOTE, id: "e", nickname: "AiOther", status: "FLAGGED", isCrisis: false, isReported: false, moderationReason: "Flagged by the automatic check", createdAt: ago(3) },
      ],
      flaggedReplies: [],
    });
    await signIn();
    await openModeration(page);
    const rows = page.locator("#flagged-content-list > tr");
    await expect(rows).toHaveCount(5);
    // Crisis-like first (longest waiting first), then AI-flagged, then user reports; invalid date last in its group.
    await expect(rows.nth(0)).toContainText("AiRisk");
    await expect(rows.nth(1)).toContainText("FlagTrue");
    await expect(rows.nth(2)).toContainText("AiOther");
    await expect(rows.nth(3)).toContainText("OldReport");
    await expect(rows.nth(4)).toContainText("BadDate");
    expect(pageErrors).toEqual([]);
  });
});

test.describe("approving a crisis-flagged post", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  const path = "/admin/talk/flagged/note/note-1/resolve";
  const NOTE_TEXT = "Counselor team emailed the student today.";

  test("asks for an outreach note (min 10 chars), sends it, and never asks for non-crisis posts", async ({ page, api, signIn, pageErrors }) => {
    mockQueue(api, { flaggedNotes: [NOTE, { ...NOTE, id: "note-2", nickname: "Plain", isCrisis: false, moderationReason: "Reported", createdAt: "2026-12-02T10:00:00.000Z" }], flaggedReplies: [] });
    api.json("POST", path, { success: true });
    api.json("POST", "/admin/talk/flagged/note/note-2/resolve", { success: true });
    await signIn();
    await openModeration(page);

    // Non-crisis: no dialog, no outreachNote.
    await page.locator("#flagged-content-list > tr", { hasText: "Plain" }).getByRole("button", { name: "Approve" }).click();
    await expect.poll(() => api.count("POST", "/admin/talk/flagged/note/note-2/resolve")).toBe(1);
    expect(api.lastBody("POST", "/admin/talk/flagged/note/note-2/resolve")).toEqual({ action: "APPROVE" });

    // Crisis: dialog first; too short is refused; Cancel sends nothing.
    const row = page.locator("#flagged-content-list > tr", { hasText: "QuietOwl" });
    await row.getByRole("button", { name: "Approve" }).click();
    const dialog = page.getByText("What outreach was done?");
    await expect(dialog).toBeVisible();
    expect(api.count("POST", path)).toBe(0);
    await page.locator(".app-dialog-input textarea, .app-dialog-input input").first().fill("too short");
    await page.getByRole("button", { name: "Approve with note" }).click();
    await expect(page.getByText("Write at least 10 characters")).toBeVisible();
    expect(api.count("POST", path)).toBe(0);
    await page.locator(".app-dialog-input textarea, .app-dialog-input input").first().fill(NOTE_TEXT);
    await page.getByRole("button", { name: "Approve with note" }).click();
    await expect.poll(() => api.count("POST", path)).toBe(1);
    expect(api.lastBody("POST", path)).toEqual({ action: "APPROVE", outreachNote: NOTE_TEXT });
    expect(pageErrors).toEqual([]);
  });

  test("a server that wants a note we did not ask for gets one; AUTHOR_DELETED is explained", async ({ page, api, signIn }) => {
    // Flag that only the server recognises as crisis.
    mockQueue(api, { flaggedNotes: [{ ...NOTE, isCrisis: false, moderationReason: "Reported" }], flaggedReplies: [] });
    api.on("POST", path, (route) => {
      const body = route.request().postDataJSON() as { outreachNote?: string };
      if (!body.outreachNote) return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Add an outreach note.", code: "OUTREACH_NOTE_REQUIRED" }) });
      return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "The author deleted this post.", code: "AUTHOR_DELETED" }) });
    });
    await signIn();
    await openModeration(page);
    await page.locator("#flagged-content-list > tr").first().getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("What outreach was done?")).toBeVisible();
    await page.locator(".app-dialog-input textarea, .app-dialog-input input").first().fill(NOTE_TEXT);
    await page.getByRole("button", { name: "Approve with note" }).click();
    await expect(page.getByText("The author deleted this post, so it cannot be approved")).toBeVisible();
    expect(api.count("POST", path)).toBe(2);
  });
});

test.describe("outreach note is never lost", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  const path = "/admin/talk/flagged/note/note-1/resolve";
  const TEXT = "Counselor team emailed the student today.";
  const field = (page: Page) => page.locator(".app-dialog-input textarea").first();

  test("a failed approve re-opens the prompt with the typed note and the error; a retry then succeeds", async ({ page, api, signIn }) => {
    mockQueue(api);
    let calls = 0;
    api.on("POST", path, (route) => {
      calls++;
      if (calls === 1) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Database unavailable" }) });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true }) });
    });
    await signIn();
    await openModeration(page);
    await page.locator("#flagged-content-list > tr", { hasText: "QuietOwl" }).getByRole("button", { name: "Approve" }).click();
    await field(page).fill(TEXT);
    await page.getByRole("button", { name: "Approve with note" }).click();

    await expect(page.getByText("Database unavailable")).toBeVisible();
    await expect(field(page)).toHaveValue(TEXT);
    // Accessible: the textarea has its label, the dialog is named.
    await expect(page.getByRole("dialog", { name: /Approve crisis-flagged post/ })).toBeVisible();
    await expect(field(page)).toHaveAccessibleName("What outreach was done?");
    await page.getByRole("button", { name: "Approve with note" }).click();
    await expect.poll(() => api.count("POST", path)).toBe(2);
    expect(api.lastBody("POST", path)).toEqual({ action: "APPROVE", outreachNote: TEXT });
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("a double click on Approve opens one dialog and sends one request", async ({ page, api, signIn }) => {
    mockQueue(api);
    api.json("POST", path, { success: true });
    await signIn();
    await openModeration(page);
    await page.locator("#flagged-content-list > tr", { hasText: "QuietOwl" }).getByRole("button", { name: "Approve" }).dblclick({ force: true });
    await expect(page.locator(".app-dialog-input")).toHaveCount(1);
    await field(page).fill(TEXT);
    await page.getByRole("button", { name: "Approve with note" }).click();
    await expect.poll(() => api.count("POST", path)).toBe(1);
  });
});

test.describe("a failed queue load", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("says it could not load, never shows an empty queue, and Retry recovers", async ({ page, api, signIn }) => {
    mockQueue(api);
    api.json("GET", "/admin/talk/flagged", { error: "boom" }, 500);
    await signIn();
    await openModeration(page);

    const alert = page.locator("#flagged-content-list").getByRole("alert");
    await expect(alert).toContainText("Couldn't load the flagged queue");
    await expect(page.locator("#flagged-empty-state")).toBeHidden();
    await expect(page.getByText("Queue Clean!")).toBeHidden();
    await expect(page.locator("#kpi-talk-flagged")).toHaveText("—");
    await expect(page.locator("#flagged-content-list > tr")).toHaveCount(1);

    // The server recovers; Retry in the queue loads the real rows.
    api.json("GET", "/admin/talk/flagged", { flaggedNotes: [NOTE], flaggedReplies: [] });
    await alert.getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("#flagged-content-list")).toContainText("QuietOwl");
    await expect(page.locator("#flagged-content-list").getByRole("alert")).toHaveCount(0);
  });

  test("an unreachable API is treated the same way", async ({ page, api, signIn }) => {
    mockQueue(api);
    api.down("GET", "/admin/talk/flagged");
    await signIn();
    await openModeration(page);

    await expect(page.locator("#flagged-content-list")).toContainText("Couldn't load the flagged queue");
    await expect(page.locator("#flagged-empty-state")).toBeHidden();
  });

  test("an empty queue is shown as empty only when the load succeeded", async ({ page, api, signIn }) => {
    mockQueue(api, { flaggedNotes: [], flaggedReplies: [] });
    await signIn();
    await openModeration(page);

    await expect(page.locator("#flagged-empty-state")).toBeVisible();
    await expect(page.locator("#flagged-content-list")).not.toContainText("Couldn't load");
  });
});

test.describe("destructive actions use the in-app dialog", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("deleting a TalkRoom asks first and sends nothing on Cancel", async ({ page, api, signIn }) => {
    mockQueue(api);
    await signIn();
    await openModeration(page);

    await page.getByRole("button", { name: "Delete room Study Stress" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Delete TalkRoom?");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    expect(api.count("DELETE", "/talk/rooms/room-1")).toBe(0);

    api.json("DELETE", "/talk/rooms/room-1", { success: true });
    await page.getByRole("button", { name: "Delete room Study Stress" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete Room" }).click();
    await expect.poll(() => api.count("DELETE", "/talk/rooms/room-1")).toBe(1);
  });

  test("escalating opens the in-app note dialog and sends nothing until confirmed", async ({ page, api, signIn }) => {
    mockQueue(api);
    await signIn();
    await openModeration(page);

    await page.locator("#flagged-content-list > tr").first().getByRole("button", { name: "Escalate: Crisis" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Escalate to the crisis team");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(api.count("POST", "/admin/talk/note-1/escalate")).toBe(0);

    api.json("POST", "/admin/talk/note-1/escalate", { success: true });
    await page.locator("#flagged-content-list > tr").first().getByRole("button", { name: "Escalate: Crisis" }).click();
    await page.getByRole("dialog").locator("textarea").fill("Please call the student today.");
    await page.getByRole("dialog").getByRole("button", { name: "Escalate: Crisis" }).click();
    await expect.poll(() => api.count("POST", "/admin/talk/note-1/escalate")).toBe(1);
    expect(api.lastBody("POST", "/admin/talk/note-1/escalate")).toEqual({
      kind: "crisis",
      note: "Please call the student today.",
    });
  });

  test("deleting a contact inquiry asks first", async ({ page, api, signIn }) => {
    api.json("GET", "/contacts/general", {
      contacts: [{ id: "c-1", name: "Pat Visitor", email: "pat@example.test", subject: "Hello", message: "Hi", createdAt: "2026-12-01T10:00:00.000Z" }],
      total: 1,
    });
    await signIn();
    await page.goto("/");
    await openTab(page, "contacts");

    await page.getByRole("button", { name: "Delete inquiry" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Delete record?");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(api.count("DELETE", "/contacts/general/c-1")).toBe(0);
  });
});

test.describe("server text is rendered as text", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("moderation rows show HTML from students literally and never run it", async ({ page, api, signIn, pageErrors }) => {
    const evil = {
      ...NOTE,
      id: "note-evil",
      content: XSS,
      nickname: XSS,
      room: { name: XSS },
      moderationReason: XSS,
    };
    // Quotes and brackets that would break out of the onclick="..." arguments.
    const breakout = {
      ...REPLY,
      id: "reply-evil",
      content: `'),window.__pwned=1,('"><img src=x onerror=alert(2)>`,
      nickname: `"onmouseover="window.__pwned=1`,
      note: { content: XSS, room: { name: XSS } },
    };
    mockQueue(api, { flaggedNotes: [evil], flaggedReplies: [breakout] });
    api.json("POST", "/admin/talk/flagged/note/note-evil/resolve", { success: true });
    await signIn();
    await openModeration(page);

    const list = page.locator("#flagged-content-list");
    await expect(list.locator("> tr")).toHaveCount(2);
    await expect(list.getByText(XSS).first()).toBeVisible();
    await expect(list.locator("img")).toHaveCount(0);
    await expect(page.locator("#admin-rooms-list img")).toHaveCount(0);

    // Using the buttons with those values must not run them either.
    await list.locator("> tr").nth(0).getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("What outreach was done?")).toBeVisible();
    await expect(page.locator("img[src='x']")).toHaveCount(0);
    await confirmOutreachNote(page);
    await expect.poll(() => api.count("POST", "/admin/talk/flagged/note/note-evil/resolve")).toBe(1);
    await list.locator("> tr").nth(1).getByRole("button", { name: "Escalate: Counselor" }).hover();
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(pageErrors).toEqual([]);
  });

  test("contact inquiries and university requests render markup as text, in the table and the detail dialog", async ({ page, api, signIn }) => {
    api.json("GET", "/contacts/general", {
      contacts: [{ id: "c-xss", name: XSS, email: "x@example.test", subject: XSS, message: XSS, createdAt: "2026-12-01T10:00:00.000Z" }],
      total: 1,
    });
    api.json("GET", "/contacts/university", {
      requests: [{
        id: "u-xss", universityName: XSS, name: XSS, role: XSS, email: "reg@example.test",
        phone: XSS, message: XSS, createdAt: "2026-12-01T10:00:00.000Z",
      }],
      total: 1,
    });
    await signIn();
    await page.goto("/");

    await openTab(page, "contacts");
    const contacts = page.locator("#general-contact-list");
    await expect(contacts.getByText(XSS).first()).toBeVisible();
    await expect(contacts.locator("img")).toHaveCount(0);
    await contacts.getByRole("button", { name: "View" }).click();
    const inquiry = page.locator("#inquiry-details-container");
    await expect(inquiry.getByText(XSS).first()).toBeVisible();
    await expect(inquiry.locator("img")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await openTab(page, "university");
    const unis = page.locator("#university-contact-list");
    await expect(unis.getByText(XSS).first()).toBeVisible();
    await expect(unis.locator("img")).toHaveCount(0);
    await unis.getByRole("button", { name: "Details" }).click();
    await expect(inquiry.getByText(XSS).first()).toBeVisible();
    await expect(inquiry.locator("img")).toHaveCount(0);
  });
});
