export function PortalFooter({ version }: { version: string }) {
  return (
    <footer className="portal-foot">
      <strong>HansOnHub · Local browser MCP gateway</strong>
      <p>Cookies stay on your device.</p>
      <nav>
        {["Docs", "Security", "Privacy", "Releases", "GitHub"].map((label) => (
          <a
            key={label}
            href={
              label === "GitHub"
                ? "https://github.com/kxnghans/HansOnHub"
                : "https://hansonhub.dev/" + (label === "Privacy" ? "privacy" : "#" + label.toLowerCase())
            }
          >
            {label}
          </a>
        ))}
      </nav>
      <small>
        MIT License · {version && "v" + version.replace(/^v/, "") + " · "}
        <a href="https://hansonhub.dev">hansonhub.dev</a>
      </small>
    </footer>
  );
}
