#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { openLoopbackPortalUrl, parseTrayCliArgs } from "./cli-entry.ts";
import { createWiredTrayController } from "./tray-controller.ts";
import type { TrayMenuAction, TrayMenuItem } from "./types.ts";

if (process.platform !== "darwin") throw new Error("The menu bar host requires macOS.");
const {homeDir} = parseTrayCliArgs(process.argv.slice(2));
const host = spawn("/usr/bin/swift", [fileURLToPath(new URL("../macos/main.swift", import.meta.url))],
  {stdio:["pipe","pipe","inherit"]});
const actions = new Map<string, TrayMenuAction>();
function rows(items: TrayMenuItem[]): object[] {
  return items.map(item => {
    if (item.kind === "submenu") return {...item, items: item.enabled ? rows(item.items) : []};
    if (item.kind !== "action") return item;
    const token = crypto.randomUUID();
    if (item.enabled) actions.set(token, item.action);
    return {kind:item.kind, label:item.label, detail:item.detail, enabled:item.enabled, token};
  });
}

const {controller} = createWiredTrayController({
  homeDir, openUrl: openLoopbackPortalUrl,
  adapter: {
    render(menu) {
      if (!host.stdin.writable) return;
      actions.clear();
      host.stdin.write(JSON.stringify({...menu, items:rows(menu.items)}) + "\n");
    },
    dispose() { host.stdin.end(); },
  },
});
const stop = () => { void controller.stop(); };
host.once("close", code => { process.exitCode = code ?? 1; stop(); });
host.once("error", stop);
host.stdin.on("error", stop);
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
createInterface({input:host.stdout}).on("line", token => {
  const action = actions.get(token);
  if (!action) return;
  actions.delete(token);
  void controller.handleAction(action);
});
await controller.start({watch:true});
