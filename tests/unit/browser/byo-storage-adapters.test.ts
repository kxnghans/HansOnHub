import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  assertSafeOutboundOrigin,
  deliver,
  getStorageAdapter,
  hasConfiguredDestination,
  listSupportedStorageProviders,
  registerStorageAdapter,
  resolveDestination,
  StorageAdapterRegistry,
  validateDestinationConfig,
  type DeliveryResult,
  type DestinationConfig,
  type ExecFileImpl,
  type FetchImpl,
  type StorageAdapter,
} from "../../../src/browser/delivery";
import { getStagingRootDir, HansonError, type DownloadReceipt } from "../../../src/contracts";

const tempDirs: string[] = [];

function createFixture(content = "hello byo storage"): {
  home: string;
  folder: string;
  receipt: DownloadReceipt;
} {
  const home = mkdtempSync(path.join(tmpdir(), "hh-byo-storage-"));
  tempDirs.push(home);
  const staging = getStagingRootDir(home);
  mkdirSync(staging, { recursive: true });
  const folder = path.join(home, "out");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(staging, "report.txt"), content, "utf8");
  const receipt: DownloadReceipt = {
    filename: "report.txt",
    bytes: Buffer.byteLength(content, "utf8"),
    sha256: createHash("sha256").update(content).digest("hex"),
    stagingRelativePath: "report.txt",
  };
  return { home, folder, receipt };
}

function writeDestinations(home: string, map: Record<string, unknown>): void {
  writeFileSync(path.join(home, "destinations.json"), JSON.stringify(map), "utf8");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Storage adapter registry & backward compatibility", () => {
  test("lists all built-in providers across all four adapter families", () => {
    const providers = listSupportedStorageProviders();
    const names = new Set(providers.map((p) => p.provider));
    for (const expected of [
      "drive",
      "icloud",
      "dropbox",
      "local",
      "s3",
      "r2",
      "minio",
      "gcs_s3",
      "webdav",
      "custom_cli",
    ]) {
      expect(names.has(expected)).toBe(true);
    }

    expect(getStorageAdapter("drive")?.family).toBe("local_synced");
    expect(getStorageAdapter("r2")?.family).toBe("s3_compatible");
    expect(getStorageAdapter("webdav")?.family).toBe("webdav");
    expect(getStorageAdapter("custom_cli")?.family).toBe("custom_cli");
    expect(getStorageAdapter("nonexistent")).toBeUndefined();
  });

  test("preserves hasConfiguredDestination and resolveDestination for legacy drive/icloud/s3 configs", () => {
    const { home, folder } = createFixture();
    writeDestinations(home, {
      myDrive: {
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "drive",
        folder,
      },
      myIcloud: {
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "icloud",
        folder,
      },
      myS3: {
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "s3",
        folder: "my-bucket/exports/2027",
      },
    });

    expect(hasConfiguredDestination(home, "work", "agent-a", "https://app.example.com")).toBe(true);
    expect(hasConfiguredDestination(home, "work", "agent-a", "https://other.example.com")).toBe(false);
    expect(hasConfiguredDestination(home, "other", "agent-a")).toBe(false);

    const resolvedDrive = resolveDestination(home, "myDrive", "work", "agent-a", "https://app.example.com");
    expect(resolvedDrive.provider).toBe("drive");
    expect(resolvedDrive.folder).toBe(folder);

    const resolvedIcloud = resolveDestination(home, "myIcloud", "work", "agent-a", "https://app.example.com");
    expect(resolvedIcloud.provider).toBe("icloud");

    const resolvedS3 = resolveDestination(home, "myS3", "work", "agent-a", "https://app.example.com");
    expect(resolvedS3.provider).toBe("s3");
    expect(resolvedS3.folder).toBe("my-bucket/exports/2027");

    expect(() =>
      resolveDestination(home, "myDrive", "work", "wrong-client", "https://app.example.com"),
    ).toThrow(HansonError);
  });

  test("rejects raw secret fields in destinations.json and validateDestinationConfig", () => {
    const { home } = createFixture();
    for (const secretKey of ["password", "token", "secret", "apiKey", "accessKeyId", "authorization"]) {
      expect(() =>
        validateDestinationConfig({
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider: "webdav",
          endpoint: "https://dav.example.com/files",
          [secretKey]: "super-secret-value",
        }),
      ).toThrow(HansonError);
    }

    writeDestinations(home, {
      bad: {
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "webdav",
        endpoint: "https://dav.example.com/files",
        password: "embedded-password",
      },
    });
    expect(hasConfiguredDestination(home, "work", "agent-a", "https://app.example.com")).toBe(false);
    expect(() =>
      resolveDestination(home, "bad", "work", "agent-a", "https://app.example.com"),
    ).toThrow(HansonError);
  });

  test("supports registering custom adapters and rejects accidental duplicates", async () => {
    const registry = new StorageAdapterRegistry();
    const custom: StorageAdapter = {
      family: "custom_cli",
      providers: ["acme_vault"],
      verification: "remote",
      description: "Test custom adapter",
      validate: (t) => t,
      deliver: async (ctx): Promise<DeliveryResult> => ({
        provider: ctx.target.provider,
        name: ctx.deliveryName,
        verified: "remote",
      }),
    };

    registry.register(custom);
    expect(registry.get("acme_vault")).toBe(custom);
    expect(() => registry.register(custom)).toThrow(HansonError);
    registry.register(custom, { replace: true });

    // Also exercise module-level registerStorageAdapter with a unique provider name.
    const uniqueProvider = "test_ext_store_v1";
    registerStorageAdapter({ ...custom, providers: [uniqueProvider] }, { replace: true });
    expect(getStorageAdapter(uniqueProvider)?.family).toBe("custom_cli");
    expect(listSupportedStorageProviders().some((p) => p.provider === uniqueProvider)).toBe(true);
  });
});

