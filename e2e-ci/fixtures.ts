import { test as base, expect, type Route } from "@playwright/test";

/* ============================================================================
   Shared fixtures for the CI suite.

   Every request that does not go to the preview origin is intercepted:

     - `/api/...` is answered from the table registered with `api.on(...)`;
       a route nobody registered gets a 404 `{ error }` (the app has to cope).
     - anything else (Google Fonts, analytics) is aborted.

   So the suite works without network access and can never hit production.
   Paths are relative to /api (for example `/admin/talk/flagged`).
   ========================================================================= */

type Handler = (route: Route) => Promise<void> | void;

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

export class ApiMock {
  private table = new Map<string, Handler>();
  /** Every API call the page made, as "METHOD /path". */
  readonly calls: string[] = [];
  /** The same calls with query string and parsed JSON body, in order. */
  readonly requests: RecordedRequest[] = [];

  /** Register a handler for `METHOD /path` (path relative to /api, no query string). */
  on(method: string, path: string, handler: Handler): this {
    this.table.set(`${method.toUpperCase()} ${path}`, handler);
    return this;
  }

  json(method: string, path: string, body: unknown, status = 200): this {
    return this.on(method, path, (route) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) }),
    );
  }

  /** Make the API unreachable, as on a dead connection. */
  down(method: string, path: string): this {
    return this.on(method, path, (route) => route.abort("connectionrefused"));
  }

  /** How many times `METHOD /path` was called. */
  count(method: string, path: string): number {
    return this.calls.filter((c) => c === `${method.toUpperCase()} ${path}`).length;
  }

  /** All recorded calls to `METHOD /path`. */
  to(method: string, path: string): RecordedRequest[] {
    return this.requests.filter((r) => r.method === method.toUpperCase() && r.path === path);
  }

  /** The body of the most recent `METHOD /path` call, or undefined. */
  lastBody(method: string, path: string): unknown {
    const hits = this.to(method, path);
    return hits[hits.length - 1]?.body;
  }

  async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api/, "");
    const key = `${req.method()} ${path}`;
    this.calls.push(key);
    let body: unknown = undefined;
    try {
      body = req.postDataJSON();
    } catch {
      body = req.postData();
    }
    this.requests.push({ method: req.method(), path, query: url.searchParams, body });
    const handler = this.table.get(key);
    if (handler) return handler(route);
    return route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "not mocked in CI" }),
    });
  }
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** An unsigned, unexpired JWT: the console only reads `role` and `exp` from it, the server never sees it. */
export function fakeAdminToken(role = "ADMIN"): string {
  const exp = Math.floor(Date.now() / 1000) + 24 * 3600;
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "ci-admin", role, exp })}.fake-signature`;
}

interface Fixtures {
  api: ApiMock;
  /** Uncaught exceptions thrown in the page. */
  pageErrors: string[];
  /** Native dialogs (alert/confirm/prompt). The console must never open one: the test fails if it does. */
  nativeDialogs: string[];
  /** Whether the cookie bar is dismissed automatically (default) or left on screen. */
  cookieBar: "dismiss" | "keep";
  /** Sign in as a fake admin (localStorage token) before the page loads. */
  signIn: () => Promise<void>;
}

export const test = base.extend<Fixtures>({
  cookieBar: ["dismiss", { option: true }],

  // Auto-choose "Reject Optional" whenever the consent banner appears, so it
  // never covers the page under test. Tests about the banner opt out with
  // cookieBar "keep".
  page: async ({ page, cookieBar }, use) => {
    if (cookieBar === "dismiss") {
      await page.addLocatorHandler(
        page.getByRole("region", { name: "Cookie and Privacy Choices" }).getByRole("button", { name: "Reject Optional" }),
        (reject) => reject.click(),
      );
    }
    await use(page);
  },

  // Auto: network isolation must apply to every test, including ones that never
  // register a mock, or an unmocked call would reach the real API.
  api: [async ({ context, baseURL }, use) => {
    const api = new ApiMock();
    const appOrigin = new URL(baseURL!).origin;
    await context.route(
      (url) => url.origin !== appOrigin,
      (route) => {
        if (new URL(route.request().url()).pathname.startsWith("/api/")) return api.handle(route);
        return route.abort("blockedbyclient");
      },
    );
    // The Overview tab opens first after sign-in; give it a healthy answer so
    // its failure toast does not sit over the page under test.
    api.json("GET", "/admin/metrics", { totalSubmissions: 0 });
    await use(api);
  }, { auto: true }],

  pageErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await use(errors);
  }, { auto: true }],

  // Auto: every dialog event is recorded and dismissed (so the page cannot
  // hang), and the test fails afterwards if there was one.
  nativeDialogs: [async ({ page }, use) => {
    const seen: string[] = [];
    page.on("dialog", (d) => {
      seen.push(`${d.type()}: ${d.message()}`);
      void d.dismiss();
    });
    await use(seen);
    expect(seen, "the console opened a native browser dialog").toEqual([]);
  }, { auto: true }],

  signIn: async ({ context }, use) => {
    await use(async () => {
      const token = fakeAdminToken();
      await context.addInitScript((t) => {
        localStorage.setItem("admin_token", t);
      }, token);
    });
  },
});

export { expect };

/** Opens a console tab from the sidebar. */
export async function openTab(page: import("@playwright/test").Page, tab: string): Promise<void> {
  await page.locator(`.nav-item[data-tab="${tab}"]`).click();
  await expect(page.locator(`#tab-${tab}`)).toBeVisible();
}
