import { deviceStatus, locationOf } from "../utils/access";
import { makeProfileKey } from "../utils/workspace";
import type { PortalSnapshot } from "../types";
import { globalScope, type Scope } from "../utils/access";
import { PortalIcon } from "./Icons";
import { SegmentedControl } from "./SegmentedControl";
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
        <SegmentedControl
          className="scope-seg"
          ariaLabel="Scope level"
          role="radiogroup"
          display="text-only"
          size="sm"
          equalWidth
          value={value.level}
          onChange={(level) => select(level)}
          options={[
            { value: "hub", label: "Global", tone: "accent" },
            { value: "node", label: "Devices", tone: "accent" },
            { value: "profile", label: "Profiles", tone: "accent" },
          ]}
        />
      </div>
      <div className="scope-fields">
        <label>
          Devices
          <span className="styled-select-shell">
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
                          {deviceStatus(n) === "Online" ? "●" : "○"} {n.name}
                        </option>
                      ))}
                    </optgroup>
                  )
                );
              })}
            </select>
            <PortalIcon name="chevronDown" size={14} className="select-chevron" />
          </span>
        </label>
        <label>
          Profiles
          <span className="styled-select-shell">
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
            <PortalIcon name="chevronDown" size={14} className="select-chevron" />
          </span>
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
      <SegmentedControl
        className="compact-seg"
        ariaLabel={label}
        role="radiogroup"
        display="text-only"
        size="sm"
        equalWidth
        disabled={disabled}
        value={on ? "on" : "off"}
        onChange={(v) => change(v === "on")}
        options={[
          { value: "off", label: "Off", tone: "deny" },
          { value: "on", label: "On", tone: "allow" },
        ]}
      />
    </div>
  );
}
