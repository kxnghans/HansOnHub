import {
  HansonError,
  buildRemoteMcpUrl,
  createDisabledRelayStatus,
  parseRelayConfig,
  type RelayStatusSummary,
} from "../../contracts/index.ts";
import { relayDiagnostics } from "../../contracts/relay";
import {
  getConfigPath,
  isSecretConfigKey,
  listLocalPeerNodes,
  mergeConfigIntoEnv,
  peerAdminTokenKey,
  readLocalConfig,
  removeLocalPeerNode,
  resolveKeychainBackend,
  summarizeConfig,
  upsertLocalPeerNode,
  validateConfigValue,
  writeLocalConfig,
  type LocalConfig,
} from "../../core/config-store.ts";
import type { ParsedCliCommand } from "../args.ts";
import {
  formatCloudStatus,
  formatConfigGet,
  formatConfigList,
  formatConnection,
  formatJson,
  formatRelayStatus,
} from "../format.ts";
import type { CliRuntimeDeps } from "./context.ts";
import { readAdminTokenSafe } from "./daemon-lifecycle.ts";

export async function runCloudCommand(
  parsed: Extract<ParsedCliCommand, { command: "cloud" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, context } = deps;
  const { SupabaseControlPlaneClient, buildCloudStatus, resolveCloudConfig } = await import("../../cloud/index.ts");
  const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
  const config = resolveCloudConfig(effectiveEnv);
  if (config === null) {
    // Guest Mode default: never perform outbound network calls.
    writeOut(formatCloudStatus(buildCloudStatus(null), parsed.json));
    return 0;
  }
  const status = parsed.check
    ? await new SupabaseControlPlaneClient(config, {
        fetchImpl: context.fetchImpl,
      }).healthCheck()
    : buildCloudStatus(config);
  writeOut(formatCloudStatus(status, parsed.json));
  return parsed.check && status.reachable === false ? 1 : 0;
}

export async function runRelayCommand(
  parsed: Extract<ParsedCliCommand, { command: "relay" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, createClient } = deps;
  const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
  let relayStatus: RelayStatusSummary | null = null;
  const adminToken = readAdminTokenSafe(homeDir);
  if (adminToken) {
    try {
      const daemonStatus = await createClient(parsed.port).status();
      if (daemonStatus.relay) {
        relayStatus = daemonStatus.relay;
      }
    } catch {
      // Daemon may be stopped; fall back to secret-free local env/config inspection.
    }
  }

  if (!relayStatus) {
    const config = parseRelayConfig(effectiveEnv);
    relayStatus = config
      ? {
          enabled: true,
          state: "disconnected",
          relayOrigin: config.relayUrl,
          nodeId: config.nodeId,
          remoteMcpUrl: buildRemoteMcpUrl(config.relayUrl, config.nodeId),
          lastConnectedAt: null,
          lastError: "Daemon not running",
        }
      : createDisabledRelayStatus();
  }

  writeOut(formatRelayStatus(relayStatus, parsed.json));
  return 0;
}

export async function runDoctorCommand(
  parsed: Extract<ParsedCliCommand, { command: "doctor" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, resolvePort, createClient, context } = deps;
  const { formatDoctorHuman, runDoctor } = await import("../doctor.ts");
  const effectiveEnv = mergeConfigIntoEnv(homeDir, env);
  const report = await runDoctor({
    homeDir,
    port: resolvePort(parsed.port),
    fix: parsed.fix,
    env: effectiveEnv,
    userHome: context.userHome,
    platform: context.platform,
    fetchImpl: context.fetchImpl,
  });
  const client = createClient(parsed.port);
  const daemon = await client.status().catch(() => undefined);
  if (daemon?.relay) {
    const info = relayDiagnostics(daemon.relay, daemon.version);
    report.checks.push({
      name: "connection",
      status: info.capabilitySkew ? "warn" : "ok",
      summary: formatConnection(info),
      details: { ...info, negotiatedRelayCapabilities: info.negotiatedRelayCapabilities?.join(",") ?? null },
    });
  }
  const warning = daemon?.runtimeWarning;
  if (warning) report.checks.push({ name: "Runtime", status: "warn", summary: warning });
  const profiles = await client.listProfiles().catch(() => []);
  let consoleErrors = 0;
  let networkErrors = 0;
  for (const profile of profiles) {
    if ("consoleErrors" in profile && typeof profile.consoleErrors === "number") consoleErrors += profile.consoleErrors;
    if ("networkErrors" in profile && typeof profile.networkErrors === "number") networkErrors += profile.networkErrors;
  }
  if (profiles.length) {
    report.checks.push({
      name: "Browser tabs",
      status: "ok",
      details: { consoleErrors, networkErrors },
      summary: [consoleErrors, "console errors and", networkErrors, "failed requests across open agent tabs"].join(" "),
    });
  }
  writeOut(parsed.json ? formatJson(report) : formatDoctorHuman(report));
  return report.ok ? 0 : 1;
}

