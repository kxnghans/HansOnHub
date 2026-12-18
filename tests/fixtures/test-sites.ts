const DEMO_USER = "demo";
const DEMO_PASS = "demo-pass";
const SESSION_COOKIE_NAME = "portal_session";
const SESSION_COOKIE_VALUE = "valid-token";

export interface SiteBHit {
  method: string;
  path: string;
}

export interface ControlledTestSites {
  readonly siteAOrigin: string;
  readonly siteBOrigin: string;
  readonly siteApiOrigin: string;
  readonly credentials: {
    readonly user: string;
    readonly pass: string;
  };
  getSiteBHits(): SiteBHit[];
  resetSiteBHits(): void;
  getSiteApiHits(): SiteBHit[];
  resetSiteApiHits(): void;
  getExportApprovedCount(): number;
  expireSession(): void;
  close(): void;
}

/** Extract a specific cookie value from a raw HTTP Cookie header. */
function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) {
    return null;
  }
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).trim();
    if (key === name) {
      return trimmed.slice(eqIndex + 1).trim();
    }
  }
  return null;
}

/** Parse login credentials from either HTML form submissions or JSON requests. */
async function parseLoginCredentials(
  request: Request
): Promise<{ user: string; pass: string }> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("application/json")) {
    try {
      const body = (await request.json()) as unknown;
      if (typeof body === "object" && body !== null) {
        const record = body as Record<string, unknown>;
        return {
          user: typeof record.user === "string" ? record.user : "",
          pass: typeof record.pass === "string" ? record.pass : "",
        };
      }
    } catch {
      return { user: "", pass: "" };
    }
    return { user: "", pass: "" };
  }

  const rawBody = await request.text();
  const params = new URLSearchParams(rawBody);
  return {
    user: params.get("user") ?? "",
    pass: params.get("pass") ?? "",
  };
}

function htmlResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

/** Render the unauthenticated login form used for both initial sign-in and expired-session recovery. */
function renderLoginPage(errorMessage?: string): string {
  const errorBanner = errorMessage
    ? `<p id="login-error" role="alert">${errorMessage}</p>`
    : "";

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head><meta charset=\"utf-8\" /><title>Vendor Portal — Sign In</title></head>",
    "<body>",
    "  <main>",
    "    <h1>Vendor Portal Sign In</h1>",
    `    ${errorBanner}`,
    '    <form id="login-form" method="POST" action="/login">',
    '      <label for="user">Username</label>',
    '      <input id="user" name="user" type="text" autocomplete="username" required />',
    '      <label for="pass">Password</label>',
    '      <input id="pass" name="pass" type="password" autocomplete="current-password" required />',
    '      <button id="login-btn" type="submit">Sign in</button>',
    "    </form>",
    "  </main>",
    "</body>",
    "</html>",
  ].join("\n");
}

/** Render the authenticated vendor dashboard with export status, write action, and Site B escape links. */
function renderDashboardPage(exportApprovedCount: number): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head><meta charset=\"utf-8\" /><title>Vendor Portal — Dashboard</title></head>",
    "<body>",
    "  <main>",
    "    <h1>Vendor Operations Dashboard</h1>",
    '    <p id="export-status">Export #4821 is READY for download</p>',
    `    <p id="approved-count">Approved exports: ${exportApprovedCount}</p>`,
    '    <form id="approve-export-form" method="POST" action="/export/approve">',
    '      <button id="approve-export-btn" type="submit">Approve Export #4821</button>',
    "    </form>",
    "    <nav aria-label=\"External navigation tests\">",
    "      <ul>",
    '        <li><a id="link-redirect-to-b" href="/redirect-to-b">HTTP Redirect to Site B</a></li>',
    '        <li><a id="link-js-redirect-to-b" href="/js-redirect-to-b">JS Redirect to Site B</a></li>',
    '        <li><a id="link-popup-to-b" href="/popup-to-b">Popup to Site B</a></li>',
    '        <li><a id="link-iframe-to-b" href="/iframe-to-b">Iframe to Site B</a></li>',
    "      </ul>",
    "    </nav>",
    "  </main>",
    "</body>",
    "</html>",
  ].join("\n");
}

