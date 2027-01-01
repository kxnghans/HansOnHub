# `@hansonhub/tray`

Lightweight, zero-Electron desktop tray companion for the local loopback **HansOnHub** daemon (`http://127.0.0.1:<port>`).

## Security Model

- **Loopback-only (`127.0.0.1`)**: Discovers `daemon.json` and `admin.token` inside `HANSONHUB_HOME` and fails closed on any non-loopback host, embedded credentials, or invalid port.
- **No token leakage**: Sends `x-hansonhub-admin-token` solely on loopback API calls. Admin tokens are never placed in URLs, menu payloads, portal links, logs, or error messages.
- **Unmanaged browser safety**: External/unmanaged Chrome profiles never expose a destructive **Stop** action (enforced in both the menu builder and controller).
- **Non-destructive quit**: Selecting **Quit Tray** (or stopping the companion via `SIGINT`/`SIGTERM`) closes only the tray companion and leaves the HansOnHub daemon and all running browser profiles untouched.

## CLI Usage

```bash
# Print a single JSON menu snapshot (for SwiftBar, Waybar, scripts, or checks)
bun run apps/tray/src/cli-entry.ts --once --json

# Stream live NDJSON menu updates driven by /api/events SSE (with polling fallback)
bun run apps/tray/src/cli-entry.ts --watch

# Override HANSONHUB_HOME
bun run apps/tray/src/cli-entry.ts --home /path/to/hansonhub-home --once --json
```

If the daemon is offline or unreachable, `--once --json` still exits `0` and emits a valid offline menu snapshot so status bar plugins render `HansOnHub · Offline` cleanly.

## Cross-Platform Setup

### macOS Menu Bar (SwiftBar / xbar / NSStatusItem)

- **SwiftBar**: Wrap `--once --json` in an executable plugin script (e.g., `hansonhub.10s.sh`) to render the live badge, tooltip, and profile actions directly in the macOS menu bar without Electron.
- **Native host**: Implement the `NativeHostTrayAdapter` interface from `src/tray-controller.ts` in a thin Swift `NSStatusItem` wrapper that consumes the controller's `TrayMenuModel` and forwards clicked `TrayMenuAction` items.

### Linux (Waybar / AppIndicator / StatusNotifierItem)

- **Waybar custom module**:
  ```json
  {
    "custom/hansonhub": {
      "exec": "bun run /path/to/HansOnHub/apps/tray/src/cli-entry.ts --once --json",
      "interval": 10,
      "return-type": "json"
    }
  }
  ```
- **Native host**: Implement `NativeHostTrayAdapter` over D-Bus `org.kde.StatusNotifierItem` / `libayatana-appindicator`.

### Windows (Notification Area / Shell_NotifyIcon)

- **Native host**: Implement `NativeHostTrayAdapter` in a lightweight Win32/C# host calling `Shell_NotifyIcon`, consuming `--watch` NDJSON menu frames or embedding `TrayController`.
- `HANSONHUB_HOME` defaults automatically to `%LOCALAPPDATA%\HansOnHub`.

## Architecture

| File | Responsibility |
| --- | --- |
| `src/types.ts` | Shared types for daemon snapshots, tray state, and menu items |
| `src/daemon-discovery.ts` | Loopback-only `daemon.json`/token discovery, secret redaction, payload parsers, and backoff math |
| `src/daemon-client.ts` | REST client, SSE stream subscriber, and automatic polling fallback |
| `src/tray-state.ts` | Reactive state store deriving reachability, badge, vault summary, and tooltip |
| `src/menu-model.ts` | Deterministic cross-platform menu builder with unmanaged-profile safety |
| `src/tray-controller.ts` | Controller wiring client, state, menu builder, and pluggable tray adapters |
| `src/cli-entry.ts` | Executable CLI supporting `--home`, `--once --json`, and `--watch` |
