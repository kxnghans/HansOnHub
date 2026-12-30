export interface VaultSearchCandidate {
  id: string;
  provider: string;
  username: string | null;
  label?: string;
  kind?: "login" | "secret";
  host?: string;
  hosts?: readonly string[];
  hasTotp?: boolean;
  scope?: "origin" | "search";
}

const COMPOUND_TLDS = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk",
  "com.au", "net.au", "org.au",
  "co.nz", "co.jp", "co.kr", "co.in", "com.br", "com.mx", "com.sg",
]);

export function extractSiteBrand(hostname: string): { host: string; base: string; brand: string } {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 1) return { host, base: host, brand: host };
  const lastTwo = parts.slice(-2).join(".");
  const baseParts = parts.length >= 3 && COMPOUND_TLDS.has(lastTwo) ? parts.slice(-3) : parts.slice(-2);
  const base = baseParts.join(".");
  const brand = baseParts[0] ?? host;
  return { host, base, brand };
}

function tokenize(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** Bounded Optimal String Alignment (Damerau-Levenshtein) distance with early exit. */
export function boundedEditDistance(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  if (m === 0) return n;
  if (n === 0) return m;

  let prevPrev = new Array<number>(n + 1).fill(0);
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        val = Math.min(val, prevPrev[j - 2]! + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n]!;
}

function matchesAcronym(needle: string, words: readonly string[]): boolean {
  if (needle.length < 2 || needle.length > words.length) return false;
  let wi = 0;
  for (let ni = 0; ni < needle.length; ni += 1) {
    const ch = needle[ni]!;
    let found = false;
    while (wi < words.length) {
      const word = words[wi++]!;
      if (word.startsWith(ch)) {
        found = true;
        break;
      }
    }
    if (!found) return false;
  }
  return true;
}

function scoreTokenAgainstWords(
  token: string,
  words: readonly string[],
  compactHaystack: string,
  rawHaystack: string,
): number {
  if (rawHaystack.includes(token)) {
    if (words.includes(token)) return 75;
    if (words.some((w) => w.startsWith(token))) return 60;
    return 45;
  }
  if (token.length >= 3 && compactHaystack.includes(token)) {
    return 48;
  }
  if (matchesAcronym(token, words)) {
    return 42;
  }
  if (token.length >= 3) {
    const maxDist = token.length >= 6 ? 2 : 1;
    let best = maxDist + 1;
    for (const word of words) {
      // Compare against full word or matching-length prefix so partial typos ("pixis" -> "pixieset") hit.
      const candidates = word.length > token.length + maxDist ? [word, word.slice(0, token.length + 1)] : [word];
      for (const cand of candidates) {
        const d = boundedEditDistance(token, cand, maxDist);
        if (d < best) best = d;
        if (best === 1) break;
      }
      if (best === 1) break;
    }
    if (best <= maxDist) return best === 1 ? 32 : 18;
  }
  return 0;
}

export function isSmartSiteSuggestion(item: VaultSearchCandidate, currentHost: string): boolean {
  const site = extractSiteBrand(currentHost);
  if (!site.host) return false;
  const itemHosts = (item.hosts?.length ? item.hosts : item.host ? [item.host] : []).map((h) => h.toLowerCase());
  for (const h of itemHosts) {
    if (h === site.host || h === site.base || h.endsWith(`.${site.base}`) || site.host.endsWith(`.${h}`)) {
      return true;
    }
  }
  if (site.brand.length < 4) return false;
  const words = tokenize([item.label ?? "", item.username ?? "", ...itemHosts].join(" "));
  return words.some((w) => w === site.brand || w.startsWith(site.brand));
}

export function rankVaultSearchItems<T extends VaultSearchCandidate>(
  items: readonly T[],
  rawQuery: string,
  currentHost: string,
  limit = 30,
): T[] {
  const normalized = rawQuery.trim().toLowerCase();
  const tokens = tokenize(normalized);
  const compactQuery = normalized.replace(/[^a-z0-9]/g, "");
  const site = extractSiteBrand(currentHost);
  const seen = new Set<string>();
  const scored: Array<{ item: T; score: number; tie: string }> = [];

  for (const item of items) {
    const dedupeKey = `${item.provider.toLowerCase()}\0${item.id}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const label = (item.label ?? "").toLowerCase();
    const username = (item.username ?? "").toLowerCase();
    const provider = item.provider.toLowerCase();
    const itemHosts = (item.hosts?.length ? item.hosts : item.host ? [item.host] : []).map((h) => h.toLowerCase());
    const rawHaystack = [label, username, provider, ...itemHosts].filter(Boolean).join(" ");
    const compactHaystack = rawHaystack.replace(/[^a-z0-9]/g, "");
    const words = tokenize(rawHaystack);

    let queryScore = 0;
    if (tokens.length > 0) {
      let allMatched = true;
      for (const tok of tokens) {
        const s = scoreTokenAgainstWords(tok, words, compactHaystack, rawHaystack);
        if (s === 0) {
          allMatched = false;
          break;
        }
        queryScore += s;
      }
      if (!allMatched) {
        // Fallback: separator-agnostic full query match (e.g. "stripelive" -> "STRIPE_LIVE_SECRET_KEY")
        if (compactQuery.length >= 4 && compactHaystack.includes(compactQuery)) {
          queryScore = 50;
        } else if (compactQuery.length >= 4) {
          const maxD = compactQuery.length >= 7 ? 2 : 1;
          const d = words.reduce((min, w) => Math.min(min, boundedEditDistance(compactQuery, w, maxD)), maxD + 1);
          if (d <= maxD) queryScore = d === 1 ? 30 : 16;
          else continue;
        } else {
          continue;
        }
      }
      if (label === normalized || username === normalized || itemHosts.includes(normalized)) {
        queryScore += 100;
      } else if (label.startsWith(normalized) || username.startsWith(normalized) || itemHosts.some((h) => h.startsWith(normalized))) {
        queryScore += 40;
      }
    }

    let contextScore = 0;
    if (site.host) {
      if (itemHosts.some((h) => h === site.host)) contextScore += 90;
      else if (itemHosts.some((h) => h === site.base || h.endsWith(`.${site.base}`))) contextScore += 55;
      else if (site.brand.length >= 4 && words.some((w) => w === site.brand || w.startsWith(site.brand))) {
        contextScore += 35;
      }
    }
    if (item.kind !== "secret") contextScore += 4;

    scored.push({
      item,
      score: queryScore * 2 + contextScore,
      tie: label || username || provider,
    });
  }

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.tie.localeCompare(b.tie)));
  return scored.slice(0, limit).map((entry) => entry.item);
}
