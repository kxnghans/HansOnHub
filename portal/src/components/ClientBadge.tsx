import { resolveMcpClient, type McpClientGlyph } from "../data/catalog";
import { PortalIcon, type IconName } from "./Icons";

interface ClientBadgeProps {
  client?: string | null;
  label?: string;
  iconOnly?: boolean;
  size?: "xs" | "sm" | "md";
  className?: string;
}

function clientGlyphToIconName(glyph: McpClientGlyph): IconName {
  switch (glyph) {
    case "claude":
    case "claude-code":
      return "clientClaude";
    case "cursor":
      return "clientCursor";
    case "codex":
      return "clientCodex";
    case "executor":
      return "clientExecutor";
    case "t3-code":
      return "clientT3Code";
    case "muse":
      return "clientMuse";
    case "antigravity":
      return "clientAntigravity";
    case "windsurf":
      return "clientWindsurf";
    case "vs-code":
      return "clientVscode";
    case "copilot":
      return "clientCopilot";
    case "cline":
      return "clientCline";
    case "gemini-cli":
      return "clientGemini";
    case "zed":
      return "clientZed";
    case "roo-code":
      return "clientRooCode";
    case "continue":
      return "clientContinue";
    case "goose":
      return "clientGoose";
    case "opencode":
      return "clientOpenCode";
    case "raycast":
      return "clientRaycast";
    case "kiro":
      return "clientKiro";
    case "chatgpt":
      return "clientChatGpt";
    case "perplexity":
      return "clientPerplexity";
    case "amp":
      return "clientAmp";
    case "jetbrains":
      return "clientJetBrains";
    case "mcp":
    default:
      return "terminal";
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
  const iconPx = size === "xs" ? 12 : size === "md" ? 16 : 14;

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
        <PortalIcon name={clientGlyphToIconName(resolved.id)} size={iconPx} />
      </span>
      {!iconOnly && <span className="client-badge-name">{displayName}</span>}
    </span>
  );
}
