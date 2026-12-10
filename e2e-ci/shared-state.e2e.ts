import { test, expect, openTab } from "./fixtures";
import type { ApiMock } from "./fixtures";

/* ============================================================================
   Shared admin state (/admin/shared): partnership stages and notes, general
   inquiry status and the moderation log live on the server. The old
   localStorage copy is uploaded once and kept as a backup; a stale save never
   overwrites another admin's change; an older backend (404) falls back to the
   browser copy and says so.
   ========================================================================= */

const XSS = "<img src=x onerror=window.__pwned=1>";
const SEEN_AT = "2026-12-09T10:15:00.000Z";

const LEGACY = {
  wellmindly_university_stages: JSON.stringify({ "u-1": "PARTNERED" }),
  wellmindly_university_notes: JSON.stringify({ "u-1": [{ text: "Browser note", author: "Admin", timestamp: "2026-11-01T09:00:00.000Z" }] }),
  wellmindly_moderation_audit_log: JSON.stringify([{
    id: "aud_1", itemType: "NOTE", contentExcerpt: "student post text", action: "Approved (Restored)",
    note: "Content verified safe by moderator.", resolvedAt: "2026-11-02T09:00:00.000Z",
  }]),
};

function mockContacts(api: ApiMock) {
  api.json("GET", "/contacts/university", {
    requests: [{ id: "u-1", universityName: "Northfield College", name: "Dana", role: "Dean", email: "dana@example.test", phone: "1", message: "Hi", createdAt: "2026-12-01T00:00:00.000Z" }],
    total: 1,
  });
}

function mockSharedServer(api: ApiMock) {
  api
    .json("POST", "/admin/shared/import", {
      success: true,
      imported: { universityStages: 1, generalContactStatus: 0, universityNotes: 1, moderationAuditLog: 1 },
      skipped: { universityStages: 0, generalContactStatus: 0, universityNotes: 0, moderationAuditLog: 0, counselorStages: 0 },
    })
    .json("GET", "/admin/shared/contact-status", {
      statuses: [{ kind: "UNIVERSITY", contactId: "u-1", status: "CONTACTED", updatedAt: SEEN_AT, updatedBy: { id: "a2", name: "Asha Rao" } }],
    })
    .json("GET", "/admin/shared/contact-notes/university/u-1", {
      notes: [{ id: "n1", kind: "UNIVERSITY", contactId: "u-1", text: XSS, createdAt: "2026-12-08T08:00:00.000Z", author: { id: "a2", name: XSS }, imported: false }],
    });
}

