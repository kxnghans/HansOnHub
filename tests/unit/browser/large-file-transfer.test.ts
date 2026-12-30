import { afterEach, describe, expect, it } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  cancelDownloads,
  downloadStatus,
  startDownloadJob,
} from "../../../src/browser/download-jobs";
import {
  hasAnyEffectiveFileAccess,
  resolveEffectiveFilePolicy,
} from "../../../src/browser/file-policy";
import {
  assertSufficientDiskSpace,
  DEFAULT_MAX_STAGING_FILE_BYTES,
  listProfileStagedFiles,
  MAX_STAGED_CHUNK_BYTES,
  pruneExpiredStagedFiles,
  readProfileStagedFileChunk,
  readProfileStagedFileChunkAsync,
  resolveStagedUploadFile,
  saveCapturedDownload,
  sweepAllExpiredStagingProfiles,
  type CapturedDownload,
} from "../../../src/browser/staging";
import { executeInteraction } from "../../../src/browser/page/interaction";
import { ContextPolicyCoordinator, PagePolicyInterceptor } from "../../../src/browser/interceptor";
import type { OwnedClientTab } from "../../../src/browser/tab-manager";
import { sanitizeControlsForDaemon } from "../../../portal/src/utils/controls-compat";
import { buildCloudApprovalSummary, buildSanitizedApprovals } from "../../../src/cloud/sanitizer";
import { fileTransferSteps } from "../../../src/server/mcp-recovery-guidance";
import {
  getProfileStagingDir,
  HansonError,
  resolveControls,
  type Controls,
  type IBrowserRuntime,
} from "../../../src/contracts";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import { createMcpServerForClient } from "../../../src/server/mcp-tools";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Create a deterministic streaming mock download that yields `totalBytes` in 1 MiB chunks without allocating the full file. */
function makeStreamingDownload(
  filename: string,
  totalBytes: number,
  options?: { chunkSize?: number; delayPerChunkMs?: number; declareLength?: boolean },
): { download: CapturedDownload; expectedSha256: () => string } {
  const chunkSize = options?.chunkSize ?? 1024 * 1024;
  const pattern = Buffer.alloc(chunkSize);
  for (let i = 0; i < chunkSize; i += 4) {
    pattern.writeUInt32BE((i * 2654435761) >>> 0, i);
  }
  const refHash = crypto.createHash("sha256");

  const download: CapturedDownload = {
    suggestedFilename: () => filename,
    ...(options?.declareLength !== false ? { expectedBytes: totalBytes } : {}),
    createReadStream: async () =>
      Readable.from(
        (async function* () {
          let remaining = totalBytes;
          while (remaining > 0) {
            const slice = remaining >= chunkSize ? pattern : pattern.subarray(0, remaining);
            refHash.update(slice);
            remaining -= slice.byteLength;
            if (options?.delayPerChunkMs) {
              await Bun.sleep(options.delayPerChunkMs);
            }
            yield slice;
          }
        })(),
      ),
    cancel: async () => {},
    delete: async () => {},
  };

  return {
    download,
    expectedSha256: () => refHash.digest("hex"),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Native large-file staging release gate (22 MiB, 53 MiB, 637 MiB, 1 GiB)", () => {
  it(
    "streams 22 MiB, 53 MiB, 637 MiB, and 1 GiB with exact SHA-256 byte integrity and enforces caps + disk reserve",
    async () => {
      const homeDir = makeTempDir("hh-large-gate-");
      const sizes: Array<{ label: string; bytes: number }> = [
        { label: "22mb.mp4", bytes: 22 * 1024 * 1024 },
        { label: "53mb.mp4", bytes: 53 * 1024 * 1024 },
        { label: "637mb-piano.mp4", bytes: 637 * 1024 * 1024 },
        { label: "1gib-exact.mp4", bytes: 1024 * 1024 * 1024 }, // Exact 1 GiB
      ];
      expect(DEFAULT_MAX_STAGING_FILE_BYTES).toBe(5 * 1024 * 1024 * 1024);

      for (const item of sizes) {
        const { download, expectedSha256 } = makeStreamingDownload(item.label, item.bytes, {
          chunkSize: 4 * 1024 * 1024,
        });
        let progressCalls = 0;
        let lastTransferred = 0;
        const receipt = await saveCapturedDownload({
          homeDir,
          profileId: "work",
          clientId: "cli_test",
          origin: "https://photos.example.com",
          download,
          diskReserveBytes: 64 * 1024 * 1024,
          onProgress: (snap) => {
            progressCalls += 1;
            expect(snap.bytesTransferred).toBeGreaterThanOrEqual(lastTransferred);
            lastTransferred = snap.bytesTransferred;
            expect(snap.totalBytes).toBe(item.bytes);
          },
        });

        expect(receipt.bytes).toBe(item.bytes);
        expect(receipt.sha256).toBe(expectedSha256());
        expect(progressCalls).toBeGreaterThan(0);

        const resolved = resolveStagedUploadFile(homeDir, receipt.stagingRelativePath);
        expect(resolved.bytes).toBe(item.bytes);

        // Immediately remove each large temp artifact so CI disks stay lean across all 4 sizes.
        fs.rmSync(resolved.absolutePath, { force: true });
      }

      // 5 GiB + 1 byte exceeds the default 5 GiB auto-allow threshold via header-time check.
      const overCap = makeStreamingDownload("too-big.mp4", DEFAULT_MAX_STAGING_FILE_BYTES + 1);
      await expect(
        saveCapturedDownload({
          homeDir,
          profileId: "work",
          download: overCap.download,
          diskReserveBytes: 0,
        }),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        details: { reasonCode: "DOWNLOAD_TOO_LARGE" },
      });

      // Operator-configured smaller cap (e.g. 10 MiB) is enforced strictly.
      const overOperatorCap = makeStreamingDownload("over-op-cap.mp4", 12 * 1024 * 1024);
      await expect(
        saveCapturedDownload({
          homeDir,
          profileId: "work",
          download: overOperatorCap.download,
          maxBytes: 10 * 1024 * 1024,
          diskReserveBytes: 0,
        }),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        details: { reasonCode: "DOWNLOAD_TOO_LARGE" },
      });

      // Disk-space reserve guard rejects transfers when reserve cannot be satisfied.
      expect(() =>
        assertSufficientDiskSpace(homeDir, 1024, Number.MAX_SAFE_INTEGER / 2),
      ).toThrow(HansonError);
    },
    30_000,
  );

  it("prunes ONLY expired managed captures by persisted expiry, preserves manual operator files and symlinks, and keeps listProfileStagedFiles read-only", async () => {
    const homeDir = makeTempDir("hh-prune-");
    const profileDir = getProfileStagingDir("work", homeDir);
    fs.mkdirSync(profileDir, { recursive: true });

    // Create two managed captures with distinct persisted retentions (clientA short, clientB long).
    const capShort = makeStreamingDownload("short.mp4", 64);
    const shortReceipt = await saveCapturedDownload({
      homeDir,
      profileId: "work",
      clientId: "cli_short",
      origin: "https://photos.example.com",
      download: capShort.download,
      diskReserveBytes: 0,
      retentionMs: 60_000, // expires in 1 min
    });
    const capLong = makeStreamingDownload("long.mp4", 64);
    const longReceipt = await saveCapturedDownload({
      homeDir,
      profileId: "work",
      clientId: "cli_long",
      origin: "https://photos.example.com",
      download: capLong.download,
      diskReserveBytes: 0,
      retentionMs: 7 * 24 * 60 * 60 * 1000, // expires in 7 days
    });

    // Manually staged operator files (including prototype-key name `constructor`), unmanaged entry,
    // legacy entry without persisted expiresAt, real symlink, UUID-formatted stale .part,
    // explicitly unmanaged UUID .part, non-UUID .part, and fresh UUID .part.
    const manualFile = path.join(profileDir, "operator-manual.pdf");
    const ctorFile = path.join(profileDir, "constructor");
    const unmanagedFile = path.join(profileDir, "explicit-unmanaged.txt");
    const legacyFile = path.join(profileDir, "legacy-no-expiry.txt");
    const externalTarget = path.join(homeDir, "outside-keep.txt");
    const symlinkInStaging = path.join(profileDir, "linked-keep.txt");
    const stalePart = path.join(profileDir, ".capture-11111111-1111-4111-8111-111111111111.part");
    const unmanagedUuidPart = path.join(profileDir, ".capture-33333333-3333-4333-8333-333333333333.part");
    const customUserPart = path.join(profileDir, ".capture-user-notes.part");
    const activePart = path.join(profileDir, ".capture-22222222-2222-4222-8222-222222222222.part");
    fs.writeFileSync(manualFile, "operator-owned");
    fs.writeFileSync(ctorFile, "proto-key-operator-file");
    fs.writeFileSync(unmanagedFile, "unmanaged");
    fs.writeFileSync(legacyFile, "legacy");
    fs.writeFileSync(externalTarget, "external-target");
    fs.symlinkSync(externalTarget, symlinkInStaging);
    fs.writeFileSync(stalePart, "partial-stale");
    fs.writeFileSync(unmanagedUuidPart, "explicit-unmanaged-part");
    fs.writeFileSync(customUserPart, "non-uuid-user-part");
    fs.writeFileSync(activePart, "partial-active");

    // Inject unmanaged + legacy entries into manifest without expiresAt / managed:true.
    const manifestPath = path.join(profileDir, ".hansonhub-provenance.json");
    const manifestObj = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    manifestObj["explicit-unmanaged.txt"] = { managed: false, expiresAt: new Date(0).toISOString() };
    manifestObj[".capture-33333333-3333-4333-8333-333333333333.part"] = { managed: false };
    manifestObj["legacy-no-expiry.txt"] = { clientId: "cli_old", origin: "https://photos.example.com" };
    fs.writeFileSync(manifestPath, JSON.stringify(manifestObj, null, 2));

    const now = Date.now();
    const twoDaysAgo = new Date(now - 48 * 60 * 60 * 1000);
    const oneHourAgo = new Date(now - 60 * 60 * 1000);
    fs.utimesSync(manualFile, twoDaysAgo, twoDaysAgo);
    fs.utimesSync(ctorFile, twoDaysAgo, twoDaysAgo);
    fs.utimesSync(legacyFile, twoDaysAgo, twoDaysAgo);
    fs.utimesSync(stalePart, oneHourAgo, oneHourAgo);
    fs.utimesSync(unmanagedUuidPart, oneHourAgo, oneHourAgo);
    fs.utimesSync(customUserPart, oneHourAgo, oneHourAgo);

    const shortPath = path.join(homeDir, "staging", shortReceipt.stagingRelativePath);
    const longPath = path.join(homeDir, "staging", longReceipt.stagingRelativePath);

    // Read-only listing NEVER deletes files even past expiry.
    const listed = listProfileStagedFiles(homeDir, "work", "cli_short", () => true);
    expect(listed.length).toBe(1);
    expect(fs.existsSync(shortPath)).toBe(true);

    // Run pruning 2 minutes in the future: ONLY clientA's 1-minute managed capture + orphan UUID .part expire!
    const report = pruneExpiredStagedFiles(homeDir, "work", {
      nowMs: now + 120_000,
    });
    expect(report.removedFiles).toBe(2);
    expect(fs.existsSync(shortPath)).toBe(false);
    expect(fs.existsSync(stalePart)).toBe(false);
    // ClientB's 7-day capture, manual operator files (`constructor`), unmanaged/legacy entries,
    // explicitly unmanaged UUID .part, non-UUID .part, symlink + target, and fresh .part stay intact!
    expect(fs.existsSync(longPath)).toBe(true);
    expect(fs.existsSync(manualFile)).toBe(true);
    expect(fs.existsSync(ctorFile)).toBe(true);
    expect(fs.existsSync(unmanagedFile)).toBe(true);
    expect(fs.existsSync(legacyFile)).toBe(true);
    expect(fs.existsSync(unmanagedUuidPart)).toBe(true);
    expect(fs.existsSync(customUserPart)).toBe(true);
    expect(fs.lstatSync(symlinkInStaging).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(externalTarget)).toBe(true);
    expect(fs.existsSync(activePart)).toBe(true);

    // Corrupt manifest fails closed even for stale UUID .part files.
    const corruptPart = path.join(profileDir, ".capture-44444444-4444-4444-8444-444444444444.part");
    fs.writeFileSync(corruptPart, "maybe-unmanaged");
    fs.utimesSync(corruptPart, oneHourAgo, oneHourAgo);
    fs.writeFileSync(manifestPath, "{corrupt");
    expect(pruneExpiredStagedFiles(homeDir, "work", { nowMs: now + 120_000 }).removedFiles).toBe(0);
    expect(fs.existsSync(corruptPart)).toBe(true);
  });

  it("enforces delivery phase separation, atomic abort on late resolution, and preserves DELIVERY_UNCONFIRMED with retry=false", async () => {
    const homeDir = makeTempDir("hh-watchdog-");
    const scope = { homeDir, clientId: "cli_1", profileId: "work" };
    const owner = { ...scope, origin: "https://photos.example.com" };

    // 1. Slow destination delivery outlives capture stallTimeoutMs when phase switches to "delivery".
    const slowDeliveryId = startDownloadJob(
      owner,
      async (signal, reportProgress, setPhase) => {
        reportProgress?.({ bytesTransferred: 1024, totalBytes: 1024 });
        setPhase?.("delivery");
        await Bun.sleep(320); // Longer than 180ms capture stallTimeoutMs!
        signal.throwIfAborted();
        return {
          filename: "clip.mp4",
          bytes: 1024,
          sha256: "b".repeat(64),
          stagingRelativePath: "work/clip.mp4",
          delivery: { provider: "s3", name: "uuid-clip.mp4", verified: "remote" },
        };
      },
      { stallTimeoutMs: 180, maxDurationMs: 5_000 },
    );
    await Bun.sleep(400);
    expect(downloadStatus(slowDeliveryId, scope, () => true)).toMatchObject({
      status: "completed",
      downloadReceipt: { delivery: { provider: "s3", verified: "remote" } },
    });

    // 2. Delivery failure preserves DELIVERY_UNCONFIRMED + retry: false (never overwritten as DOWNLOAD_STALLED).
    const unconfirmedId = startDownloadJob(
      owner,
      async (_signal, _reportProgress, setPhase) => {
        setPhase?.("delivery");
        throw new HansonError("UNKNOWN_OUTCOME", "Check the destination before retrying.", {
          reasonCode: "DELIVERY_UNCONFIRMED",
        });
      },
      { stallTimeoutMs: 180, maxDurationMs: 5_000 },
    );
    await Bun.sleep(50);
    expect(downloadStatus(unconfirmedId, scope, () => true)).toMatchObject({
      status: "failed",
      reasonCode: "DELIVERY_UNCONFIRMED",
      retry: false,
    });

    // 3. Uncooperative transfer that resolves AFTER stall abort still transitions atomically to failed.
    const lateResolveId = startDownloadJob(
      owner,
      async () => {
        await Bun.sleep(320);
        return {
          filename: "late.mp4",
          bytes: 10,
          sha256: "c".repeat(64),
          stagingRelativePath: "work/late.mp4",
        };
      },
      { stallTimeoutMs: 120, maxDurationMs: 5_000 },
    );
    await Bun.sleep(170);
    expect(downloadStatus(lateResolveId, scope, () => true)).toMatchObject({
      status: "failed",
      reasonCode: "DOWNLOAD_STALLED",
    });
    await Bun.sleep(200);
    expect(downloadStatus(lateResolveId, scope, () => true)).toMatchObject({
      status: "failed",
      reasonCode: "DOWNLOAD_STALLED",
    });

    // 4. Policy revocation during capture aborts as FEATURE_DISABLED; revocation during delivery preserves DELIVERY_UNCONFIRMED + retry=false.
    const revokedId = startDownloadJob(
      owner,
      async (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("revoked")), { once: true });
        }),
      { stallTimeoutMs: 5_000, maxDurationMs: 10_000 },
    );
    cancelDownloads((o) => o.profileId === "work");
    expect(downloadStatus(revokedId, scope, () => true)).toMatchObject({
      status: "failed",
      reasonCode: "FEATURE_DISABLED",
    });

    const revokedDeliveryId = startDownloadJob(
      owner,
      async (signal, _reportProgress, setPhase) => {
        setPhase?.("delivery");
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("revoked during delivery")), { once: true });
        });
      },
      { stallTimeoutMs: 5_000, maxDurationMs: 10_000 },
    );
    await Bun.sleep(20);
    cancelDownloads((o) => o.profileId === "work");
    expect(downloadStatus(revokedDeliveryId, scope, () => true)).toMatchObject({
      status: "failed",
      reasonCode: "DELIVERY_UNCONFIRMED",
      retry: false,
    });

    // 5. Delivery-aware recovery guidance does not recommend redundant browser upload after verified delivery.
    const remoteSteps = fileTransferSteps({
      stage: "capture_completed",
      destinationsConfigured: true,
      supportsTakeover: true,
      delivery: { provider: "s3", verified: "remote" },
    });
    expect(remoteSteps.join(" ")).not.toContain("upload_file");
    const localSteps = fileTransferSteps({
      stage: "capture_completed",
      destinationsConfigured: true,
      supportsTakeover: true,
      delivery: { provider: "drive", verified: "local" },
    });
    expect(localSteps.join(" ")).toContain("local handoff");
    expect(localSteps.join(" ")).not.toContain("upload_file");
  });

  it("enforces upload provenance/ownership, blocks internal metadata files, honors site-level Files enablement & revocation, and sanitizes controls for <= beta.17 daemons", async () => {
    const homeDir = makeTempDir("hh-auth-compat-");
    const cap = makeStreamingDownload("secret.pdf", 128);
    const receipt = await saveCapturedDownload({
      homeDir,
      profileId: "work",
      clientId: "cli_owner",
      origin: "https://photos.example.com",
      download: cap.download,
      diskReserveBytes: 0,
    });

    // Owner with authorized source origin succeeds.
    expect(
      resolveStagedUploadFile(homeDir, receipt.stagingRelativePath, DEFAULT_MAX_STAGING_FILE_BYTES, {
        profileId: "work",
        clientId: "cli_owner",
        canUseSourceOrigin: (o) => o === "https://photos.example.com",
      }).bytes,
    ).toBe(128);

    // Cross-profile, cross-client, revoked source origin, provenance manifest, and .part files are all rejected.
    expect(() =>
      resolveStagedUploadFile(homeDir, receipt.stagingRelativePath, DEFAULT_MAX_STAGING_FILE_BYTES, {
        profileId: "other-profile",
        clientId: "cli_owner",
        canUseSourceOrigin: () => true,
      }),
    ).toThrow(HansonError);
    expect(() =>
      resolveStagedUploadFile(homeDir, receipt.stagingRelativePath, DEFAULT_MAX_STAGING_FILE_BYTES, {
        profileId: "work",
        clientId: "cli_other",
        canUseSourceOrigin: () => true,
      }),
    ).toThrow(HansonError);
    expect(() =>
      resolveStagedUploadFile(homeDir, receipt.stagingRelativePath, DEFAULT_MAX_STAGING_FILE_BYTES, {
        profileId: "work",
        clientId: "cli_owner",
        canUseSourceOrigin: () => false,
      }),
    ).toThrow(HansonError);
    expect(() =>
      resolveStagedUploadFile(homeDir, "work/.hansonhub-provenance.json"),
    ).toThrow(HansonError);

    // Site-specific larger allowance overrides smaller profile limit on chunk reads.
    const chunkAllowed = readProfileStagedFileChunk({
      homeDir,
      profileId: "work",
      stagingPath: receipt.stagingRelativePath,
      clientId: "cli_owner",
      canReadOrigin: () => true,
      maxFileBytes: 64, // Profile cap smaller than 128-byte file
      resolveMaxFileBytesForOrigin: () => 512, // Site-specific larger allowance wins
    });
    expect(chunkAllowed.totalBytes).toBe(128);

    // Malformed provenance manifest (invalid JSON, non-canonical origin with trailing slash/path, or invalid field types) fails closed!
    const corruptHome = makeTempDir("hh-corrupt-prov-");
    const corruptDir = getProfileStagingDir("work", corruptHome);
    fs.mkdirSync(corruptDir, { recursive: true });
    fs.writeFileSync(path.join(corruptDir, "file.bin"), "abc");
    for (const badManifest of [
      "{not-valid-json",
      JSON.stringify({ "file.bin": { clientId: "cli_owner", origin: "https://photos.example.com/" } }),
      JSON.stringify({ "file.bin": { clientId: "cli_owner", origin: "https://photos.example.com/album" } }),
      JSON.stringify({ "file.bin": { clientId: 123, origin: "https://photos.example.com" } }),
      JSON.stringify({ "file.bin": { clientId: "cli_owner", origin: "https://photos.example.com", managed: "yes" } }),
    ]) {
      fs.writeFileSync(path.join(corruptDir, ".hansonhub-provenance.json"), badManifest);
      expect(() =>
        resolveStagedUploadFile(corruptHome, "work/file.bin", DEFAULT_MAX_STAGING_FILE_BYTES, {
          profileId: "work",
          clientId: "cli_owner",
          canUseSourceOrigin: () => true,
        }),
      ).toThrow(HansonError);
      expect(() =>
        readProfileStagedFileChunk({
          homeDir: corruptHome,
          profileId: "work",
          stagingPath: "work/file.bin",
          clientId: "cli_owner",
          canReadOrigin: () => true,
        }),
      ).toThrow(HansonError);
      expect(listProfileStagedFiles(corruptHome, "work", "cli_owner", () => true)).toEqual([]);
    }

    // Site-only Files enablement via permissionsPreset="allow" & protected-profile narrower preset denial.
    const store = new SqliteStateStore(path.join(homeDir, "state.db"));
    try {
      store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: path.join(homeDir, "profiles", "work"),
        stagingEnabled: false,
      });
      store.createProfile({
        id: "locked",
        name: "Protected",
        userDataDir: path.join(homeDir, "profiles", "locked"),
        isProtected: true,
        stagingEnabled: true,
      });
      const { client: c1 } = store.createClient("Agent 1");
      store.upsertPolicy({
        clientId: c1.id,
        profileId: "work",
        origin: "https://photos.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      const policy = new PolicyEvaluator(store);

      const snap0 = store.controls.read();
      store.controls.save(snap0.revision, {
        ...snap0.controls,
        hub: { ...snap0.controls.hub, files: false },
        sites: { "https://photos.example.com": { permissionsPreset: "allow" } },
      });
      expect(
        resolveEffectiveFilePolicy({ store, profileId: "work", clientId: c1.id, origin: "https://photos.example.com" })
          .enabled,
      ).toBe(true);
      expect(hasAnyEffectiveFileAccess({ store, policy, profileId: "work", clientId: c1.id })).toBe(true);

      // Now revoke site-level Files while profile.files=true -> must immediately deny download poll!
      const jobId = startDownloadJob(
        { homeDir, clientId: c1.id, profileId: "work", origin: "https://photos.example.com" },
        async () => receipt,
      );
      await Bun.sleep(20);
      const snap1 = store.controls.read();
      store.controls.save(snap1.revision, {
        ...snap1.controls,
        hub: { ...snap1.controls.hub, files: true },
        sites: { "https://photos.example.com": { permissionsPreset: "ask" } },
      });
      const canUse = (origin: string) =>
        policy.evaluateNavigation(c1.id, "work", origin).allowed &&
        resolveEffectiveFilePolicy({ store, profileId: "work", clientId: c1.id, origin }).enabled;
      expect(() =>
        downloadStatus(jobId, { homeDir, clientId: c1.id, profileId: "work" }, canUse),
      ).toThrow(HansonError);

      // Protected profile still honors narrower site permissionsPreset="ask" denial (files=false),
      // and raw URLs with trailing slashes/paths canonicalize to the site rule.
      expect(
        resolveEffectiveFilePolicy({ store, profileId: "locked", clientId: c1.id, origin: "https://photos.example.com" })
          .enabled,
      ).toBe(false);
      expect(
        resolveEffectiveFilePolicy({ store, profileId: "locked", clientId: c1.id, origin: "https://photos.example.com/album/1" })
          .enabled,
      ).toBe(false);
      expect(
        resolveEffectiveFilePolicy({ store, profileId: "work", clientId: c1.id, origin: "https://photos.example.com/" })
          .enabled,
      ).toBe(false);
    } finally {
      store.close();
    }

    // Mixed-version cloud controls compatibility: <= beta.17 daemons strip new staging allowance keys across all scopes.
    const richControls: Controls = {
      hub: { files: true, maxStagingFileBytes: 512 * 1024 * 1024, stagingDiskReserveBytes: 1024 * 1024 * 1024, stagingRetentionMs: 3_600_000 },
      node: { maxStagingFileBytes: 256 * 1024 * 1024 },
      profiles: { work: { maxStagingFileBytes: 128 * 1024 * 1024, files: true } },
      sites: { "https://photos.example.com": { maxStagingFileBytes: 64 * 1024 * 1024, files: true } },
      clients: { cli_1: { stagingRetentionMs: 60_000, files: true } },
      advanced: [],
      grants: [],
    };
    for (const oldVer of [undefined, "0.1.0-beta.15", "0.1.0-beta.16", "0.1.0-beta.17"]) {
      const sanitized = sanitizeControlsForDaemon(richControls, oldVer);
      expect("maxStagingFileBytes" in sanitized.hub).toBe(false);
      expect("stagingDiskReserveBytes" in sanitized.hub).toBe(false);
      expect("stagingRetentionMs" in sanitized.hub).toBe(false);
      expect("maxStagingFileBytes" in sanitized.node).toBe(false);
      expect("maxStagingFileBytes" in (sanitized.profiles.work ?? {})).toBe(false);
      expect("maxStagingFileBytes" in (sanitized.sites?.["https://photos.example.com"] ?? {})).toBe(false);
      expect("stagingRetentionMs" in (sanitized.clients?.cli_1 ?? {})).toBe(false);
      expect(sanitized.hub.files).toBe(true);
    }
    for (const newVer of ["0.1.0-beta.18", "0.1.0", "0.2.0"]) {
      const kept = sanitizeControlsForDaemon(richControls, newVer);
      expect(kept.hub.maxStagingFileBytes).toBe(512 * 1024 * 1024);
      expect(kept.profiles.work?.maxStagingFileBytes).toBe(128 * 1024 * 1024);
    }
  });

  it("inherits maxStagingFileBytes/files across Global -> Device -> Profile -> Site/Client and keeps MCP/Relay payloads flat", async () => {
    const controls: Controls = {
      hub: { files: true, maxStagingFileBytes: 1024 * 1024 * 1024 },
      node: { maxStagingFileBytes: 768 * 1024 * 1024 },
      profiles: { work: { maxStagingFileBytes: 512 * 1024 * 1024 } },
      sites: { "https://photos.example.com": { maxStagingFileBytes: 256 * 1024 * 1024 } },
      clients: { cli_restricted: { files: false } },
      advanced: [],
      grants: [],
    };
    expect(resolveControls(controls, { profileId: "work" }).maxStagingFileBytes).toBe(512 * 1024 * 1024);
    expect(
      resolveControls(controls, { profileId: "work", origin: "https://photos.example.com" })
        .maxStagingFileBytes,
    ).toBe(256 * 1024 * 1024);
    expect(
      resolveControls(controls, { profileId: "work", clientId: "cli_restricted" }).files,
    ).toBe(false);

    const homeDir = makeTempDir("hh-mcp-files-");
    const store = new SqliteStateStore(path.join(homeDir, "state.db"));
    try {
      store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: path.join(homeDir, "profiles", "work"),
        stagingEnabled: true,
      });
      const { client: mcpClientRecord } = store.createClient("Remote Agent");
      store.upsertPolicy({
        clientId: mcpClientRecord.id,
        profileId: "work",
        origin: "https://drive.example.com",
        readAllowed: true,
        interactMode: "allow",
      });

      const fakeBrowser = {
        listActiveProfileIds: async () => ["work"],
        getProfileRuntimeStatus: async () => ({
          running: true,
          attached: true,
          runtime: {
            profileId: "work",
            pid: 123,
            cdpPort: 9222,
            wsEndpoint: "ws://127.0.0.1:9222/devtools/browser/test",
            executablePath: "/usr/bin/chrome",
            browserKind: "chrome" as const,
            headless: true,
            startedAt: new Date().toISOString(),
          },
        }),
        readPage: async () => ({
          url: "https://drive.example.com/drive/my-drive",
          origin: "https://drive.example.com",
          title: "My Drive",
          authStatus: "authenticated" as const,
          classification: "ready" as const,
          refs: [
            { ref: "@e1", role: "button", name: "File upload" },
            { ref: "@e2", role: "button", name: "Download" },
          ],
          text: "My Drive files",
          accessibilitySnapshot: null,
          truncated: false,
          untrustedContentNotice: "Untrusted content",
        }),
        interact: async () => ({
          executed: true,
          status: "executed" as const,
          url: "https://drive.example.com/drive/my-drive",
          origin: "https://drive.example.com",
          reasonCode: "ALLOWED",
          message: "Async capture started on node disk.",
          downloadId: "11111111-1111-4111-8111-111111111111",
        }),
      } as unknown as IBrowserRuntime;

      const policy = new PolicyEvaluator(store);
      const server = createMcpServerForClient({
        clientId: mcpClientRecord.id,
        store,
        policy,
        browser: fakeBrowser,
        homeDir,
      });

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      const client = new Client({ name: "test", version: "1.0.0" });
      await client.connect(clientTransport);

      try {
        // Layer 1: list_profiles exposes non-secret fileTransfer capabilities & limits.
        const listRes = await client.callTool({ name: "list_profiles", arguments: {} });
        const listText = (listRes.content as Array<{ text: string }>)[0]!.text;
        expect(listText.length).toBeLessThan(4096);
        const listJson = JSON.parse(listText) as {
          profiles: Array<{
            profileId: string;
            fileTransfer: {
              enabled: boolean;
              maxFileBytes: number;
              asyncCaptureRecommended: boolean;
              chunkReadMaxBytes: number;
              localOnly: boolean;
            };
          }>;
        };
        expect(listJson.profiles[0]?.fileTransfer).toMatchObject({
          enabled: true,
          maxFileBytes: DEFAULT_MAX_STAGING_FILE_BYTES,
          asyncCaptureRecommended: true,
          chunkReadMaxBytes: MAX_STAGED_CHUNK_BYTES,
          localOnly: true,
        });
        expect(listText).not.toContain(homeDir);

        // Layer 2: read_page emits fileHint & ranked recommended_next_steps on upload/download pages.
        const readRes = await client.callTool({
          name: "read_page",
          arguments: { profileId: "work" },
        });
        const readText = (readRes.content as Array<{ text: string }>)[0]!.text;
        expect(readText.length).toBeLessThan(4096);
        const readJson = JSON.parse(readText) as {
          fileHint?: { enabled: boolean; maxFileBytes: number; localOnly: boolean };
          recommended_next_steps?: string[];
        };
        expect(readJson.fileHint).toMatchObject({
          enabled: true,
          maxFileBytes: DEFAULT_MAX_STAGING_FILE_BYTES,
          localOnly: true,
        });
        expect(readJson.recommended_next_steps?.some((s) => s.includes("capture_download"))).toBe(true);

        // Layer 2: interact(capture_download, async=true) stays flat (<4 KiB) with next steps.
        const capRes = await client.callTool({
          name: "interact",
          arguments: {
            profileId: "work",
            type: "capture_download",
            ref: "@e2",
            async: true,
          },
        });
        const capText = (capRes.content as Array<{ text: string }>)[0]!.text;
        expect(capText.length).toBeLessThan(4096);
        const capJson = JSON.parse(capText) as {
          downloadId: string;
          recommended_next_steps?: string[];
        };
        expect(capJson.downloadId).toBe("11111111-1111-4111-8111-111111111111");
        expect(capJson.recommended_next_steps?.some((s) => s.includes("read_staged_file"))).toBe(true);
      } finally {
        await client.close();
        await server.close();
      }
    } finally {
      store.close();
    }
  });

  it("fails closed on unverified file choosers and validates actual redirected download response origins", async () => {
    const homeDir = makeTempDir("hh-interact-auth-");
    const store = new SqliteStateStore(path.join(homeDir, "state.db"));
    try {
      store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: path.join(homeDir, "profiles", "work"),
        stagingEnabled: true,
      });
      const { client } = store.createClient("Agent");
      for (const origin of [
        "https://drive.example.com",
        "https://photos.example.com",
        "https://cdn-allowed.example.com",
        "https://cdn-blocked.example.com",
      ]) {
        store.upsertPolicy({
          clientId: client.id,
          profileId: "work",
          origin,
          readAllowed: true,
          interactMode: "allow",
        });
      }
      const snap = store.controls.read();
      store.controls.save(snap.revision, {
        ...snap.controls,
        hub: { ...snap.controls.hub, files: true },
        sites: {
          "https://cdn-blocked.example.com": { files: false },
        },
      });
      const policy = new PolicyEvaluator(store);

      // Stage a valid owned file from photos.example.com for upload tests.
      const stagedCap = makeStreamingDownload("clip.mp4", 64);
      const stagedReceipt = await saveCapturedDownload({
        homeDir,
        profileId: "work",
        clientId: client.id,
        origin: "https://photos.example.com",
        download: stagedCap.download,
        diskReserveBytes: 0,
      });

      const makeMockTab = (options: {
        pageUrl: string;
        chooserFactory?: (pageObj: unknown) => Record<string, unknown>;
        downloadFactory?: () => CapturedDownload;
      }) => {
        const fakeMainFrame = { url: () => options.pageUrl };
        const fakeHandle = {
          ownerFrame: async () => fakeMainFrame,
          evaluate: async () => "",
          isVisible: async () => true,
          click: async () => {},
          dispose: async () => {},
        };
        const fakeLocator = {
          count: async () => 1,
          filter: () => fakeLocator,
          elementHandle: async () => fakeHandle,
          first: () => ({
            waitFor: async () => {},
            elementHandle: async () => fakeHandle,
          }),
        };
        const fakePage: Record<string, unknown> = {
          url: () => options.pageUrl,
          mainFrame: () => fakeMainFrame,
          isClosed: () => false,
          locator: () => fakeLocator,
          waitForEvent: async () => options.chooserFactory?.(fakePage),
        };
        const fakeInterceptor = {
          ensureAttached: async () => {},
          clearLastBlocked: () => {},
          getLastBlocked: () => null,
          getAllowedPopups: () => [],
          armDownloadCapture: () => ({
            ready: Promise.resolve(),
            promise: Promise.resolve(options.downloadFactory!()),
            disarm: () => {},
          }),
        };
        return {
          clientId: client.id,
          profileId: "work",
          page: fakePage,
          popups: [],
          lastHandledDialog: null,
          lastHttpStatus: 200,
          interceptor: fakeInterceptor,
        } as unknown as OwnedClientTab;
      };

      // 1. Chooser missing page/element or returning about:blank / cross-origin frame MUST fail closed before setFiles().
      const badChooserCases: Array<{
        label: string;
        factory: (pageObj: unknown) => Record<string, unknown>;
      }> = [
        { label: "missing page()", factory: () => ({ setFiles: async () => {} }) },
        { label: "wrong page()", factory: () => ({ page: () => ({}), setFiles: async () => {} }) },
        { label: "missing element()", factory: (p) => ({ page: () => p, setFiles: async () => {} }) },
        {
          label: "about:blank frame",
          factory: (p) => ({
            page: () => p,
            element: () => ({ ownerFrame: async () => ({ url: () => "about:blank" }) }),
            setFiles: async () => {},
          }),
        },
        {
          label: "cross-origin frame",
          factory: (p) => ({
            page: () => p,
            element: () => ({ ownerFrame: async () => ({ url: () => "https://evil.example.com/upload" }) }),
            setFiles: async () => {},
          }),
        },
      ];
      for (const bad of badChooserCases) {
        let bound = false;
        const tab = makeMockTab({
          pageUrl: "https://drive.example.com/drive/my-drive",
          chooserFactory: (p) => ({
            ...bad.factory(p),
            setFiles: async () => {
              bound = true;
            },
          }),
        });
        await expect(
          executeInteraction({
            tab,
            policy,
            store,
            homeDir,
            action: {
              type: "upload_file",
              selector: "#upload-btn",
              stagingPath: stagedReceipt.stagingRelativePath,
            },
          }),
        ).rejects.toMatchObject({ code: "ORIGIN_NOT_ALLOWED" });
        expect(bound).toBe(false);
      }

      // 2. Verified same-page, same-origin chooser binds the staged file.
      let boundPayload: unknown = null;
      const goodUploadTab = makeMockTab({
        pageUrl: "https://drive.example.com/drive/my-drive",
        chooserFactory: (p) => ({
          page: () => p,
          element: () => ({
            ownerFrame: async () => ({ url: () => "https://drive.example.com/picker" }),
          }),
          setFiles: async (payload: unknown) => {
            boundPayload = payload;
          },
        }),
      });
      const uploadRes = await executeInteraction({
        tab: goodUploadTab,
        policy,
        store,
        homeDir,
        action: {
          type: "upload_file",
          selector: "#upload-btn",
          stagingPath: stagedReceipt.stagingRelativePath,
        },
      });
      expect(uploadRes.executed).toBe(true);
      expect(typeof boundPayload).toBe("string");

      // 3. Download redirected from allowed initiating origin -> Files-denied final origin MUST fail & cancel download!
      let cancelledBlocked = false;
      const blockedRedirectTab = makeMockTab({
        pageUrl: "https://photos.example.com/item/1",
        downloadFactory: () => {
          const { download } = makeStreamingDownload("blocked.mp4", 64);
          return {
            ...download,
            isStreamingCdp: true,
            sourceUrl: "https://cdn-blocked.example.com/media/blocked.mp4",
            cancel: async () => {
              cancelledBlocked = true;
            },
            delete: async () => {},
          };
        },
      });
      await expect(
        executeInteraction({
          tab: blockedRedirectTab,
          policy,
          store,
          homeDir,
          action: { type: "capture_download", selector: "#dl-btn" },
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        details: { reasonCode: "STAGING_DISABLED", origin: "https://cdn-blocked.example.com" },
      });
      expect(cancelledBlocked).toBe(true);

      // 4. Download redirected to an allowed final origin records THAT final origin in provenance (not the initiating origin).
      const allowedRedirectTab = makeMockTab({
        pageUrl: "https://photos.example.com/item/2",
        downloadFactory: () => {
          const { download } = makeStreamingDownload("redirected.mp4", 64);
          return {
            ...download,
            isStreamingCdp: true,
            sourceUrl: "https://cdn-allowed.example.com/media/redirected.mp4",
          };
        },
      });
      const dlRes = await executeInteraction({
        tab: allowedRedirectTab,
        policy,
        store,
        homeDir,
        action: { type: "capture_download", selector: "#dl-btn" },
      });
      expect(dlRes.executed).toBe(true);
      const redirectedPath = dlRes.downloadReceipt!.stagingRelativePath;
      // Provenance must reflect cdn-allowed.example.com, NOT photos.example.com!
      expect(() =>
        resolveStagedUploadFile(homeDir, redirectedPath, DEFAULT_MAX_STAGING_FILE_BYTES, {
          profileId: "work",
          clientId: client.id,
          canUseSourceOrigin: (origin) => origin === "https://photos.example.com",
        }),
      ).toThrow(HansonError);
      expect(
        resolveStagedUploadFile(homeDir, redirectedPath, DEFAULT_MAX_STAGING_FILE_BYTES, {
          profileId: "work",
          clientId: client.id,
          canUseSourceOrigin: (origin) => origin === "https://cdn-allowed.example.com",
        }).bytes,
      ).toBe(64);
    } finally {
      store.close();
    }
  });

  it("enforces missing-manifest provenance, immediate expiry checks, opaque/popup download blocking, native download cancellation, async click cleanup, and compact 4 KiB receipts", async () => {
    const homeDir = makeTempDir("hh-round4-");

    // 1. Missing manifest MUST still block generated captures and cross-profile uploads.
    const cap = makeStreamingDownload("clip.mp4", 64);
    const receipt = await saveCapturedDownload({
      homeDir,
      profileId: "work",
      clientId: "cli_owner",
      origin: "https://photos.example.com",
      download: cap.download,
      diskReserveBytes: 0,
    });
    const workManifest = path.join(getProfileStagingDir("work", homeDir), ".hansonhub-provenance.json");
    fs.rmSync(workManifest, { force: true });
    // Deleted manifest: generated capture cannot be uploaded by another profile OR another client!
    expect(() =>
      resolveStagedUploadFile(homeDir, receipt.stagingRelativePath, DEFAULT_MAX_STAGING_FILE_BYTES, {
        profileId: "other-profile",
        clientId: "cli_other",
        canUseSourceOrigin: () => true,
      }),
    ).toThrow(HansonError);
    expect(() =>
      resolveStagedUploadFile(homeDir, receipt.stagingRelativePath, DEFAULT_MAX_STAGING_FILE_BYTES, {
        profileId: "work",
        clientId: "cli_other",
        canUseSourceOrigin: () => true,
      }),
    ).toThrow(HansonError);
    // Even an operator-named file in another profile with no manifest is rejected cross-profile!
    const otherManual = path.join(getProfileStagingDir("work", homeDir), "manual-note.txt");
    fs.writeFileSync(otherManual, "private");
    expect(() =>
      resolveStagedUploadFile(homeDir, "work/manual-note.txt", DEFAULT_MAX_STAGING_FILE_BYTES, {
        profileId: "other-profile",
        clientId: "cli_other",
        canUseSourceOrigin: () => true,
      }),
    ).toThrow(HansonError);

    // 2. Expired managed capture is immediately inaccessible on upload, list, and chunk read WITHOUT running pruning.
    const expCap = makeStreamingDownload("expired.mp4", 64);
    const expReceipt = await saveCapturedDownload({
      homeDir,
      profileId: "work",
      clientId: "cli_owner",
      origin: "https://photos.example.com",
      download: expCap.download,
      diskReserveBytes: 0,
    });
    const expManifest = JSON.parse(fs.readFileSync(workManifest, "utf8")) as Record<string, Record<string, unknown>>;
    const expName = path.basename(expReceipt.stagingRelativePath);
    expManifest[expName]!.expiresAt = new Date(Date.now() - 10_000).toISOString();
    fs.writeFileSync(workManifest, JSON.stringify(expManifest, null, 2));

    expect(() =>
      resolveStagedUploadFile(homeDir, expReceipt.stagingRelativePath, DEFAULT_MAX_STAGING_FILE_BYTES, {
        profileId: "work",
        clientId: "cli_owner",
        canUseSourceOrigin: () => true,
      }),
    ).toThrow(HansonError);
    expect(listProfileStagedFiles(homeDir, "work", "cli_owner", () => true)).toEqual([]);
    expect(() =>
      readProfileStagedFileChunk({
        homeDir,
        profileId: "work",
        stagingPath: expReceipt.stagingRelativePath,
        clientId: "cli_owner",
        canReadOrigin: () => true,
      }),
    ).toThrow(HansonError);

    // 3. Native fallback download without telemetry fails closed; with telemetry cancels immediately via subscribeProgress before createReadStream resolves.
    let noTelCancelled = false;
    const noTelemetryNative: CapturedDownload = {
      suggestedFilename: () => "no-telemetry.bin",
      isStreamingCdp: false,
      isNativeBrowserDownload: true,
      createReadStream: async () => Readable.from([Buffer.from("abc")]),
      cancel: async () => {
        noTelCancelled = true;
      },
      delete: async () => {},
    };
    await expect(
      saveCapturedDownload({
        homeDir,
        profileId: "work",
        clientId: "cli_owner",
        origin: "https://photos.example.com",
        download: noTelemetryNative,
        maxBytes: 1024 * 1024,
        diskReserveBytes: 0,
      }),
    ).rejects.toMatchObject({
      code: "BROWSER_UNAVAILABLE",
      details: { reasonCode: "DOWNLOAD_TELEMETRY_UNAVAILABLE" },
    });
    expect(noTelCancelled).toBe(true);
    await expect(saveCapturedDownload({
      homeDir, profileId: "work", clientId: "cli_owner", origin: "https://photos.example.com",
      maxBytes: 1024, diskReserveBytes: 0,
      download: {
        ...noTelemetryNative, createReadStream: async () => Readable.from([]),
        subscribeProgress: listener => {
          listener({ receivedBytes: 12, totalBytes: 12 });
          return () => {};
        },
      },
    })).rejects.toMatchObject({ details: { reasonCode: "DOWNLOAD_INCOMPLETE", bytes: 0 } });

    let nativeCancelled = false;
    let progressListener: ((p: { receivedBytes: number; totalBytes: number | null }) => void) | null = null;
    const hugeNative: CapturedDownload = {
      suggestedFilename: () => "huge-native.bin",
      isStreamingCdp: false,
      isNativeBrowserDownload: true,
      subscribeProgress: (fn) => {
        progressListener = fn;
        return () => {
          progressListener = null;
        };
      },
      createReadStream: () =>
        new Promise((_resolve, reject) => {
          setTimeout(() => {
            progressListener?.({ receivedBytes: 2 * 1024 * 1024, totalBytes: null });
          }, 20);
          setTimeout(() => reject(new Error("should have cancelled earlier")), 2_000);
        }),
      cancel: async () => {
        nativeCancelled = true;
      },
      delete: async () => {},
    };
    await expect(
      saveCapturedDownload({
        homeDir,
        profileId: "work",
        clientId: "cli_owner",
        origin: "https://photos.example.com",
        download: hugeNative,
        maxBytes: 1024 * 1024,
        diskReserveBytes: 0,
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      details: { reasonCode: "DOWNLOAD_TOO_LARGE" },
    });
    expect(nativeCancelled).toBe(true);

    // 4. Opaque/missing download URLs & Files-denied popups fail closed; async click failure cancels job; 20x200-char upload receipt stays <= 2048 bytes.
    const store = new SqliteStateStore(path.join(homeDir, "state.db"));
    try {
      store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: path.join(homeDir, "profiles", "work"),
        stagingEnabled: true,
      });
      const { client } = store.createClient("Agent");
      for (const origin of [
        "https://photos.example.com",
        "https://drive.example.com",
        "https://denied-popup.example.com",
      ]) {
        store.upsertPolicy({
          clientId: client.id,
          profileId: "work",
          origin,
          readAllowed: true,
          interactMode: "allow",
        });
      }
      const snap = store.controls.read();
      store.controls.save(snap.revision, {
        ...snap.controls,
        hub: { ...snap.controls.hub, files: true },
        sites: { "https://denied-popup.example.com": { files: false } },
      });
      const policy = new PolicyEvaluator(store);

      const makeTab = (opts: {
        pageUrl: string;
        clickError?: Error;
        download?: CapturedDownload;
        isFileInput?: boolean;
      }) => {
        const fakeMainFrame = { url: () => opts.pageUrl };
        const fakeHandle = {
          ownerFrame: async () => fakeMainFrame,
          evaluate: async () => (opts.isFileInput ? true : ""),
          isVisible: async () => true,
          setInputFiles: async () => {},
          click: async () => {
            if (opts.clickError) throw opts.clickError;
          },
          dispose: async () => {},
        };
        const fakePage = {
          url: () => opts.pageUrl,
          mainFrame: () => fakeMainFrame,
          isClosed: () => false,
          locator: () => {
            const loc = {
              count: async () => 1,
              filter: () => loc,
              elementHandle: async () => fakeHandle,
              first: () => ({ waitFor: async () => {}, elementHandle: async () => fakeHandle }),
            };
            return loc;
          },
        };
        const fakeInterceptor = {
          ensureAttached: async () => {},
          clearLastBlocked: () => {},
          getLastBlocked: () => null,
          getAllowedPopups: () => [],
          armDownloadCapture: () => ({
            ready: Promise.resolve(),
            promise: opts.download
              ? Promise.resolve(opts.download)
              : new Promise<CapturedDownload>(() => {}),
            disarm: () => {},
          }),
        };
        return {
          clientId: client.id,
          profileId: "work",
          page: fakePage,
          popups: [],
          lastHandledDialog: null,
          lastHttpStatus: 200,
          interceptor: fakeInterceptor,
        } as unknown as OwnedClientTab;
      };

      // Opaque/missing download URLs MUST fail closed (including data: with only page URL or denied iframe URL).
      const deniedPopupPage = { url: () => "https://denied-popup.example.com/view" };
      for (const badDl of [
        { label: "missing url", overrides: {} },
        { label: "empty url", overrides: { url: () => "" } },
        { label: "data: without sourceFrameUrl", overrides: { url: () => "data:text/plain,hi" } },
        {
          label: "data: with ONLY sourcePageUrl (no verified frame provenance)",
          overrides: {
            url: () => "data:text/plain,hi",
            sourcePageUrl: "https://photos.example.com/album",
          },
        },
        {
          label: "data: from Files-denied iframe",
          overrides: {
            url: () => "data:text/plain,hi",
            sourcePageUrl: "https://photos.example.com/album",
            sourceFrameUrl: "https://denied-popup.example.com/embed",
          },
        },
        {
          label: "data: from Files-denied popup",
          overrides: {
            url: () => "data:text/plain,hi",
            sourcePage: deniedPopupPage as never,
            sourcePageUrl: "https://denied-popup.example.com/view",
            sourceFrameUrl: "https://denied-popup.example.com/view",
          },
        },
      ]) {
        let cancelled = false;
        const { download } = makeStreamingDownload("bad.txt", 16);
        const tab = makeTab({
          pageUrl: "https://photos.example.com/album",
          download: {
            ...download,
            isStreamingCdp: false,
            ...badDl.overrides,
            cancel: async () => {
              cancelled = true;
            },
          },
        });
        await expect(
          executeInteraction({
            tab,
            policy,
            store,
            homeDir,
            action: { type: "capture_download", selector: "#dl" },
          }),
        ).rejects.toThrow(HansonError);
        expect(cancelled).toBe(true);
      }

      // Async click failure cancels the started transfer immediately (no leaked job).
      let asyncCancelled = false;
      const asyncTab = makeTab({
        pageUrl: "https://photos.example.com/album",
        clickError: new Error("Element is detached"),
        download: {
          ...makeStreamingDownload("leak.mp4", 16).download,
          isStreamingCdp: true,
          sourceUrl: "https://photos.example.com/leak.mp4",
          createReadStream: () =>
            new Promise((_resolve, reject) => {
              setTimeout(() => reject(new Error("never")), 10_000);
            }),
          cancel: async () => {
            asyncCancelled = true;
          },
        },
      });
      await expect(
        executeInteraction({
          tab: asyncTab,
          policy,
          store,
          homeDir,
          action: { type: "capture_download", selector: "#dl", async: true },
        }),
      ).rejects.toThrow(HansonError);
      await Bun.sleep(25);
      expect(asyncCancelled).toBe(true);

      // 20 valid 200-char staged filenames + a 2 KiB page URL stay strictly <= 3072 bytes in InteractResult
      // AND strictly <= 4096 bytes in the final serialized MCP response (including fileHint + guidance)!
      const longPaths: string[] = [];
      const uploadDir = path.join(homeDir, "staging", "upload-batch");
      fs.mkdirSync(uploadDir, { recursive: true });
      const workStagingDir = getProfileStagingDir("work", homeDir);
      const batchManifest = JSON.parse(fs.readFileSync(workManifest, "utf8")) as Record<string, unknown>;
      for (let i = 0; i < 20; i += 1) {
        const longName = `batch-${String(i).padStart(2, "0")}-${"x".repeat(185)}.txt`;
        fs.writeFileSync(path.join(workStagingDir, longName), "ok");
        batchManifest[longName] = {
          clientId: client.id,
          origin: "https://photos.example.com",
          managed: true,
          capturedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        };
        longPaths.push(`work/${longName}`);
      }
      fs.writeFileSync(workManifest, JSON.stringify(batchManifest, null, 2));

      const longPageUrl = `https://drive.example.com/upload?q=${"a".repeat(2048)}`;
      const batchTab = makeTab({
        pageUrl: longPageUrl,
        isFileInput: true,
      });
      const batchRes = await executeInteraction({
        tab: batchTab,
        policy,
        store,
        homeDir,
        action: { type: "upload_file", selector: "#file-input", stagingPaths: longPaths },
      });
      expect(batchRes.executed).toBe(true);
      expect(batchRes.uploadReceipt?.totalFiles).toBe(20);
      expect(batchRes.uploadReceipt?.truncated).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(batchRes.uploadReceipt), "utf8")).toBeLessThanOrEqual(2048);
      expect(Buffer.byteLength(JSON.stringify(batchRes), "utf8")).toBeLessThanOrEqual(3072);

      // Verify full MCP tool response (including heavily escaped dialogReceipt + approvalId + popups + guidance) stays <= 4096 bytes.
      const fakeMcpBrowser = {
        interact: async () => ({
          ...batchRes,
          approvalId: `"${"\\".repeat(80)}app"`,
          url: longPageUrl,
          dialogReceipt: {
            action: "accept" as const,
            handled: true,
            armed: false,
            dialogType: "confirm" as const,
            message: `${'"\\'.repeat(400)}`,
          },
          openPopups: Array.from({ length: 5 }, (_, idx) => ({
            popupIndex: idx,
            url: `https://drive.example.com/popup/${idx}?p=${"b".repeat(200)}`,
            origin: "https://drive.example.com",
            title: `Popup ${idx}`,
          })),
        }),
      } as unknown as IBrowserRuntime;
      const mcpServer = createMcpServerForClient({
        clientId: client.id,
        store,
        policy,
        browser: fakeMcpBrowser,
        homeDir,
      });
      const [cT, sT] = InMemoryTransport.createLinkedPair();
      await mcpServer.connect(sT);
      const mcpCli = new Client({ name: "ceiling-test", version: "1.0.0" });
      await mcpCli.connect(cT);
      try {
        const mcpRes = await mcpCli.callTool({
          name: "interact",
          arguments: {
            profileId: "work",
            type: "upload_file",
            selector: "#file-input",
            stagingPaths: longPaths,
          },
        });
        const mcpText = (mcpRes.content as Array<{ text: string }>)[0]!.text;
        expect(Buffer.byteLength(mcpText, "utf8")).toBeLessThanOrEqual(4096);
        expect(Buffer.byteLength(JSON.stringify(mcpRes), "utf8")).toBeLessThanOrEqual(4096);
      } finally {
        await mcpCli.close();
        await mcpServer.close();
      }
    } finally {
      store.close();
    }
  });

  it("correlates native downloads strictly by authoritative Playwright artifact GUID and fails closed on missing/delayed/overlapping/same-page-iframe mismatches", async () => {
    const fakePage = { url: () => "https://photos.example.com/album" };
    const fakeSession = {
      send: async (method: string) => {
        if (method === "Page.getFrameTree") {
          return {
            frameTree: {
              frame: { id: "frame-main", url: "https://photos.example.com/album", securityOrigin: "https://photos.example.com" },
              childFrames: [
                {
                  frame: { id: "frame-iframe", url: "https://iframe-denied.example.com/widget", securityOrigin: "https://iframe-denied.example.com" },
                  childFrames: [],
                },
              ],
            },
          };
        }
        return {};
      },
    };
    const makeFakeDownload = (opts: {
      guid?: string;
      url: string;
      filename: string;
      page?: unknown;
      onCancel?: () => void;
    }) => ({
      url: () => opts.url,
      suggestedFilename: () => opts.filename,
      page: () => opts.page ?? fakePage,
      ...(opts.guid ? { _artifact: { _initializer: { absolutePath: `/tmp/playwright-artifacts-test/${opts.guid}` } } } : {}),
      createReadStream: async () => Readable.from([]),
      cancel: async () => {
        opts.onCancel?.();
      },
      delete: async () => {},
    });

    const interceptor = new PagePolicyInterceptor({
      profileId: "work",
      clientId: "cli_1",
      page: fakePage as never,
      context: {} as never,
      policy: {} as never,
      coordinator: new ContextPolicyCoordinator({ pages: () => [] } as never, {} as never),
    });
    const priv = interceptor as unknown as {
      recordCdpDownloadWillBegin: (
        session: unknown,
        page: unknown,
        event: { frameId: string; guid: string; url: string; suggestedFilename: string },
      ) => void;
      handleCdpDownloadProgress: (event: {
        guid: string;
        receivedBytes?: number;
        totalBytes?: number;
        state?: string;
      }) => void;
      handleDownload: (dl: Record<string, unknown>) => void;
    };

    const G_STALE = "11111111-1111-4111-8111-111111111111";
    const G_NEW = "22222222-2222-4222-8222-222222222222";
    const G_LIVE = "33333333-3333-4333-8333-333333333333";
    const G_OTHER = "44444444-4444-4444-8444-444444444444";
    const G_OPENER = "55555555-5555-4555-8555-555555555555";
    const G_POPUP = "66666666-6666-4666-8666-666666666666";
    const G_MAIN = "77777777-7777-4777-8777-777777777777";
    const G_IFRAME = "88888888-8888-4888-8888-888888888888";
    const G_5A = "99999999-9999-4999-8999-999999999999";
    const G_5B = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const G_STALLED = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    // 1. Missing authoritative GUID fails closed immediately (even when a matching URL/filename begin exists!).
    const capNoGuid = interceptor.armDownloadCapture(5_000, 1024 * 1024);
    priv.recordCdpDownloadWillBegin(fakeSession, fakePage, {
      frameId: "frame-main",
      guid: G_STALE,
      url: "data:text/plain,same",
      suggestedFilename: "same.txt",
    });
    priv.handleDownload(makeFakeDownload({ url: "data:text/plain,same", filename: "same.txt" }));
    const dlNoGuid = await capNoGuid.promise;
    expect(dlNoGuid.sourceFrameUrl).toBeUndefined();
    expect(dlNoGuid.subscribeProgress).toBeUndefined();

    // 2. Prior stale/cancelled download GUID cannot match a new download with a different GUID.
    priv.recordCdpDownloadWillBegin(fakeSession, fakePage, {
      frameId: "frame-main",
      guid: G_STALE,
      url: "data:text/plain,same",
      suggestedFilename: "same.txt",
    });
    priv.handleCdpDownloadProgress({ guid: G_STALE, receivedBytes: 10, state: "canceled" });
    const cap1 = interceptor.armDownloadCapture(5_000, 1024 * 1024);
    priv.handleDownload(makeFakeDownload({ guid: G_NEW, url: "data:text/plain,same", filename: "same.txt" }));
    const dl1 = await cap1.promise;
    expect(dl1.sourceFrameUrl).toBeUndefined();
    expect(dl1.subscribeProgress).toBeUndefined();

    // 3. Unique authoritative GUID correlates strictly, isolates foreign GUID progress,
    // replays early buffered bytes, and cancels immediately when exceeding maxBytes.
    const cap3 = interceptor.armDownloadCapture(5_000, 1024 * 1024);
    priv.recordCdpDownloadWillBegin(fakeSession, fakePage, {
      frameId: "frame-main",
      guid: G_LIVE,
      url: "blob:https://photos.example.com/live",
      suggestedFilename: "live.bin",
    });
    priv.handleCdpDownloadProgress({ guid: G_LIVE, receivedBytes: 512 * 1024, state: "inProgress" });
    let cap3Cancelled = false;
    priv.handleDownload(
      makeFakeDownload({
        guid: G_LIVE,
        url: "blob:https://photos.example.com/live",
        filename: "live.bin",
        onCancel: () => {
          cap3Cancelled = true;
        },
      }),
    );
    const dl3 = await cap3.promise;
    expect(dl3.sourceFrameUrl).toBe("https://photos.example.com/album");
    expect(typeof dl3.subscribeProgress).toBe("function");

    const seen: number[] = [];
    const unsub = dl3.subscribeProgress!((p) => seen.push(p.receivedBytes));
    expect(seen).toEqual([512 * 1024]);
    priv.handleCdpDownloadProgress({ guid: G_OTHER, receivedBytes: 999 * 1024, state: "inProgress" });
    expect(seen).toEqual([512 * 1024]);
    priv.handleCdpDownloadProgress({ guid: G_LIVE, receivedBytes: 2 * 1024 * 1024, state: "inProgress" });
    expect(cap3Cancelled).toBe(true);
    expect(seen).toEqual([512 * 1024, 2 * 1024 * 1024]);
    unsub();

    // 4. Delayed popup (60ms) with opener substitution: opener A begins -> popup B fires Playwright download
    // reporting opener A with GUID G_POPUP -> popup B's CDP begin arrives 60ms later.
    // B MUST NEVER inherit opener A's frame/telemetry; it waits for G_POPUP and resolves strictly to popup's frame!
    const popupPage = { url: () => "https://popup.example.com/view" };
    const popupSession = {
      send: async () => ({
        frameTree: {
          frame: { id: "frame-popup", url: "https://popup.example.com/view", securityOrigin: "https://popup.example.com" },
          childFrames: [],
        },
      }),
    };
    const cap4 = interceptor.armDownloadCapture(5_000, 1024 * 1024);
    priv.recordCdpDownloadWillBegin(fakeSession, fakePage, {
      frameId: "frame-main",
      guid: G_OPENER,
      url: "data:text/plain,opener-race",
      suggestedFilename: "race.txt",
    });
    priv.handleDownload(
      makeFakeDownload({
        guid: G_POPUP,
        url: "data:text/plain,opener-race",
        filename: "race.txt",
        page: fakePage, // Opener substitution!
      }),
    );
    setTimeout(() => {
      priv.recordCdpDownloadWillBegin(popupSession, popupPage, {
        frameId: "frame-popup",
        guid: G_POPUP,
        url: "data:text/plain,opener-race",
        suggestedFilename: "race.txt",
      });
    }, 60);
    const dl4 = await cap4.promise;
    // Resolved strictly to popup's own frame origin (NEVER opener A's https://photos.example.com/album)!
    expect(dl4.sourceFrameUrl).toBe("https://popup.example.com/view");
    expect(dl4.sourcePageUrl).toBe("https://popup.example.com/view");

    // 5. Same-page iframe with identical URL & filename: main frame starts G_MAIN, iframe starts G_IFRAME;
    // download with G_IFRAME resolves strictly to iframe's denied origin (NEVER main frame!).
    const capIframe = interceptor.armDownloadCapture(5_000, 1024 * 1024);
    priv.recordCdpDownloadWillBegin(fakeSession, fakePage, {
      frameId: "frame-main",
      guid: G_MAIN,
      url: "data:text/plain,identical",
      suggestedFilename: "identical.txt",
    });
    priv.recordCdpDownloadWillBegin(fakeSession, fakePage, {
      frameId: "frame-iframe",
      guid: G_IFRAME,
      url: "data:text/plain,identical",
      suggestedFilename: "identical.txt",
    });
    priv.handleDownload(
      makeFakeDownload({
        guid: G_IFRAME,
        url: "data:text/plain,identical",
        filename: "identical.txt",
        page: fakePage,
      }),
    );
    const dlIframe = await capIframe.promise;
    expect(dlIframe.sourceFrameUrl).toBe("https://iframe-denied.example.com/widget");

    // 6. Overlapping captures: capture 5a correlating (delayed begin & frame lookup) while capture 5b arms
    // and records its own GUID -> neither capture contaminates or purges the other!
    let releaseDelayedFrame!: () => void;
    const slowSession = {
      send: () =>
        new Promise((resolve) => {
          releaseDelayedFrame = () =>
            resolve({
              frameTree: {
                frame: { id: "frame-slow", url: "https://photos.example.com/slow", securityOrigin: "https://photos.example.com" },
                childFrames: [],
              },
            });
        }),
    };
    const cap5a = interceptor.armDownloadCapture(5_000, 1024 * 1024);
    priv.handleDownload(
      makeFakeDownload({
        guid: G_5A,
        url: "blob:https://photos.example.com/5a",
        filename: "5a.bin",
      }),
    );
    const cap5b = interceptor.armDownloadCapture(5_000, 1024 * 1024);
    // 5a's begin arrives AFTER 5b has already armed, and 5b's begin arrives too!
    setTimeout(() => {
      priv.recordCdpDownloadWillBegin(slowSession, fakePage, {
        frameId: "frame-slow",
        guid: G_5A,
        url: "blob:https://photos.example.com/5a",
        suggestedFilename: "5a.bin",
      });
      priv.recordCdpDownloadWillBegin(fakeSession, fakePage, {
        frameId: "frame-main",
        guid: G_5B,
        url: "blob:https://photos.example.com/5b",
        suggestedFilename: "5b.bin",
      });
      setTimeout(() => releaseDelayedFrame(), 10);
    }, 10);
    const dl5a = await cap5a.promise;
    expect(dl5a.sourceFrameUrl).toBe("https://photos.example.com/slow");
    priv.handleDownload(
      makeFakeDownload({
        guid: G_5B,
        url: "blob:https://photos.example.com/5b",
        filename: "5b.bin",
      }),
    );
    const dl5b = await cap5b.promise;
    expect(dl5b.sourceFrameUrl).toBe("https://photos.example.com/album");
    expect(typeof dl5b.subscribeProgress).toBe("function");

    // 7. Stalled frame lookup MUST still enforce immediate over-limit cancellation AND disarm() rejection!
    const stalledSession = {
      send: () => new Promise(() => {}), // Never resolves
    };
    const cap7 = interceptor.armDownloadCapture(5_000, 1024 * 1024);
    priv.recordCdpDownloadWillBegin(stalledSession, fakePage, {
      frameId: "frame-stalled",
      guid: G_STALLED,
      url: "blob:https://photos.example.com/stalled",
      suggestedFilename: "stalled.bin",
    });
    priv.handleCdpDownloadProgress({ guid: G_STALLED, receivedBytes: 2 * 1024 * 1024, state: "inProgress" });
    let stalledCancelled = false;
    priv.handleDownload(
      makeFakeDownload({
        guid: G_STALLED,
        url: "blob:https://photos.example.com/stalled",
        filename: "stalled.bin",
        onCancel: () => {
          stalledCancelled = true;
        },
      }),
    );
    await Bun.sleep(25);
    expect(stalledCancelled).toBe(true);
    cap7.disarm();
    await expect(cap7.promise).rejects.toMatchObject({
      code: "FORBIDDEN",
      details: { reasonCode: "DOWNLOAD_CANCELLED" },
    });
  });

  it("supports unlimited maxStagingFileBytes (null), Portal approval above soft threshold for upload & download, and owned cleanup_staged_file", async () => {
    const homeDir = makeTempDir("hh-soft-approval-");
    const store = new SqliteStateStore(path.join(homeDir, "state.db"));
    try {
      // 1. Unlimited (null) site override overrides numeric parent threshold cleanly.
      const unlimitedControls: Controls = {
        hub: { files: true, maxStagingFileBytes: 5 * 1024 * 1024 * 1024 },
        node: {},
        profiles: { work: {} },
        sites: { "https://photos.example.com": { maxStagingFileBytes: null } },
        clients: {},
        advanced: [],
        grants: [],
      };
      expect(resolveControls(unlimitedControls, { profileId: "work" }).maxStagingFileBytes).toBe(
        5 * 1024 * 1024 * 1024,
      );
      expect(
        resolveControls(unlimitedControls, { profileId: "work", origin: "https://photos.example.com" })
          .maxStagingFileBytes,
      ).toBeNull();

      // 2. Soft threshold (1 MiB) + Portal Notification approval for >1 MiB upload and >1 MiB download.
      store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: path.join(homeDir, "profiles", "work"),
        stagingEnabled: true,
      });
      const { client } = store.createClient("Wedding Agent");
      const { client: otherClient } = store.createClient("Other Agent");
      for (const origin of ["https://photos.example.com", "https://drive.example.com"]) {
        store.upsertPolicy({
          clientId: client.id,
          profileId: "work",
          origin,
          readAllowed: true,
          interactMode: "allow",
        });
      }
      const snap = store.controls.read();
      store.controls.save(snap.revision, {
        ...snap.controls,
        hub: {
          ...snap.controls.hub,
          files: true,
          maxStagingFileBytes: 1024 * 1024, // 1 MiB soft threshold for fast test
          stagingDiskReserveBytes: 128 * 1024 * 1024,
        },
      });
      const policy = new PolicyEvaluator(store);

      // Stage a 2 MiB clip owned by `client`.
      const twoMb = 2 * 1024 * 1024;
      const cap = makeStreamingDownload("wedding-2mb.mp4", twoMb);
      const staged = await saveCapturedDownload({
        homeDir,
        profileId: "work",
        clientId: client.id,
        origin: "https://photos.example.com",
        download: cap.download,
        maxBytes: null,
        diskReserveBytes: 0,
      });

      const makeInteractTab = (opts: {
        pageUrl: string;
        isFileInput?: boolean;
        download?: CapturedDownload;
        onSetFiles?: (p: unknown) => void;
      }) => {
        const fakeMainFrame = { url: () => opts.pageUrl };
        const fakeHandle = {
          ownerFrame: async () => fakeMainFrame,
          evaluate: async () => (opts.isFileInput ? true : ""),
          isVisible: async () => true,
          setInputFiles: async (payload: unknown) => {
            opts.onSetFiles?.(payload);
          },
          click: async () => {},
          dispose: async () => {},
        };
        const fakePage = {
          url: () => opts.pageUrl,
          mainFrame: () => fakeMainFrame,
          isClosed: () => false,
          locator: () => {
            const loc = {
              count: async () => 1,
              filter: () => loc,
              elementHandle: async () => fakeHandle,
              first: () => ({ waitFor: async () => {}, elementHandle: async () => fakeHandle }),
            };
            return loc;
          },
        };
        const fakeInterceptor = {
          ensureAttached: async () => {},
          clearLastBlocked: () => {},
          getLastBlocked: () => null,
          getAllowedPopups: () => [],
          armDownloadCapture: (_t: number, capBytes?: number) => ({
            ready: Promise.resolve(),
            promise: (async () => {
              const dl = opts.download!;
              if (dl.expectedBytes && capBytes && dl.expectedBytes > capBytes) {
                throw new HansonError("VALIDATION_ERROR", "Captured download exceeds maximum allowed size", {
                  reasonCode: "DOWNLOAD_TOO_LARGE",
                  bytes: dl.expectedBytes,
                  maxBytes: capBytes,
                });
              }
              return dl;
            })(),
            disarm: () => {},
          }),
        };
        return {
          clientId: client.id,
          profileId: "work",
          page: fakePage,
          popups: [],
          lastHandledDialog: null,
          lastHttpStatus: 200,
          interceptor: fakeInterceptor,
        } as unknown as OwnedClientTab;
      };

      // Upload > 1 MiB threshold without approvalId triggers Portal Notification APPROVAL_REQUIRED.
      let uploadedPayload: unknown = null;
      const uploadTab = makeInteractTab({
        pageUrl: "https://drive.example.com/upload",
        isFileInput: true,
        onSetFiles: (p) => {
          uploadedPayload = p;
        },
      });
      let uploadApprovalId: string | undefined;
      try {
        await executeInteraction({
          tab: uploadTab,
          policy,
          store,
          homeDir,
          action: {
            type: "upload_file",
            selector: "#file-input",
            stagingPath: staged.stagingRelativePath,
          },
        });
        throw new Error("Expected APPROVAL_REQUIRED");
      } catch (err) {
        expect(err).toBeInstanceOf(HansonError);
        const he = err as HansonError;
        expect(he.code).toBe("APPROVAL_REQUIRED");
        expect(he.details?.reasonCode).toBe("LARGE_FILE_APPROVAL_REQUIRED");
        expect(typeof he.details?.approvalId).toBe("string");
        uploadApprovalId = he.details!.approvalId as string;
      }

      // Operator approves in Portal Notifications -> retry with approvalId succeeds!
      store.decideApproval(uploadApprovalId!, "approved");
      const upOk = await executeInteraction({
        tab: uploadTab,
        policy,
        store,
        homeDir,
        action: {
          type: "upload_file",
          selector: "#file-input",
          stagingPath: staged.stagingRelativePath,
          approvalId: uploadApprovalId,
        },
      });
      expect(upOk.executed).toBe(true);
      expect(typeof uploadedPayload).toBe("string");

      // Replaying the consumed approvalId fails closed with APPROVAL_INVALID!
      await expect(
        executeInteraction({
          tab: uploadTab,
          policy,
          store,
          homeDir,
          action: {
            type: "upload_file",
            selector: "#file-input",
            stagingPath: staged.stagingRelativePath,
            approvalId: uploadApprovalId,
          },
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });

      // Download > 1 MiB threshold without maxBytes escalates directly to Portal Notification APPROVAL_REQUIRED.
      const makeDlTab = () =>
        makeInteractTab({
          pageUrl: "https://photos.example.com/wedding",
          download: {
            ...makeStreamingDownload("raw-2mb.mp4", twoMb).download,
            isStreamingCdp: true,
            sourceUrl: "https://photos.example.com/raw-2mb.mp4",
          },
        });
      let dlApprovalId: string | undefined;
      let requestedMaxBytes: number | undefined;
      try {
        await executeInteraction({
          tab: makeDlTab(),
          policy,
          store,
          homeDir,
          action: { type: "capture_download", selector: "#dl-btn" },
        });
        throw new Error("Expected APPROVAL_REQUIRED");
      } catch (err) {
        const he = err as HansonError;
        expect(he.code).toBe("APPROVAL_REQUIRED");
        expect(he.details?.reasonCode).toBe("LARGE_FILE_APPROVAL_REQUIRED");
        dlApprovalId = he.details!.approvalId as string;
        requestedMaxBytes = he.details!.requestedMaxBytes as number;
      }
      store.decideApproval(dlApprovalId!, "approved");
      const dlOk = await executeInteraction({
        tab: makeDlTab(),
        policy,
        store,
        homeDir,
        action: {
          type: "capture_download",
          selector: "#dl-btn",
          maxBytes: requestedMaxBytes,
          approvalId: dlApprovalId,
        },
      });
      expect(dlOk.executed).toBe(true);
      expect(dlOk.downloadReceipt?.bytes).toBe(twoMb);

      // 3. cleanup_staged_file removes ONLY the client's own managed capture and preserves manual operator files.
      const manualPath = path.join(getProfileStagingDir("work", homeDir), "operator-keep.txt");
      fs.writeFileSync(manualPath, "keep-me");
      await expect(
        executeInteraction({
          tab: uploadTab,
          policy,
          store,
          homeDir,
          action: { type: "cleanup_staged_file", selector: "", stagingPath: "work/operator-keep.txt" },
        }),
      ).rejects.toThrow(HansonError);
      expect(fs.existsSync(manualPath)).toBe(true);

      // Another client cannot clean up `client`'s capture.
      const otherTab = { ...uploadTab, clientId: otherClient.id } as unknown as OwnedClientTab;
      await expect(
        executeInteraction({
          tab: otherTab,
          policy,
          store,
          homeDir,
          action: { type: "cleanup_staged_file", selector: "", stagingPath: staged.stagingRelativePath },
        }),
      ).rejects.toThrow(HansonError);

      // Owning client cleans up its own verified capture cleanly!
      const cleaned = await executeInteraction({
        tab: uploadTab,
        policy,
        store,
        homeDir,
        action: { type: "cleanup_staged_file", selector: "", stagingPath: staged.stagingRelativePath },
      });
      expect(cleaned.executed).toBe(true);
      expect(cleaned.cleanupReceipt).toMatchObject({
        removed: true,
        stagingRelativePath: staged.stagingRelativePath,
        freedBytes: twoMb,
      });
      expect(fs.existsSync(path.join(homeDir, "staging", staged.stagingRelativePath))).toBe(false);

      // 4. P1-1: Cloud approval sanitizer preserves large upload/download direction & sizes without leaking paths/filenames.
      const sanitizedCloud = buildSanitizedApprovals([
        {
          id: "apr_up",
          clientId: client.id,
          profileId: "work",
          origin: "https://drive.example.com",
          actionType: "upload_file",
          targetSummary: "Large file upload (18.40 GiB > 5.00 GiB auto-allow) on https://drive.example.com",
          status: "pending",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          decidedAt: null,
        },
        {
          id: "apr_dl",
          clientId: client.id,
          profileId: "work",
          origin: "https://photos.example.com",
          actionType: "capture_download",
          targetSummary: "Large file download (up to 18.40 GiB > 5.00 GiB auto-allow) from https://photos.example.com",
          status: "pending",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          decidedAt: null,
        },
      ]);
      expect(sanitizedCloud[0]?.targetSummary).toBe(
        "Large file upload (18.40 GiB > 5.00 GiB auto-allow) on approved origin",
      );
      expect(sanitizedCloud[1]?.targetSummary).toBe(
        "Large file download (up to 18.40 GiB > 5.00 GiB auto-allow) on approved origin",
      );

      // 5. P1-3: assertSufficientDiskSpace works on a fresh profile whose staging directory does not yet exist!
      expect(() =>
        assertSufficientDiskSpace(
          path.join(homeDir, "staging", "brand-new-nonexistent-profile"),
          1024,
          1024,
        ),
      ).not.toThrow();

      // 6. P1-2: Upload TOCTOU growth bypass — file starts under 1 MiB threshold, grows to 2 MiB before binding -> blocked!
      const toctouCap = makeStreamingDownload("grow.bin", 512 * 1024);
      const toctouStaged = await saveCapturedDownload({
        homeDir,
        profileId: "work",
        clientId: client.id,
        origin: "https://photos.example.com",
        download: toctouCap.download,
        maxBytes: null,
        diskReserveBytes: 0,
      });
      const toctouDiskPath = path.join(homeDir, "staging", toctouStaged.stagingRelativePath);
      let toctouBound = false;
      const toctouTab = makeInteractTab({
        pageUrl: "https://drive.example.com/upload",
        isFileInput: true,
        onSetFiles: () => {
          toctouBound = true;
        },
      });
      await expect(
        executeInteraction({
          tab: toctouTab,
          policy,
          store,
          homeDir,
          action: {
            type: "upload_file",
            selector: "#file-input",
            stagingPath: toctouStaged.stagingRelativePath,
          },
          beforeDispatch: async () => {
            // File mutates above the 1 MiB auto-allow threshold after preflight!
            fs.writeFileSync(toctouDiskPath, Buffer.alloc(2 * 1024 * 1024, 1));
          },
        }),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        details: { reasonCode: "STAGING_FILE_TOO_LARGE" },
      });
      expect(toctouBound).toBe(false);

      // 7. P2-1 & P2-2: Redirected large-download with Content-Length AND unknown-length both preserve final origin & scale unknown totals!
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://cdn-redirect.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      const makeRedirectDlTab = (opts?: { declareHeaderLength?: boolean; onClick?: () => void }) => {
        const base = makeInteractTab({
          pageUrl: "https://photos.example.com/wedding",
          download: {
            ...makeStreamingDownload("redirect-2mb.mp4", twoMb, {
              declareLength: opts?.declareHeaderLength === true,
            }).download,
            isStreamingCdp: true,
            sourceUrl: "https://cdn-redirect.example.com/media/redirect-2mb.mp4",
          },
        });
        // Preserve header-stage origin in armDownloadCapture mock when Content-Length is declared.
        const origArm = (base.interceptor as unknown as { armDownloadCapture: (t: number, m?: number) => unknown })
          .armDownloadCapture;
        (base.interceptor as unknown as { armDownloadCapture: (t: number, m?: number) => unknown }).armDownloadCapture =
          (t: number, capBytes?: number) => {
            if (opts?.declareHeaderLength && capBytes && twoMb > capBytes) {
              return {
                ready: Promise.resolve(),
                promise: Promise.reject(
                  new HansonError("VALIDATION_ERROR", "Captured download exceeds maximum allowed size", {
                    reasonCode: "DOWNLOAD_TOO_LARGE",
                    bytes: twoMb,
                    maxBytes: capBytes,
                    origin: "https://cdn-redirect.example.com",
                  }),
                ),
                disarm: () => {},
              };
            }
            return origArm(t, capBytes);
          };
        if (opts?.onClick) {
          const fakeLoc = (base.page as unknown as { locator: () => { first: () => { elementHandle: () => Promise<{ click: () => Promise<void> }> } } }).locator;
          (base.page as unknown as { locator: () => unknown }).locator = () => {
            const loc = fakeLoc();
            const origFirst = loc.first;
            return {
              ...loc,
              first: () => {
                const f = origFirst();
                const origHandle = f.elementHandle;
                return {
                  ...f,
                  elementHandle: async () => {
                    const h = await origHandle();
                    return {
                      ...h,
                      click: async () => {
                        opts.onClick?.();
                      },
                    };
                  },
                };
              },
            };
          };
        }
        return base;
      };
      // 7a. Unknown-length stream redirects to cdn-redirect -> scales approval ceiling to 4x autoLimit (4 MiB).
      let redirApprovalId: string | undefined;
      let redirMaxBytes: number | undefined;
      try {
        await executeInteraction({
          tab: makeRedirectDlTab({ declareHeaderLength: false }),
          policy,
          store,
          homeDir,
          action: { type: "capture_download", selector: "#dl-redir" },
        });
        throw new Error("Expected APPROVAL_REQUIRED");
      } catch (err) {
        const he = err as HansonError;
        expect(he.code).toBe("APPROVAL_REQUIRED");
        expect(he.details?.reasonCode).toBe("LARGE_FILE_APPROVAL_REQUIRED");
        expect(he.details?.origin).toBe("https://cdn-redirect.example.com");
        redirApprovalId = he.details!.approvalId as string;
        redirMaxBytes = he.details!.requestedMaxBytes as number;
        expect(redirMaxBytes).toBe(4 * 1024 * 1024); // 4x 1 MiB threshold for unknownTotal!
      }
      store.decideApproval(redirApprovalId!, "approved");
      // 7b. P1-1: Deferred redirect approval CANNOT bypass an Ask gate on the initiating page!
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://photos.example.com",
        readAllowed: true,
        interactMode: "approve",
      });
      let askClicks = 0;
      await expect(
        executeInteraction({
          tab: makeRedirectDlTab({
            declareHeaderLength: false,
            onClick: () => {
              askClicks += 1;
            },
          }),
          policy,
          store,
          homeDir,
          action: {
            type: "capture_download",
            selector: "#dl-redir",
            maxBytes: redirMaxBytes,
            approvalId: redirApprovalId,
          },
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
      expect(askClicks).toBe(0);

      // Restore allow on photos -> deferred redirect approval now succeeds against cdn-redirect!
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://photos.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      const redirOk = await executeInteraction({
        tab: makeRedirectDlTab({ declareHeaderLength: false }),
        policy,
        store,
        homeDir,
        action: {
          type: "capture_download",
          selector: "#dl-redir",
          maxBytes: redirMaxBytes,
          approvalId: redirApprovalId,
        },
      });
      expect(redirOk.executed).toBe(true);
      expect(redirOk.downloadReceipt?.bytes).toBe(twoMb);

      // 7c. P2-1: Header-stage Content-Length rejection on redirected origin issues approval against redirect origin!
      try {
        await executeInteraction({
          tab: makeRedirectDlTab({ declareHeaderLength: true }),
          policy,
          store,
          homeDir,
          action: { type: "capture_download", selector: "#dl-redir-hdr" },
        });
        throw new Error("Expected APPROVAL_REQUIRED");
      } catch (err) {
        const he = err as HansonError;
        expect(he.code).toBe("APPROVAL_REQUIRED");
        expect(he.details?.origin).toBe("https://cdn-redirect.example.com");
        expect(he.details?.bytes).toBe(twoMb);
      }

      // 8. P1-5: cleanup_staged_file works cleanly under Ask policy, persists in SQLite write_approvals,
      // and binds its approval hash strictly to the exact staged path!
      const askCapA = makeStreamingDownload("ask-clean-a.bin", 64);
      const askStagedA = await saveCapturedDownload({
        homeDir,
        profileId: "work",
        clientId: client.id,
        origin: "https://photos.example.com",
        download: askCapA.download,
        maxBytes: null,
        diskReserveBytes: 0,
      });
      const askCapB = makeStreamingDownload("ask-clean-b.bin", 64);
      const askStagedB = await saveCapturedDownload({
        homeDir,
        profileId: "work",
        clientId: client.id,
        origin: "https://photos.example.com",
        download: askCapB.download,
        maxBytes: null,
        diskReserveBytes: 0,
      });
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://drive.example.com",
        readAllowed: true,
        interactMode: "approve",
      });
      let cleanupApprovalId: string | undefined;
      try {
        await executeInteraction({
          tab: uploadTab,
          policy,
          store,
          homeDir,
          action: {
            type: "cleanup_staged_file",
            selector: "",
            stagingPath: askStagedA.stagingRelativePath,
          },
        });
        throw new Error("Expected APPROVAL_REQUIRED");
      } catch (err) {
        const he = err as HansonError;
        expect(he.code).toBe("APPROVAL_REQUIRED");
        cleanupApprovalId = he.details!.approvalId as string;
      }
      store.decideApproval(cleanupApprovalId!, "approved");
      // Cannot apply approval for A to file B!
      await expect(
        executeInteraction({
          tab: uploadTab,
          policy,
          store,
          homeDir,
          action: {
            type: "cleanup_staged_file",
            selector: "",
            stagingPath: askStagedB.stagingRelativePath,
            approvalId: cleanupApprovalId,
          },
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
      // Exact file A succeeds with its approval!
      const askCleaned = await executeInteraction({
        tab: uploadTab,
        policy,
        store,
        homeDir,
        action: {
          type: "cleanup_staged_file",
          selector: "",
          stagingPath: askStagedA.stagingRelativePath,
          approvalId: cleanupApprovalId,
        },
      });
      expect(askCleaned.executed).toBe(true);
      expect(fs.existsSync(path.join(homeDir, "staging", askStagedA.stagingRelativePath))).toBe(false);
      expect(fs.existsSync(path.join(homeDir, "staging", askStagedB.stagingRelativePath))).toBe(true);
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://drive.example.com",
        readAllowed: true,
        interactMode: "allow",
      });

      // 9. P1-7: cleanup_staged_file enforces live source-origin Files authorization (revoking source origin blocks cleanup!).
      const snapRevoke = store.controls.read();
      store.controls.save(snapRevoke.revision, {
        ...snapRevoke.controls,
        sites: {
          ...snapRevoke.controls.sites,
          "https://photos.example.com": { files: false },
        },
      });
      await expect(
        executeInteraction({
          tab: uploadTab,
          policy,
          store,
          homeDir,
          action: {
            type: "cleanup_staged_file",
            selector: "",
            stagingPath: toctouStaged.stagingRelativePath,
          },
        }),
      ).rejects.toMatchObject({ code: "ORIGIN_NOT_ALLOWED" });
      expect(fs.existsSync(toctouDiskPath)).toBe(true);

      // 10. Round-3 regressions:
      // 10a. Direct cross-origin link on Ask-mode initiating page MUST NOT execute with a CDN-only approval;
      // requires dual-origin approval authorizing BOTH initiating origin and CDN origin.
      const snapRestore = store.controls.read();
      store.controls.save(snapRestore.revision, {
        ...snapRestore.controls,
        hub: {
          ...snapRestore.controls.hub,
          files: true,
          maxStagingFileBytes: 1024 * 1024, // 1 MiB default
        },
        sites: {
          "https://photos.example.com": { files: true, maxStagingFileBytes: 5 * 1024 * 1024 },
          "https://cdn-redirect.example.com": { files: true, maxStagingFileBytes: 1024 * 1024 },
        },
      });
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://cdn-redirect.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://photos.example.com",
        readAllowed: true,
        interactMode: "approve",
      });

      let directClicks = 0;
      const directCrossOriginTab = (() => {
        const fakeMainFrame = { url: () => "https://photos.example.com/album" };
        const fakeHandle = {
          ownerFrame: async () => fakeMainFrame,
          evaluate: async () => "https://cdn-redirect.example.com/direct-2mb.mp4",
          isVisible: async () => true,
          click: async () => {
            directClicks += 1;
          },
          dispose: async () => {},
        };
        const fakePage = {
          url: () => "https://photos.example.com/album",
          mainFrame: () => fakeMainFrame,
          isClosed: () => false,
          locator: () => {
            const loc = {
              count: async () => 1,
              filter: () => loc,
              elementHandle: async () => fakeHandle,
              first: () => ({ waitFor: async () => {}, elementHandle: async () => fakeHandle }),
            };
            return loc;
          },
        };
        const fakeInterceptor = {
          ensureAttached: async () => {},
          clearLastBlocked: () => {},
          getLastBlocked: () => null,
          getAllowedPopups: () => [],
          armDownloadCapture: () => ({
            ready: Promise.resolve(),
            promise: Promise.resolve({
              ...makeStreamingDownload("direct-2mb.mp4", twoMb).download,
              url: () => "https://cdn-redirect.example.com/direct-2mb.mp4",
              sourceFrameUrl: "https://photos.example.com/album",
            }),
            disarm: () => {},
          }),
        };
        return {
          clientId: client.id,
          profileId: "work",
          page: fakePage,
          popups: [],
          lastHandledDialog: null,
          lastHttpStatus: 200,
          interceptor: fakeInterceptor,
        } as unknown as OwnedClientTab;
      })();

      // Create a CDN-only approval and prove it CANNOT bypass photos.example.com's Ask gate!
      const cdnOnlyHash = policy.hashActionTarget(
        "capture_download",
        "#direct-cdn-btn",
        `large_download:${twoMb}|`,
      );
      const cdnOnlyApproval = store.createApproval({
        clientId: client.id,
        profileId: "work",
        origin: "https://cdn-redirect.example.com",
        actionType: "capture_download",
        targetSummary: "CDN-only approval",
        targetHash: cdnOnlyHash,
      });
      store.decideApproval(cdnOnlyApproval.id, "approved");

      await expect(
        executeInteraction({
          tab: directCrossOriginTab,
          policy,
          store,
          homeDir,
          action: {
            type: "capture_download",
            selector: "#direct-cdn-btn",
            maxBytes: twoMb,
            approvalId: cdnOnlyApproval.id,
          },
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
      expect(directClicks).toBe(0);

      // Without approvalId -> requests dual-origin approval on photos.example.com, then retry succeeds!
      let dualApprovalId: string | undefined;
      try {
        await executeInteraction({
          tab: directCrossOriginTab,
          policy,
          store,
          homeDir,
          action: {
            type: "capture_download",
            selector: "#direct-cdn-btn",
            maxBytes: twoMb,
          },
        });
        throw new Error("Expected APPROVAL_REQUIRED");
      } catch (err) {
        const he = err as HansonError;
        expect(he.code).toBe("APPROVAL_REQUIRED");
        expect(he.details?.origin).toBe("https://photos.example.com");
        dualApprovalId = he.details?.approvalId as string;
      }
      store.decideApproval(dualApprovalId!, "approved");
      const dualResult = await executeInteraction({
        tab: directCrossOriginTab,
        policy,
        store,
        homeDir,
        action: {
          type: "capture_download",
          selector: "#direct-cdn-btn",
          maxBytes: twoMb,
          approvalId: dualApprovalId,
        },
      });
      expect(dualResult.executed).toBe(true);
      expect(dualResult.downloadReceipt?.bytes).toBe(twoMb);
      expect(directClicks).toBe(1);

      // 10b. Differing thresholds: 5 MiB initiating (Allow), 1 MiB CDN, 2 MiB redirected download.
      // Approval issued for CDN MUST be consumed on retry even though 2 MiB <= 5 MiB initiating threshold!
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://photos.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      const makeDifferingThresholdTab = () =>
        makeInteractTab({
          pageUrl: "https://photos.example.com/album",
          download: {
            ...makeStreamingDownload("diff-2mb.mp4", twoMb).download,
            url: () => "https://cdn-redirect.example.com/diff-2mb.mp4",
            sourceFrameUrl: "https://photos.example.com/album",
          },
        });
      let diffApprovalId: string | undefined;
      let diffRequestedMax: number | undefined;
      try {
        await executeInteraction({
          tab: makeDifferingThresholdTab(),
          policy,
          store,
          homeDir,
          action: {
            type: "capture_download",
            selector: "#diff-threshold-btn",
          },
        });
        throw new Error("Expected APPROVAL_REQUIRED");
      } catch (err) {
        const he = err as HansonError;
        expect(he.code).toBe("APPROVAL_REQUIRED");
        expect(he.details?.origin).toBe("https://cdn-redirect.example.com");
        diffApprovalId = he.details?.approvalId as string;
        diffRequestedMax = he.details?.requestedMaxBytes as number;
      }
      expect(diffRequestedMax).toBe(twoMb);
      store.decideApproval(diffApprovalId!, "approved");
      const diffResult = await executeInteraction({
        tab: makeDifferingThresholdTab(),
        policy,
        store,
        homeDir,
        action: {
          type: "capture_download",
          selector: "#diff-threshold-btn",
          maxBytes: diffRequestedMax,
          approvalId: diffApprovalId,
        },
      });
      expect(diffResult.executed).toBe(true);
      expect(diffResult.downloadReceipt?.bytes).toBe(twoMb);

      // 10c. Native progress unknown-length (totalBytes: null) exceeding maxBytes sets unknownTotal: true.
      let progressListener: ((p: { receivedBytes: number; totalBytes: number | null; state: string }) => void) | null =
        null;
      const unknownNativeDownload: CapturedDownload = {
        suggestedFilename: () => "unknown-stream.bin",
        url: () => "https://photos.example.com/unknown-stream.bin",
        expectedBytes: undefined,
        isStreamingCdp: false,
        subscribeProgress: (cb) => {
          progressListener = cb;
          setTimeout(() => {
            progressListener?.({ receivedBytes: 2 * 1024 * 1024, totalBytes: null, state: "inProgress" });
          }, 10);
          return () => {
            progressListener = null;
          };
        },
        createReadStream: () => new Promise(() => {}),
        cancel: async () => {},
        delete: async () => {},
      };
      await expect(
        saveCapturedDownload({
          homeDir,
          profileId: "work",
          clientId: client.id,
          origin: "https://photos.example.com",
          download: unknownNativeDownload,
          maxBytes: 1024 * 1024,
          diskReserveBytes: 0,
        }),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        details: {
          reasonCode: "DOWNLOAD_TOO_LARGE",
          unknownTotal: true,
        },
      });

      // 11. Round-4 regressions:
      // 11a. Ask-mode oversized download WITHOUT initial maxBytes (both direct cross-origin link AND redirect)
      // issues a consumable dual-origin approval on escalation, and retry succeeds cleanly!
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://photos.example.com",
        readAllowed: true,
        interactMode: "approve",
      });
      // Redirect path in Ask mode (no initial maxBytes):
      const askRedirectTab = () =>
        makeInteractTab({
          pageUrl: "https://photos.example.com/album",
          download: {
            ...makeStreamingDownload("ask-redir-2mb.mp4", twoMb).download,
            url: () => "https://cdn-redirect.example.com/ask-redir-2mb.mp4",
            sourceFrameUrl: "https://photos.example.com/album",
          },
        });
      let askClickApprovalId: string | undefined;
      try {
        await executeInteraction({
          tab: askRedirectTab(),
          policy,
          store,
          homeDir,
          action: { type: "capture_download", selector: "#ask-redir-btn" },
        });
        throw new Error("Expected APPROVAL_REQUIRED for Ask-mode click");
      } catch (err) {
        const he = err as HansonError;
        expect(he.code).toBe("APPROVAL_REQUIRED");
        askClickApprovalId = he.details?.approvalId as string;
      }
      store.decideApproval(askClickApprovalId!, "approved");
      let askEscApprovalId: string | undefined;
      let askEscRequestedMax: number | undefined;
      try {
        await executeInteraction({
          tab: askRedirectTab(),
          policy,
          store,
          homeDir,
          action: { type: "capture_download", selector: "#ask-redir-btn", approvalId: askClickApprovalId },
        });
        throw new Error("Expected LARGE_FILE_APPROVAL_REQUIRED on escalation");
      } catch (err) {
        const he = err as HansonError;
        expect(he.code).toBe("APPROVAL_REQUIRED");
        expect(he.details?.reasonCode).toBe("LARGE_FILE_APPROVAL_REQUIRED");
        expect(he.details?.origin).toBe("https://photos.example.com");
        expect(he.details?.sourceOrigin).toBe("https://cdn-redirect.example.com");
        askEscApprovalId = he.details?.approvalId as string;
        askEscRequestedMax = he.details?.requestedMaxBytes as number;
      }
      // Verify cloud sanitizer preserves BOTH canonical origins and stays <= 200 chars!
      const rawEscRecord = store.getApproval(askEscApprovalId!)!;
      const sanitizedEsc = buildCloudApprovalSummary("click", rawEscRecord.actionType, rawEscRecord.targetSummary);
      expect(sanitizedEsc).toContain("from https://cdn-redirect.example.com via https://photos.example.com");
      expect(sanitizedEsc.length).toBeLessThanOrEqual(200);
      store.decideApproval(askEscApprovalId!, "approved");
      const askEscResult = await executeInteraction({
        tab: askRedirectTab(),
        policy,
        store,
        homeDir,
        action: {
          type: "capture_download",
          selector: "#ask-redir-btn",
          maxBytes: askEscRequestedMax,
          approvalId: askEscApprovalId,
        },
      });
      expect(askEscResult.executed).toBe(true);
      expect(askEscResult.downloadReceipt?.bytes).toBe(twoMb);

      // 11b. Reverse threshold mismatch: 1 MiB initiating threshold -> 5 MiB (or unlimited null) CDN threshold
      // with declared 2 MiB download MUST pass header-time check without inflated approval or error!
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: "https://photos.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      const snapRevThresh = store.controls.read();
      store.controls.save(snapRevThresh.revision, {
        ...snapRevThresh.controls,
        sites: {
          "https://photos.example.com": { files: true, maxStagingFileBytes: 1024 * 1024 },
          "https://cdn-redirect.example.com": { files: true, maxStagingFileBytes: 5 * 1024 * 1024 },
        },
      });
      let resolvedCdnHeaderCap: number | null | undefined;
      const revTab = makeInteractTab({
        pageUrl: "https://photos.example.com/album",
        download: {
          ...makeStreamingDownload("rev-2mb.mp4", twoMb).download,
          url: () => "https://cdn-redirect.example.com/rev-2mb.mp4",
          sourceFrameUrl: "https://photos.example.com/album",
        },
      });
      const origArm = revTab.interceptor.armDownloadCapture;
      revTab.interceptor.armDownloadCapture = (t, cap, resolveCap) => {
        resolvedCdnHeaderCap = resolveCap?.("https://cdn-redirect.example.com/rev-2mb.mp4");
        return origArm(t, resolvedCdnHeaderCap ?? cap);
      };
      const revResult = await executeInteraction({
        tab: revTab,
        policy,
        store,
        homeDir,
        action: { type: "capture_download", selector: "#rev-btn" },
      });
      expect(resolvedCdnHeaderCap).toBe(5 * 1024 * 1024);
      expect(revResult.executed).toBe(true);
      expect(revResult.downloadReceipt?.bytes).toBe(twoMb);

      // 11c. Long-origin (>190 chars combined) Ask-mode redirect approval MUST work cleanly via fixed-length
      // `dual:<initHash>:<srcHash>` binding (zero dependence on truncated targetSummary prose), and cloud
      // sanitizer MUST NEVER fabricate a mid-hostname truncated origin!
      const longInitOrigin =
        "https://photos-gallery-portal-prod-01.workspace-alpha.region-west-02.example-organization-cloud.com";
      const longCdnOrigin =
        "https://media-storage-delivery-node-01.archive-beta.region-east-03.example-cdn-infrastructure.com";
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: longInitOrigin,
        readAllowed: true,
        interactMode: "approve",
      });
      store.upsertPolicy({
        clientId: client.id,
        profileId: "work",
        origin: longCdnOrigin,
        readAllowed: true,
        interactMode: "allow",
      });
      const snapLong = store.controls.read();
      store.controls.save(snapLong.revision, {
        ...snapLong.controls,
        sites: {
          ...snapLong.controls.sites,
          [longInitOrigin]: { files: true, maxStagingFileBytes: 5 * 1024 * 1024 },
          [longCdnOrigin]: { files: true, maxStagingFileBytes: 1024 * 1024 },
        },
      });
      const longRedirTab = () =>
        makeInteractTab({
          pageUrl: `${longInitOrigin}/album`,
          download: {
            ...makeStreamingDownload("long-origin-2mb.mp4", twoMb).download,
            url: () => `${longCdnOrigin}/long-origin-2mb.mp4`,
            sourceFrameUrl: `${longInitOrigin}/album`,
          },
        });
      let longClickApprovalId: string | undefined;
      try {
        await executeInteraction({
          tab: longRedirTab(),
          policy,
          store,
          homeDir,
          action: { type: "capture_download", selector: "#long-redir-btn" },
        });
        throw new Error("Expected APPROVAL_REQUIRED");
      } catch (err) {
        longClickApprovalId = (err as HansonError).details?.approvalId as string;
      }
      store.decideApproval(longClickApprovalId!, "approved");
      let longEscApprovalId: string | undefined;
      let longEscMax: number | undefined;
      try {
        await executeInteraction({
          tab: longRedirTab(),
          policy,
          store,
          homeDir,
          action: { type: "capture_download", selector: "#long-redir-btn", approvalId: longClickApprovalId },
        });
        throw new Error("Expected LARGE_FILE_APPROVAL_REQUIRED");
      } catch (err) {
        const he = err as HansonError;
        expect(he.details?.reasonCode).toBe("LARGE_FILE_APPROVAL_REQUIRED");
        longEscApprovalId = he.details?.approvalId as string;
        longEscMax = he.details?.requestedMaxBytes as number;
      }
      const longRawRec = store.getApproval(longEscApprovalId!)!;
      expect(longRawRec.targetSummary.length).toBe(240); // Truncated in SQLite, yet authorization STILL succeeds!
      const longSanitized = buildCloudApprovalSummary("click", longRawRec.actionType, longRawRec.targetSummary);
      expect(longSanitized).toBe("Large file download (2.0 MiB > 1.0 MiB auto-allow) on approved origin");
      store.decideApproval(longEscApprovalId!, "approved");
      const longResult = await executeInteraction({
        tab: longRedirTab(),
        policy,
        store,
        homeDir,
        action: {
          type: "capture_download",
          selector: "#long-redir-btn",
          maxBytes: longEscMax,
          approvalId: longEscApprovalId,
        },
      });
      expect(longResult.executed).toBe(true);
      expect(longResult.downloadReceipt?.bytes).toBe(twoMb);
    } finally {
      store.close();
    }
  }, 30_000);

  it("handles crash-safe pending provenance reconciliation, inactive-profile sweep, zero-copy adoption, async chunk reads, and persisted download receipts (HH-56, HH-62, Opt #2)", async () => {
    const homeDir = makeTempDir("hh56-hh62-");
    const profileDir = path.join(homeDir, "staging", "inactive-prof");
    fs.mkdirSync(profileDir, { recursive: true });
    const manifestPath = path.join(profileDir, ".hansonhub-provenance.json");

    // 1. HH-56: Crash between pending manifest write and rename leaves finalized file with matching digest.
    const payload = Buffer.from("crash-safe-payload-bytes-2026");
    const sha256 = crypto.createHash("sha256").update(payload).digest("hex");
    const finalizedName = "1700000000001-deadbeef-report.bin";
    const missingName = "1700000000002-beefdead-missing.bin";
    const tamperedName = "1700000000003-cafebabe-tampered.bin";
    fs.writeFileSync(path.join(profileDir, finalizedName), payload);
    fs.writeFileSync(path.join(profileDir, tamperedName), Buffer.from("wrong-content"));
    const expiredAt = new Date(Date.now() - 60_000).toISOString();
    const futureAt = new Date(Date.now() + 3_600_000).toISOString();
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        [finalizedName]: {
          clientId: "cli-1",
          origin: "https://files.example.com",
          managed: true,
          status: "pending",
          sizeBytes: payload.length,
          sha256,
          expiresAt: futureAt,
        },
        [missingName]: {
          clientId: "cli-1",
          origin: "https://files.example.com",
          managed: true,
          status: "pending",
          sizeBytes: 12,
          sha256: "a".repeat(64),
          expiresAt: futureAt,
        },
        [tamperedName]: {
          clientId: "cli-1",
          origin: "https://files.example.com",
          managed: true,
          status: "pending",
          sizeBytes: payload.length,
          sha256,
          expiresAt: futureAt,
        },
        "1700000000004-11111111-expired.bin": {
          clientId: "cli-1",
          origin: "https://files.example.com",
          managed: true,
          status: "published",
          expiresAt: expiredAt,
        },
      }),
    );
    fs.writeFileSync(path.join(profileDir, "1700000000004-11111111-expired.bin"), "old");
    fs.writeFileSync(path.join(profileDir, "manual-keep.txt"), "keep-me");
    const orphanTmp = path.join(profileDir, ".hansonhub-provenance.json.tmp.9999.abcdef123456");
    fs.writeFileSync(orphanTmp, "{");
    const oldTime = new Date(Date.now() - 60 * 60 * 1000);
    fs.utimesSync(orphanTmp, oldTime, oldTime);

    // Listing reconciles matching pending entry to published, drops missing pending, keeps tampered denied.
    const listed = listProfileStagedFiles(homeDir, "inactive-prof", "cli-1", () => true);
    expect(listed.map((f) => f.filename)).toEqual([finalizedName]);

    const manifestAfter = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, { status?: string }>;
    expect(manifestAfter[finalizedName]?.status).toBe("published");
    expect(missingName in manifestAfter).toBe(false);
    expect(manifestAfter[tamperedName]?.status).toBe("pending");

    // 2. Opt #2: Async chunk read works cleanly and returns exact bytes.
    const asyncChunk = await readProfileStagedFileChunkAsync({
      homeDir,
      profileId: "inactive-prof",
      stagingPath: finalizedName,
      clientId: "cli-1",
      canReadOrigin: () => true,
    });
    if (!("base64" in asyncChunk) || asyncChunk.base64 === undefined) {
      throw new Error("Expected base64 chunk payload");
    }
    expect(Buffer.from(asyncChunk.base64, "base64").equals(payload)).toBe(true);

    // 3. HH-62: Inactive-profile sweep removes expired managed capture and orphaned .tmp, keeps manual file.
    const sweep = sweepAllExpiredStagingProfiles(homeDir);
    expect(sweep.profilesScanned).toBe(1);
    expect(sweep.removedFiles).toBe(2);
    expect(fs.existsSync(path.join(profileDir, "manual-keep.txt"))).toBe(true);
    expect(fs.existsSync(orphanTmp)).toBe(false);
    expect(fs.existsSync(path.join(profileDir, "1700000000004-11111111-expired.bin"))).toBe(false);

    // 4. Streaming capture path enforces exact SHA-256 and persists owner-bound "running" journal before start.
    const streamBytes = Buffer.from("live-monitored-streaming-capture-bytes");
    const streamExpectedSha = crypto.createHash("sha256").update(streamBytes).digest("hex");
    const streamedReceipt = await saveCapturedDownload({
      homeDir,
      profileId: "work",
      clientId: "cli-1",
      origin: "https://files.example.com",
      diskReserveBytes: 0,
      download: {
        isNativeBrowserDownload: true,
        suggestedFilename: () => "streamed.bin",
        createReadStream: async () => Readable.from([streamBytes]),
        cancel: async () => {},
        delete: async () => {},
        subscribeProgress: () => () => {},
      },
    });
    expect(streamedReceipt.bytes).toBe(streamBytes.length);
    expect(streamedReceipt.sha256).toBe(streamExpectedSha);

    // 5. Rotating sweep cursor visits every profile directory when count exceeds maxProfiles.
    const cursorHome = makeTempDir("hh-sweep-cursor-");
    for (let i = 0; i < 5; i += 1) {
      const pDir = path.join(cursorHome, "staging", `prof-${String(i).padStart(2, "0")}`);
      fs.mkdirSync(pDir, { recursive: true });
      const expName = `170000000000${i}-aaaaaaaa-exp.bin`;
      fs.writeFileSync(path.join(pDir, expName), "expired");
      fs.writeFileSync(
        path.join(pDir, ".hansonhub-provenance.json"),
        JSON.stringify({
          [expName]: {
            clientId: "cli-1",
            origin: "https://files.example.com",
            managed: true,
            status: "published",
            expiresAt: expiredAt,
          },
        }),
      );
    }
    const sweep1 = sweepAllExpiredStagingProfiles(cursorHome, { maxProfiles: 2 });
    const sweep2 = sweepAllExpiredStagingProfiles(cursorHome, { maxProfiles: 2 });
    const sweep3 = sweepAllExpiredStagingProfiles(cursorHome, { maxProfiles: 2 });
    expect(sweep1.removedFiles).toBe(2);
    expect(sweep2.removedFiles).toBe(2);
    expect(sweep3.removedFiles).toBe(1);

    // 6. HH-62: Persisted owner-bound receipt journal is written atomically and readable by downloadStatus,
    // including pre-start "running" entries recognized as "interrupted" after restart.
    const jobId = startDownloadJob(
      { homeDir, clientId: "cli-1", profileId: "work", origin: "https://files.example.com" },
      async () => streamedReceipt,
    );
    await Bun.sleep(30);
    const status = downloadStatus(
      jobId,
      { homeDir, clientId: "cli-1", profileId: "work" },
      (o) => o === "https://files.example.com",
    );
    expect(status).toEqual({ status: "completed", downloadReceipt: streamedReceipt });
    const journalPath = path.join(homeDir, "staging", ".hansonhub-download-receipts.json");
    expect(fs.existsSync(journalPath)).toBe(true);
    const journalEntries = JSON.parse(fs.readFileSync(journalPath, "utf8")) as Array<{
      id: string;
      homeDir: string;
      clientId: string;
      profileId: string;
      origin: string;
      finishedAt: number;
      result: unknown;
    }>;
    expect(journalEntries.some((e) => e.id === jobId)).toBe(true);

    // Simulate a daemon restart mid-download by injecting a persisted "running" entry.
    const crashedJobId = "99999999-9999-4999-8999-999999999999";
    journalEntries.push({
      id: crashedJobId,
      homeDir,
      clientId: "cli-1",
      profileId: "work",
      origin: "https://files.example.com",
      finishedAt: Date.now(),
      result: { status: "running", startedAt: Date.now() },
    });
    fs.writeFileSync(journalPath, JSON.stringify(journalEntries));
    expect(
      downloadStatus(
        crashedJobId,
        { homeDir, clientId: "cli-1", profileId: "work" },
        (o) => o === "https://files.example.com",
      ),
    ).toEqual({
      status: "interrupted",
      reasonCode: "DOWNLOAD_INTERRUPTED",
      retry: false,
    });
    expect(() =>
      downloadStatus(crashedJobId, { homeDir, clientId: "cli-other", profileId: "work" }, () => true),
    ).toThrow(/Download unavailable/);

    // Unauthorized client still denied.
    expect(() =>
      downloadStatus(jobId, { homeDir, clientId: "cli-other", profileId: "work" }, () => true),
    ).toThrow(/Download unavailable/);
  }, 15_000);
});
