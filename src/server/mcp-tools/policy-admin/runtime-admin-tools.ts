import { z } from "zod";
import { taskPrefix } from "../../../browser/task-tabs";
import {
  allowedVaultPluginScope,
  listReviewedVaultAdapters,
  proposeVaultPlugin,
  VaultPluginWriteSchema,
  VaultPluginIdSchema,
} from "../../../browser/vault-plugin-proposals";
import { resolveViewportSpec } from "../../../browser/page-ops";
import { resolveControls } from "../../../contracts/controls";
import { ManageTabsInputSchema } from "@hansonhub/contracts/schemas";
import {
  HansonError,
  SafeIdentifierSchema,
  SetViewportInputSchema,
  isHansonError,
  parseCanonicalOrigin,
} from "../../../contracts/index.ts";
import {
  jsonTextResult,
  parseToolInput,
  type McpToolRegistrationContext,
} from "../shared";

export function registerRuntimeAdminTools(ctx: McpToolRegistrationContext): void {
  const {
    server,
    catalog,
    clientId,
    store,
    policy,
    browser,
    homeDir,
    onPendingRequestCreated,
    handleToolError,
    portalUrl,
    observedTakeoverUrl,
    assertProfileVisible,
    throwNavigationDenied,
    advanced,
    disabled,
  } = ctx;

  // Built-in set_viewport — always allowed, no permission toggle
  catalog.set("set_viewport", server.registerTool(
    "set_viewport",
    {
      title: "Set Viewport",
      description:
        "Resize this client's active browser tab viewport (presets: mobile/tablet/desktop/reset or custom width/height) and/or apply CDP emulation overrides (color_scheme, reducedMotion, offline, timezoneId, locale). Always allowed.",
      inputSchema: SetViewportInputSchema.shape,
    },
    async (args) => {
      const targetProfile = (args.profile ?? args.profileId ?? "").trim();
      try {
        const parsed = parseToolInput(SetViewportInputSchema, args);
        const profileId = (parsed.profile ?? parsed.profileId ?? "").trim();
        if (!profileId) {
          throw new HansonError("VALIDATION_ERROR", "profile is required");
        }
        assertProfileVisible(profileId, true);
        const viewportOptions = {
          tabId: parsed.tabId,
          width: parsed.width,
          height: parsed.height,
          preset: parsed.preset,
          is_mobile: parsed.is_mobile,
          device_scale_factor: parsed.device_scale_factor,
          popupIndex: parsed.popupIndex,
          color_scheme: parsed.color_scheme,
          reducedMotion: parsed.reducedMotion,
          offline: parsed.offline,
          timezoneId: parsed.timezoneId,
          locale: parsed.locale,
        };
        resolveViewportSpec(viewportOptions);
        if (!browser.setViewport) {
          throw new HansonError("INTERNAL_ERROR", "Viewport resize is unavailable on this runtime");
        }
        const result = await browser.setViewport(clientId, profileId, viewportOptions);

        store.appendAudit({
          clientId,
          profileId,
          action: "mcp.set_viewport",
          origin: null,
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonTextResult(result);
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: targetProfile || null,
          action: "mcp.set_viewport",
          origin: null,
        });
      }
    }
  ));

  // Keep the lifecycle a single typed tool; the runtime revalidates ownership on every call.
  if (browser.listTabs && browser.openTab && browser.switchTab && browser.closeTab) {
    catalog.set("manage_tabs", server.registerTool(
      "manage_tabs",
      {
        title: "Manage Browser Tabs",
        description:
          "List, open, switch, or close this client's tabs within one approved profile (owned tabs persist across daemon restarts, up to 8/profile). Tabs in one profile share cookies and storage. Pass activate: false on action='open' for background parallel tabs, focus: true on action='switch' to bring a visible tab forward safely, and expectedOrigin on action='close' to guard against mid-flight navigation. On unprotected managed profiles, list also surfaces idle unownedTabs; if the user explicitly asked to close an exact idle unowned tab, pass confirmUnowned: true (otherwise confirm in chat first). Other active MCP clients' tabs and Protected/external operator tabs are never exposed or touched.",
        inputSchema: ManageTabsInputSchema.shape,
      },
      async (args) => {
        try {
          const { profile } = assertProfileVisible(args.profileId, true);
          if ((args.action === "open") !== Boolean(args.url) ||
              (["switch", "close"].includes(args.action)) !== Boolean(args.tabId)) {
            throw new HansonError("VALIDATION_ERROR", "Use url only for open, or tabId only for switch or close.");
          }
          const prefix = args.taskId && taskPrefix(clientId, profile.id, args.taskId);
          if (prefix && args.tabId && !args.tabId.startsWith(prefix)) {
            throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Tab does not belong to this task.");
          }
          let result: unknown;
          switch (args.action) {
            case "list": {
              const listed = await browser.listTabs!(clientId, profile.id);
              if (prefix) {
                const tabs = listed.tabs.filter(tab => tab.tabId.startsWith(prefix));
                result = {
                  tabs,
                  ownedTabIds: tabs.map(tab => tab.tabId),
                  recommended_next_steps: tabs.length
                    ? ["Close only completed tabs with manage_tabs(close), their exact tabId and the same taskId."] : [],
                };
                break;
              }
              const idleUnownedCount = listed.unownedTabs?.filter((t) => t.idle).length ?? 0;
              const activeUnownedCount = (listed.unownedTabs?.length ?? 0) - idleUnownedCount;
              const sysMode = store.controls
                ? resolveControls(store.controls.read().controls, { profileId: profile.id, clientId }).systemManagement
                : "ask";
              const nextSteps: string[] = [];
              if (idleUnownedCount > 0 && sysMode !== "block") {
                nextSteps.push(
                  sysMode === "allow"
                    ? `Found ${idleUnownedCount} idle unowned tab${idleUnownedCount === 1 ? "" : "s"} on this profile. Close directly with manage_tabs(action: 'close', tabId: 'unowned:...') if requested by the user.`
                    : `Found ${idleUnownedCount} idle unowned tab${idleUnownedCount === 1 ? "" : "s"} on this profile. If the user already asked to close this exact tab, proceed with manage_tabs(action: 'close', tabId: 'unowned:...', confirmUnowned: true); otherwise confirm in chat first.`,
                );
              }
              if (activeUnownedCount > 0) {
                nextSteps.push(
                  `${activeUnownedCount} unowned tab${activeUnownedCount === 1 ? " is" : "s are"} currently active (in use by the operator); do not close active tabs.`,
                );
              }
              result = {
                ...listed,
                ...(nextSteps.length > 0 ? { recommended_next_steps: nextSteps } : {}),
              };
              break;
            }
            case "open": {
              const decision = policy.evaluateNavigation(clientId, profile.id, args.url!);
              if (!decision.allowed) {
                throwNavigationDenied(profile, args.url!, decision, "Destination is not authorized for tab navigation.");
              }
              result = await browser.openTab!(
                clientId,
                profile.id,
                args.url!,
                args.activate !== undefined || args.taskId ? { activate: args.activate, taskId: args.taskId } : undefined,
              );
              break;
            }
            case "switch":
              result = await browser.switchTab!(
                clientId,
                profile.id,
                args.tabId!,
                args.focus !== undefined ? { focus: args.focus } : undefined,
              );
              break;
            case "close":
              result = await browser.closeTab!(clientId, profile.id, args.tabId!, {
                confirmUnowned: args.confirmUnowned,
                expectedOrigin: args.expectedOrigin,
              });
              if (prefix) result = { closed: true, tabId: args.tabId };
              break;
          }
          assertProfileVisible(profile.id, true);
          store.appendAudit({
            clientId, profileId: profile.id, action: "mcp.manage_tabs", origin: null,
            decision: "allow", reasonCode: args.action === "close" && args.tabId?.startsWith("unowned:") ? "CLOSE_UNOWNED" : args.action.toUpperCase(),
          });
          return jsonTextResult(result);
        } catch (err) {
          return handleToolError({
            err, store, clientId, profileId: args.profileId, action: "mcp.manage_tabs", origin: null,
          });
        }
      }
    ));
  }

  // Policy-guarded profile browser restart/visibility switch (sole-holder only)
  catalog.set("restart_profile", server.registerTool(
    "restart_profile",
    {
      title: "Restart or Recover Profile Browser",
      description:
        "Restart, stop, switch visibility (headed/headless), or self-heal (`mode: 'recover'`) ONE managed profile when Hub Controls allow it. `mode: 'recover'` safely clears stale/orphaned pauses (when no human is controlling the browser and no write is in flight), cleans stale Chromium locks, and resets transient sign-in breakers without restarting a healthy browser. Leaves other profiles untouched, gracefully flushes cookies on restarts/mode switches, and restores safe owned tabs. Use mode recover with ackPending set to the exact operation ID after checking the result to clear only that review without restarting or replaying. Never restart mid-OTP/CAPTCHA or steal another client's tab.",
      inputSchema: {
        profile: SafeIdentifierSchema.optional(),
        profileId: SafeIdentifierSchema.optional(),
        mode: z.enum(["headed", "headless", "restart", "stop", "recover"]).optional(),
        ackPending: z.string().uuid().optional(),
      },
    },
    async (args) => {
      const targetProfile = (args.profile ?? args.profileId ?? "").trim();
      try {
        if (!targetProfile) {
          throw new HansonError("VALIDATION_ERROR", "profile is required");
        }
        const { profile } = assertProfileVisible(targetProfile, false);
        const mode = args.mode ?? "restart";
        const effControls = store.controls ? resolveControls(store.controls.read().controls, { profileId: profile.id, clientId }) : null;
        if (effControls?.systemManagement === "block") {
          throw new HansonError("FEATURE_DISABLED", "System management actions are blocked for this scope.");
        }
        if (args.ackPending) {
          if (mode !== "recover" || !browser.acknowledgeInterruption)
            throw new HansonError("VALIDATION_ERROR", "Use recover with the interrupted operation ID.");
          browser.acknowledgeInterruption(clientId, profile.id, args.ackPending);
          store.appendAudit({clientId, profileId: profile.id, action:"mcp.profile.acknowledge", decision:"allow", reasonCode:"OK"});
          return jsonTextResult({ profileId: profile.id, acknowledged: args.ackPending, restarted: false });
        }
        if (!browser.restartProfileForClient) {
          throw new HansonError("INTERNAL_ERROR", "Profile restart is unavailable on this runtime");
        }
        const result = await browser.restartProfileForClient(clientId, profile.id, { mode });
        store.appendAudit({
          clientId,
          profileId: profile.id,
          action: "mcp.restart_profile",
          origin: null,
          decision: "allow",
          reasonCode: result.mode.toUpperCase(),
        });
        return jsonTextResult(result);
      } catch (err) {
        const challengeId = isHansonError(err) && err.code === "APPROVAL_REQUIRED" ? err.details?.challengeId : null;
        if (typeof challengeId === "string") onPendingRequestCreated?.();
        return handleToolError({
          err,
          portalUrl: typeof challengeId === "string"
            ? portalUrl("challenge", challengeId)
            : targetProfile ? observedTakeoverUrl(targetProfile) : undefined,
          store,
          clientId,
          profileId: targetProfile || null,
          action: "mcp.restart_profile",
          origin: null,
        });
      }
    }
  ));

  catalog.set("propose_vault_plugin", server.registerTool(
    "propose_vault_plugin",
    {
      title: "Propose Local Vault Adapter",
      description: "List or request an operator-reviewed, device-local adapter for this exact client, profile and HTTPS origin. Optionally add a save contract (CLI writeArgs/writeStdinMode or MCP writeTool/writeInput with $origin, $username, $secret, $label) so Save to vault can use it after approval. Review in the local or paired hosted Portal. This never installs software or permits arbitrary configuration.",
      inputSchema: z.object({
        profileId: SafeIdentifierSchema,
        origin: z.string().trim().min(1).max(320),
        adapterId: VaultPluginIdSchema.optional(),
        write: VaultPluginWriteSchema.optional(),
      }).strict(),
    },
    async (args) => {
      try {
        if (!advanced() || !homeDir) throw disabled("Local vault adapter proposals");
        const { profile } = assertProfileVisible(args.profileId, true);
        const origin = parseCanonicalOrigin(args.origin);
        const effControls = store.controls ? resolveControls(store.controls.read().controls, { profileId: profile.id, clientId, origin }) : null;
        if (effControls?.securityConfig === "block") {
          throw new HansonError("FEATURE_DISABLED", "Security configuration requests are blocked for this scope.");
        }
        const scope = { clientId, profileId: profile.id, origin };
        if (!allowedVaultPluginScope(store, policy, scope)) {
          throw new HansonError("FORBIDDEN", "Local adapter proposals are not permitted for this scope.");
        }
        if (!args.adapterId) return jsonTextResult({ adapters: listReviewedVaultAdapters(homeDir, scope) });
        const proposal = proposeVaultPlugin(homeDir, scope, args.adapterId, args.write);
        onPendingRequestCreated?.();
        store.appendAudit({ clientId, profileId: profile.id, origin, action: "mcp.propose_vault_plugin",
          decision: "pending_approval", reasonCode: "LOCAL_VAULT_ADAPTER_REVIEW_REQUIRED" });
        return jsonTextResult({
          status: "pending", proposalId: proposal.id, expiresAt: proposal.expiresAt,
          next_action: "Review the device and scope in Portal Notifications. Secrets & sign-in controls still apply.",
        });
      } catch (err) {
        return handleToolError({ err, store, clientId, profileId: args.profileId,
          action: "mcp.propose_vault_plugin", origin: null });
      }
    }
  ));
}
