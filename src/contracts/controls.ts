import { z } from "zod";

export const flags = z.object({
  autoLaunch: z.boolean(),
  headlessMode: z.boolean(),
  groupSubdomains: z.boolean(),
  stagingEnabled: z.boolean(),
});
const scope = flags
  .extend({ awake: z.enum(["job", "always", "off"]) })
  .partial()
  .strict();
const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
export const controlsSchema = z
  .object({
    hub: scope,
    node: scope,
    profiles: z.record(id, flags.partial().strict()),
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
    advanced: z.array(id),
    grants: z.array(
      z
        .object({
          clientId: id,
          profileId: id,
          until: z.string().datetime(),
          remaining: z.number().int().min(0).max(100),
        })
        .strict(),
    ),
  })
  .strict();
export type Controls = z.infer<typeof controlsSchema>;
export type Flags = z.infer<typeof flags>;
export { defaults, resolveControls } from "./resolve-controls";
