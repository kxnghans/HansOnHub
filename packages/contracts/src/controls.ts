import { z } from "zod";

export const RUN_IN_BACKGROUND_MODES = ["off", "auto", "on"] as const;
export type RunInBackgroundMode = (typeof RUN_IN_BACKGROUND_MODES)[number];

export const KEEP_AWAKE_MODES = ["off", "running", "always"] as const;
export type KeepAwakeMode = (typeof KEEP_AWAKE_MODES)[number];

export const TRI_STATE_CONTROL_MODES = ["block", "ask", "allow"] as const;
export type TriStateControlMode = (typeof TRI_STATE_CONTROL_MODES)[number];

export const AGENT_PAYMENTS_MODES = ["block", "ask", "allow"] as const;
export type AgentPaymentsMode = (typeof AGENT_PAYMENTS_MODES)[number];

export const SECURITY_CONFIG_MODES = ["block", "ask"] as const;
export type SecurityConfigMode = (typeof SECURITY_CONFIG_MODES)[number];

export const POPUP_DECISIONS = ["auto", "allow", "ask", "block"] as const;
export type PopupDecision = (typeof POPUP_DECISIONS)[number];

export const PERMISSIONS_PRESETS = ["block", "custom", "ask", "allow"] as const;
export type PermissionsPreset = (typeof PERMISSIONS_PRESETS)[number];

/** Accept canonical 3-state values and legacy boolean `true`/`false`. */
export const runInBackgroundSchema = z.preprocess((value) => {
  if (typeof value === "boolean") return value ? "on" : "off";
  return value;
}, z.enum(RUN_IN_BACKGROUND_MODES));

/** Accept canonical `off | running | always` and legacy `job` alias (-> `running`). */
export const keepAwakeSchema = z.preprocess((value) => {
  if (value === "job") return "running";
  return value;
}, z.enum(KEEP_AWAKE_MODES));

/** Accept canonical `block | ask | allow` and legacy boolean (`true -> allow`, `false -> block`). */
export const autoLaunchBrowserSchema = z.preprocess((value) => {
  if (typeof value === "boolean") return value ? "allow" : "block";
  return value;
}, z.enum(TRI_STATE_CONTROL_MODES));

/** Accept canonical `block | ask | allow` for Agent Secrets & Sign-in. */
export const agentSecretsSignInSchema = z.enum(TRI_STATE_CONTROL_MODES);

/** Accept canonical `block | ask | allow` for Agent Payments (`ask` default; never clicks Pay). */
export const agentPaymentsSchema = z.enum(AGENT_PAYMENTS_MODES);

/** Accept canonical `block | ask` for Security Config; normalize legacy `"allow"` to `"ask"` cleanly. */
export const securityConfigSchema = z.preprocess((value) => {
  if (value === "allow") return "ask";
  return value;
}, z.enum(SECURITY_CONFIG_MODES));

/** Accept canonical `auto | allow | ask | block` for Pop-ups (`auto` default). */
export const popupDecisionSchema = z.enum(POPUP_DECISIONS);

/** Accept canonical `block | custom | ask | allow` for Permissions Preset. */
export const permissionsPresetSchema = z.enum(PERMISSIONS_PRESETS);

export const flags = z.object({
  // Runtime Controls (never modified by permissionsPreset)
  autoLaunch: z.boolean(),
  autoLaunchBrowser: autoLaunchBrowserSchema,
  runInBackground: runInBackgroundSchema,
  keepAwake: keepAwakeSchema,
  autoUpdate: z.boolean(),

  // Permission Controls (7 controls synced with permissionsPreset)
  permissionsPreset: permissionsPresetSchema,
  strictMode: z.boolean(),
  read: z.boolean(),
  write: z.boolean(),
  files: z.boolean(),
  /** Advanced operator auto-allow size threshold per staged file (1 MiB .. unlimited via null; defaults to 5 GiB). Larger transfers trigger Portal approval instead of hard-blocking. */
  maxStagingFileBytes: z.number().int().min(1024 * 1024).max(Number.MAX_SAFE_INTEGER).nullable(),
  /** Advanced minimum free disk reserve required before staging large files (128 MiB .. 64 GiB). */
  stagingDiskReserveBytes: z.number().int().min(128 * 1024 * 1024).max(64 * 1024 * 1024 * 1024),
  /** Advanced staging file retention TTL in milliseconds (1 min .. 30 days, defaults to 24h). */
  stagingRetentionMs: z.number().int().min(60_000).max(30 * 24 * 60 * 60 * 1000),
  submitAndDelete: z.boolean(),
  allowAgentsToAddSites: z.boolean(),
  agentSecretsSignIn: agentSecretsSignInSchema,

  // Unified Agent Actions & internal page governance
  agentActionsPreset: permissionsPresetSchema,
  systemManagement: agentSecretsSignInSchema,
  securityConfig: securityConfigSchema,
  agentPayments: agentPaymentsSchema,
  internalPages: agentSecretsSignInSchema,
  popups: popupDecisionSchema,

  // Backward-compatible legacy & shorthand aliases (safely deserialized and normalized in resolveControls)
  submitDelete: z.boolean(),
  headlessMode: z.boolean(),
  awake: keepAwakeSchema,
  stagingEnabled: z.boolean(),
  filesAndStaging: z.boolean(),
  destructive: z.boolean(),
  submitAndDestructive: z.boolean(),
  /** @deprecated Plumbing noise retired; preserved only for safe deserialization of legacy configs. */
  groupSubdomains: z.boolean(),
  /** @deprecated Plumbing noise retired; non-tracker subresources are auto-allowed internally. */
  backgroundSubresources: z.boolean(),
});

