import { z } from "zod";

export const RUN_IN_BACKGROUND_MODES = ["off", "auto", "on"] as const;
export type RunInBackgroundMode = (typeof RUN_IN_BACKGROUND_MODES)[number];

export const KEEP_AWAKE_MODES = ["off", "running", "always"] as const;
export type KeepAwakeMode = (typeof KEEP_AWAKE_MODES)[number];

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

export const flags = z.object({
  // Runtime Controls
  autoLaunch: z.boolean(),
  runInBackground: runInBackgroundSchema,
  keepAwake: keepAwakeSchema,

  // Permission Controls (Opt-out default)
  strictMode: z.boolean(),
  read: z.boolean(),
  write: z.boolean(),
  files: z.boolean(),
  submitAndDelete: z.boolean(),
  allowAgentsToAddSites: z.boolean(),

  // Backward-compatible legacy aliases (safely deserialized and normalized in resolveControls)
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
export { defaults, resolveControls, type ResolvedControls, type ControlScopeTarget } from "./resolve-controls";
