#!/usr/bin/env bun
import { isHansonError } from "../contracts/index.ts";
import { redactSensitiveValue } from "../core/index.ts";
import { parseCliArgs } from "./args.ts";
import { runCliCommand } from "./commands.ts";
import { runWindowsService } from "./service-supervisor.ts";

/**
 * Main CLI entrypoint for `hansonhub`.
 * Parses argv strictly, executes the requested command, and formats errors without leaking secrets.
 */
async function main(): Promise<void> {
  try {
    const args = process.argv.slice(2);
    if (args[0] === "__service-supervise") {
      const port = Number(args[1]);
      const home = process.env.HANSONHUB_HOME;
      if (
        process.platform !== "win32" || process.env.HANSONHUB_SERVICE !== "1" ||
        !home || args.length !== 2 || !Number.isInteger(port) || port < 1 || port > 65_535
      ) {
        console.error("Invalid Windows service launcher configuration.");
        process.exit(1);
      }
      process.exit(await runWindowsService(port, home));
    }
    const parsed = parseCliArgs(args);
    const exitCode = await runCliCommand(parsed);
    if (exitCode !== 0) {
      process.exit(exitCode);
    }
  } catch (err) {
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
