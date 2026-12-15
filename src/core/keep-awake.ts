import { spawn, type ChildProcess } from "node:child_process";

const ES_CONTINUOUS = 0x80000000;
const ES_SYSTEM_REQUIRED = 0x00000001;

type WindowsExecStateFn = (flags: number) => number;

let cachedWinSetThreadExecutionState: WindowsExecStateFn | null | undefined;

function loadWindowsSetThreadExecutionState(): WindowsExecStateFn | null {
  if (cachedWinSetThreadExecutionState !== undefined) {
    return cachedWinSetThreadExecutionState;
  }
  if (process.platform !== "win32") {
    cachedWinSetThreadExecutionState = null;
    return null;
  }
  try {
    // Load kernel32 SetThreadExecutionState lazily via Bun FFI so no external dependencies are required.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ffi = require("bun:ffi") as {
      dlopen: (lib: string, symbols: Record<string, { args: string[]; returns: string }>) => {
        symbols: { SetThreadExecutionState: WindowsExecStateFn };
      };
    };
    const lib = ffi.dlopen("kernel32.dll", {
      SetThreadExecutionState: { args: ["u32"], returns: "u32" },
    });
    cachedWinSetThreadExecutionState = lib.symbols.SetThreadExecutionState;
    return cachedWinSetThreadExecutionState;
  } catch {
    cachedWinSetThreadExecutionState = null;
    return null;
  }
}

export interface KeepAwakeStatus {
  enabled: boolean;
  active: boolean;
  backend: "windows_execution_state" | "macos_caffeinate" | "linux_systemd_inhibit" | "unsupported";
}

/**
 * Cross-platform idle sleep inhibitor for HansOnHub daemon.
 * Prevents idle system sleep while allowing displays to dim/lock, and always releases on pause or exit.
 * Note: laptop lid-close sleep remains controlled by host OS power settings.
 */
export class KeepAwakeController {
  private enabled = false;
  private paused = false;
  private active = false;
  private child: ChildProcess | null = null;
  private winHeartbeat: ReturnType<typeof setInterval> | null = null;

  public getStatus(): KeepAwakeStatus {
    const backend: KeepAwakeStatus["backend"] =
      process.platform === "win32"
        ? "windows_execution_state"
        : process.platform === "darwin"
          ? "macos_caffeinate"
          : process.platform === "linux"
            ? "linux_systemd_inhibit"
            : "unsupported";
    return {
      enabled: this.enabled,
      active: this.active,
      backend,
    };
  }

  public sync(enabled: boolean, paused: boolean): void {
    this.enabled = enabled;
    this.paused = paused;
    if (enabled && !paused) {
      this.acquire();
    } else {
      this.release();
    }
  }

  private acquire(): void {
    if (this.active) {
      return;
    }

    if (process.platform === "win32") {
      const setExecState = loadWindowsSetThreadExecutionState();
      if (!setExecState) {
        return;
      }
      try {
        setExecState((ES_CONTINUOUS | ES_SYSTEM_REQUIRED) >>> 0);
        this.active = true;
        // Refresh periodically in case the OS resets thread execution state after power events.
        this.winHeartbeat = setInterval(() => {
          if (this.active) {
            try {
              setExecState((ES_CONTINUOUS | ES_SYSTEM_REQUIRED) >>> 0);
            } catch {
              // Ignore transient FFI errors.
            }
          }
        }, 45_000);
        if (typeof this.winHeartbeat.unref === "function") {
          this.winHeartbeat.unref();
        }
      } catch {
        this.active = false;
      }
      return;
    }

    if (process.platform === "darwin") {
      this.spawnHelper("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)]);
      return;
    }

    if (process.platform === "linux") {
      this.spawnHelper("systemd-inhibit", [
        "--what=idle",
        "--who=HansOnHub",
        "--why=Keep browser gateway awake",
        "--mode=block",
        "sleep",
        "infinity",
      ]);
    }
  }

  private spawnHelper(command: string, args: string[]): void {
    try {
      const proc = spawn(command, args, {
        stdio: "ignore",
        detached: false,
      });
      proc.unref();
      this.child = proc;
      this.active = true;
      proc.once("exit", () => {
        if (this.child === proc) {
          this.child = null;
          this.active = false;
        }
      });
      proc.once("error", () => {
        if (this.child === proc) {
          this.child = null;
          this.active = false;
        }
      });
    } catch {
      this.child = null;
      this.active = false;
    }
  }

  public release(): void {
    if (this.winHeartbeat !== null) {
      clearInterval(this.winHeartbeat);
      this.winHeartbeat = null;
    }
    if (process.platform === "win32" && this.active) {
      const setExecState = loadWindowsSetThreadExecutionState();
      try {
        setExecState?.(ES_CONTINUOUS >>> 0);
      } catch {
        // Ignore cleanup errors on shutdown.
      }
    }
    if (this.child !== null) {
      try {
        this.child.kill("SIGTERM");
      } catch {
        // Ignore already-exited helper.
      }
      this.child = null;
    }
    this.active = false;
  }
}
