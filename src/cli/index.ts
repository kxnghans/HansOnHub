#!/usr/bin/env bun
import { isHansonError } from "../contracts/index.ts";
import { redactSensitiveValue } from "../core/index.ts";
import { parseCliArgs } from "./args.ts";
import { runCliCommand } from "./commands.ts";

/**
 * Main CLI entrypoint for `hansonhub`.
 * Parses argv strictly, executes the requested command, and formats errors without leaking secrets.
 */
async function main(): Promise<void> {
  try {
    const parsed = parseCliArgs(process.argv.slice(2));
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
