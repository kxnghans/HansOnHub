import { resolveMcpClient, type McpClientGlyph } from "../data/catalog";

interface ClientBadgeProps {
  client?: string | null;
  label?: string;
  iconOnly?: boolean;
  size?: "xs" | "sm" | "md";
  className?: string;
}

function ClientGlyphSvg({ glyph, size }: { glyph: McpClientGlyph; size: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  switch (glyph) {
    case "claude":
      return (
        <svg {...common}>
          <path d="M12 3.5v17M3.5 12h17M6 6l12 12M18 6 6 18" />
        </svg>
      );
    case "claude-code":
      return (
        <svg {...common}>
          <polyline points="4 16 9 11.5 4 7" />
          <path d="M12.5 16h7.5M16.25 6.5v5.5M13.5 9.25h5.5" />
        </svg>
      );
    case "cursor":
      return (
        <svg {...common}>
          <polygon points="5 4 19 11.2 12.2 13.2 9.4 20 5 4" />
        </svg>
      );
    case "codex":
      return (
        <svg {...common}>
          <polygon points="12 3 19.8 7.5 19.8 16.5 12 21 4.2 16.5 4.2 7.5 12 3" />
          <circle cx="12" cy="12" r="2.6" />
        </svg>
      );
    case "executor":
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <path d="M5 4.5h14v3.4H9.4v2.6h8.2v3.2H9.4v2.9H19V20H5V4.5Z" />
        </svg>
      );
    case "t3-code":
      return (
        <svg {...common}>
          <path d="M4.5 6.5h9M9 6.5v11" />
          <path d="M14.5 7.5h4.2l-2.6 4h2.8a2.7 2.7 0 0 1 0 5.4h-4.4" />
        </svg>
      );
    case "muse":
      return (
        <svg {...common}>
          <path d="M4.5 18V6.5l7.5 6 7.5-6V18" />
        </svg>
      );
    case "windsurf":
      return (
        <svg {...common}>
          <path d="M3.5 16.5c2.2-2.2 4.5-2.2 6.7 0s4.5 2.2 6.7 0c1.2-1.2 2.4-1.7 3.6-1.7" />
          <path d="M4.5 11.2c2.2-2.2 4.5-2.2 6.7 0s4.5 2.2 6.7 0" />
          <path d="M7.5 6.5c1.8-1.4 3.6-1.4 5.4 0" />
        </svg>
      );
    case "vs-code":
      return (
        <svg {...common}>
          <path d="m16.5 3.5 4 2v13l-4 2-9-8.5 9-8.5Z" />
          <path d="m3.5 8 4 4-4 4" />
        </svg>
      );
    case "gemini-cli":
      return (
        <svg {...common}>
          <path d="M12 3.5c.8 4.4 4.1 7.7 8.5 8.5-4.4.8-7.7 4.1-8.5 8.5-.8-4.4-4.1-7.7-8.5-8.5 4.4-.8 7.7-4.1 8.5-8.5Z" />
        </svg>
      );
    case "mcp":
    default:
      return (
        <svg {...common}>
          <polyline points="4.5 17 10 11.5 4.5 6" />
          <line x1="12" y1="18" x2="19.5" y2="18" />
        </svg>
      );
  }
}

export function ClientBadge({
  client,
  label,
  iconOnly = false,
  size = "sm",
  className = "",
}: ClientBadgeProps) {
  const resolved = resolveMcpClient(client);
  const displayName = (label ?? resolved.displayLabel).trim() || resolved.name;
  const iconPx = size === "xs" ? 11 : size === "md" ? 15 : 13;

  return (
    <span
      className={[
        "client-badge",
        `is-size-${size}`,
        iconOnly ? "is-icon-only" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      title={displayName}
      aria-label={iconOnly ? displayName : undefined}
      style={
        {
          "--client-accent": resolved.accent,
          "--client-accent-light": resolved.accentLight,
        } as React.CSSProperties
      }
    >
      <span className="client-badge-icon" aria-hidden="true">
        <ClientGlyphSvg glyph={resolved.id} size={iconPx} />
      </span>
      {!iconOnly && <span className="client-badge-name">{displayName}</span>}
    </span>
  );
}