describe("local_synced adapter family", () => {
  test("delivers verified local handoffs for drive, icloud, dropbox, and local", async () => {
    const { home, folder, receipt } = createFixture("synced-bytes-123");
    const signal = new AbortController().signal;

    for (const provider of ["drive", "icloud", "dropbox", "local"] as const) {
      const target: DestinationConfig = {
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider,
        folder,
      };
      const res = await deliver(home, receipt, target, signal, () => true);
      expect(res.provider).toBe(provider);
      expect(res.verified).toBe("local");
      expect(readFileSync(path.join(folder, res.name), "utf8")).toBe("synced-bytes-123");
    }
  });

  test("rejects relative paths, revocation, checksum mismatch, and staging symlink escapes", async () => {
    const { home, folder, receipt } = createFixture("secret-check");
    const outsideFile = path.join(home, "outside.txt");
    writeFileSync(outsideFile, "outside-data", "utf8");
    const escapeLink = path.join(getStagingRootDir(home), "escape.txt");
    symlinkSync(outsideFile, escapeLink);

    expect(() =>
      validateDestinationConfig({
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "dropbox",
        folder: "relative/path",
      }),
    ).toThrow(HansonError);

    const target: DestinationConfig = {
      profile: "work",
      client: "agent-a",
      origin: "https://app.example.com",
      provider: "local",
      folder,
    };
    const signal = new AbortController().signal;

    await expect(deliver(home, receipt, target, signal, () => false)).rejects.toMatchObject({
      code: "FEATURE_DISABLED",
    });

    await expect(
      deliver(
        home,
        { ...receipt, stagingRelativePath: "escape.txt" },
        target,
        signal,
        () => true,
      ),
    ).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });

    await expect(
      deliver(
        home,
        { ...receipt, sha256: "0".repeat(64) },
        target,
        signal,
        () => true,
      ),
    ).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });
  });
});

