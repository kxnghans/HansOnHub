#!/usr/bin/env bun
import { spawn } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assertLoopbackBaseUrl, resolveDefaultHansonHome } from "./daemon-client.ts";
import { createWiredTrayController, HeadlessJsonTrayAdapter } from "./tray-controller.ts";

export interface TrayCliArgs {
  homeDir: string;
  once: boolean;
  json: boolean;
  watch: boolean;
  help: boolean;
}

export function parseTrayCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): TrayCliArgs {
  let homeDir = resolveDefaultHansonHome(env);
  let once = false;
  let json = false;
  let watch = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--once") {
      once = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--watch") {
      watch = true;
    } else if (arg === "--home") {
      const value = argv[i + 1];
      if (!value || value.startsWith("-")) {
        throw new Error("Missing directory path after --home");
      }
      homeDir = value;
      i += 1;
    } else if (arg !== undefined) {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!once && !watch && !help) {
    once = true;
  }
  return { homeDir, once, json, watch, help };
}

export function openLoopbackPortalUrl(rawUrl: string): void {
  const parsed = new URL(rawUrl);
  assertLoopbackBaseUrl(parsed.origin);
  const safeUrl = parsed.toString();

  if (process.platform === "darwin") {
    const child = spawn("open", [safeUrl], { detached: true, stdio: "ignore" });
    child.unref();
    return;
  }
  if (process.platform === "win32") {
    const child = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", safeUrl], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    return;
  }
  const child = spawn("xdg-open", [safeUrl], { detached: true, stdio: "ignore" });
  child.unref();
}

function printHelp(): void {
  process.stdout.write(
    [
      "HansOnHub Desktop Tray Companion",
      "",
      "Usage:",
      "  hansonhub-tray [--home <dir>] --once [--json]",
      "  hansonhub-tray [--home <dir>] --watch",
      "",
      "Options:",
      "  --home <dir>   Override HANSONHUB_HOME directory",
      "  --once         Fetch one status snapshot and exit",
      "  --json         Emit structured JSON menu snapshot (for SwiftBar/Waybar)",
      "  --watch        Stream live NDJSON menu updates from /api/events SSE",
      "  --help, -h     Show this help message",
      "",
    ].join("\n"),
  );
}

export async function runTrayCli(
  argv: readonly string[],
  options?: {
    env?: NodeJS.ProcessEnv;
    writeLine?: (line: string) => void;
    fetchImpl?: typeof fetch;
  },
): Promise<number> {
  let args: TrayCliArgs;
  try {
    args = parseTrayCliArgs(argv, options?.env);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Invalid arguments";
    process.stderr.write(`${message}\n`);
    return 1;
  }

  if (args.help) {
    printHelp();
    return 0;
  }

  const writeLine = options?.writeLine ?? ((line: string) => process.stdout.write(`${line}\n`));

  if (args.once && !args.watch) {
    const capturedLines: string[] = [];
    const adapter = new HeadlessJsonTrayAdapter({
      writeLine: (line) => capturedLines.push(line),
    });
    const { controller } = createWiredTrayController({
      homeDir: args.homeDir,
      fetchImpl: options?.fetchImpl,
      adapter,
      openUrl: openLoopbackPortalUrl,
    });
    const menu = await controller.start({ watch: false });
    await controller.stop();

    if (args.json) {
      const latestLine = capturedLines[capturedLines.length - 1];
      if (latestLine !== undefined) {
        writeLine(latestLine);
      }
    } else {
      writeLine(`${menu.title} [${menu.badge}]`);
    }
    return 0;
  }

  const adapter = new HeadlessJsonTrayAdapter({ writeLine });
  const { controller } = createWiredTrayController({
    homeDir: args.homeDir,
    fetchImpl: options?.fetchImpl,
    adapter,
    openUrl: openLoopbackPortalUrl,
    onError: (message) => {
      process.stderr.write(`[tray] ${message}\n`);
    },
  });

  await controller.start({ watch: true });

  await new Promise<void>((resolve) => {
    const handleSignal = () => {
      process.removeListener("SIGINT", handleSignal);
      process.removeListener("SIGTERM", handleSignal);
      void controller.stop().finally(resolve);
    };
    process.on("SIGINT", handleSignal);
    process.on("SIGTERM", handleSignal);
  });

  return 0;
}

const isMainModule =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  void runTrayCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
