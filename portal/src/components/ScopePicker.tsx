import { deviceStatus, locationOf } from "../utils/access";
import { makeProfileKey } from "../utils/workspace";
import type { PortalSnapshot } from "../types";
import { globalScope, type Scope } from "../utils/access";
export { globalScope, type Scope };
type Props = Pick<PortalSnapshot, "nodes" | "profiles"> & { value: Scope; change: (next: Scope) => void };
export function ScopePicker({ value, change, nodes, profiles }: Props) {
  const sorted = [...nodes].sort((a, b) => a.name.localeCompare(b.name));
  const options = [...profiles].sort((a, b) => a.name.localeCompare(b.name));
  function select(level: Scope["level"], node = value.node, profile = value.profile) {
    if (level === "hub") return change(globalScope);
    const id = node || sorted[0]?.id || "";
    const p =
      options.find((p) => p.nodeId === id && p.id === profile) ?? options.find((p) => p.nodeId === id);
    change({ level, node: id, profile: level === "profile" ? (p?.id ?? "") : "" });
  }
  return (
    <div className="scope-picker">
      <div className="line-row">
        <strong>Level</strong>
        <div className="switch-set">
          {(["hub", "node", "profile"] as const).map((level, i) => (
            <button
              type="button"
              aria-pressed={value.level === level}
              key={level}
              onClick={() => select(level)}
            >
              {["Global", "Devices", "Profiles"][i]}
            </button>
          ))}
        </div>
      </div>
      <div className="scope-fields">
        <label>
          Devices
          <select
            className="select-input"
            value={value.node}
            onChange={(e) => select(e.target.value ? "node" : "hub", e.target.value, "")}
          >
            <option value="">All</option>
            {["Local", "Cloud", "Unknown"].map((group) => {
              const list = sorted.filter(
                (n) => (locationOf(n.transport) === "Relay" ? "Local" : locationOf(n.transport)) === group
              );
              return (
                list.length > 0 && (
                  <optgroup label={group} key={group}>
                    {list.map((n) => (
                      <option value={n.id} key={n.id}>
                        {deviceStatus(n) === "Online" ? "●" : "○"} {n.name} · {deviceStatus(n)}
                      </option>
                    ))}
                  </optgroup>
                )
              );
            })}
          </select>
        </label>
        <label>
          Profiles
          <select
            className="select-input"
            value={value.profile ? makeProfileKey(value.node, value.profile) : ""}
            onChange={(e) => {
              const p = profiles.find((p) => makeProfileKey(p.nodeId, p.id) === e.target.value);
              select(p ? "profile" : value.node ? "node" : "hub", p?.nodeId ?? value.node, p?.id ?? "");
            }}
          >
            <option value="">All</option>
            {sorted.map((n) => (
              <optgroup label={n.name} key={n.id}>
                {options
                  .filter((p) => p.nodeId === n.id)
                  .map((p) => (
                    <option value={makeProfileKey(n.id, p.id)} key={p.id}>
                      {p.name}
                      {p.isProtected ? " · Protected" : ""}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
export function Binary({
  label,
  on,
  change,
  disabled,
}: {
  label: string;
  on: boolean;
  change: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="line-row">
      <span>{label}</span>
      <div className="switch-set" role="group" aria-label={label}>
        {[false, true].map((v) => (
          <button
            type="button"
            key={String(v)}
            disabled={disabled}
            aria-pressed={v === on}
            onClick={() => {
              if (v !== on) change(v);
            }}
          >
            {v ? "On" : "Off"}
          </button>
        ))}
      </div>
    </div>
  );
}