test.describe("shared admin state", () => {
  test("imports the browser copy once, keeps it, and reads stages and notes from the server", async ({ page, api, context, signIn, pageErrors }) => {
    mockContacts(api);
    mockSharedServer(api);
    await context.addInitScript((seed) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
    }, LEGACY);
    await signIn();
    await page.goto("/");

    await expect.poll(() => api.count("POST", "/admin/shared/import")).toBe(1);
    const body = api.lastBody("POST", "/admin/shared/import") as Record<string, unknown>;
    expect((body.universityStages as Record<string, string>)["u-1"]).toBe("PARTNERED");
    // Post text and the boilerplate note never leave the browser.
    expect(JSON.stringify(body.moderationAuditLog)).not.toContain("student post text");
    expect(JSON.stringify(body.moderationAuditLog)).not.toContain("verified safe");
    await expect.poll(() => page.evaluate(() => localStorage.getItem("wellmindly_shared_imported_v1"))).not.toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("wellmindly_university_stages"))).not.toBeNull();

    await openTab(page, "university");
    const unis = page.locator("#university-contact-list");
    await expect(unis).toContainText("Contacted"); // the server, not the browser's PARTNERED
    await expect(page.locator(".local-only-banner")).toHaveCount(0);
    await unis.getByRole("button", { name: "Details" }).click();
    const notes = page.locator("#uni-notes-list");
    await expect(notes.getByText(XSS).first()).toBeVisible();
    await expect(notes.locator("img")).toHaveCount(0);

    // Reload: the flag stops a second import.
    await page.reload();
    await openTab(page, "university");
    await expect(unis).toContainText("Contacted");
    expect(api.count("POST", "/admin/shared/import")).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(pageErrors).toEqual([]);
  });

  test("a stage change sends the last seen time; a 409 STALE_STATUS reloads and does not overwrite", async ({ page, api, signIn }) => {
    mockContacts(api);
    mockSharedServer(api);
    api.json("PUT", "/admin/shared/contact-status/university/u-1", {
      error: "Another admin changed this status. Reload to see the latest.",
      code: "STALE_STATUS",
      current: { kind: "UNIVERSITY", contactId: "u-1", status: "PARTNERED", updatedAt: "2026-12-10T09:00:00.000Z", updatedBy: { id: "a9", name: "Other Admin" } },
    }, 409);
    await signIn();
    await page.goto("/");
    await openTab(page, "university");
    await page.locator("#university-contact-list").getByRole("button", { name: "Details" }).click();

    const statusesBefore = api.count("GET", "/admin/shared/contact-status");
    await page.getByLabel("Partnership stage").selectOption("DEMO_SCHEDULED");
    await expect(page.getByText(/Not saved: Other Admin changed this/)).toBeVisible();
    expect(api.lastBody("PUT", "/admin/shared/contact-status/university/u-1")).toEqual({ status: "DEMO_SCHEDULED", expectedUpdatedAt: SEEN_AT });
    expect(api.count("PUT", "/admin/shared/contact-status/university/u-1")).toBe(1);
    expect(api.count("GET", "/admin/shared/contact-status")).toBeGreaterThan(statusesBefore);
  });

  test("adding a note posts it and shows its author and time", async ({ page, api, signIn }) => {
    mockContacts(api);
    mockSharedServer(api);
    api.json("POST", "/admin/shared/contact-notes/university/u-1", {
      note: { id: "n2", kind: "UNIVERSITY", contactId: "u-1", text: "Demo on Tuesday", createdAt: "2026-12-10T10:00:00.000Z", author: { id: "ci-admin", name: "QA Admin" }, imported: false },
    }, 201);
    await signIn();
    await page.goto("/");
    await openTab(page, "university");
    await page.locator("#university-contact-list").getByRole("button", { name: "Details" }).click();
    await page.getByLabel("New internal note").fill("Demo on Tuesday");
    await page.getByRole("button", { name: "Add Note" }).click();
    const first = page.locator("#uni-notes-list .uni-note").first();
    await expect(first).toContainText("Demo on Tuesday");
    await expect(first).toContainText("QA Admin");
    await expect(first).toContainText("Dec 10, 2026");
    expect(api.lastBody("POST", "/admin/shared/contact-notes/university/u-1")).toEqual({ text: "Demo on Tuesday" });
  });

  test("the moderation log comes from the server, pages back, and never shows note text", async ({ page, api, signIn }) => {
    api
      .json("GET", "/talk/rooms", [])
      .json("GET", "/admin/talk/metrics", { totalCostUsd: 0, totalNotes: 0, totalReplies: 0, flaggedNotes: 0, flaggedReplies: 0, totalRooms: 0 })
      .json("GET", "/admin/talk/flagged", { flaggedNotes: [], flaggedReplies: [] })
      // Any /admin/shared 404 means "older backend", so the overview's status calls need an answer too.
      .json("GET", "/admin/shared/contact-status", { statuses: [] });
    const entry = (i: number) => ({
      id: `m${i}`, itemType: "NOTE", itemId: `post-${i}`, action: i === 0 ? "ESCALATE_CRISIS" : "APPROVE", hasNote: i === 0,
      actor: { id: "a1", name: "QA Admin" }, source: "SERVER", createdAt: new Date(Date.UTC(2026, 11, 10, 12) - i * 3600e3).toISOString(),
    });
    api.on("GET", "/admin/shared/moderation-log", (route) => {
      const before = new URL(route.request().url()).searchParams.get("before");
      const entries = before ? [entry(50)] : Array.from({ length: 50 }, (_, i) => entry(i));
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ entries, nextBefore: before ? null : entries[49].createdAt }) });
    });
    await signIn();
    await page.goto("/");
    await openTab(page, "moderation");
    const rows = page.locator("#moderation-audit-log-body > tr");
    await expect(rows).toHaveCount(50);
    await expect(rows.first()).toContainText("Note recorded");
    await expect(rows.first()).toContainText("Escalated: Crisis");
    await expect(page.locator("#btn-clear-local-audit-log")).toBeHidden();
    await page.getByRole("button", { name: "Show older entries" }).click();
    await expect(rows).toHaveCount(51);
    await expect(page.getByRole("button", { name: "Show older entries" })).toBeHidden();
  });

  test("an older backend (404) falls back to this browser and says so", async ({ page, api, context, signIn }) => {
    mockContacts(api); // every /admin/shared route is unmocked, so it answers 404
    await context.addInitScript((seed) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
    }, LEGACY);
    await signIn();
    await page.goto("/");
    await openTab(page, "university");
    await expect(page.locator("#tab-university .local-only-banner")).toContainText("Saved only in this browser");
    await expect(page.locator("#university-contact-list")).toContainText("Partnered Campus");
    expect(await page.evaluate(() => localStorage.getItem("wellmindly_shared_imported_v1"))).toBeNull();

    await page.locator("#university-contact-list").getByRole("button", { name: "Details" }).click();
    await expect(page.locator("#uni-notes-list")).toContainText("Browser note");
    await page.getByLabel("Partnership stage").selectOption("CONTACTED");
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("wellmindly_university_stages") || "{}")["u-1"])).toBe("CONTACTED");
  });
});
