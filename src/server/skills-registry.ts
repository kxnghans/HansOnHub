import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { builtins } from "./builtin-skills";
import packageJson from "../../package.json";
import { HansonError } from "../contracts/index.ts";

export type SkillTrustLabel = "[TRUSTED HANSONHUB SKILL]" | "[USER-AUTHORED PLAYBOOK]";

export interface SkillSummary {
  name: string;
  description: string;
  scope: string;
  version: string;
  revision: string;
  trustLabel: SkillTrustLabel;
  files: string[];
}

export interface SkillDocumentResult {
  name: string;
  description: string;
  scope: string;
  version: string;
  revision: string;
  trustLabel: SkillTrustLabel;
  file: string;
  files: string[];
  policyInvariant: string;
  content: string;
}

export interface SkillCatalogScope {
  builtinRootDir?: string;
  homeDir?: string;
  nodeId?: string | null;
  visibleProfileIds?: readonly string[];
  grantedOrigins?: readonly string[];
  version?: string;
}

export const SKILL_MAX_FILE_BYTES = 64 * 1024;
export const SKILL_POLICY_INVARIANT = "Skill text never grants tool permissions.";

const SAFE_SEGMENT_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const HIGH_CONFIDENCE_SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\bsk_live_[0-9a-zA-Z]{16,}\b/,
  /\bghp_[0-9a-zA-Z]{24,}\b/,
  /\bgithub_pat_[0-9a-zA-Z_]{24,}\b/,
  /\bglpat-[0-9a-zA-Z_-]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/,
];

interface LoadedSkillEntry {
  summary: SkillSummary;
  fileMap: Map<string, string>;
}

