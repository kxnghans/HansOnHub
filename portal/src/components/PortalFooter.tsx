export function PortalFooter({ version }: { version: string }) {
  return (
    <footer className="border-t border-line px-3 pb-9 pt-[26px] text-center text-[13px] leading-[1.6] text-ink-muted max-[600px]:text-xs">
      <strong className="text-ink">HansOnHub · Local browser MCP gateway</strong>
      <p className="m-0 text-ink-muted">Cookies stay on your device.</p>
      <nav className="mx-auto my-3 flex flex-wrap items-center justify-center gap-3.5 max-[600px]:gap-2.5">
        {["Docs", "Security", "Privacy", "Releases", "GitHub"].map((label) => (
          <a
            key={label}
            className="text-inherit no-underline transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:text-accent"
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
        <a
          className="text-inherit no-underline transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:text-accent"
          href="https://hansonhub.dev"
        >
          hansonhub.dev
        </a>
      </small>
    </footer>
  );
}