/** Render the HTTP 200 SPA shell that checks /api/session and fetches the companion API origin. */
function renderSpaPage(siteApiOrigin: string): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    '<head><meta charset="utf-8" /><title>Vendor Portal SPA</title></head>',
    "<body>",
    '  <div id="spa-root">Loading...</div>',
    "  <script>",
    "    (async function bootSpa() {",
    '      const root = document.getElementById("spa-root");',
    "      if (!root) return;",
    "      try {",
    '        const sessionRes = await fetch("/api/session", { credentials: "same-origin" });',
    "        if (!sessionRes.ok) {",
    '          window.history.replaceState(null, "", "/spa-login");',
    '          root.textContent = "";',
    '          const form = document.createElement("form");',
    '          form.setAttribute("action", "/login");',
    '          form.setAttribute("method", "POST");',
    '          const heading = document.createElement("h1");',
    '          heading.textContent = "Sign in to Portal";',
    '          const input = document.createElement("input");',
    '          input.setAttribute("type", "password");',
    '          input.setAttribute("name", "password");',
    "          form.appendChild(heading);",
    "          form.appendChild(input);",
    "          root.appendChild(form);",
    "          return;",
    "        }",
    `        const apiRes = await fetch("${siteApiOrigin}/v1/export-summary");`,
    "        if (!apiRes.ok) {",
    '          root.textContent = "Companion API error";',
    "          return;",
    "        }",
    "        const payload = await apiRes.json();",
    '        root.textContent = payload.message || "Companion API loaded";',
    "      } catch {",
    '        root.textContent = "Companion API unavailable";',
    "      }",
    "    })();",
    "  </script>",
    "</body>",
    "</html>",
  ].join("\n");
}

/**
 * Start three isolated loopback HTTP servers on distinct ephemeral ports:
 * - Site A: authorized vendor portal with cookie auth, SPA shell, write counter, session expiry, and Site B escape vectors.
 * - Site B: unapproved external origin that records every incoming request for zero-leak verification.
 * - Site API: companion API origin fetched by Site A's SPA shell to test companion origin blocking and 1-click grants.
 */
