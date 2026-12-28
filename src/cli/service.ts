import { resolveHansonHome } from "../contracts/paths";
import { managedNpmServiceOptedOut } from "./managed-npm";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HansonError } from "../contracts/schemas";

/**
 * Cross-platform user-level OS service definitions for `hansonhub service install|uninstall|status`.
 * Supports macOS LaunchAgents (Aqua GUI session for Touch ID/Chromium), Linux systemd --user
 * (with 250 MB memory watchdog), and Windows Task Scheduler user-logon tasks.
 */

export type ServiceManagerKind = "launchd" | "systemd_user" | "windows_task_scheduler";

export interface ServicePlan {
  platform: NodeJS.Platform;
  manager: ServiceManagerKind;
  serviceName: string;
  definitionPath: string;
  content: string;
  launcherPath?: string;
  launcherContent?: string;
  activateCommand: string[];
  reloadCommand?: string[];
  startCommand?: string[];
  deactivateCommand: string[];
}

export interface ServiceInstallOptions {
  homeDir: string;
  port: number;
  execPath?: string;
  scriptPath?: string | null;
  platform?: NodeJS.Platform;
  /** Keep custom-home registrations from replacing the standard one. */
  isolated?: boolean;
  userHome?: string;
  runtimePath?: string;
  windowsUserId?: string;
  dryRun?: boolean;
  /** Register now, but defer Windows start when the port is already in use. */
  start?: boolean;
  spawnImpl?: typeof spawnSync;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function escapeSystemdQuotedValue(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t");
}

function escapeVbsString(value: string): string {
  return value.replaceAll("\r", "").replaceAll("\n", "").replaceAll('"', '""');
}

function quoteWinArg(value: string): string {
  if (value && !/[\s"&|<>^]/.test(value)) return value;
  let quoted = '"';
  let slashes = 0;
  for (const char of value) {
    if (char === "\\") {
      slashes += 1;
      continue;
    }
    quoted += "\\".repeat(char === '"' ? slashes * 2 + 1 : slashes) + char;
    slashes = 0;
  }
  return quoted + "\\".repeat(slashes * 2) + '"';
}

/** systemd expands percent specifiers and, in ExecStart, dollar variables. */
function quoteSystemdArg(value: string): string {
  return `"${escapeSystemdQuotedValue(value).replaceAll("%", "%%").replaceAll("$", "$$")}"`;
}

/** Encode OS service definition bytes (UTF-16LE with BOM for Windows Task Scheduler XML and VBS launchers). */
export function encodeServiceDefinition(plan: Pick<ServicePlan, "platform" | "content">): Buffer {
  if (plan.platform === "win32") {
    return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(plan.content, "utf16le")]);
  }
  return Buffer.from(plan.content, "utf8");
}

function resolveServiceProgram(options: ServiceInstallOptions): {
  program: string;
  args: string[];
} {
  const execPath = options.execPath ?? process.execPath;
  const execBase = path.basename(execPath).toLowerCase();
  const isBun = execBase === "bun" || execBase === "bun.exe";
  const scriptPath = options.scriptPath !== undefined ? options.scriptPath : process.argv[1];

  const baseArgs = ["start", "--foreground", "--port", String(options.port)];
  if (scriptPath && (isBun || options.scriptPath !== undefined)) {
    return { program: execPath, args: [scriptPath, ...baseArgs] };
  }
  return { program: execPath, args: baseArgs };
}

/** Generate a deterministic OS service definition without touching the filesystem. */
export function buildServicePlan(options: ServiceInstallOptions): ServicePlan {
  const platform = options.platform ?? process.platform;
  const userHome = options.userHome ?? os.homedir();
  const { program, args } = resolveServiceProgram(options);
  const paths = platform === "win32" ? path.win32 : path.posix;
  // Capture absolute runtime directories, excluding project-local shims and shell-relative entries.
  const runtimePathInput = options.runtimePath ?? ["node", "bun", "pnpm", "bw", "op", "infisical", "keepassxc-cli"]
    .flatMap(name => {
      const binary = Bun.which(name);
      return binary ? [paths.dirname(binary)] : [];
    }).join(paths.delimiter);
  const dirs = runtimePathInput.split(paths.delimiter)
    .filter(dir => paths.isAbsolute(dir) && !/[\\/]node_modules[\\/]\.bin/i.test(dir) && !/[\r\n]/.test(dir));
  if (paths.isAbsolute(program)) dirs.push(paths.dirname(program));
  if (platform !== "win32") dirs.push(paths.join(userHome, ".local/bin"), paths.join(userHome, ".bun/bin"),
    "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin");
  const runtimePath = [...new Set(dirs)].join(paths.delimiter);
  const logDir = path.join(options.homeDir, "logs");
  const npmRelative = options.scriptPath ? path.relative(path.join(options.homeDir, "npm-runtime"), options.scriptPath) : null;
  const managedRuntime = Boolean(npmRelative && !path.isAbsolute(npmRelative) && !npmRelative.split(path.sep).includes(".."));
  const scope = platform === "win32" ? path.resolve(options.homeDir).toLowerCase() : path.resolve(options.homeDir);
  const suffix = options.isolated
    ? "-" + createHash("sha256").update(scope).digest("hex").slice(0, 16)
    : "";

  if (platform === "darwin") {
    const serviceName = `com.hansonhub.daemon${suffix}`;
    const definitionPath = path.join(userHome, "Library", "LaunchAgents", `${serviceName}.plist`);
    const programArgsXml = [program, ...args]
      .map((item) => `    <string>${escapeXml(item)}</string>`)
      .join("\n");
    const content = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
      `<plist version="1.0">`,
      `<dict>`,
      `  <key>Label</key>`,
      `  <string>${serviceName}</string>`,
      `  <key>ProgramArguments</key>`,
      `  <array>`,
      programArgsXml,
      `  </array>`,
      `  <key>EnvironmentVariables</key>`,
      `  <dict>`,
      `    <key>PATH</key>`,
      `    <string>${escapeXml(runtimePath)}</string>`,
      `    <key>HANSONHUB_HOME</key>`,
      `    <string>${escapeXml(options.homeDir)}</string>`,
      `    <key>HANSONHUB_PORT</key>`,
      `    <string>${options.port}</string>`,
      `    <key>HANSONHUB_SERVICE</key>`,
      `    <string>1</string>`,
      ...(managedRuntime ? [`    <key>HANSONHUB_MANAGED_RUNTIME</key>`, `    <string>1</string>`] : []),
      `  </dict>`,
      `  <key>RunAtLoad</key>`,
      `  <true/>`,
      `  <key>KeepAlive</key>`,
      `  <dict>`,
      `    <key>SuccessfulExit</key>`,
      `    <false/>`,
      `  </dict>`,
      `  <key>ThrottleInterval</key>`,
      `  <integer>15</integer>`,
      `  <key>LimitLoadToSessionType</key>`,
      `  <string>Aqua</string>`,
      `  <key>StandardOutPath</key>`,
      `  <string>${escapeXml(path.join(logDir, "daemon.out.log"))}</string>`,
      `  <key>StandardErrorPath</key>`,
      `  <string>${escapeXml(path.join(logDir, "daemon.err.log"))}</string>`,
      `</dict>`,
      `</plist>`,
      "",
    ].join("\n");

    return {
      platform,
      manager: "launchd",
      serviceName,
      definitionPath,
      content,
      activateCommand: ["launchctl", "load", "-w", definitionPath],
      deactivateCommand: ["launchctl", "unload", "-w", definitionPath],
    };
  }

