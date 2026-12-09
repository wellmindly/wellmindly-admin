import { test, expect, openTab } from "./fixtures";

/* ============================================================================
   Student Registry: search goes to the server as `search=`, and student-written
   names are escaped.
   ========================================================================= */

const STUDENTS = [
  { id: "st-1", firstName: "Riley", lastName: "Example", email: "riley@example.test", createdAt: "2026-11-01T00:00:00.000Z", dailyCheckins: [], quizResults: [] },
  { id: "st-2", firstName: "Morgan", lastName: "Sample", email: "morgan@example.test", createdAt: "2026-11-02T00:00:00.000Z", dailyCheckins: [], quizResults: [] },
];

test("Student Registry search sends search= to the server", async ({ page, api, signIn, pageErrors }) => {
  api.on("GET", "/admin/students", (route) => {
    const q = (new URL(route.request().url()).searchParams.get("search") || "").toLowerCase();
    const students = STUDENTS.filter((s) => !q || `${s.firstName} ${s.lastName} ${s.email}`.toLowerCase().includes(q));
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ students, total: students.length }) });
  });
  await signIn();
  await page.goto("/");
  await openTab(page, "students");

  const rows = page.locator("#students-list > tr");
  await expect(rows).toHaveCount(2);

  await page.locator("#search-student").fill("riley");

  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Riley Example");
  const searched = api.to("GET", "/admin/students").filter((r) => r.query.get("search") === "riley");
  expect(searched.length).toBeGreaterThanOrEqual(1);
  // The server did the filtering: no fallback to downloading every student.
  expect(api.to("GET", "/admin/students").some((r) => r.query.get("limit") === "2000")).toBe(false);
  expect(pageErrors).toEqual([]);
});

test("a student name containing markup is shown as text", async ({ page, api, signIn }) => {
  const xss = "<img src=x onerror=alert(1)>";
  api.json("GET", "/admin/students", {
    students: [{ ...STUDENTS[0], id: "st-xss", firstName: xss, lastName: "", email: "evil@example.test" }],
    total: 1,
  });
  await signIn();
  await page.goto("/");
  await openTab(page, "students");

  await expect(page.locator("#students-list")).toContainText(xss);
  await expect(page.locator("#students-list img")).toHaveCount(0);
});
