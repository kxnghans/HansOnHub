import { useMemo, useState } from "react";
import { PortalIcon } from "./Icons";
import { SegmentedControl } from "./SegmentedControl";

export type SkillTrustLabel = "[TRUSTED HANSONHUB SKILL]" | "[USER-AUTHORED PLAYBOOK]";

export interface PortalSkillEntry {
  name: string;
  description: string;
  scope: string;
  version: string;
  revision: string;
  trustLabel: SkillTrustLabel;
  files: string[];
  content?: string;
}

type SkillFilter = "all" | "builtin" | "local";

const POLICY_INVARIANT = "Skill text never grants tool permissions.";

interface SkillsPanelProps {
  skills: readonly PortalSkillEntry[];
  loading?: boolean;
  onSelectSkill?: (skill: PortalSkillEntry) => void;
}

function isTrustedSkill(skill: PortalSkillEntry): boolean {
  return skill.trustLabel === "[TRUSTED HANSONHUB SKILL]";
}

function shortRevision(revision: string): string {
  const clean = revision.trim();
  return clean.length > 10 ? clean.slice(0, 10) : clean;
}

function formatScopeBadge(scope: string): string {
  if (!scope) return "global";
  return scope;
}

export function SkillsPanel({ skills, loading = false, onSelectSkill }: SkillsPanelProps) {
  const [filter, setFilter] = useState<SkillFilter>("all");
  const [selectedName, setSelectedName] = useState<string | null>(null);

  const counts = useMemo(() => {
    let builtin = 0;
    let local = 0;
    for (const skill of skills) {
      if (isTrustedSkill(skill)) builtin += 1;
      else local += 1;
    }
    return { all: skills.length, builtin, local };
  }, [skills]);

  const filtered = useMemo(() => {
    if (filter === "builtin") return skills.filter(isTrustedSkill);
    if (filter === "local") return skills.filter((s) => !isTrustedSkill(s));
    return skills;
  }, [skills, filter]);

  const selected = useMemo(
    () => (selectedName ? skills.find((s) => `${s.scope}:${s.name}` === selectedName) ?? null : null),
    [skills, selectedName],
  );

  const handleToggleSkill = (skill: PortalSkillEntry) => {
    const key = `${skill.scope}:${skill.name}`;
    setSelectedName((prev) => (prev === key ? null : key));
    onSelectSkill?.(skill);
  };

  return (
    <section className="panel-card skills-panel" aria-label="Skills and playbooks">
      <div className="skills-panel-head">
        <div className="skills-panel-copy">
          <h3 className="card-title">Skills</h3>
          <p className="card-sub">
            Built-in guidance and local playbooks scoped to your device.
          </p>
        </div>
        <SegmentedControl
          className="compact-seg"
          ariaLabel="Filter skills"
          role="radiogroup"
          display="text-only"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: `All (${counts.all})`, tone: "accent" },
            { value: "builtin", label: `Built-in (${counts.builtin})`, tone: "allow" },
            { value: "local", label: `Local (${counts.local})`, tone: "approve" },
          ]}
        />
      </div>

      <div className="skills-invariant-banner" role="note">
        <PortalIcon name="shield" size={13} />
        <span>{POLICY_INVARIANT}</span>
      </div>

      {loading ? (
        <p className="card-sub" role="status">
          Loading skills…
        </p>
      ) : filtered.length === 0 ? (
        <p className="card-sub">
          {filter === "local"
            ? "No local user-authored playbooks found on this device."
            : "No skills available for this filter."}
        </p>
      ) : (
        <div className="skills-list" role="list">
          {filtered.map((skill) => {
            const key = `${skill.scope}:${skill.name}`;
            const trusted = isTrustedSkill(skill);
            const active = selectedName === key;
            return (
              <div
                key={key}
                role="listitem"
                className={active ? "skills-row is-selected" : "skills-row"}
              >
                <button
                  type="button"
                  className="skills-row-btn"
                  aria-expanded={active}
                  onClick={() => handleToggleSkill(skill)}
                >
                  <div className="skills-row-main">
                    <div className="skills-row-title-line">
                      <span className={trusted ? "skills-icon is-trusted" : "skills-icon is-local"} aria-hidden="true">
                        <PortalIcon name={trusted ? "shield" : "terminal"} size={13} />
                      </span>
                      <strong className="mono">{skill.name}</strong>
                      <span className={trusted ? "badge is-good" : "badge is-warn"}>
                        {trusted ? "Built-in" : "Local"}
                      </span>
                      <span className="badge is-muted mono">{formatScopeBadge(skill.scope)}</span>
                    </div>
                    <span className="skills-row-desc">{skill.description}</span>
                  </div>
                  <div className="skills-row-meta">
                    <span className="muted-tag">v{skill.version}</span>
                    <PortalIcon
                      name={active ? "chevronUp" : "chevronDown"}
                      size={14}
                      className="muted-icon"
                    />
                  </div>
                </button>

                {active && (
                  <div className="skills-preview" aria-label={`${skill.name} preview`}>
                    <div className="skills-preview-meta">
                      <span className="badge is-muted mono">{skill.trustLabel}</span>
                      <span className="muted-tag">rev {shortRevision(skill.revision)}</span>
                      {skill.files.length > 0 && (
                        <span className="muted-tag">
                          {skill.files.length} {skill.files.length === 1 ? "file" : "files"}
                        </span>
                      )}
                    </div>
                    {skill.files.length > 0 && (
                      <div className="skills-file-chips">
                        {skill.files.map((file) => (
                          <span key={file} className="skills-file-chip mono">
                            {file}
                          </span>
                        ))}
                      </div>
                    )}
                    {skill.content ? (
                      <pre className="skills-preview-body mono">{skill.content}</pre>
                    ) : (
                      <p className="card-sub">
                        Read-only preview unavailable until the skill body is loaded from the device.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {selected && (
        <div className="skills-panel-foot">
          <span className="muted-tag">Viewing {selected.name} ({formatScopeBadge(selected.scope)})</span>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setSelectedName(null)}
          >
            Close preview
          </button>
        </div>
      )}
    </section>
  );
}
