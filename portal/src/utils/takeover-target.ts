export type TakeoverFocus = { profileId: string; nodeId?: string; handoffId?: string };

export function parseTakeoverFocus(focus: string): TakeoverFocus | null {
  if (!focus.startsWith("takeover:")) return null;
  const id = focus.slice("takeover:".length);
  if (!id.startsWith("[")) return id ? { profileId: id } : null;
  try {
    const value: unknown = JSON.parse(id);
    if (Array.isArray(value) && value.length === 3 &&
        typeof value[0] === "string" && value[0].length > 0 &&
        typeof value[1] === "string" && value[1].length > 0 &&
        typeof value[2] === "string" && /^[a-f0-9-]{36}$/i.test(value[2])) {
      return { nodeId: value[0], profileId: value[1], handoffId: value[2] };
    }
  } catch {
    // Malformed exact handoffs must not fall back to a legacy profile selection.
  }
  return null;
}