  if (platform === "win32") {
    const serviceName = `HansOnHubDaemon${suffix}`;
    const serviceDir = path.join(options.homeDir, "service");
    const definitionPath = path.join(serviceDir, `${serviceName}.xml`);
    const launcherPath = path.join(serviceDir, `${serviceName}.vbs`);
    const childCommandLine = [program, ...args.slice(0, -4), "__service-supervise", String(options.port)]
      .map(quoteWinArg)
      .join(" ");
    const launcherContent = [
      `' HansOnHub silent background launcher (zero console window flash).`,
      `Option Explicit`,
      `Dim sh, env, cmd, code`,
      `Set sh = CreateObject("WScript.Shell")`,
      `Set env = sh.Environment("PROCESS")`,
      `env("HANSONHUB_HOME") = "${escapeVbsString(options.homeDir)}"`,
      `env("HANSONHUB_PORT") = "${escapeVbsString(String(options.port))}"`,
      `env("HANSONHUB_SERVICE") = "1"`,
      ...(runtimePath ? [`env("PATH") = "${escapeVbsString(runtimePath)};" & env("PATH")`] : []),
      ...(managedRuntime ? [`env("HANSONHUB_MANAGED_RUNTIME") = "1"`] : []),
      `' Expand a single dedicated variable so percent sequences in paths stay literal.`,
      `env("HANSONHUB_SERVICE_COMMAND") = "${escapeVbsString(childCommandLine)}"`,
      `cmd = "%HANSONHUB_SERVICE_COMMAND%"`,
      `code = sh.Run(cmd, 0, True)`,
      `WScript.Quit code`,
      "",
    ].join("\r\n");
    const wscriptArgs = `//B //Nologo ${quoteWinArg(launcherPath)}`;
    const resolvedUser =
      options.windowsUserId?.trim() ||
      (process.env.USERDOMAIN
        ? `${process.env.USERDOMAIN}\\${os.userInfo().username}`
        : os.userInfo().username);
    const content = [
      `<?xml version="1.0" encoding="UTF-16"?>`,
      `<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">`,
      `  <RegistrationInfo>`,
      `    <Description>HansOnHub local browser MCP daemon</Description>`,
      `  </RegistrationInfo>`,
      `  <Triggers>`,
      `    <LogonTrigger><Enabled>true</Enabled><UserId>${escapeXml(resolvedUser)}</UserId></LogonTrigger>`,
      `  </Triggers>`,
      `  <Principals>`,
      `    <Principal id="Author">`,
      `      <UserId>${escapeXml(resolvedUser)}</UserId>`,
      `      <LogonType>InteractiveToken</LogonType>`,
      `      <RunLevel>LeastPrivilege</RunLevel>`,
      `    </Principal>`,
      `  </Principals>`,
      `  <Settings>`,
      `    <Hidden>true</Hidden>`,
      `    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>`,
      `    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>`,
      `    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>`,
      `    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>`,

      `  </Settings>`,
      `  <Actions Context="Author">`,
      `    <Exec>`,
      `      <Command>wscript.exe</Command>`,
      `      <Arguments>${escapeXml(wscriptArgs)}</Arguments>`,
      `    </Exec>`,
      `  </Actions>`,
      `</Task>`,
      "",
    ].join("\n");

    return {
      platform,
      manager: "windows_task_scheduler",
      serviceName,
      definitionPath,
      content,
      launcherPath,
      launcherContent,
      activateCommand: ["schtasks", "/Create", "/TN", serviceName, "/XML", definitionPath, "/F"],
      startCommand: ["schtasks", "/Run", "/TN", serviceName],
      deactivateCommand: ["schtasks", "/Delete", "/TN", serviceName, "/F"],
    };
  }