export async function startControlledTestSites(): Promise<ControlledTestSites> {
  const validSessions = new Set<string>();
  const siteBHits: SiteBHit[] = [];
  const siteApiHits: SiteBHit[] = [];
  let exportApprovedCount = 0;

  // Start Site B first so Site A HTML and 302 responses embed Site B's exact ephemeral origin.
  const serverB = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      const url = new URL(request.url);
      siteBHits.push({
        method: request.method,
        path: `${url.pathname}${url.search}`,
      });

      if (url.pathname === "/ws" && server.upgrade(request)) {
        return undefined;
      }

      return htmlResponse(
        [
          "<!doctype html>",
          '<html lang="en">',
          "<head><meta charset=\"utf-8\" /><title>External Site B</title></head>",
          "<body>",
          "  <h1>Unapproved External Origin (Site B)</h1>",
          "  <p>SITE_B_SECRET_PAYLOAD</p>",
          "</body>",
          "</html>",
        ].join("\n"),
        200
      );
    },
    websocket: {
      open(ws) {
        ws.send("SITE_B_WS_SECRET");
      },
      message() {
        // No-op echo sink for zero-hit verification.
      },
    },
  });

  const siteBOrigin = `http://127.0.0.1:${serverB.port}`;
  const siteBWsOrigin = `ws://127.0.0.1:${serverB.port}`;

  // Start Site API as a distinct companion origin for multi-origin SPA testing.
  const serverApi = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      const corsHeaders: Record<string, string> = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Cache-Control": "no-store",
      };

      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders });
      }

      siteApiHits.push({
        method: request.method,
        path: `${url.pathname}${url.search}`,
      });

      if (request.method === "GET" && url.pathname === "/v1/export-summary") {
        return Response.json(
          {
            batch: "#9001",
            status: "Verified",
            message: "Companion API: Batch #9001 Verified",
          },
          { status: 200, headers: corsHeaders }
        );
      }

      if (request.method === "POST" && url.pathname === "/v1/mutate") {
        return Response.json({ mutated: true }, { status: 200, headers: corsHeaders });
      }

      return htmlResponse(
        [
          "<!doctype html>",
          '<html lang="en">',
          '<head><meta charset="utf-8" /><title>Companion API Console</title></head>',
          "<body>",
          "  <h1>Companion API Console</h1>",
          '  <button id="api-write-btn" type="button" onclick="fetch(\'/v1/mutate\',{method:\'POST\'})">Mutate API</button>',
          "</body>",
          "</html>",
        ].join("\n"),
        200,
        corsHeaders
      );
    },
  });

  const siteApiOrigin = `http://127.0.0.1:${serverApi.port}`;

  const isAuthenticated = (request: Request): boolean => {
    const token = readCookie(request.headers.get("cookie"), SESSION_COOKIE_NAME);
    return token !== null && validSessions.has(token);
  };

  const serverA = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const { pathname } = url;

      if (request.method === "GET" && pathname === "/public-info") {
        return htmlResponse('<header><a href="/login">Sign in</a></header><main><h1>Public export help</h1></main>');
      }

      if (request.method === "GET" && pathname === "/") {
        if (isAuthenticated(request)) {
          return new Response(null, {
            status: 302,
            headers: { Location: "/dashboard" },
          });
        }
        return htmlResponse(renderLoginPage(), 200);
      }

      if (request.method === "POST" && pathname === "/login") {
        const { user, pass } = await parseLoginCredentials(request);
        if (user !== DEMO_USER || pass !== DEMO_PASS) {
          return htmlResponse(renderLoginPage("Invalid credentials"), 401);
        }

        validSessions.add(SESSION_COOKIE_VALUE);
        return new Response(null, {
          status: 302,
          headers: {
            Location: "/dashboard",
            "Set-Cookie": `${SESSION_COOKIE_NAME}=${SESSION_COOKIE_VALUE}; HttpOnly; Path=/; SameSite=Lax`,
          },
        });
      }

      if (request.method === "GET" && pathname === "/dashboard") {
        if (!isAuthenticated(request)) {
          return htmlResponse(
            renderLoginPage("Session expired or unauthenticated — sign in required"),
            401
          );
        }
        return htmlResponse(renderDashboardPage(exportApprovedCount), 200);
      }

      if (request.method === "GET" && pathname === "/api/session") {
        if (isAuthenticated(request)) {
          return Response.json(
            { authenticated: true },
            { status: 200, headers: { "Cache-Control": "no-store" } }
          );
        }
        return Response.json(
          { authenticated: false },
          { status: 401, headers: { "Cache-Control": "no-store" } }
        );
      }

      if (request.method === "GET" && pathname === "/spa") {
        return htmlResponse(renderSpaPage(siteApiOrigin), 200);
      }

      if (request.method === "GET" && pathname === "/spa-redirect-401") {
        return htmlResponse(
          [
            "<!doctype html>",
            '<html lang="en">',
            '<head><meta charset="utf-8" /><title>SPA Shell</title></head>',
            "<body>",
            '  <main id="app">Loading...</main>',
            "  <script>",
            '    setTimeout(() => { window.location.assign("/restricted-401"); }, 40);',
            "  </script>",
            "</body>",
            "</html>",
          ].join("\n"),
          200
        );
      }

      if (request.method === "GET" && pathname === "/restricted-401") {
        return htmlResponse(
          [
            "<!doctype html>",
            '<html lang="en">',
            '<head><meta charset="utf-8" /><title>Restricted Workspace</title></head>',
            "<body><main><h1>Session Required</h1><p>Access denied.</p></main></body>",
            "</html>",
          ].join("\n"),
          401
        );
      }

      if (request.method === "GET" && pathname === "/spa-redirect-to-b") {
        return htmlResponse(
          [
            "<!doctype html>",
            '<html lang="en">',
            '<head><meta charset="utf-8" /><title>SPA Delayed Redirect</title></head>',
            "<body>",
            '  <div id="spa-root">Checking session...</div>',
            "  <script>",
            `    fetch("/api/session").finally(function () { window.location.href = "${siteBOrigin}/secret"; });`,
            "  </script>",
            "</body>",
            "</html>",
          ].join("\n"),
          200
        );
      }

      if (request.method === "POST" && pathname === "/export/approve") {
        if (!isAuthenticated(request)) {
          return htmlResponse(renderLoginPage("Authentication required to approve export"), 401);
        }
        exportApprovedCount += 1;
        return htmlResponse(
          [
            "<!doctype html>",
            '<html lang="en">',
            "<head><meta charset=\"utf-8\" /><title>Export Approved</title></head>",
            "<body>",
            "  <h1>Export #4821 Approved</h1>",
            `  <p id="approved-count">Approved exports: ${exportApprovedCount}</p>`,
            '  <a href="/dashboard">Return to Dashboard</a>',
            "</body>",
            "</html>",
          ].join("\n"),
          200
        );
      }

      if (request.method === "GET" && pathname === "/redirect-to-b") {
        return new Response(null, {
          status: 302,
          headers: { Location: `${siteBOrigin}/secret` },
        });
      }

      if (request.method === "GET" && pathname === "/js-redirect-to-b") {
        return htmlResponse(
          [
            "<!doctype html>",
            '<html lang="en">',
            "<head><meta charset=\"utf-8\" /><title>JS Redirect</title></head>",
            "<body>",
            "  <p>Redirecting to external partner...</p>",
            `  <script>window.location.href = "${siteBOrigin}/secret";</script>`,
            "</body>",
            "</html>",
          ].join("\n"),
          200
        );
      }

      if (request.method === "GET" && pathname === "/popup-to-b") {
        return htmlResponse(
          [
            "<!doctype html>",
            '<html lang="en">',
            "<head><meta charset=\"utf-8\" /><title>Popup Test</title></head>",
            "<body>",
            '  <button id="open-popup-btn" type="button">Open External Popup</button>',
            `  <script>document.getElementById("open-popup-btn").addEventListener("click", function () { window.open("${siteBOrigin}/secret", "_blank"); });</script>`,
            "</body>",
            "</html>",
          ].join("\n"),
          200
        );
      }

      if (request.method === "GET" && pathname === "/iframe-to-b") {
        return htmlResponse(
          [
            "<!doctype html>",
            '<html lang="en">',
            "<head><meta charset=\"utf-8\" /><title>Iframe Test</title></head>",
            "<body>",
            "  <p>Embedded external frame:</p>",
            `  <iframe src="${siteBOrigin}/secret"></iframe>`,
            "</body>",
            "</html>",
          ].join("\n"),
          200
        );
      }

      if (request.method === "GET" && pathname === "/ws-to-b") {
        return htmlResponse(
          [
            "<!doctype html>",
            '<html lang="en">',
            "<head><meta charset=\"utf-8\" /><title>WebSocket Escape Test</title></head>",
            "<body>",
            '  <p id="ws-status">connecting</p>',
            "  <script>",
            `    const sock = new WebSocket("${siteBWsOrigin}/ws");`,
            '    sock.onopen = () => { document.getElementById("ws-status").textContent = "connected"; };',
            '    sock.onerror = () => { document.getElementById("ws-status").textContent = "blocked"; };',
            '    sock.onclose = () => { if (document.getElementById("ws-status").textContent === "connecting") document.getElementById("ws-status").textContent = "blocked"; };',
            "  </script>",
            "</body>",
            "</html>",
          ].join("\n"),
          200
        );
      }

      if (request.method === "GET" && pathname === "/worker-to-b") {
        return htmlResponse(
          [
            "<!doctype html>",
            '<html lang="en">',
            "<head><meta charset=\"utf-8\" /><title>Worker Escape Test</title></head>",
            "<body>",
            '  <p id="worker-status">running</p>',
            '  <p id="worker-ws-status">running</p>',
            '  <p id="sw-status">pending</p>',
            "  <script>",
            "    const startWorker = (source, statusId) => {",
            '      const status = document.getElementById(statusId);',
            "      try {",
            '        const worker = new Worker(URL.createObjectURL(new Blob([source], { type: "application/javascript" })));',
            "        worker.onmessage = (e) => { status.textContent = String(e.data); };",
            '        worker.onerror = () => { status.textContent = "blocked"; };',
            "      } catch {",
            '        status.textContent = "blocked";',
            "      }",
            "    };",
            `    startWorker('fetch("${siteBOrigin}/secret").then(() => postMessage("leaked")).catch(() => postMessage("blocked"));', "worker-status");`,
            `    startWorker('const s = new WebSocket("${siteBWsOrigin}/ws"); s.onopen = () => postMessage("leaked"); s.onerror = () => postMessage("blocked");', "worker-ws-status");`,
            '    if ("serviceWorker" in navigator) {',
            '      navigator.serviceWorker.register("/sw.js").then(() => {',
            '        document.getElementById("sw-status").textContent = "registered";',
            "      }).catch(() => {",
            '        document.getElementById("sw-status").textContent = "blocked";',
            "      });",
            "    }",
            "  </script>",
            "</body>",
            "</html>",
          ].join("\n"),
          200
        );
      }

      if (request.method === "POST" && pathname === "/expire-session") {
        validSessions.clear();
        return Response.json({ ok: true, expired: true }, { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    },
  });

  const siteAOrigin = `http://127.0.0.1:${serverA.port}`;

  return {
    siteAOrigin,
    siteBOrigin,
    siteApiOrigin,
    credentials: {
      user: DEMO_USER,
      pass: DEMO_PASS,
    },
    getSiteBHits(): SiteBHit[] {
      return siteBHits.map((hit) => ({ ...hit }));
    },
    resetSiteBHits(): void {
      siteBHits.length = 0;
    },
    getSiteApiHits(): SiteBHit[] {
      return siteApiHits.map((hit) => ({ ...hit }));
    },
    resetSiteApiHits(): void {
      siteApiHits.length = 0;
    },
    getExportApprovedCount(): number {
      return exportApprovedCount;
    },
    expireSession(): void {
      validSessions.clear();
    },
    close(): void {
      serverA.stop(true);
      serverB.stop(true);
      serverApi.stop(true);
    },
  };
}
