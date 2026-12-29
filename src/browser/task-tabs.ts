import { createHash, randomUUID } from "node:crypto";

// A task is a filter on already-owned tabs, never an access credential.
// Only a scoped digest survives reattachment, as part of the existing tab ID.
export function taskPrefix(client: string, profile: string, task: string): string {
  return "t" + createHash("sha256").update(JSON.stringify([client, profile, task])).digest("hex").slice(0, 24) + "_";
}

export function newTabId(client: string, profile: string, task?: string) {
  return (task ? taskPrefix(client, profile, task) : "") + randomUUID().slice(0, 12);
}
