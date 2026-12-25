export type IconName =
  | "github"
  | "google"
  | "mail"
  | "sun"
  | "moon"
  | "monitor"
  | "pause"
  | "play"
  | "logout"
  | "globe"
  | "layers"
  | "terminal"
  | "shield"
  | "lock"
  | "menu"
  | "close"
  | "chevronRight"
  | "chevronDown"
  | "chevronUp"
  | "plus"
  | "check"
  | "copy"
  | "clipboard"
  | "refresh"
  | "user"
  | "creditCard"
  | "dollarSign"
  | "laptop"
  | "search"
  | "alert"
  | "trash"
  | "download"
  | "key"
  | "users"
  | "zap"
  | "sliders"
  | "home"
  | "clock"
  | "qr"
  | "vault"
  | "smartphone"
  | "eye"
  | "externalLink"
  | "expand"
  | "minimize"
  | "keyboard"
  | "bell"
  | "bellOff"
  | "hand"
  | "radio"
  | "signal"
  | "rotateCcw"
  | "osMacos"
  | "osWindows"
  | "osLinux"
  | "browserChrome"
  | "browserChromium"
  | "browserEdge"
  | "browserBrave"
  | "browserArc";

export function PortalIcon({
  name,
  size = 15,
  className,
  ariaLabel,
}: {
  name: IconName;
  size?: number;
  className?: string;
  ariaLabel?: string;
}) {
  const a11y = ariaLabel
    ? { role: "img" as const, "aria-label": ariaLabel }
    : { "aria-hidden": true as const };

  if (name === "github") {
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...a11y}>
        <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.19-3.37-1.19-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.95 0-1.09.39-1.99 1.03-2.69-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02A9.6 9.6 0 0 1 12 6.84a9.6 9.6 0 0 1 2.5.34c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.6 1.03 2.69 0 3.85-2.34 4.7-4.57 4.95.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
      </svg>
    );
  }
  if (name === "google") {
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...a11y}>
        <path d="M21.8 12.23c0-.72-.06-1.41-.18-2.08H12v3.94h5.5a4.7 4.7 0 0 1-2.04 3.08v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.5Z" />
        <path d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.97-3.46.97-2.66 0-4.91-1.8-5.71-4.21H2.88v2.64A10 10 0 0 0 12 22Z" opacity="0.88" />
        <path d="M6.29 13.73a6.03 6.03 0 0 1 0-3.46V7.63H2.88a10 10 0 0 0 0 8.74l3.41-2.64Z" opacity="0.72" />
        <path d="M12 6.06c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.06 3.01 14.76 2 12 2A10 10 0 0 0 2.88 7.63l3.41 2.64C7.09 7.86 9.34 6.06 12 6.06Z" opacity="0.95" />
      </svg>
    );
  }
  if (name === "osWindows") {
    return (
      <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...a11y}>
        <path d="M3 5.4 10.6 4.3v7.1H3V5.4Zm8.6-1.25L21 2.8v8.6h-9.4V4.15ZM3 12.6h7.6v7.1L3 18.6v-6Zm8.6 0H21v8.6l-9.4-1.35V12.6Z" />
      </svg>
    );
  }

  const common = {
    className,
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    ...a11y,
  };

  switch (name) {
    case "mail":
      return <svg {...common}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>;
    case "sun":
      return <svg {...common}><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41" /></svg>;
    case "moon":
      return <svg {...common}><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></svg>;
    case "monitor":
      return <svg {...common}><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /></svg>;
    case "pause":
      return <svg {...common}><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>;
    case "play":
      return <svg {...common}><polygon points="6 4 20 12 6 20 6 4" /></svg>;
    case "logout":
      return <svg {...common}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>;
    case "globe":
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>;
    case "layers":
      return <svg {...common}><polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 12 12 17 22 12" /><polyline points="2 17 12 22 22 17" /></svg>;
    case "terminal":
      return <svg {...common}><polyline points="4 17 10 11 4 5" /><line x1="12" y1="19" x2="20" y2="19" /></svg>;
    case "shield":
      return <svg {...common}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" /></svg>;
    case "lock":
      return <svg {...common}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;
    case "menu":
      return <svg {...common}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
    case "close":
      return <svg {...common}><path d="M18 6 6 18M6 6l12 12" /></svg>;
    case "chevronRight":
      return <svg {...common}><path d="m9 18 6-6-6-6" /></svg>;
    case "chevronDown":
      return <svg {...common}><path d="m6 9 6 6 6-6" /></svg>;
    case "chevronUp":
      return <svg {...common}><path d="m18 15-6-6-6 6" /></svg>;
    case "plus":
      return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>;
    case "check":
      return <svg {...common}><polyline points="20 6 9 17 4 12" /></svg>;
    case "copy":
      return <svg {...common}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>;
    case "clipboard":
      return <svg {...common}><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /></svg>;
    case "refresh":
      return <svg {...common}><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" /><path d="M16 16h5v5" /></svg>;
    case "user":
      return <svg {...common}><circle cx="12" cy="8" r="4" /><path d="M20 21a8 8 0 0 0-16 0" /></svg>;
    case "creditCard":
      return <svg {...common}><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></svg>;
    case "dollarSign":
      return <svg {...common}><line x1="12" y1="2" x2="12" y2="22" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>;
    case "laptop":
      return <svg {...common}><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M2 20h20" /></svg>;
    case "search":
      return <svg {...common}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>;
    case "alert":
      return <svg {...common}><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" /><path d="M12 9v4M12 17h.01" /></svg>;
    case "trash":
      return <svg {...common}><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>;
    case "download":
      return <svg {...common}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg>;
    case "key":
      return <svg {...common}><circle cx="7.5" cy="15.5" r="4.5" /><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3" /></svg>;
    case "users":
      return <svg {...common}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>;
    case "zap":
      return <svg {...common}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>;
    case "sliders":
      return <svg {...common}><line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="20" y2="18" /><circle cx="9" cy="6" r="2" /><circle cx="15" cy="12" r="2" /><circle cx="11" cy="18" r="2" /></svg>;
    case "home":
      return <svg {...common}><path d="m3 10.5 9-7 9 7" /><path d="M5 9.5V19a1.5 1.5 0 0 0 1.5 1.5H10v-5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v5h3.5A1.5 1.5 0 0 0 19 19V9.5" /></svg>;
    case "clock":
      return <svg {...common}><circle cx="12" cy="12" r="9" /><polyline points="12 7 12 12 15 14" /></svg>;
    case "qr":
      return <svg {...common}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3h-3zM20 14v3h-1M14 20h3M20 20h1" /></svg>;
    case "vault":
      return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2.5" /><circle cx="12" cy="12" r="3" /><path d="M12 9v-2M12 17v-2M9 12H7M17 12h-2" /></svg>;
    case "smartphone":
      return <svg {...common}><rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M11 18h2" /></svg>;
    case "eye":
      return <svg {...common}><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" /></svg>;
    case "externalLink":
      return <svg {...common}><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>;
    case "expand":
      return <svg {...common}><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>;
    case "minimize":
      return <svg {...common}><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" /></svg>;
    case "keyboard":
      return <svg {...common}><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8" /></svg>;
    case "bell":
      return <svg {...common}><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>;
    case "bellOff":
      return <svg {...common}><path d="M13.73 21a2 2 0 0 1-3.46 0" /><path d="M18.63 13A17.89 17.89 0 0 1 18 8" /><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" /><path d="M18 8a6 6 0 0 0-9.33-5" /><line x1="2" y1="2" x2="22" y2="22" /></svg>;
    case "hand":
      return <svg {...common}><path d="M18 11V6a2 2 0 0 0-4 0v4" /><path d="M14 10V4a2 2 0 0 0-4 0v6" /><path d="M10 10.5V6a2 2 0 0 0-4 0v8" /><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" /></svg>;
    case "radio":
      return <svg {...common}><circle cx="12" cy="12" r="2" /><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" /></svg>;
    case "signal":
      return <svg {...common}><path d="M4 18v-3M9 18v-6M14 18V9M19 18V5" /></svg>;
    case "rotateCcw":
      return <svg {...common}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>;
    case "osMacos":
      return (
        <svg {...common}>
          <rect x="3" y="3.5" width="18" height="17" rx="4" />
          <path d="M12.5 3.5c-1.4 4.2-1.4 7.8-.2 9.5h2.2c-.8 2.2-.6 4.7.2 7.5" />
          <path d="M8.5 9v1.8M15.8 9v1.8" />
          <path d="M7.6 15.6c2.6 2 6.2 2 8.8 0" />
        </svg>
      );
    case "osLinux":
      return (
        <svg {...common}>
          <path d="M12 3.5c-2.6 0-4.2 2-4.2 5 0 2-.9 3.6-1.8 5.2-.9 1.6-1.3 3.3-.4 4.8.6 1 1.7 1.7 2.9 1.8.8.1 1.4-.4 1.8-1h3.4c.4.6 1 1.1 1.8 1 1.2-.1 2.3-.8 2.9-1.8.9-1.5.5-3.2-.4-4.8-.9-1.6-1.8-3.2-1.8-5.2 0-3-1.6-5-4.2-5Z" />
          <path d="M9.6 11.3c1.5-.8 3.3-.8 4.8 0-.7 1.2-1.5 1.8-2.4 1.8s-1.7-.6-2.4-1.8Z" />
          <path d="M10.2 8.5h.01M13.8 8.5h.01" />
        </svg>
      );
    case "browserChrome":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="3.5" />
          <path d="M12 8.5h8.2M8.97 13.75 4.87 6.65M15.03 13.75l-4.1 7.1" />
        </svg>
      );
    case "browserChromium":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="3.2" />
          <path d="M12 8.8h8.1M9.2 13.6 5.4 6.9M14.8 13.6l-3.9 6.8" strokeDasharray="3 1.5" />
        </svg>
      );
    case "browserEdge":
      return (
        <svg {...common}>
          <path d="M20.5 12.2a8.5 8.5 0 0 0-16.4-3.1" />
          <path d="M3.6 11.2a8.4 8.4 0 0 0 11.9 9.1c-2.6.2-5.4-1.1-5.8-4-.3-2.1 1-3.8 3-4.1 2.5-.3 5.2.9 7.8.4" />
          <path d="M9.7 16.3a4 4 0 0 1 6.1-5.1" />
        </svg>
      );
    case "browserBrave":
      return (
        <svg {...common}>
          <path d="M12 3 5.5 5.4 4.3 9l1.2 6.8L12 21l6.5-5.2L19.7 9l-1.2-3.6L12 3Z" />
          <path d="M8.5 9.5 12 11l3.5-1.5M9.5 14.2l2.5 1.6 2.5-1.6M12 11v4.8" />
        </svg>
      );
    case "browserArc":
      return (
        <svg {...common}>
          <path d="M5 19.5c1.1-9.4 4.2-15 7-15s5.9 5.6 7 15" />
          <path d="M7.8 19.5c.8-4.2 2.4-6.4 4.2-6.4s3.4 2.2 4.2 6.4" />
          <path d="M4.5 14.8c4.4-1.6 10.6-1.6 15 0" />
        </svg>
      );
  }
}