describe("s3_compatible adapter family & SSRF enforcement", () => {
  test("assertSafeOutboundOrigin enforces HTTPS-only and blocks SSRF targets", () => {
    expect(assertSafeOutboundOrigin("https://s3.example.com").origin).toBe("https://s3.example.com");

    const blockedUrls = [
      "http://s3.example.com",
      "http://127.0.0.1:9000",
      "https://127.0.0.1:9000",
      "https://localhost:9000",
      "https://10.0.0.5",
      "https://172.16.0.10",
      "https://192.168.1.25",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]:9000",
      "https://[fc00::1]",
      "https://user:pass@s3.example.com",
      "https://s3.example.com?token=abc",
    ];
    for (const badUrl of blockedUrls) {
      expect(() => assertSafeOutboundOrigin(badUrl, { allowLoopback: false })).toThrow(HansonError);
    }

    // Even with allowLoopback=true, plain HTTP and RFC1918/metadata remain strictly blocked.
    expect(() => assertSafeOutboundOrigin("http://127.0.0.1:9000", { allowLoopback: true })).toThrow(
      HansonError,
    );
    expect(() => assertSafeOutboundOrigin("https://10.0.0.5", { allowLoopback: true })).toThrow(
      HansonError,
    );
    expect(assertSafeOutboundOrigin("https://127.0.0.1:9000", { allowLoopback: true }).origin).toBe(
      "https://127.0.0.1:9000",
    );
  });

  test("rejects SSRF endpoints and bad bucket specs for r2, minio, gcs_s3", () => {
    for (const provider of ["s3", "r2", "minio", "gcs_s3"] as const) {
      expect(() =>
        validateDestinationConfig(
          {
            profile: "work",
            client: "agent-a",
            origin: "https://app.example.com",
            provider,
            folder: "bucket/prefix",
            endpoint: "http://storage.example.com",
          },
          { allowLoopback: false },
        ),
      ).toThrow(HansonError);

      expect(() =>
        validateDestinationConfig(
          {
            profile: "work",
            client: "agent-a",
            origin: "https://app.example.com",
            provider,
            folder: "bucket/prefix",
            endpoint: "https://169.254.169.254",
          },
          { allowLoopback: false },
        ),
      ).toThrow(HansonError);

      expect(() =>
        validateDestinationConfig({
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider,
          folder: "bucket/../escape",
        }),
      ).toThrow(HansonError);
    }
  });

  test("passes --endpoint-url, --region, and verifies ChecksumSHA256 for s3/r2/minio/gcs_s3", async () => {
    const { home, receipt } = createFixture("s3-object-payload");
    const expectedBase64 = Buffer.from(receipt.sha256, "hex").toString("base64");
    const calls: Array<{ file: string; args: readonly string[] }> = [];

    const mockExec: ExecFileImpl = async (file, args) => {
      calls.push({ file, args });
      return { stdout: JSON.stringify({ ChecksumSHA256: expectedBase64 }), stderr: "" };
    };

    const res = await deliver(
      home,
      receipt,
      {
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "r2",
        folder: "my-r2-bucket/reports",
        endpoint: "https://acct.r2.cloudflarestorage.com/",
        region: "auto",
      },
      new AbortController().signal,
      () => true,
      { execFileImpl: mockExec, allowLoopback: false },
    );

    expect(res.provider).toBe("r2");
    expect(res.verified).toBe("remote");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe("aws");
    expect(calls[0]!.args).toContain("--endpoint-url");
    expect(calls[0]!.args).toContain("https://acct.r2.cloudflarestorage.com");
    expect(calls[0]!.args).toContain("--region");
    expect(calls[0]!.args).toContain("auto");
    expect(calls[0]!.args).toContain("--checksum-sha256");
    expect(calls[0]!.args).toContain(expectedBase64);

    // Mismatched checksum fails with UNKNOWN_OUTCOME.
    const badExec: ExecFileImpl = async () => ({
      stdout: JSON.stringify({ ChecksumSHA256: "wrong-checksum" }),
      stderr: "",
    });
    await expect(
      deliver(
        home,
        receipt,
        {
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider: "minio",
          folder: "bucket",
          endpoint: "https://minio.example.com",
        },
        new AbortController().signal,
        () => true,
        { execFileImpl: badExec, allowLoopback: false },
      ),
    ).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });
  });
});

