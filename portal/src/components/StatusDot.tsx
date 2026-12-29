interface StatusDotProps {
  label: string;
  active: boolean;
  exception?: boolean;
}

export function StatusDot({ label, active, exception }: StatusDotProps) {
  if (exception) return <span className="badge is-warn">{label}</span>;
  return (
    <span className={`connection-dot ${active ? "is-good" : "is-muted"}`} role="img" title={label} aria-label={label}>
      <span className="status-dot" aria-hidden="true" />
    </span>
  );
}