export async function runConfigCommand(
  parsed: Extract<ParsedCliCommand, { command: "config" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, context } = deps;
  const platform = context.platform ?? process.platform;
  const backend = resolveKeychainBackend(homeDir, env, platform);

  switch (parsed.subcommand) {
    case "list": {
      const summary = summarizeConfig(homeDir, env, backend);
      writeOut(formatConfigList(summary, parsed.json));
      return 0;
    }
    case "get": {
      if (isSecretConfigKey(parsed.key)) {
        const configured = backend.getSecret(parsed.key) !== null;
        writeOut(
          formatConfigGet(
            {
              key: parsed.key,
              secret: true,
              configured,
              keychainBackend: backend.kind,
            },
            parsed.json
          )
        );
        return 0;
      }
      const config = readLocalConfig(homeDir);
      const value = config[parsed.key] ?? null;
      writeOut(
        formatConfigGet(
          {
            key: parsed.key,
            secret: false,
            configured: value !== null,
            value,
          },
          parsed.json
        )
      );
      return 0;
    }
    case "set": {
      const validated = validateConfigValue(parsed.key, parsed.value);
      if (isSecretConfigKey(parsed.key)) {
        backend.setSecret(parsed.key, String(validated));
        writeOut(
          parsed.json
            ? formatJson({
                key: parsed.key,
                secret: true,
                configured: true,
                keychainBackend: backend.kind,
              })
            : `Stored secret "${parsed.key}" securely in ${backend.kind}.`
        );
        return 0;
      }
      const current = readLocalConfig(homeDir);
      const next: LocalConfig = { ...current, [parsed.key]: validated };
      writeLocalConfig(homeDir, next);
      writeOut(
        parsed.json
          ? formatJson({
              key: parsed.key,
              secret: false,
              value: validated,
              configPath: getConfigPath(homeDir),
            })
          : `Saved ${parsed.key} = ${String(validated)} in ${getConfigPath(homeDir)}`
      );
      return 0;
    }
    case "unset": {
      if (isSecretConfigKey(parsed.key)) {
        const removed = backend.deleteSecret(parsed.key);
        writeOut(
          parsed.json
            ? formatJson({
                key: parsed.key,
                secret: true,
                removed,
                keychainBackend: backend.kind,
              })
            : removed
              ? `Removed secret "${parsed.key}" from ${backend.kind}.`
              : `Secret "${parsed.key}" was not configured in ${backend.kind}.`
        );
        return 0;
      }
      const current = readLocalConfig(homeDir);
      const hadKey = current[parsed.key] !== undefined;
      const next: LocalConfig = { ...current };
      delete next[parsed.key];
      writeLocalConfig(homeDir, next);
      writeOut(
        parsed.json
          ? formatJson({
              key: parsed.key,
              secret: false,
              removed: hadKey,
              configPath: getConfigPath(homeDir),
            })
          : hadKey
            ? `Removed "${parsed.key}" from ${getConfigPath(homeDir)}`
            : `"${parsed.key}" was not configured in ${getConfigPath(homeDir)}`
      );
      return 0;
    }
  }
}

