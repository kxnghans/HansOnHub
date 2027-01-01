import fs from "node:fs";
import path from "node:path";
import {
  HANSON_DEFAULT_PORT,
  HansonError,
  getDaemonStatePath,
  getDbPath,
  resolveHansonHome,
} from "../../contracts/index.ts";
import { mergeConfigIntoEnv } from "../../core/config-store.ts";
import { CLI_VERSION, type ParsedCliCommand } from "../args.ts";
import {
  formatJson,
  formatServiceMutation,
  formatServiceStatus,
} from "../format.ts";
import {
  DAEMON_BOOT_POLL_MS,
  DAEMON_BOOT_TIMEOUT_MS,
  type CliRuntimeDeps,
} from "./context.ts";
import {
  ensureDaemonRunning,
  ensurePackagedSetupDaemon,
  isDaemonHealthy,
  openDashboardInBrowser,
  verifyDaemonHome,
} from "./daemon-lifecycle.ts";
import { promptInfisicalScope, runPostLoginOnboarding } from "./onboarding.ts";

export async function runInitCommand(
  parsed: Extract<ParsedCliCommand, { command: "init" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, resolvePort, createClient, context } = deps;
  const [{ formatInitHuman, runInit }, { eligibleManagedSetup }] = await Promise.all([
    import("../init.ts"),
    import("../managed-npm.ts"),
  ]);
  const port = resolvePort(parsed.port);
  const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
  const client = createClient(port);
  let startup: string | undefined;
  const result = await runInit({
    homeDir,
    port,
    auto: parsed.auto,
    chooseProfile: !parsed.auto && !parsed.json && process.stdin.isTTY ? async names => {
      const { createInterface } = await import("node:readline/promises");
      const input = createInterface({ input: process.stdin, output: process.stdout });
      try {
        names.forEach((name, i) => writeOut(String(i + 1) + ". " + name));
        return Number(await input.question("Attach a protected profile by number, or Enter for the default: "));
      } finally { input.close(); }
    } : undefined,
    chooseVault: !parsed.auto && !parsed.json && effectiveEnv.CI !== "true" && process.stdin.isTTY ? async choices => {
      const { createInterface } = await import("node:readline/promises");
      const input = createInterface({ input: process.stdin, output: process.stdout });
      try {
        choices.forEach(({ label }, i) => writeOut(`${i + 1}. ${label}`));
        return Number(await input.question("Set up a local password vault by number, or Enter to skip: "));
      } finally { input.close(); }
    } : undefined,
    configureInfisicalScope: !parsed.auto && !parsed.json && effectiveEnv.CI !== "true" && process.stdin.isTTY ? async () => {
      const { createInterface } = await import("node:readline/promises");
      const input = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await promptInfisicalScope((q) => input.question(q), writeOut);
      } finally { input.close(); }
    } : undefined,
    origin: parsed.origin,
    openDashboard: parsed.openDashboard,
    env: effectiveEnv,
    userHome: context.userHome,
    client,
    ensureDaemon: async () => {
      let daemon: Awaited<ReturnType<typeof ensurePackagedSetupDaemon>>;
      const eligible = parsed.auto && eligibleManagedSetup({
        disabled: parsed.noService,
        nonDefaultContext: Boolean(context.homeDir || context.userHome || context.env || context.fetchImpl || context.platform || context.cliInvocation),
        explicitPort: parsed.port, port, env,
      });
      if (eligible) {
        daemon = await ensurePackagedSetupDaemon({ client, port, homeDir, env, eligible });
      } else {
        daemon = { started: await ensureDaemonRunning({ client, port, homeDir, env }) };
      }
      startup = daemon.startup;
      return daemon.started;
    },
    openBrowser: openDashboardInBrowser,
    cliInvocation: context.cliInvocation,
  });
  if (startup) {
    result.startup = startup;
    result.checklist.pop();
  }
  writeOut(parsed.json ? formatJson(result) : formatInitHuman(result));
  return 0;
}