describe("webdav adapter family", () => {
  test("enforces HTTPS-only, SSRF blocking, and valid env-var auth references", () => {
    expect(() =>
      validateDestinationConfig({
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "webdav",
        endpoint: "http://dav.example.com/remote.php/dav",
      }),
    ).toThrow(HansonError);

    expect(() =>
      validateDestinationConfig(
        {
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider: "webdav",
          endpoint: "https://192.168.1.50/webdav",
        },
        { allowLoopback: true },
      ),
    ).toThrow(HansonError);

    expect(() =>
      validateDestinationConfig({
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "webdav",
        endpoint: "https://dav.example.com/files",
        usernameEnvVar: "DAV_USER",
      }),
    ).toThrow(HansonError);

    expect(() =>
      validateDestinationConfig({
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "webdav",
        endpoint: "https://dav.example.com/files",
        bearerTokenEnvVar: "DAV_TOKEN",
        usernameEnvVar: "DAV_USER",
        passwordEnvVar: "DAV_PASS",
      }),
    ).toThrow(HansonError);
  });

  test("streams PUT with redirect: 'error', SHA-256 headers, and env-var credentials", async () => {
    const { home, receipt } = createFixture("webdav-stream-body");
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    let capturedBody = "";

    const mockFetch: FetchImpl = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      if (init?.body) {
        const response = new Response(init.body);
        capturedBody = await response.text();
      }
      return new Response(null, {
        status: 201,
        headers: { "x-checksum-sha256": receipt.sha256 },
      });
    };

    const res = await deliver(
      home,
      receipt,
      {
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "webdav",
        endpoint: "https://dav.example.com/remote.php/dav/files/alice",
        folder: "exports/2027",
        usernameEnvVar: "DAV_USER",
        passwordEnvVar: "DAV_PASS",
      },
      new AbortController().signal,
      () => true,
      {
        fetchImpl: mockFetch,
        env: { DAV_USER: "alice", DAV_PASS: "s3cr3t" },
        allowLoopback: false,
      },
    );

    expect(res.provider).toBe("webdav");
    expect(res.verified).toBe("remote");
    expect(capturedUrl).toStartWith("https://dav.example.com/remote.php/dav/files/alice/exports/2027/");
    expect(capturedInit?.method).toBe("PUT");
    expect(capturedInit?.redirect).toBe("error");
    expect(capturedBody).toBe("webdav-stream-body");

    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers["X-Checksum-SHA256"]).toBe(receipt.sha256);
    expect(headers.Digest).toBe(`sha-256=${Buffer.from(receipt.sha256, "hex").toString("base64")}`);
    expect(headers.Authorization).toBe(
      `Basic ${Buffer.from("alice:s3cr3t", "utf8").toString("base64")}`,
    );

    // Reject server checksum mismatch.
    const mismatchFetch: FetchImpl = async () =>
      new Response(null, {
        status: 201,
        headers: { "x-checksum-sha256": "f".repeat(64) },
      });
    await expect(
      deliver(
        home,
        receipt,
        {
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider: "webdav",
          endpoint: "https://dav.example.com/files",
          bearerTokenEnvVar: "DAV_TOKEN",
        },
        new AbortController().signal,
        () => true,
        { fetchImpl: mismatchFetch, env: { DAV_TOKEN: "tok" }, allowLoopback: false },
      ),
    ).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });

    // Reject missing env var without leaking secret names/values to caller.
    await expect(
      deliver(
        home,
        receipt,
        {
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider: "webdav",
          endpoint: "https://dav.example.com/files",
          bearerTokenEnvVar: "DAV_TOKEN",
        },
        new AbortController().signal,
        () => true,
        { fetchImpl: mockFetch, env: {}, allowLoopback: false },
      ),
    ).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });
  });
});