const scope = flags.partial().strict();
const clientScope = flags
  .extend({
    disabled: z.boolean(),
    enabled: z.boolean(),
  })
  .partial()
  .strict();

export const vaultProviderEntrySchema = z
  .object({
    id: z.string().min(1).max(64),
    kind: z.enum(["1password", "bitwarden", "infisical", "keepassxc", "cli", "mcp"]),
    label: z.string().min(1).max(80).optional(),
    enabled: z.boolean().default(true),
    detected: z.boolean().optional(),
  })
  .strict();
export type VaultProviderEntry = z.infer<typeof vaultProviderEntrySchema>;

export const paymentProviderEntrySchema = z
  .object({
    id: z.string().min(1).max(64),
    kind: z.enum(["bitwarden", "1password", "stripe_link", "cli", "mcp"]),
    label: z.string().min(1).max(80).optional(),
    enabled: z.boolean().default(true),
    detected: z.boolean().optional(),
  })
  .strict();
export type PaymentProviderEntry = z.infer<typeof paymentProviderEntrySchema>;

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);

const siteKey = z.string().trim().min(1).max(256);

/**
 * Unified 4-tier control inheritance model:
 * Global (`hub`) -> Device (`node`) -> Profile (`profiles`) -> Site / Client (`sites`, `clients`).
 */
export const controlsSchema = z
  .object({
    hub: scope,
    node: scope,
    profiles: z.record(id, scope),
    sites: z.record(siteKey, scope).optional(),
    clients: z.record(id, clientScope).optional(),
    vaults: z.array(vaultProviderEntrySchema).optional(),
    payments: z.array(paymentProviderEntrySchema).optional(),
    /** @deprecated Retired plumbing noise; kept optional for legacy config deserialization. */
    companions: z
      .array(
        z.object({
          clientId: id,
          profileId: id,
          origin: z.string().url(),
          resources: z.array(z.enum(["image", "stylesheet", "font", "script", "xhr", "fetch"])),
        }),
      )
      .optional(),
    /** @deprecated Retired; kept optional for legacy config deserialization. */
    cascadeRules: z.array(z.unknown()).optional(),
    advanced: z.array(id).default([]),
    grants: z
      .array(
        z
          .object({
            clientId: id,
            profileId: id,
            until: z.string().datetime(),
            remaining: z.number().int().min(0).max(100),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export type Controls = z.infer<typeof controlsSchema>;
export type Flags = Partial<z.infer<typeof flags>>;
export type ScopeFlags = z.infer<typeof scope>;
export {
  AGENT_ACTIONS_PRESET_CONFIGS,
  BETA3_CONTROL_KEYS,
  PERMISSION_PRESET_CONFIGS,
  applyAgentActionsPreset,
  applyPermissionsPreset,
  defaults,
  deriveAgentActionsPreset,
  derivePermissionsPreset,
  normalizeAgentPayments,
  normalizeAgentSecretsSignIn,
  normalizeAutoLaunchBrowser,
  normalizePopupDecision,
  normalizeSecurityConfig,
  resolveControls,
  stripControlsForLegacyDaemon,
  syncPermissionsPreset,
  type AgentActionControlSet,
  type ControlScopeTarget,
  type PermissionControlSet,
  type ResolvedControls,
} from "./resolve-controls";