  if (platform !== "linux") {
    throw new HansonError("VALIDATION_ERROR", "User daemon services require Windows, macOS or Linux");
  }

  // Linux (systemd --user)
  const serviceName = `hansonhub${suffix}.service`;
  const definitionPath = path.join(userHome, ".config", "systemd", "user", serviceName);
  const execStart = [program, ...args]
    .map(quoteSystemdArg)
    .join(" ");
  const content = [
    `[Unit]`,
    `Description=HansOnHub Local Browser MCP Daemon`,
    `After=network-online.target`,
    `StartLimitIntervalSec=60`,
    `StartLimitBurst=5`,
    ``,
    `[Service]`,
    `Type=simple`,
    `ExecStart=${execStart}`,
    `Environment="HANSONHUB_HOME=${escapeSystemdQuotedValue(options.homeDir).replaceAll("%", "%%")}"`,
    `Environment=HANSONHUB_PORT=${options.port}`,
    `Environment=HANSONHUB_SERVICE=1`,
    `Environment="PATH=${escapeSystemdQuotedValue(runtimePath).replaceAll("%", "%%")}"`,
    ...(managedRuntime ? [`Environment=HANSONHUB_MANAGED_RUNTIME=1`] : []),
    `Restart=on-failure`,
    `RestartSec=5`,
    `TimeoutStopSec=30`,
    `KillMode=process`,
    `MemoryHigh=250M`,
    ``,
    `[Install]`,
    `WantedBy=default.target`,
    "",
  ].join("\n");

  return {
    platform,
    manager: "systemd_user",
    serviceName,
    definitionPath,
    content,
    reloadCommand: ["systemctl", "--user", "daemon-reload"],
    activateCommand: ["systemctl", "--user", "enable", "--now", serviceName],
    deactivateCommand: ["systemctl", "--user", "disable", "--now", serviceName],
  };
}