describe("custom_cli adapter family", () => {
  test("rejects relative paths, shells, unknown template tokens, and non-allowlisted executables", () => {
    expect(() =>
      validateDestinationConfig({
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "custom_cli",
        executable: "relative-uploader",
      }),
    ).toThrow(HansonError);

    for (const shell of ["/bin/sh", "/bin/bash", "/usr/bin/zsh", "C:\\Windows\\System32\\cmd.exe"]) {
      expect(() =>
        validateDestinationConfig({
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider: "custom_cli",
          executable: shell,
        }),
      ).toThrow(HansonError);
    }

    expect(() =>
      validateDestinationConfig({
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "custom_cli",
        executable: "/opt/bin/upload-tool",
        args: ["--file", "$file", "--secret", "$AWS_SECRET"],
      }),
    ).toThrow(HansonError);

    expect(() =>
      validateDestinationConfig(
        {
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider: "custom_cli",
          executable: "/opt/bin/unlisted-tool",
        },
        { allowedExecutables: ["/opt/bin/upload-tool"] },
      ),
    ).toThrow(HansonError);
  });

  test("substitutes safe template args, strips unrelated env secrets, and verifies JSON SHA-256 receipt", async () => {
    const { home, receipt } = createFixture("cli-upload-bytes");
    let capturedFile = "";
    let capturedArgs: readonly string[] = [];
    let capturedEnv: NodeJS.ProcessEnv | undefined;

    const mockExec: ExecFileImpl = async (file, args, options) => {
      capturedFile = file;
      capturedArgs = args;
      capturedEnv = options.env;
      return {
        stdout: JSON.stringify({ ok: true, sha256: receipt.sha256 }),
        stderr: "",
      };
    };

    const res = await deliver(
      home,
      receipt,
      {
        profile: "work",
        client: "agent-a",
        origin: "https://app.example.com",
        provider: "custom_cli",
        executable: "/opt/bin/upload-tool",
        args: ["--path=$file", "--name", "$filename", "--digest", "$sha256", "--size", "$bytes"],
      },
      new AbortController().signal,
      () => true,
      {
        execFileImpl: mockExec,
        allowedExecutables: ["/opt/bin/upload-tool"],
        env: { PATH: "/usr/bin:/bin", TOP_SECRET_KEY: "do-not-leak" },
      },
    );

    expect(res.provider).toBe("custom_cli");
    expect(res.verified).toBe("remote");
    expect(capturedFile).toBe(path.normalize("/opt/bin/upload-tool"));
    expect(capturedArgs[0]).toContain("report.txt");
    expect(capturedArgs[2]).toBe(res.name);
    expect(capturedArgs[4]).toBe(receipt.sha256);
    expect(capturedArgs[6]).toBe(String(receipt.bytes));
    expect(capturedEnv?.PATH).toBe("/usr/bin:/bin");
    expect(capturedEnv?.TOP_SECRET_KEY).toBeUndefined();

    // Reject SHA-256 mismatch in JSON receipt.
    const mismatchExec: ExecFileImpl = async () => ({
      stdout: JSON.stringify({ ok: true, sha256: "a".repeat(64) }),
      stderr: "",
    });
    await expect(
      deliver(
        home,
        receipt,
        {
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider: "custom_cli",
          executable: "/opt/bin/upload-tool",
        },
        new AbortController().signal,
        () => true,
        { execFileImpl: mismatchExec, allowedExecutables: ["/opt/bin/upload-tool"] },
      ),
    ).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });

    // Reject ok: false JSON receipt.
    const notOkExec: ExecFileImpl = async () => ({
      stdout: JSON.stringify({ ok: false, sha256: receipt.sha256 }),
      stderr: "",
    });
    await expect(
      deliver(
        home,
        receipt,
        {
          profile: "work",
          client: "agent-a",
          origin: "https://app.example.com",
          provider: "custom_cli",
          executable: "/opt/bin/upload-tool",
        },
        new AbortController().signal,
        () => true,
        { execFileImpl: notOkExec, allowedExecutables: ["/opt/bin/upload-tool"] },
      ),
    ).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });
  });
});