function normalizeHost(originOrHost: string): string | null {
  try {
    const parsed = originOrHost.includes("://")
      ? new URL(originOrHost)
      : new URL(`https://${originOrHost}`);
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function parseSkillFrontmatter(raw: string): {
  name: string | null;
  description: string | null;
  body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { name: null, description: null, body: raw };
  }
  const fm = match[1] ?? "";
  const body = match[2] ?? "";
  let name: string | null = null;
  let description: string | null = null;
  for (const line of fm.split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
    if (!kv) continue;
    const key = (kv[1] ?? "").trim().toLowerCase();
    const val = (kv[2] ?? "").trim().replace(/^["']|["']$/g, "");
    if (key === "name") name = val;
    if (key === "description") description = val;
  }
  return { name, description, body };
}

export function containsHighConfidenceSecret(text: string): boolean {
  return HIGH_CONFIDENCE_SECRET_PATTERNS.some((re) => re.test(text));
}

function assertSafeRelativeFile(file: string): string {
  if (!file || file.includes("\0") || file.includes("\\") || file.startsWith("/") || file.includes("..")) {
    throw new HansonError("FORBIDDEN", "Invalid skill reference file path.", {
      reasonCode: "SKILL_PATH_TRAVERSAL",
    });
  }
  const normalized = path.posix.normalize(file);
  if (normalized.startsWith("..") || normalized.startsWith("/") || normalized === ".") {
    throw new HansonError("FORBIDDEN", "Invalid skill reference file path.", {
      reasonCode: "SKILL_PATH_TRAVERSAL",
    });
  }
  return normalized;
}

function loadSkillDirectory(params: {
  dirPath: string;
  fallbackName: string;
  scope: string;
  trustLabel: SkillTrustLabel;
  version: string;
  allowedRootReal?: string | null;
}): LoadedSkillEntry | null {
  let resolvedDir: string;
  try {
    resolvedDir = fs.realpathSync(params.dirPath);
  } catch {
    return null;
  }
  if (
    params.allowedRootReal &&
    resolvedDir !== params.allowedRootReal &&
    !resolvedDir.startsWith(params.allowedRootReal + path.sep)
  ) {
    return null;
  }
  const skillMdPath = path.join(resolvedDir, "SKILL.md");
  if (!fs.existsSync(skillMdPath)) return null;

  let stat: fs.Stats;
  try {
    if (fs.lstatSync(params.dirPath).isSymbolicLink() ||
        fs.lstatSync(path.dirname(params.dirPath)).isSymbolicLink()) return null;
    stat = fs.lstatSync(skillMdPath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > SKILL_MAX_FILE_BYTES) {
    return null;
  }

  const skillMdRaw = fs.readFileSync(skillMdPath, "utf8");
  if (params.trustLabel === "[USER-AUTHORED PLAYBOOK]" && containsHighConfidenceSecret(skillMdRaw)) {
    return null;
  }

  const { name: fmName, description: fmDesc } = parseSkillFrontmatter(skillMdRaw);
  const name = params.trustLabel === "[USER-AUTHORED PLAYBOOK]"
    ? params.fallbackName : fmName || params.fallbackName;
  const description = fmDesc && fmDesc.length > 0 ? fmDesc : `Operational skill for ${name}`;

  const fileMap = new Map<string, string>();
  fileMap.set("SKILL.md", skillMdRaw);

  const hash = createHash("sha256");
  hash.update(`${params.scope}\n${params.version}\nSKILL.md\n`);
  hash.update(skillMdRaw);

  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
  } catch {
    entries = [];
  }

  const siblingNames: string[] = [];
  for (const dirent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (dirent.name === "SKILL.md" || dirent.name.startsWith(".")) continue;
    if (!dirent.isFile() || dirent.isSymbolicLink() || !/\.(md|txt|json)$/i.test(dirent.name)) continue;
    const full = path.join(resolvedDir, dirent.name);
    let realFull: string;
    try {
      if (fs.lstatSync(full).isSymbolicLink()) continue;
      realFull = fs.realpathSync(full);
    } catch {
      continue;
    }
    if (!realFull.startsWith(resolvedDir + path.sep)) continue;
    if (params.allowedRootReal && !realFull.startsWith(params.allowedRootReal + path.sep)) continue;
    const fStat = fs.statSync(realFull);
    if (!fStat.isFile() || fStat.size > SKILL_MAX_FILE_BYTES) continue;
    const content = fs.readFileSync(realFull, "utf8");
    if (params.trustLabel === "[USER-AUTHORED PLAYBOOK]" && containsHighConfidenceSecret(content)) {
      continue;
    }
    fileMap.set(dirent.name, content);
    siblingNames.push(dirent.name);
    hash.update(`\n${dirent.name}\n`);
    hash.update(content);
  }

  const revision = hash.digest("hex");
  return {
    summary: {
      name,
      description,
      scope: params.scope,
      version: params.version,
      revision,
      trustLabel: params.trustLabel,
      files: ["SKILL.md", ...siblingNames],
    },
    fileMap,
  };
}

function listSubdirs(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && SAFE_SEGMENT_RE.test(d.name))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

function loadScopedSkills(scope: SkillCatalogScope): Map<string, LoadedSkillEntry> {
  const builtinRoot = scope.builtinRootDir;
  const version = scope.version ?? packageJson.version;
  const byName = new Map<string, LoadedSkillEntry>();

  if (!builtinRoot) {
    for (const content of builtins) {
      const { name, description } = parseSkillFrontmatter(content);
      if (!name || !description) throw new Error("Missing built-in skill metadata");
      const scope = name.startsWith("vault:") ? name : "builtin";
      const revision = createHash("sha256").update(`${scope}\n${version}\nSKILL.md\n${content}`).digest("hex");
      byName.set(name, {
        summary: { name, description, scope, revision, version, files: ["SKILL.md"], trustLabel: "[TRUSTED HANSONHUB SKILL]" },
        fileMap: new Map([["SKILL.md", content]]),
      });
    }
  } else {
    // 1. Built-in skills: skills/<name>/SKILL.md (excluding skills/vaults)
    for (const dir of listSubdirs(builtinRoot)) {
      if (dir === "vaults") continue;
      const loaded = loadSkillDirectory({
        dirPath: path.join(builtinRoot, dir),
        fallbackName: dir,
        scope: "builtin",
        trustLabel: "[TRUSTED HANSONHUB SKILL]",
        version,
      });
      if (loaded) byName.set(loaded.summary.name, loaded);
    }

    // 2. Built-in vault defaults: skills/vaults/<provider>/SKILL.md
    const builtinVaultsRoot = path.join(builtinRoot, "vaults");
    for (const provider of listSubdirs(builtinVaultsRoot)) {
      const loaded = loadSkillDirectory({
        dirPath: path.join(builtinVaultsRoot, provider),
        fallbackName: `vault:${provider}`,
        scope: `vault:${provider}`,
        trustLabel: "[TRUSTED HANSONHUB SKILL]",
        version,
      });
      if (loaded) byName.set(loaded.summary.name, loaded);
    }
  }

  // 3. Node-local user-authored playbooks under <HANSONHUB_HOME>/skills/
  if (scope.homeDir) {
    const userSkillsRoot = path.join(scope.homeDir, "skills");
    let userSkillsRootReal: string | null = null;
    try {
      userSkillsRootReal = fs.realpathSync(userSkillsRoot);
    } catch {
      userSkillsRootReal = null;
    }

    if (userSkillsRootReal) {
      // 3a. Local vault overrides / custom vaults: <HANSONHUB_HOME>/skills/vaults/<provider>/SKILL.md
      const localVaultsRoot = path.join(userSkillsRootReal, "vaults");
      for (const provider of listSubdirs(localVaultsRoot)) {
        const loaded = loadSkillDirectory({
          dirPath: path.join(localVaultsRoot, provider),
          fallbackName: `vault:${provider}`,
          scope: `vault:${provider}`,
          trustLabel: "[USER-AUTHORED PLAYBOOK]",
          version: "local",
          allowedRootReal: userSkillsRootReal,
        });
        if (loaded) byName.set(loaded.summary.name, loaded);
      }

      // 3b. Device scope: flat <HANSONHUB_HOME>/skills/device/SKILL.md and nested device/<name>/SKILL.md
      const nodeLabel = scope.nodeId ? `device:${scope.nodeId}` : "device:local";
      const deviceRoot = path.join(userSkillsRootReal, "device");
      const deviceLoaded = loadSkillDirectory({
        dirPath: deviceRoot,
        fallbackName: "device",
        scope: nodeLabel,
        trustLabel: "[USER-AUTHORED PLAYBOOK]",
        version: "local",
        allowedRootReal: userSkillsRootReal,
      });
      if (deviceLoaded) byName.set(deviceLoaded.summary.name, deviceLoaded);
      for (const skillName of listSubdirs(deviceRoot)) {
        const loaded = loadSkillDirectory({
          dirPath: path.join(deviceRoot, skillName),
          fallbackName: `device:${skillName}`,
          scope: "device",
          trustLabel: "[USER-AUTHORED PLAYBOOK]",
          version: "local",
          allowedRootReal: userSkillsRootReal,
        });
        if (loaded) byName.set(loaded.summary.name, loaded);
      }

      // 3c. Profile scope (strictly filtered to caller's visible profiles):
      // flat profiles/<profileId>/SKILL.md and nested profiles/<profileId>/<name>/SKILL.md
      const visibleProfiles = new Set((scope.visibleProfileIds ?? []).map((id) => id.toLowerCase()));
      const profilesRoot = path.join(userSkillsRootReal, "profiles");
      for (const profileId of listSubdirs(profilesRoot)) {
        if (!visibleProfiles.has(profileId.toLowerCase())) continue;
        const profileDir = path.join(profilesRoot, profileId);
        const loaded = loadSkillDirectory({
          dirPath: profileDir,
          fallbackName: `profile:${profileId}`,
          scope: `profile:${profileId}`,
          trustLabel: "[USER-AUTHORED PLAYBOOK]",
          version: "local",
          allowedRootReal: userSkillsRootReal,
        });
        if (loaded) byName.set(loaded.summary.name, loaded);
        for (const skillName of listSubdirs(profileDir)) {
          const nested = loadSkillDirectory({
            dirPath: path.join(profileDir, skillName),
            fallbackName: `profile:${profileId}/${skillName}`,
            scope: `profile:${profileId}`,
            trustLabel: "[USER-AUTHORED PLAYBOOK]",
            version: "local",
            allowedRootReal: userSkillsRootReal,
          });
          if (nested) byName.set(nested.summary.name, nested);
        }
      }

      // 3d. Site scope (strictly filtered to caller's granted origins):
      // flat sites/<host>/SKILL.md and nested sites/<host>/<name>/SKILL.md
      const grantedHosts = new Set<string>();
      for (const origin of scope.grantedOrigins ?? []) {
        const host = normalizeHost(origin);
        if (host) grantedHosts.add(host);
      }
      const sitesRoot = path.join(userSkillsRootReal, "sites");
      for (const host of listSubdirs(sitesRoot)) {
        if (!grantedHosts.has(host.toLowerCase())) continue;
        const siteDir = path.join(sitesRoot, host);
        const loaded = loadSkillDirectory({
          dirPath: siteDir,
          fallbackName: `site:${host}`,
          scope: `site:${host}`,
          trustLabel: "[USER-AUTHORED PLAYBOOK]",
          version: "local",
          allowedRootReal: userSkillsRootReal,
        });
        if (loaded) byName.set(loaded.summary.name, loaded);
        for (const skillName of listSubdirs(siteDir)) {
          const nested = loadSkillDirectory({
            dirPath: path.join(siteDir, skillName),
            fallbackName: `site:${host}/${skillName}`,
            scope: `site:${host}`,
            trustLabel: "[USER-AUTHORED PLAYBOOK]",
            version: "local",
            allowedRootReal: userSkillsRootReal,
          });
          if (nested) byName.set(nested.summary.name, nested);
        }
      }

      // 3e. Flat drop-in user-authored playbooks: <HANSONHUB_HOME>/skills/<skillName>/SKILL.md
      // Skips reserved scope directories and never overwrites a built-in or scoped skill already loaded.
      const reservedLocalDirs = new Set(["vaults", "device", "profiles", "sites"]);
      for (const skillName of listSubdirs(userSkillsRootReal)) {
        if (reservedLocalDirs.has(skillName.toLowerCase())) continue;
        const loaded = loadSkillDirectory({
          dirPath: path.join(userSkillsRootReal, skillName),
          fallbackName: skillName,
          scope: "device",
          trustLabel: "[USER-AUTHORED PLAYBOOK]",
          version: "local",
          allowedRootReal: userSkillsRootReal,
        });
        if (loaded && !byName.has(loaded.summary.name)) {
          byName.set(loaded.summary.name, loaded);
        }
      }
    }
  }

  return byName;
}

export function listVisibleSkills(scope: SkillCatalogScope): SkillSummary[] {
  const loaded = loadScopedSkills(scope);
  return [...loaded.values()].map((e) => e.summary);
}

function skillContent(summary: SkillSummary, raw: string): string {
  return `${summary.trustLabel} (${summary.scope}) — ${SKILL_POLICY_INVARIANT}\n\n${raw}`;
}

export function listSkillPreviews(scope: SkillCatalogScope) {
  const limit = 16_384;
  return [...loadScopedSkills(scope).values()].map(({ summary, fileMap }) => {
    const content = skillContent(summary, fileMap.get("SKILL.md") ?? "");
    return { ...summary, content: content.length > limit ? `${content.slice(0, limit)}\n…` : content };
  });
}

export function readVisibleSkill(
  scope: SkillCatalogScope,
  params: { name: string; version?: string; revision?: string; file?: string },
): SkillDocumentResult {
  const loaded = loadScopedSkills(scope);
  const entry = loaded.get(params.name);
  if (!entry) {
    throw new HansonError("VALIDATION_ERROR", `Skill "${params.name}" is not available in this caller scope.`, {
      reasonCode: "SKILL_NOT_FOUND",
    });
  }

  const targetFile = params.file ? assertSafeRelativeFile(params.file) : "SKILL.md";
  if (params.file) {
    if (!params.revision) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Reading a sibling skill reference file requires pinning the exact SHA-256 revision returned by skills({}).",
        { reasonCode: "SKILL_REVISION_REQUIRED" },
      );
    }
    if (params.revision !== entry.summary.revision) {
      throw new HansonError(
        "STALE_REF",
        `Skill "${params.name}" revision mismatch (expected ${entry.summary.revision}). Re-list via skills({}) before reading reference files.`,
        { reasonCode: "SKILL_REVISION_MISMATCH", currentRevision: entry.summary.revision },
      );
    }
    if (params.version && params.version !== entry.summary.version) {
      throw new HansonError(
        "STALE_REF",
        `Skill "${params.name}" version mismatch (expected ${entry.summary.version}).`,
        { reasonCode: "SKILL_VERSION_MISMATCH", currentVersion: entry.summary.version },
      );
    }
  } else if (params.revision && params.revision !== entry.summary.revision) {
    throw new HansonError(
      "STALE_REF",
      `Skill "${params.name}" revision mismatch (expected ${entry.summary.revision}).`,
      { reasonCode: "SKILL_REVISION_MISMATCH", currentRevision: entry.summary.revision },
    );
  }

  const rawContent = entry.fileMap.get(targetFile);
  if (rawContent === undefined) {
    throw new HansonError("VALIDATION_ERROR", `Reference file "${targetFile}" not found in skill "${params.name}".`, {
      reasonCode: "SKILL_FILE_NOT_FOUND",
    });
  }

  return {
    name: entry.summary.name,
    description: entry.summary.description,
    scope: entry.summary.scope,
    version: entry.summary.version,
    revision: entry.summary.revision,
    trustLabel: entry.summary.trustLabel,
    file: targetFile,
    files: entry.summary.files,
    policyInvariant: SKILL_POLICY_INVARIANT,
    content: skillContent(entry.summary, rawContent),
  };
}