export function installOsService(options: ServiceInstallOptions): {
  plan: ServicePlan;
  installed: boolean;
  activationUncertain?: boolean;
  dryRun: boolean;
  message: string;
} {
  const plan = buildServicePlan(options);
  if (options.dryRun) {
    return {
      plan,
      installed: false,
      dryRun: true,
      message: `Dry run: would write ${plan.definitionPath} and run ${plan.activateCommand.join(" ")}`,
    };
  }

  const runSpawn = options.spawnImpl ?? spawnSync;
  let replaceWindowsRegistration = false;
  if (plan.platform === "win32") {
    const registration = inspectWindowsRegistration(plan, runSpawn);
    if (registration === "foreign") {
      return { plan, installed: false, dryRun: false, activationUncertain: true,
        message: "Existing Windows task belongs to a different launcher. It was left unchanged." };
    }
    replaceWindowsRegistration = registration === "matching";
  }
  const definitionExisted = fs.existsSync(plan.definitionPath);
  const launcherExisted = plan.launcherPath ? fs.existsSync(plan.launcherPath) : false;
  fs.mkdirSync(path.dirname(plan.definitionPath), { recursive: true });
  fs.mkdirSync(path.join(options.homeDir, "logs"), { recursive: true });
  if (plan.launcherPath && plan.launcherContent !== undefined) {
    fs.writeFileSync(
      plan.launcherPath,
      encodeServiceDefinition({ platform: "win32", content: plan.launcherContent }),
      { mode: 0o600 }
    );
  }
  fs.writeFileSync(plan.definitionPath, encodeServiceDefinition(plan), { mode: 0o600 });

  const activation = [plan.reloadCommand, plan.activateCommand, options.start !== false ? plan.startCommand : undefined];
  for (const command of activation) {
    if (!command) continue;
    if (plan.platform === "win32" && command === plan.startCommand) {
      fs.rmSync(windowsServiceStopPath(options.homeDir, options.port), { force: true });
    }
    const [cmd, ...args] = plan.platform === "win32" && command === plan.activateCommand && !replaceWindowsRegistration
      ? command.filter((arg) => arg !== "/F") : command;
    if (!cmd) throw new HansonError("INTERNAL_ERROR", "Missing OS service activation command");
    const res = runSpawn(cmd, args, { encoding: "utf8", timeout: 10_000, windowsHide: true });
    if (res.status !== 0) {
      const detail = (res.stderr || res.stdout || res.error?.message || "activation command failed").trim();
      // Once start/registration was attempted, a timeout or a partial manager
      // failure can leave a live service. Do not race it with a detached spawn.
      const activationUncertain = command !== plan.reloadCommand &&
        (command !== plan.activateCommand || plan.platform !== "win32" || Boolean(res.error) || res.status === null);
      if (!activationUncertain && !definitionExisted) {
        fs.rmSync(plan.definitionPath, { force: true });
        if (plan.launcherPath && !launcherExisted) fs.rmSync(plan.launcherPath, { force: true });
      }
      return {
        plan,
        installed: false,
        activationUncertain,
        dryRun: false,
        message: `Could not activate ${plan.serviceName} with ${cmd}: ${detail}`,
      };
    }
  }

  return {
    plan,
    installed: true,
    dryRun: false,
    message: `Installed ${plan.serviceName} via ${plan.manager}${plan.startCommand && options.start === false ? " (will start at sign-in)" : ""}`,
  };
}

export function uninstallOsService(options: ServiceInstallOptions): {
  plan: ServicePlan;
  removed: boolean;
  failed?: boolean;
  dryRun: boolean;
  message: string;
} {
  const plan = buildServicePlan(options);
  if (options.dryRun) {
    return {
      plan,
      removed: false,
      dryRun: true,
      message: `Dry run: would deactivate ${plan.serviceName} and remove ${plan.definitionPath}`,
    };
  }

  if (!fs.existsSync(plan.definitionPath)) {
    return { plan, removed: false, dryRun: false, message: `Service definition ${plan.definitionPath} was not installed` };
  }
  const [cmd, ...cmdArgs] = plan.deactivateCommand;
  const runSpawn = options.spawnImpl ?? spawnSync;
  if (plan.platform === "win32" && inspectWindowsRegistration(plan, runSpawn) !== "matching") {
    return { plan, removed: false, failed: true, dryRun: false,
      message: "Could not verify Windows task ownership. Registration and files were left intact." };
  }
  if (cmd) {
    const result = runSpawn(cmd, cmdArgs, { encoding: "utf8", timeout: 10_000, windowsHide: true });
    if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || result.error?.message || "deactivation command failed").trim();
      return { plan, removed: false, failed: true, dryRun: false, message: `Could not deactivate ${plan.serviceName}; files preserved: ${detail}` };
    }
  }
  if (plan.launcherPath && fs.existsSync(plan.launcherPath)) {
    fs.rmSync(plan.launcherPath, { force: true });
  }
  if (fs.existsSync(plan.definitionPath)) {
    fs.rmSync(plan.definitionPath, { force: true });
    if (plan.reloadCommand) {
      const [program, ...args] = plan.reloadCommand;
      if (program) runSpawn(program, args, { encoding: "utf8", timeout: 10_000 });
    }
    return {
      plan,
      removed: true,
      dryRun: false,
      message: `Removed ${plan.serviceName} (${plan.definitionPath})`,
    };
  }
  return {
    plan,
    removed: false,
    dryRun: false,
    message: `Service definition ${plan.definitionPath} was not installed`,
  };
}

