import { spawnSync } from "node:child_process";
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
  deactivateCommand: string[];
}

export interface ServiceInstallOptions {
  homeDir: string;
  port: number;
  execPath?: string;
  scriptPath?: string | null;
  platform?: NodeJS.Platform;
  userHome?: string;
  windowsUserId?: string;
  dryRun?: boolean;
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
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

function escapeVbsString(value: string): string {
  return value.replaceAll("\r", "").replaceAll("\n", "").replaceAll('"', '""');
}

function quoteWinArg(value: string): string {
  if (!/[\s"&|<>^]/.test(value)) {
    return value;
  }
  return `"${value.replaceAll('"', '\\"')}"`;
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
  if (isBun && scriptPath) {
    return { program: execPath, args: [scriptPath, ...baseArgs] };
  }
  return { program: execPath, args: baseArgs };
}

/** Generate a deterministic OS service definition without touching the filesystem. */
export function buildServicePlan(options: ServiceInstallOptions): ServicePlan {
  const platform = options.platform ?? process.platform;
  const userHome = options.userHome ?? os.homedir();
  const { program, args } = resolveServiceProgram(options);
  const logDir = path.join(options.homeDir, "logs");

  if (platform === "darwin") {
    const serviceName = "com.hansonhub.daemon";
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
      `    <key>HANSONHUB_HOME</key>`,
      `    <string>${escapeXml(options.homeDir)}</string>`,
      `    <key>HANSONHUB_PORT</key>`,
      `    <string>${options.port}</string>`,
      `    <key>HANSONHUB_SERVICE</key>`,
      `    <string>1</string>`,
      `  </dict>`,
      `  <key>RunAtLoad</key>`,
      `  <true/>`,
      `  <key>KeepAlive</key>`,
      `  <dict>`,
      `    <key>SuccessfulExit</key>`,
      `    <false/>`,
      `  </dict>`,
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
    const serviceName = "HansOnHubDaemon";
    const serviceDir = path.join(options.homeDir, "service");
    const definitionPath = path.join(serviceDir, `${serviceName}.xml`);
    const launcherPath = path.join(serviceDir, `${serviceName}.vbs`);
    const childCommandLine = [program, ...args].map(quoteWinArg).join(" ");
    const launcherContent = [
      `' HansOnHub silent background launcher (zero console window flash).`,
      `Option Explicit`,
      `Dim sh, env, cmd, code`,
      `Set sh = CreateObject("WScript.Shell")`,
      `Set env = sh.Environment("PROCESS")`,
      `env("HANSONHUB_HOME") = "${escapeVbsString(options.homeDir)}"`,
      `env("HANSONHUB_PORT") = "${escapeVbsString(String(options.port))}"`,
      `env("HANSONHUB_SERVICE") = "1"`,
      `cmd = "${escapeVbsString(childCommandLine)}"`,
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
      `  <Settings>`,
      `    <Hidden>true</Hidden>`,
      `    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>`,
      `    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>`,
      `    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>`,
      `    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>`,
      `    <RestartOnFailure><Interval>PT1M</Interval><Count>3</Count></RestartOnFailure>`,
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
      deactivateCommand: ["schtasks", "/Delete", "/TN", serviceName, "/F"],
    };
  }

  // Linux (systemd --user)
  const serviceName = "hansonhub.service";
  const definitionPath = path.join(userHome, ".config", "systemd", "user", serviceName);
  const execStart = [program, ...args]
    .map((item) => (item.includes(" ") ? `"${item}"` : item))
    .join(" ");
  const content = [
    `[Unit]`,
    `Description=HansOnHub Local Browser MCP Daemon`,
    `After=network-online.target`,
    ``,
    `[Service]`,
    `Type=simple`,
    `ExecStart=${execStart}`,
    `Environment="HANSONHUB_HOME=${escapeSystemdQuotedValue(options.homeDir)}"`,
    `Environment=HANSONHUB_PORT=${options.port}`,
    `Environment=HANSONHUB_SERVICE=1`,
    `Restart=on-failure`,
    `RestartSec=1`,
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
    activateCommand: ["systemctl", "--user", "enable", "--now", serviceName],
    deactivateCommand: ["systemctl", "--user", "disable", "--now", serviceName],
  };
}

export function installOsService(options: ServiceInstallOptions): {
  plan: ServicePlan;
  installed: boolean;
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

  const [cmd, ...cmdArgs] = plan.activateCommand;
  if (!cmd) {
    throw new HansonError("INTERNAL_ERROR", "Missing OS service activation command");
  }
  const runSpawn = options.spawnImpl ?? spawnSync;
  const res = runSpawn(cmd, cmdArgs, { encoding: "utf8", timeout: 10_000 });
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || "activation command failed").trim();
    return {
      plan,
      installed: false,
      dryRun: false,
      message: `Wrote ${plan.definitionPath}, but service activation failed: ${detail}`,
    };
  }

  return {
    plan,
    installed: true,
    dryRun: false,
    message: `Installed and activated ${plan.serviceName} via ${plan.manager}`,
  };
}

export function uninstallOsService(options: ServiceInstallOptions): {
  plan: ServicePlan;
  removed: boolean;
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

  const [cmd, ...cmdArgs] = plan.deactivateCommand;
  if (cmd) {
    const runSpawn = options.spawnImpl ?? spawnSync;
    runSpawn(cmd, cmdArgs, { encoding: "utf8", timeout: 10_000 });
  }
  if (plan.launcherPath && fs.existsSync(plan.launcherPath)) {
    fs.rmSync(plan.launcherPath, { force: true });
  }
  if (fs.existsSync(plan.definitionPath)) {
    fs.rmSync(plan.definitionPath, { force: true });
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

/** The scheduler launches outside the invoking terminal's Windows job. Never install a task here. */
export function runMatchingWindowsTask(options: ServiceInstallOptions): boolean {
  if ((options.platform ?? process.platform) !== "win32") return false;
  const plan = buildServicePlan(options);
  if (!plan.launcherPath || !plan.launcherContent) return false;
  const spawnTask = options.spawnImpl ?? spawnSync;
  try {
    // The registered action points at a VBS launcher. Verify the actual executable, arguments,
    // home and port in that file as well as the live action (a stale XML file proves nothing).
    const expected = encodeServiceDefinition({ platform: "win32", content: plan.launcherContent });
    if (!fs.readFileSync(plan.launcherPath).equals(expected)) return false;
    const result = spawnTask("schtasks.exe", ["/Query", "/TN", plan.serviceName, "/XML"], {
      windowsHide: true, timeout: 5000,
    });
    if (result.status !== 0 || !result.stdout) return false;
    const xml = result.stdout.toString(result.stdout.includes(0) ? "utf16le" : "utf8");
    const action = (input: string) => input.match(/<Actions\b[^>]*>([\s\S]*?)<\/Actions>/i)?.[1]
      ?.replace(/>\s+</g, "><").replaceAll("&quot;", '"').replaceAll("&apos;", "'").trim();
    if (!action(xml) || action(xml) !== action(plan.content)) return false;
    const run = spawnTask("schtasks.exe", ["/Run", "/TN", plan.serviceName], {
      windowsHide: true, timeout: 5000,
    });
    return run.status === 0;
  } catch {
    return false;
  }
}
