/**
 * Zero-dependency SSRF hostname classifier shared by daemon contracts and Portal UI
 * without pulling Zod into browser bundles.
 */
export type SsrfHostClassification = "allowed" | "loopback" | "private_ip";

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function classifyIpv4Octets(a: number, b: number, _c: number, _d: number): SsrfHostClassification {
  if (a === 127) return "loopback";
  if (
    a === 0 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  ) {
    return "private_ip";
  }
  return "allowed";
}

function parseIpv6Groups(raw: string): number[] | null {
  const withoutZone = raw.split("%")[0] ?? "";
  if (!withoutZone) return null;

  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.includes(".")) {
    const octets = parseIpv4Octets(normalized.slice(lastColon + 1));
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = normalized.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const values: number[] = [];
    for (const part of segment.split(":")) {
      if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
      values.push(Number.parseInt(part, 16));
    }
    return values;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegment(doubleColonParts[0] ?? "");
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegment(doubleColonParts[0] ?? "");
  const right = parseSegment(doubleColonParts[1] ?? "");
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

/**
 * Classify a URL hostname for SSRF protection across loopback, RFC 1918 private IPs,
 * link-local/metadata ranges, and IPv6 ULA/link-local/IPv4-mapped literals.
 */
export function classifySsrfHostname(hostname: string): SsrfHostClassification {
  let host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (!host) return "private_ip";
  if (host === "localhost" || host.endsWith(".localhost")) return "loopback";

  const ipv4 = parseIpv4Octets(host);
  if (ipv4) return classifyIpv4Octets(ipv4[0], ipv4[1], ipv4[2], ipv4[3]);

  if (host.includes(":")) {
    const groups = parseIpv6Groups(host);
    if (!groups || groups.every((g) => g === 0)) return "private_ip";
    if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return "loopback";
    if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
      const g6 = groups[6] ?? 0;
      const g7 = groups[7] ?? 0;
      return classifyIpv4Octets((g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff);
    }
    const g0 = groups[0] ?? 0;
    if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xfe00) === 0xfc00) return "private_ip";
  }

  return "allowed";
}

/** Return true when `hostname` is blocked by default SSRF rules. */
export function isSsrfBlockedHostname(
  hostname: string,
  options?: { allowLoopback?: boolean }
): boolean {
  const classification = classifySsrfHostname(hostname);
  if (classification === "private_ip") return true;
  if (classification === "loopback") return !(options?.allowLoopback ?? false);
  return false;
}