export function inspectOsServiceStatus(options: ServiceInstallOptions): {
  plan: ServicePlan;
  definitionExists: boolean;
} {
  const plan = buildServicePlan(options);
  return {
    plan,
    definitionExists: fs.existsSync(plan.definitionPath),
  };
}

export function loginServiceState(options: ServiceInstallOptions): "installed" | "missing" | "opted_out" {
  if (managedNpmServiceOptedOut(options.homeDir)) return "opted_out";
  const isolated = path.resolve(options.homeDir) !== resolveHansonHome({ ...process.env, HANSONHUB_HOME: undefined });
  const { definitionExists, plan } = inspectOsServiceStatus({ ...options, isolated });
  if (!definitionExists) return "missing";
  if (plan.platform === "win32" && inspectWindowsRegistration(plan, options.spawnImpl ?? spawnSync) !== "matching") return "missing";
  return "installed";
}

export function windowsServiceStopPath(homeDir: string, port: number): string {
  return path.join(homeDir, "service", `stop-${port}`);
}

/** Tell a Windows supervisor in its restart delay not to start another child. */
export function prepareWindowsServiceStop(options: ServiceInstallOptions): () => void {
  const noop = () => {};
  if ((options.platform ?? process.platform) !== "win32") return noop;
  const plan = buildServicePlan(options);
  if (!fs.existsSync(plan.definitionPath)) return noop;
  const stopPath = windowsServiceStopPath(options.homeDir, options.port);
  try {
    fs.writeFileSync(stopPath, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return noop;
    throw error;
  }
  return () => fs.rmSync(stopPath, { force: true });
}

function inspectWindowsRegistration(plan: ServicePlan, run: typeof spawnSync): "matching" | "foreign" | "unknown" {
  const result = run("schtasks.exe", ["/Query", "/TN", plan.serviceName, "/XML"], {
    windowsHide: true, timeout: 5000,
  });
  if (result.status !== 0 || !result.stdout) return "unknown";
  const raw = Buffer.from(result.stdout);
  const xml = raw.toString(raw.includes(0) ? "utf16le" : "utf8");
  const action = (input: string) => input.match(/<Actions\b[^>]*>([\s\S]*?)<\/Actions>/i)?.[1]
    ?.replace(/>\s+</g, "><").replaceAll("&quot;", '"').replaceAll("&apos;", "'").trim();
  const registeredAction = action(xml);
  if (!registeredAction) return "unknown";
  return registeredAction === action(plan.content) ? "matching" : "foreign";
}

/** The scheduler launches outside the invoking terminal's Windows job. Never install a task here. */
export function runMatchingWindowsTask(options: ServiceInstallOptions): boolean {
  if ((options.platform ?? process.platform) !== "win32") return false;
  const plan = buildServicePlan(options);
  if (!plan.launcherPath || !plan.launcherContent) return false;
  const spawnTask = options.spawnImpl ?? spawnSync;
  try {
    // Verify the actual installed script as well as the task's live action.
    const expected = encodeServiceDefinition({ platform: "win32", content: plan.launcherContent });
    if (!fs.readFileSync(plan.launcherPath).equals(expected)) return false;
    if (inspectWindowsRegistration(plan, spawnTask) !== "matching") return false;
    fs.rmSync(windowsServiceStopPath(options.homeDir, options.port), { force: true });
    const run = spawnTask("schtasks.exe", ["/Run", "/TN", plan.serviceName], {
      windowsHide: true, timeout: 5000,
    });
    return run.status === 0;
  } catch {
    return false;
  }
}

/** Start only the registered service that exactly matches the requested home/program/port. */
export function runMatchingOsService(options: ServiceInstallOptions): boolean {
  const platform = options.platform ?? process.platform;
  if (platform === "win32") return runMatchingWindowsTask(options);
  if (platform !== "linux" && platform !== "darwin") return false;
  try {
    const plan = buildServicePlan(options);
    if (!fs.readFileSync(plan.definitionPath).equals(encodeServiceDefinition(plan))) return false;
    const [cmd, ...args] = platform === "linux"
      ? ["systemctl", "--user", "start", plan.serviceName]
      : ["launchctl", "start", plan.serviceName];
    if (!cmd) return false;
    const result = (options.spawnImpl ?? spawnSync)(cmd, args, { timeout: 5000, windowsHide: true });
    return result.status === 0;
  } catch {
    return false;
  }
}