export async function runVaultCommand(
  parsed: Extract<ParsedCliCommand, { command: "vault" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, writeOut } = deps;
  const {
    bindVaultEntryForCli,
    configureInfisicalApiProvider,
    configureInfisicalCliScope,
    inspectVaultHealth,
    verifyVaultHealth,
  } = await import("../../browser/credential-provider.ts");
  switch (parsed.subcommand) {
    case "status": {
      const vaults = await verifyVaultHealth(homeDir, inspectVaultHealth(homeDir));
      if (parsed.json) {
        writeOut(formatJson({ vaults }));
      } else {
        const lines = ["Local Password Vaults:"];
        for (const v of vaults) {
          const verification = v.verification ?? "unverified";
          const count = typeof v.mappedCount === "number" ? `, ${v.mappedCount} bound` : "";
          lines.push(`  - ${v.label} (${v.id}): ${v.state} [${verification}${count}]${v.setupHint ? ` — ${v.setupHint}` : ""}`);
        }
        writeOut(lines.join("\n"));
      }
      return 0;
    }
    case "connect": {
      const authMode = parsed.authMode;
      const isApi = authMode === "token" || authMode === "universal_auth";
      const result =
        authMode === "token" || authMode === "universal_auth"
          ? configureInfisicalApiProvider(homeDir, {
              ...(parsed.apiUrl ? { apiUrl: parsed.apiUrl } : {}),
              projectId: parsed.projectId,
              environment: parsed.environment,
              folder: parsed.folder,
              authMode,
              ...(authMode === "token"
                ? { token: parsed.token ?? process.env.INFISICAL_TOKEN }
                : {
                    clientId: parsed.clientId ?? process.env.INFISICAL_CLIENT_ID,
                    clientSecret: parsed.clientSecret ?? process.env.INFISICAL_CLIENT_SECRET,
                  }),
            })
          : configureInfisicalCliScope(homeDir, {
              projectId: parsed.projectId,
              environment: parsed.environment,
              folder: parsed.folder,
            });
      const verified = await verifyVaultHealth(homeDir, inspectVaultHealth(homeDir));
      const inf = verified.find((v) => v.id === "infisical");
      const payload = {
        ...result,
        provider: "infisical",
        mode: isApi ? `direct-api:${authMode}` : "cli",
        state: inf?.state ?? "needs_setup",
        verification: inf?.verification ?? "unverified",
        ...(inf?.setupHint ? { setupHint: inf.setupHint } : {}),
      };
      writeOut(
        parsed.json
          ? formatJson(payload)
          : `Connected local Infisical (${isApi ? `Direct API ${authMode}` : "CLI"}, ${result.folder}) — status: ${payload.state} [${payload.verification}]${payload.setupHint ? ` (${payload.setupHint})` : ""}`,
      );
      return 0;
    }
    case "bind": {
      const { SqliteStateStore } = await import("../../core/store.ts");
      const assertEligible = () => {
        if (parsed.profileId === "*") return;
        const dbPath = getDbPath(homeDir);
        if (!fs.existsSync(dbPath)) {
          throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found. Run hansonhub init --auto first.`);
        }
        const store = new SqliteStateStore(dbPath);
        try {
          const profile = store.getProfile(parsed.profileId);
          if (!profile) {
            throw new HansonError("PROFILE_NOT_FOUND", `Profile "${parsed.profileId}" not found.`);
          }
          if (profile.isProtected) {
            throw new HansonError("FORBIDDEN", `Profile "${parsed.profileId}" is protected and cannot accept vault bindings.`);
          }
        } finally {
          store.close();
        }
      };
      const result = await bindVaultEntryForCli(
        homeDir,
        {
          profileId: parsed.profileId,
          origin: parsed.origin,
          key: parsed.key,
          ...(parsed.kind ? { kind: parsed.kind } : {}),
          ...(parsed.username ? { username: parsed.username } : {}),
          ...(parsed.label ? { label: parsed.label } : {}),
          ...(parsed.vault ? { vault: parsed.vault } : {}),
        },
        assertEligible,
      );
      writeOut(
        parsed.json
          ? formatJson(result)
          : result.created
            ? `Bound ${result.kind} "${parsed.key}" (${result.vault}) -> ${result.origin} on profile "${parsed.profileId}".`
            : `Binding already exists for "${parsed.key}" (${result.vault}) -> ${result.origin} on profile "${parsed.profileId}".`,
      );
      return 0;
    }
  }
}

export async function runServiceCommand(
  parsed: Extract<ParsedCliCommand, { command: "service" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, resolvePort, createClient, context } = deps;
  const [
    {
      inspectOsServiceStatus,
      installOsService,
      prepareWindowsServiceStop,
      uninstallOsService,
    },
    {
      inspectManagedNpmSource,
      setManagedNpmServiceOptOut,
      stageManagedNpmProgram,
    },
  ] = await Promise.all([import("../service.ts"), import("../managed-npm.ts")]);
  const port = resolvePort(parsed.port);
  const isolated = homeDir !== path.resolve(resolveHansonHome({ ...env, HANSONHUB_HOME: undefined }));
  if (port !== HANSON_DEFAULT_PORT && !isolated) {
    throw new HansonError("VALIDATION_ERROR", "Use a separate HANSONHUB_HOME for a service on a nondefault port.");
  }
  const serviceOptions = {
    homeDir,
    port,
    dryRun: parsed.dryRun,
    platform: context.platform,
    userHome: context.userHome,
    isolated,
  };
  const hasLiveDaemonState = (): boolean => {
    const statePath = getDaemonStatePath(homeDir);
    if (!fs.existsSync(statePath)) return false;
    try {
      const parsedState = JSON.parse(fs.readFileSync(statePath, "utf8")) as { pid?: unknown };
      const pid = typeof parsedState.pid === "number" ? parsedState.pid : NaN;
      if (!Number.isInteger(pid) || pid <= 0) return true;
      try {
        process.kill(pid, 0);
        return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ESRCH") {
          // Stale daemon.json left behind by an uncleanly terminated process.
          fs.rmSync(statePath, { force: true });
          return false;
        }
        return true;
      }
    } catch {
      return true;
    }
  };
  switch (parsed.subcommand) {
    case "install": {
      if (!parsed.dryRun && (await isDaemonHealthy(createClient(port)) || hasLiveDaemonState())) {
        throw new HansonError("INTERNAL_ERROR", "Stop the running daemon before installing or refreshing its login service.");
      }
      const source = !parsed.dryRun ? inspectManagedNpmSource(CLI_VERSION) : null;
      const result = installOsService({
        ...serviceOptions,
        ...(source ? stageManagedNpmProgram(homeDir, source) : {}),
      });
      if (result.installed) setManagedNpmServiceOptOut(homeDir, false);
      writeOut(formatServiceMutation(result, parsed.json));
      return result.dryRun || result.installed ? 0 : 1;
    }
    case "uninstall": {
      let releaseStopIntent = () => {};
      let removed = false;
      try {
        if (!parsed.dryRun && inspectOsServiceStatus(serviceOptions).definitionExists) {
          const client = createClient(port);
          const daemonStatePath = getDaemonStatePath(homeDir);
          releaseStopIntent = prepareWindowsServiceStop(serviceOptions);
          if (await isDaemonHealthy(client)) {
            await verifyDaemonHome(client, port, homeDir);
            await client.stopDaemon({ stopBrowsers: parsed.withBrowsers === true });
          } else if (hasLiveDaemonState()) {
            throw new HansonError(
              "INTERNAL_ERROR",
              "Daemon state is present but its control endpoint is unreachable. Service registration was left intact."
            );
          }
          const deadline = Date.now() + DAEMON_BOOT_TIMEOUT_MS;
          while (fs.existsSync(daemonStatePath) || await isDaemonHealthy(client)) {
            if (Date.now() >= deadline) {
              throw new HansonError("INTERNAL_ERROR", "Daemon did not stop cleanly. Service registration was left intact.");
            }
            await Bun.sleep(DAEMON_BOOT_POLL_MS);
          }
        }
        const result = uninstallOsService(serviceOptions);
        removed = result.removed;
        if (!parsed.dryRun && !result.failed) setManagedNpmServiceOptOut(homeDir, true);
        writeOut(formatServiceMutation(result, parsed.json));
        return result.failed ? 1 : 0;
      } finally {
        // Retain the stop signal after successful removal until explicit reinstall.
        if (!removed) releaseStopIntent();
      }
    }
    case "status": {
      const status = inspectOsServiceStatus(serviceOptions);
      writeOut(formatServiceStatus(status, parsed.json));
      return 0;
    }
  }
}

export async function runUpdateCommand(
  parsed: Extract<ParsedCliCommand, { command: "update" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, writeOut, context } = deps;
  const {
    checkForUpdates,
    formatPerformUpdateResult,
    formatUpdateResult,
    performUpdate,
  } = await import("../update.ts");
  if (parsed.checkOnly) {
    const result = await checkForUpdates({ fetchImpl: context.fetchImpl });
    writeOut(formatUpdateResult(result, parsed.json));
    return 0;
  }
  const result = await performUpdate({
    fetchImpl: context.fetchImpl,
    homeDir,
  });
  writeOut(formatPerformUpdateResult(result, parsed.json));
  return result.status === "verification_failed" || result.status === "replace_failed" || result.status === "busy"
    ? 1
    : 0;
}

export async function runLoginCommand(
  parsed: Extract<ParsedCliCommand, { command: "login" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, resolvePort, createClient, context } = deps;
  const { formatDeviceCodePrompt, formatLoginResult, runLogin } = await import("../login.ts");
  const result = await runLogin({
    homeDir,
    nodeId: parsed.nodeId,
    consoleUrl: parsed.consoleUrl,
    openBrowser: parsed.openBrowser,
    timeoutMs: parsed.timeoutMs,
    env,
    platform: context.platform,
    fetchImpl: context.fetchImpl,
    sleepImpl: context.sleepImpl,
    nowImpl: context.nowImpl,
    openUrl: context.openBrowser ?? openDashboardInBrowser,
    onDeviceCode: (info) => {
      context.onLoginDeviceCode?.(info);
      if (!parsed.json) {
        writeOut(formatDeviceCodePrompt(info));
      }
    },
  });
  writeOut(formatLoginResult(result, parsed.json));

  const interactiveOnboard =
    !parsed.json &&
    !parsed.noOnboard &&
    env.CI !== "true" &&
    (context.promptQuestion !== undefined || (process.stdin.isTTY && process.stdout.isTTY));

  if (interactiveOnboard) {
    const ask =
      context.promptQuestion ??
      (async (question: string) => {
        const { createInterface } = await import("node:readline/promises");
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
          return await rl.question(question);
        } finally {
          rl.close();
        }
      });
    await runPostLoginOnboarding({
      homeDir,
      port: resolvePort(parsed.port),
      env,
      userHome: context.userHome,
      cliInvocation: context.cliInvocation,
      createClient,
      ask,
      writeOut,
      nonDefaultContext: Boolean(
        context.homeDir || context.userHome || context.env || context.fetchImpl || context.platform || context.cliInvocation
      ),
      explicitPort: parsed.port,
      remoteMcpUrl: result.remoteMcpUrl,
    });
  }
  return 0;
}

export async function runPairCommand(
  parsed: Extract<ParsedCliCommand, { command: "pair" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, context } = deps;
  const { formatPairResult, runPair } = await import("../pair.ts");
  const result = await runPair({
    homeDir,
    nodeId: parsed.nodeId,
    name: parsed.name,
    relayUrl: parsed.relayUrl,
    supabaseUrl: parsed.supabaseUrl,
    anonKey: parsed.anonKey,
    ttlHours: parsed.ttlHours,
    env,
    platform: context.platform,
    fetchImpl: context.fetchImpl,
  });
  writeOut(formatPairResult(result, parsed.json));
  return 0;
}
