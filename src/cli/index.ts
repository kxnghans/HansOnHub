#!/usr/bin/env bun
import { version } from "../../package.json";

/**
 * Main CLI entrypoint for `hansonhub`.
 * Fast-paths `--version`/`--help` without importing runtime, browser, SQLite, or MCP modules,
 * then lazily loads `commands.ts` only for real command execution.
 */
async function main(): Promise<void> {
  try {
    const args = process.argv.slice(2);
    const first = args[0];

    if (first === "start" && args[1] === "--foreground" && process.platform !== "win32" &&
        process.env.HANSONHUB_MANAGED_RUNTIME === "1" && process.env.HANSONHUB_HOME &&
        /[/\\]bun$/i.test(process.execPath)) {
      const { nextServiceProgram } = await import("./service-release");
      const program = nextServiceProgram(process.env.HANSONHUB_HOME, version);
      if (program) process.execve!(program, [program, ...args], process.env as Record<string,string>);
    }

    if (first === "__service-supervise") {
      const port = Number(args[1]);
      const home = process.env.HANSONHUB_HOME;
      if (
        process.platform !== "win32" || process.env.HANSONHUB_SERVICE !== "1" ||
        !home || args.length !== 2 || !Number.isInteger(port) || port < 1 || port > 65_535
      ) {
        console.error("Invalid Windows service launcher configuration.");
        process.exit(1);
      }
      const { runWindowsService } = await import("./service-supervisor.ts");
      process.exit(await runWindowsService(port, home));
    }

    if (first === "--version" || first === "-v" || first === "version") {
      console.log(version);
      return;
    }

    if (
      !first ||
      first === "help" ||
      first === "--help" ||
      first === "-h" ||
      args.slice(1).includes("--help") ||
      args.slice(1).includes("-h")
    ) {
      const { formatHelp } = await import("./args.ts");
      console.log(formatHelp());
      return;
    }

    const [{ parseCliArgs }, { runCliCommand }] = await Promise.all([
      import("./args.ts"),
      import("./commands.ts"),
    ]);
    const parsed = parseCliArgs(args);
    const exitCode = await runCliCommand(parsed);
    if (exitCode !== 0 || (parsed.command === "start" && parsed.foreground)) {
      process.exit(exitCode);
    }
  } catch (err) {
    const [{ isHansonError }, { redactSensitiveValue }] = await Promise.all([
      import("../contracts/schemas.ts"),
      import("../core/redaction.ts"),
    ]);
    if (isHansonError(err)) {
      console.error(`[${err.code}] ${redactSensitiveValue(err.message)}`);
    } else if (err instanceof Error) {
      console.error(`[INTERNAL_ERROR] ${redactSensitiveValue(err.message)}`);
    } else {
      console.error("[INTERNAL_ERROR] Unexpected CLI failure");
    }
    process.exit(1);
  }
}

void main();
