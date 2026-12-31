import { z } from "zod";
import { listVisibleSkills, readVisibleSkill, SKILL_POLICY_INVARIANT } from "../skills-registry";
import { jsonTextResult, type McpToolRegistrationContext } from "./shared";

export function registerSkillsTool(ctx: McpToolRegistrationContext): void {
  const {
    server,
    catalog,
    clientId,
    store,
    homeDir,
    assertActiveClient,
    handleToolError,
    getDiagnosticsContext,
  } = ctx;

  catalog.set("skills", server.registerTool(
    "skills",
    {
      title: "Skills",
      description:
        "Read-only progressive-disclosure skills catalog mirroring Executor's contract. Call skills({}) to list visible builtin, vault:<provider>, device, profile, and site skills; skills({ name }) to read SKILL.md; or skills({ name, version, revision, file }) to read a listed sibling reference pinned to its SHA-256 revision. " +
        SKILL_POLICY_INVARIANT,
      inputSchema: {
        name: z.string().trim().min(1).max(160).optional(),
        version: z.string().trim().min(1).max(64).optional(),
        revision: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
        file: z.string().trim().min(1).max(160).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        assertActiveClient();
        const grants = ctx.visiblePolicies().filter(p => p.readAllowed);
        const visibleProfileIds = store.listProfiles()
          .filter(p => ctx.hasOptOutAccess(p) || grants.some(grant => grant.profileId === p.id))
          .map(p => p.id);
        const grantedOrigins = grants.filter(p => visibleProfileIds.includes(p.profileId)).map(p => p.origin);
        const nodeId = getDiagnosticsContext?.()?.nodeId ?? null;
        const scope = {
          homeDir,
          nodeId,
          visibleProfileIds,
          grantedOrigins,
        };

        store.appendAudit({
          clientId,
          profileId: null,
          action: "mcp.skills",
          origin: null,
          decision: "allow",
          reasonCode: "OK",
        });

        if (!args.name) {
          const skills = listVisibleSkills(scope);
          return jsonTextResult({
            policyInvariant: SKILL_POLICY_INVARIANT,
            count: skills.length,
            skills,
          });
        }

        const doc = readVisibleSkill(scope, {
          name: args.name,
          version: args.version,
          revision: args.revision,
          file: args.file,
        });
        return jsonTextResult(doc);
      } catch (err) {
        return handleToolError({
          err,
          store,
          clientId,
          profileId: null,
          action: "mcp.skills",
          origin: null,
        });
      }
    },
  ));
}
