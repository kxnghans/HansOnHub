export function OverrideBadge({ count }: { count?: number }) {
  const normalized =
    typeof count === "number" && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return (
    <span
      aria-label={
        count === undefined
          ? "0 overrides"
          : `${normalized} ${normalized === 1 ? "override" : "overrides"}`
      }
      className={"override-count tabular-nums" + (normalized > 0 ? " active" : "")}
    >
      {normalized}
    </span>
  );
}
