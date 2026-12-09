import { test, expect, fakeAdminToken } from "./fixtures";

/* ============================================================================
   Login and session expiry. The console shows individual student records, so
   it must be reachable by an admin and closed to everyone else.
   ========================================================================= */

test.describe("login screen with the consent banner showing", () => {
  test.use({ cookieBar: "keep" });

  test("renders and Sign In is tappable at 375x667", async ({ page, api, pageErrors }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: "WellMindly" })).toBeVisible();
    await expect(page.locator("#app-container")).toBeHidden();

    await page.locator("#email").fill("admin@example.test");
    await page.locator("#password").fill("not-a-real-password");

    const signIn = page.getByRole("button", { name: "Enter Command Center" });
    await signIn.scrollIntoViewIfNeeded();
    const box = (await signIn.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(667);
    expect(box.x + box.width).toBeLessThanOrEqual(375);

    api.json("POST", "/auth/login", { error: "Invalid email or password." }, 401);
    // A real (non-forced) click: Playwright fails it if another element would receive it.
    await signIn.click();

    await expect(page.locator("#error-message")).toHaveText("Invalid email or password.");
    expect(api.count("POST", "/auth/login")).toBe(1);
    expect(api.lastBody("POST", "/auth/login")).toEqual({
      email: "admin@example.test",
      password: "not-a-real-password",
      role: "ADMIN",
    });
    await expect(page.locator("#app-container")).toBeHidden();
    expect(pageErrors).toEqual([]);
  });

  // APP BUG (not fixed here): on a 1280x720 laptop screen the first-visit consent
  // banner (#wm-consent-banner, fixed, 820px wide) sits over the lower half of the
  // Sign In button and the login page cannot scroll past it, so the button cannot
  // be clicked until the banner is answered. Fix in the app (reserve space for the
  // banner on the login screen, as the counselor portal does), then remove .fixme.
  test.fixme("Sign In is not covered by the consent banner at 1280x720", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/");
    await expect(page.getByRole("region", { name: "Cookie and Privacy Choices" })).toBeVisible();
    await page.locator("#email").fill("admin@example.test");
    await page.locator("#password").fill("not-a-real-password");
    await page.getByRole("button", { name: "Enter Command Center" }).click({ timeout: 3000 });
  });
});

test.describe("login screen", () => {
  test("a token without an admin role is refused", async ({ page, api }) => {
    api.json("POST", "/auth/login", { token: fakeAdminToken("STUDENT") });
    await page.goto("/");
    await page.locator("#email").fill("student@example.test");
    await page.locator("#password").fill("not-a-real-password");
    await page.getByRole("button", { name: "Enter Command Center" }).click();

    await expect(page.locator("#error-message")).toHaveText("This account does not have admin access.");
    await expect(page.locator("#app-container")).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("admin_token"))).toBeNull();
  });

  test("an admin login opens the console", async ({ page, api }) => {
    api.json("POST", "/auth/login", { token: fakeAdminToken() });
    await page.goto("/");
    await page.locator("#email").fill("admin@example.test");
    await page.locator("#password").fill("not-a-real-password");
    await page.getByRole("button", { name: "Enter Command Center" }).click();

    await expect(page.locator("#app-container")).toBeVisible();
    await expect(page.locator("#login-container")).toBeHidden();
  });
});

test.describe("expired session", () => {
  test("a 401 from the API signs out and explains why", async ({ page, api, signIn }) => {
    await signIn();
    await page.goto("/");
    await expect(page.locator("#app-container")).toBeVisible();

    api.json("GET", "/admin/students", { error: "jwt expired" }, 401);
    await page.locator('.nav-item[data-tab="students"]').click();

    await expect(page.locator("#login-container")).toBeVisible();
    await expect(page.locator("#error-message")).toHaveText("Your session expired, please sign in again.");
    expect(await page.evaluate(() => localStorage.getItem("admin_token"))).toBeNull();
  });

  test("a stored token that is expired never shows the console", async ({ page, context }) => {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const stale = `${b64({ alg: "HS256" })}.${b64({ role: "ADMIN", exp: Math.floor(Date.now() / 1000) - 60 })}.x`;
    await context.addInitScript((t) => localStorage.setItem("admin_token", t), stale);
    await page.goto("/");

    await expect(page.locator("#login-container")).toBeVisible();
    await expect(page.locator("#app-container")).toBeHidden();
  });
});