export async function runPeerCommand(
  parsed: Extract<ParsedCliCommand, { command: "peer" }>,
  deps: CliRuntimeDeps
): Promise<number> {
  const { homeDir, env, writeOut, context } = deps;
  const platform = context.platform ?? process.platform;
  const backend = resolveKeychainBackend(homeDir, env, platform);
  const { invalidatePeerProbeCache, probeLocalPeerNodes } = await import("../../server/peer-probe.ts");

  switch (parsed.subcommand) {
    case "list": {
      const peers = await probeLocalPeerNodes(homeDir, {
        force: true,
        fetchImpl: context.fetchImpl,
        keychain: backend,
      });
      if (parsed.json) {
        writeOut(formatJson({ peers }));
      } else if (peers.length === 0) {
        writeOut(
          'No off-the-grid peer devices saved. Add one with: hansonhub peer add "Office PC" --url https://host.tailnet.ts.net'
        );
      } else {
        const lines = ["Off-the-Grid Peer Devices:"];
        for (const p of peers) {
          const ver = p.version ? ` v${p.version}` : "";
          const vaults = p.vaultStates?.length
            ? ` · vaults: ${p.vaultStates.filter((v) => v.state === "ready").map((v) => v.id).join(", ") || "none ready"}`
            : "";
          const seen = p.lastSeenAt ? ` · last seen ${p.lastSeenAt}` : "";
          lines.push(`  - ${p.name} (${p.id}): ${p.status} [${p.transport}${ver}] ${p.url}${vaults}${seen}`);
        }
        writeOut(lines.join("\n"));
      }
      return 0;
    }

    case "add": {
      const parsedUrl = new URL(parsed.url);
      const inferredTransport =
        parsed.transport ??
        (parsedUrl.hostname.toLowerCase().endsWith(".ts.net")
          ? "tailscale"
          : parsedUrl.protocol === "http:"
            ? "lan"
            : "tunnel");
      let token = parsed.token;
      if (parsed.tokenStdin) {
        const chunks: Buffer[] = [];
        for await (const chunk of process.stdin) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        const stdinToken = Buffer.concat(chunks).toString("utf8").trim();
        if (stdinToken.length < 8 || stdinToken.length > 512) {
          throw new HansonError("VALIDATION_ERROR", "Peer admin token from stdin must be 8-512 characters");
        }
        token = stdinToken;
      }
      const existingForId = parsed.id
        ? listLocalPeerNodes(homeDir).find((entry) => entry.id === parsed.id)
        : undefined;
      if (existingForId && existingForId.url !== parsed.url && !token) {
        const hadCredential = Boolean(
          backend.getSecret(peerAdminTokenKey(existingForId.id, existingForId.url)) ??
            backend.getSecret(peerAdminTokenKey(existingForId.id))
        );
        if (hadCredential) {
          throw new HansonError(
            "VALIDATION_ERROR",
            "Peer URL changed; provide a replacement admin token via --token-stdin (or remove and re-add the peer)."
          );
        }
      }
      const { peer, urlChanged, previousUrl } = upsertLocalPeerNode(homeDir, {
        ...(parsed.id ? { id: parsed.id } : {}),
        name: parsed.name,
        url: parsed.url,
        transport: inferredTransport,
      });
      if (urlChanged && previousUrl) {
        try {
          backend.deleteSecret(peerAdminTokenKey(peer.id, previousUrl));
          backend.deleteSecret(peerAdminTokenKey(peer.id));
        } catch {
          // Best-effort cleanup of previous endpoint credential.
        }
      }
      if (token) {
        backend.setSecret(peerAdminTokenKey(peer.id, peer.url), token);
      }
      invalidatePeerProbeCache(homeDir);
      const probed = await probeLocalPeerNodes(homeDir, {
        force: true,
        fetchImpl: context.fetchImpl,
        keychain: backend,
      });
      const live = probed.find((item) => item.id === peer.id);
      if (parsed.json) {
        writeOut(
          formatJson({
            peer: live ?? peer,
            tokenStored: Boolean(token || live?.hasAdminToken),
            configPath: getConfigPath(homeDir),
          })
        );
      } else {
        const statusText = live ? live.status : "saved";
        writeOut(
          `Saved peer "${peer.name}" (${peer.id}) -> ${peer.url} [${peer.transport}, ${statusText}]${
            token ? ` (admin token stored in ${backend.kind})` : ""
          }`
        );
      }
      return 0;
    }

    case "remove": {
      const existingPeer = listLocalPeerNodes(homeDir).find((entry) => entry.id === parsed.peerId);
      const removed = removeLocalPeerNode(homeDir, parsed.peerId);
      let tokenRemoved = false;
      try {
        if (existingPeer) {
          tokenRemoved = backend.deleteSecret(peerAdminTokenKey(parsed.peerId, existingPeer.url)) || tokenRemoved;
        }
        tokenRemoved = backend.deleteSecret(peerAdminTokenKey(parsed.peerId)) || tokenRemoved;
      } catch {
        // Best-effort keychain cleanup.
      }
      invalidatePeerProbeCache(homeDir);
      if (parsed.json) {
        writeOut(formatJson({ id: parsed.peerId, removed, tokenRemoved }));
      } else {
        writeOut(
          removed
            ? `Removed peer "${parsed.peerId}" from ${getConfigPath(homeDir)}.`
            : `Peer "${parsed.peerId}" was not found.`
        );
      }
      return 0;
    }
  }
}
