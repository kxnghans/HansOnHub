/**
 * Local daemon first-party anonymized favicon proxy (`/api/favicon?host=`).
 * Mirrors `hansonhub-cloud/functions/api/favicon.ts` so Local Guest Console renders
 * crisp public site favicons under strict `img-src 'self'` CSP without leaking
 * cookies, headers, or private/internal hostnames.
 */

const MAX_FAVICON_BYTES = 65_536;
const UPSTREAM_TIMEOUT_MS = 4_000;
const CACHE_TTL_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 128;

const MULTIPART_SECOND_LEVEL_LABELS: ReadonlySet<string> = new Set([
  "co",
  "com",
  "org",
  "net",
  "gov",
  "edu",
  "ac",
]);

const SHARED_HOSTING_PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  "github.io",
  "pages.dev",
  "workers.dev",
  "vercel.app",
  "netlify.app",
  "fly.dev",
  "herokuapp.com",
  "appspot.com",
  "web.app",
  "firebaseapp.com",
  "cloudfront.net",
  "amazonaws.com",
  "azurewebsites.net",
  "supabase.co",
  "onrender.com",
  "railway.app",
]);

const ALLOWED_RASTER_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

const PUBLIC_FQDN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const BLOCKED_LOCAL_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "lan",
  "home",
  "arpa",
  "corp",
  "intranet",
  "ts.net",
  "localdomain",
  "example",
  "invalid",
  "test",
];

const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
};

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  ...SECURITY_HEADERS,
};

interface CachedFavicon {
  body: Uint8Array<ArrayBuffer> | null;
  contentType: string;
  expiresAt: number;
}

const faviconCache = new Map<string, CachedFavicon>();

export function normalizePublicFaviconHost(raw: string | null): string | null {
  if (!raw) return null;
  let host = raw.trim().toLowerCase();
  if (!host || host.length > 253) return null;
  if (host.startsWith("*.")) {
    host = host.slice(2);
  }
  if (!PUBLIC_FQDN_RE.test(host) || IPV4_RE.test(host)) {
    return null;
  }
  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  if (tld.length < 2 || /^\d+$/.test(tld)) {
    return null;
  }
  for (const suffix of BLOCKED_LOCAL_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return null;
    }
  }
  return host;
}

export function extractFaviconApexFallback(host: string): string | null {
  const labels = host.split(".");
  if (labels.length < 3) return null;
  const lastTwo = labels.slice(-2).join(".");
  if (SHARED_HOSTING_PUBLIC_SUFFIXES.has(lastTwo)) {
    return null;
  }
  const secondLast = labels[labels.length - 2] ?? "";
  const last = labels[labels.length - 1] ?? "";
  if (last.length === 2 && MULTIPART_SECOND_LEVEL_LABELS.has(secondLast)) {
    return labels.length >= 4 ? labels.slice(-3).join(".") : null;
  }
  return lastTwo;
}

/** Detect PNG IHDR dimensions <= 16x16 (Google s2 returns a 16x16 default globe on unindexed subdomains). */
export function isTinyDefaultPng(body: Uint8Array, contentType: string): boolean {
  if (contentType !== "image/png" || body.byteLength < 24) return false;
  if (
    body[0] !== 0x89 ||
    body[1] !== 0x50 ||
    body[2] !== 0x4e ||
    body[3] !== 0x47 ||
    body[4] !== 0x0d ||
    body[5] !== 0x0a ||
    body[6] !== 0x1a ||
    body[7] !== 0x0a
  ) {
    return false;
  }
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return width <= 16 && height <= 16;
}

async function readBoundedBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const declaredLen = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const stream = response.body;
  if (!stream) {
    const buf = await response.arrayBuffer();
    return buf.byteLength > 0 && buf.byteLength <= maxBytes ? new Uint8Array(buf) : null;
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return null;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function fetchUpstreamImage(
  upstreamUrl: string,
  fetchImpl: typeof fetch,
): Promise<{ body: Uint8Array<ArrayBuffer>; contentType: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  timer.unref?.();
  try {
    const upstream = await fetchImpl(upstreamUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        Accept: "image/png,image/webp,image/jpeg,image/x-icon,image/gif",
      },
    });
    if (!upstream.ok) return null;
    const contentType = (upstream.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!ALLOWED_RASTER_TYPES.has(contentType)) {
      await upstream.body?.cancel().catch(() => undefined);
      return null;
    }
    const body = await readBoundedBody(upstream, MAX_FAVICON_BYTES);
    if (!body) return null;
    return { body, contentType };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function handleLocalFaviconRequest(
  request: Request,
  url: URL,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: NO_STORE_HEADERS });
  }
  const host = normalizePublicFaviconHost(url.searchParams.get("host"));
  if (!host) {
    return new Response(null, { status: 400, headers: NO_STORE_HEADERS });
  }

  const now = Date.now();
  const cached = fetchImpl === fetch ? faviconCache.get(host) : undefined;
  if (cached && cached.expiresAt > now) {
    if (!cached.body) return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
    return new Response(method === "HEAD" ? null : cached.body, {
      status: 200,
      headers: {
        "Content-Type": cached.contentType,
        "Cache-Control": "private, max-age=86400",
        ...SECURITY_HEADERS,
      },
    });
  }

  const apex = extractFaviconApexFallback(host);
  let result = await fetchUpstreamImage(
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`,
    fetchImpl,
  );
  if ((!result || (apex && isTinyDefaultPng(result.body, result.contentType))) && apex && apex !== host) {
    const apexResult = await fetchUpstreamImage(
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(apex)}&sz=64`,
      fetchImpl,
    );
    if (apexResult && (!result || !isTinyDefaultPng(apexResult.body, apexResult.contentType))) {
      result = apexResult;
    }
  }
  if (!result || isTinyDefaultPng(result.body, result.contentType)) {
    const ddgHost = apex ?? host;
    const ddgResult = await fetchUpstreamImage(
      `https://icons.duckduckgo.com/ip3/${encodeURIComponent(ddgHost)}.ico`,
      fetchImpl,
    );
    if (ddgResult) {
      result = ddgResult;
    }
  }

  if (fetchImpl === fetch) {
    if (faviconCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = faviconCache.keys().next().value;
      if (oldest) faviconCache.delete(oldest);
    }
    faviconCache.set(host, {
      body: result?.body ?? null,
      contentType: result?.contentType ?? "",
      expiresAt: now + CACHE_TTL_MS,
    });
  }

  if (!result) {
    return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
  }
  return new Response(method === "HEAD" ? null : result.body, {
    status: 200,
    headers: {
      "Content-Type": result.contentType,
      "Cache-Control": "private, max-age=86400",
      ...SECURITY_HEADERS,
    },
  });
}
