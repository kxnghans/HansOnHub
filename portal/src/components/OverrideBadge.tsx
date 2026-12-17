export function OverrideBadge({ count }: { count?: number }) {
  return (
    <span
      aria-label={count === undefined ? "Controls unavailable" : count + " overrides"}
      className={"override-count" + (count ? " active" : "")}
    >
      {count ?? "–"}
    </span>
  );
}
