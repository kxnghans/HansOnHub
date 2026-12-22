import { useState } from "react";
import {
  buildMcpAgentPrompt,
  buildMcpJsonConfig,
  COMPATIBLE_MCP_CLIENTS,
} from "../data/catalog";
import { PortalIcon } from "./Icons";
import { SegmentedControl } from "./SegmentedControl";

interface McpConnectBoxProps {
  endpoint: string;
  onCopy: (text: string, label: string) => void;
  compact?: boolean;
}

/* Universal MCP connection surface: syntax-styled standard MCP JSON plus a 1-paste Agent setup prompt. */
export function McpConnectBox({ endpoint, onCopy, compact = false }: McpConnectBoxProps) {
  const [tab, setTab] = useState<"json" | "prompt">("json");

  const jsonSnippet = buildMcpJsonConfig(endpoint);
  const agentPrompt = buildMcpAgentPrompt(endpoint);

  return (
    <div className={compact ? "mcp-connect-box is-compact" : "mcp-connect-box"}>
      <div className="mcp-connect-head">
        <SegmentedControl
          className="mcp-mode-seg"
          ariaLabel="MCP connection format"
          role="tablist"
          display="icon-text"
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: "json", label: "MCP config", icon: "terminal", tone: "accent" },
            { value: "prompt", label: "Agent prompt", icon: "zap", tone: "accent" },
          ]}
        />

        <button
          type="button"
          className="btn-ghost btn-sm mono mcp-endpoint-btn"
          title="Copy MCP endpoint URL"
          onClick={() => onCopy(endpoint, "MCP endpoint URL")}
        >
          <span className="mono-truncate">{endpoint}</span>
          <PortalIcon name="copy" size={13} />
        </button>
      </div>

      {tab === "json" ? (
        <div key="json" className="code-well mcp-connect-well mcp-syntax-well portal-swap-in">
          <pre aria-label="Standard MCP JSON configuration">
            <code>
              <span className="tok-punct">{"{"}</span>
              {"\n  "}
              <span className="tok-key">"mcpServers"</span>
              <span className="tok-punct">{": {"}</span>
              {"\n    "}
              <span className="tok-key">"hansonhub"</span>
              <span className="tok-punct">{": {"}</span>
              {"\n      "}
              <span className="tok-key">"url"</span>
              <span className="tok-punct">{": "}</span>
              <span className="tok-str">"{endpoint}"</span>
              {"\n    "}
              <span className="tok-punct">{"}"}</span>
              {"\n  "}
              <span className="tok-punct">{"}"}</span>
              {"\n"}
              <span className="tok-punct">{"}"}</span>
            </code>
          </pre>
          <div className="code-well-actions">
            <button
              type="button"
              className="btn-secondary btn-sm copy-corner"
              onClick={() => onCopy(jsonSnippet, "MCP config")}
            >
              <PortalIcon name="copy" size={14} />
              <span>Copy config</span>
            </button>
          </div>
        </div>
      ) : (
        <div key="prompt" className="code-well mcp-connect-well mcp-prompt-well portal-swap-in">
          <p className="mcp-prompt-text">{agentPrompt}</p>
          <div className="code-well-actions">
            <button
              type="button"
              className="btn-primary btn-sm copy-corner"
              onClick={() => onCopy(agentPrompt, "Agent setup prompt")}
            >
              <PortalIcon name="copy" size={14} />
              <span>Copy prompt</span>
            </button>
          </div>
        </div>
      )}

      <div className="mcp-clients-strip" aria-label="Compatible MCP clients">
        <span className="mcp-clients-label">Works with</span>
        <div className="mcp-clients-pills">
          {COMPATIBLE_MCP_CLIENTS.map((client) => (
            <span key={client} className="mcp-client-tag">
              {client}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
