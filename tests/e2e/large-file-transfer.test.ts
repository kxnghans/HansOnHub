import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { ClientTabManager } from "../../src/browser/tab-manager";
import { downloadStatus } from "../../src/browser/download-jobs";
import { PlaywrightBrowserRuntime } from "../../src/browser/runtime";
import { forceKillPid, removeTempDirWithRetry } from "../helpers/test-cleanup";
import { PolicyEvaluator } from "../../src/core/policy";
import { SqliteStateStore } from "../../src/core/store";

const previousLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
const previousReserve = process.env.HANSONHUB_STAGING_DISK_RESERVE_BYTES;

function buildPatternChunk(size = 1024 * 1024): Buffer {
  // Repeat a 4 KiB binary LCG unit covering full 0x00..0xFF byte values so SHA-256 catches
  // any truncation/corruption while avoiding 100%+ CPU JSON-RPC blowup on 637 MB CI uploads.
  const unit = Buffer.alloc(4096);
  for (let i = 0; i < unit.length; i += 4) {
    unit.writeUInt32BE((i * 1103515245 + 12345) >>> 0, i);
  }
  const buf = Buffer.alloc(size);
  for (let off = 0; off < size; off += unit.length) {
    unit.copy(buf, off, 0, Math.min(unit.length, size - off));
  }
  return buf;
}

const PATTERN_1MB = buildPatternChunk(1024 * 1024);

function expectedHashForBytes(totalBytes: number): string {
  const h = crypto.createHash("sha256");
  let rem = totalBytes;
  while (rem > 0) {
    const slice = rem >= PATTERN_1MB.byteLength ? PATTERN_1MB : PATTERN_1MB.subarray(0, rem);
    h.update(slice);
    rem -= slice.byteLength;
  }
  return h.digest("hex");
}

function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ server: http.Server; origin: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to bind server"));
        return;
      }
      resolve({ server, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe("Real Chromium Photos -> Node Disk -> Detached Drive FileChooser E2E (22 MB, 54 MB, 637 MB)", () => {
  let photosServer: http.Server;
  let photosOrigin: string;
  let driveServer: http.Server;
  let driveOrigin: string;
  let lastUploadedBytes = 0;
  let lastUploadedSha256 = "";
  let resolveUploadDone: ((result: { bytes: number; sha256: string }) => void) | null = null;
  let uploadDonePromise: Promise<{ bytes: number; sha256: string }> = Promise.resolve({
    bytes: 0,
    sha256: "",
  });
  const resetUploadWaiter = () => {
    lastUploadedBytes = 0;
    lastUploadedSha256 = "";
    uploadDonePromise = new Promise((resolve) => {
      resolveUploadDone = resolve;
    });
  };

  beforeAll(async () => {
    process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
    process.env.HANSONHUB_STAGING_DISK_RESERVE_BYTES = String(64 * 1024 * 1024);

    // Simulated Google Photos source streaming real attachment downloads of any requested byte length.
    const photos = await startServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/download") {
        const sizeBytes = Number(url.searchParams.get("bytes") ?? "1048576");
        const name = url.searchParams.get("name") ?? "clip.mp4";
        res.writeHead(200, {
          "content-type": "application/octet-stream",
          "content-disposition": `attachment; filename="${name}"`,
          "content-length": String(sizeBytes),
        });
        let remaining = sizeBytes;
        const pump = () => {
          while (remaining > 0) {
            const slice =
              remaining >= PATTERN_1MB.byteLength ? PATTERN_1MB : PATTERN_1MB.subarray(0, remaining);
            remaining -= slice.byteLength;
            if (!res.write(slice)) {
              res.once("drain", pump);
              return;
            }
          }
          res.end();
        };
        pump();
        return;
      }

      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Photos Source</title></head><body>
        <h1>Photos Library</h1>
        <a id="dl-22" href="/download?bytes=${22 * 1024 * 1024}&name=clip-22mb.mp4">Download 22 MB</a>
        <a id="dl-54" href="/download?bytes=${54 * 1024 * 1024}&name=clip-54mb.mp4">Download 54 MB</a>
        <a id="dl-637" href="/download?bytes=${637 * 1024 * 1024}&name=piano-637mb.mp4">Download 637 MB</a>
      </body></html>`);
    });
    photosServer = photos.server;
    photosOrigin = photos.origin;

    let uploadHash: crypto.Hash | null = null;
    // Simulated Google Drive destination using a DETACHED dynamically created <input type="file">
    // triggered by a button click and uploading in 8 MiB resumable chunks (matching Google Drive's
    // real web uploader) — the exact SPA chooser pattern that previously failed at 53.7 MB.
    const drive = await startServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "POST" && url.pathname === "/upload/init") {
        lastUploadedBytes = 0;
        lastUploadedSha256 = "";
        uploadHash = crypto.createHash("sha256");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.method === "PUT" && url.pathname === "/upload/chunk") {
        const isFinal = url.searchParams.get("final") === "1";
        req.on("data", (chunk: Buffer) => {
          lastUploadedBytes += chunk.byteLength;
          uploadHash?.update(chunk);
        });
        req.on("end", () => {
          if (isFinal && uploadHash) {
            lastUploadedSha256 = uploadHash.digest("hex");
            uploadHash = null;
            resolveUploadDone?.({ bytes: lastUploadedBytes, sha256: lastUploadedSha256 });
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ bytes: lastUploadedBytes, sha256: lastUploadedSha256 }));
        });
        return;
      }

      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Drive Destination</title></head><body>
        <h1>My Drive</h1>
        <button id="drive-upload-btn" type="button">File upload</button>
        <div id="upload-result">idle</div>
        <script>
          document.getElementById("drive-upload-btn").addEventListener("click", () => {
            // Detached dynamic input (never appended to document) matching Google Drive's chooser.
            const input = document.createElement("input");
            input.type = "file";
            input.addEventListener("change", async () => {
              const file = input.files && input.files[0];
              if (!file) return;
              document.getElementById("upload-result").textContent = "uploading:" + file.size;
              await fetch("/upload/init", { method: "POST" });
              const CHUNK = 8 * 1024 * 1024;
              let lastData = { bytes: 0, sha256: "" };
              for (let off = 0; off < file.size; off += CHUNK) {
                const end = Math.min(file.size, off + CHUNK);
                const isFinal = end >= file.size ? "1" : "0";
                const resp = await fetch("/upload/chunk?final=" + isFinal, {
                  method: "PUT",
                  body: file.slice(off, end),
                });
                lastData = await resp.json();
              }
              document.getElementById("upload-result").textContent =
                "uploaded:" + lastData.bytes + ":" + lastData.sha256;
            });
            input.click();
          });
        </script>
      </body></html>`);
    });
    driveServer = drive.server;
    driveOrigin = drive.origin;
  });

  const trackedDirs = new Set<string>();
  const trackedPids = new Set<number>();

  afterAll(async () => {
    for (const pid of trackedPids) await forceKillPid(pid, 1_000);
    trackedPids.clear();
    for (const dir of trackedDirs) await removeTempDirWithRetry(dir);
    trackedDirs.clear();
    if (previousLoopback === undefined) delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
    else process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = previousLoopback;
    if (previousReserve === undefined) delete process.env.HANSONHUB_STAGING_DISK_RESERVE_BYTES;
    else process.env.HANSONHUB_STAGING_DISK_RESERVE_BYTES = previousReserve;

    await new Promise<void>((resolve) => photosServer.close(() => resolve()));
    await new Promise<void>((resolve) => driveServer.close(() => resolve()));
  });

  it(
    "transfers 22 MB, 54 MB (past 53.7 MB chooser failure), and 637 MB piano clip end-to-end with exact SHA-256 and flat receipts",
    async () => {
      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-e2e-large-"));
      trackedDirs.add(workDir);
      const homeDir = path.join(workDir, "home");
      fs.mkdirSync(homeDir, { recursive: true });
      const store = new SqliteStateStore(path.join(homeDir, "state.db"));
      const policy = new PolicyEvaluator(store);
      const runtime = new PlaywrightBrowserRuntime({ homeDir, policy, store, paceMinIntervalMs: 0 });
      let mediaPid: number | null = null;

      try {
        store.createProfile({
          id: "media",
          name: "Media Transfer",
          userDataDir: path.join(homeDir, "profiles", "media"),
          stagingEnabled: true,
        });
        const { client } = store.createClient("Media Agent");
        store.upsertPolicy({
          clientId: client.id,
          profileId: "media",
          origin: photosOrigin,
          readAllowed: true,
          interactMode: "allow",
        });
        store.upsertPolicy({
          clientId: client.id,
          profileId: "media",
          origin: driveOrigin,
          readAllowed: true,
          interactMode: "allow",
        });

        const launchedMedia = await runtime.launchProfile("media", { headless: true });
        mediaPid = launchedMedia.pid;
        trackedPids.add(mediaPid);

        const transfers = [
          { selector: "#dl-22", bytes: 22 * 1024 * 1024, asyncMode: false },
          { selector: "#dl-54", bytes: 54 * 1024 * 1024, asyncMode: true },
          { selector: "#dl-637", bytes: 637 * 1024 * 1024, asyncMode: true },
        ];

        for (const item of transfers) {
          resetUploadWaiter();
          const expectedSha = expectedHashForBytes(item.bytes);

          await runtime.navigate(client.id, "media", `${photosOrigin}/`);

          let stagingPath: string;
          if (!item.asyncMode) {
            const cap = await runtime.interact(client.id, "media", {
              type: "capture_download",
              selector: item.selector,
            });
            expect(cap.executed).toBe(true);
            expect(cap.downloadReceipt?.bytes).toBe(item.bytes);
            expect(cap.downloadReceipt?.sha256).toBe(expectedSha);
            expect(JSON.stringify(cap).length).toBeLessThan(4096);
            stagingPath = cap.downloadReceipt!.stagingRelativePath;
          } else {
            const started = await runtime.interact(client.id, "media", {
              type: "capture_download",
              selector: item.selector,
              async: true,
            });
            expect(started.executed).toBe(true);
            expect(started.downloadId).toBeDefined();
            expect(JSON.stringify(started).length).toBeLessThan(4096);

            let receipt: { bytes: number; sha256: string; stagingRelativePath: string } | null = null;
            const deadline = Date.now() + 60_000;
            while (Date.now() < deadline) {
              const st = downloadStatus(
                started.downloadId!,
                { homeDir, clientId: client.id, profileId: "media" },
                () => true,
              );
              expect(JSON.stringify(st).length).toBeLessThan(4096);
              if (st.status === "completed") {
                receipt = st.downloadReceipt;
                break;
              }
              if (st.status === "failed") {
                throw new Error(`Async capture failed: ${st.reasonCode}`);
              }
              await Bun.sleep(150);
            }
            expect(receipt).not.toBeNull();
            expect(receipt!.bytes).toBe(item.bytes);
            expect(receipt!.sha256).toBe(expectedSha);
            stagingPath = receipt!.stagingRelativePath;
          }

          // Upload directly from node staging through Google Drive's detached dynamic FileChooser!
          await runtime.navigate(client.id, "media", `${driveOrigin}/`);
          const up = await runtime.interact(client.id, "media", {
            type: "upload_file",
            selector: "#drive-upload-btn",
            stagingPath,
          });
          expect(up.executed).toBe(true);
          expect(up.uploadReceipt?.method).toBe("file_chooser");
          expect(up.uploadReceipt?.files[0]?.bytes).toBe(item.bytes);
          expect(JSON.stringify(up).length).toBeLessThan(4096);

          // Wait deterministically for the final upload chunk on the server + rendered page receipt (no fixed polling sleep).
          let uploadTimer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              uploadDonePromise,
              new Promise<never>((_, reject) => {
                uploadTimer = setTimeout(() => reject(new Error("Timed out waiting for chunked upload")), 120_000);
              }),
            ]);
          } finally {
            if (uploadTimer) clearTimeout(uploadTimer);
          }
          expect(lastUploadedBytes).toBe(item.bytes);
          expect(lastUploadedSha256).toBe(expectedSha);

          await runtime.interact(client.id, "media", {
            type: "wait",
            selector: "#upload-result",
            text: `uploaded:${item.bytes}:${expectedSha}`,
            timeoutMs: 10_000,
          });
          const verifiedPage = await runtime.readPage(client.id, "media");
          expect(verifiedPage.text).toContain(`uploaded:${item.bytes}:${expectedSha}`);

          // Clean staged file between sizes to keep tmp disk usage tidy.
          fs.rmSync(path.join(homeDir, "staging", stagingPath), { force: true });
        }
      } finally {
        await runtime.stopProfileBrowser("media").catch(() => {});
        await runtime.detachAll().catch(() => {});
        if (mediaPid) {
          await forceKillPid(mediaPid, 1_000);
          trackedPids.delete(mediaPid);
        }
        store.close();
        await removeTempDirWithRetry(workDir);
        trackedDirs.delete(workDir);
      }
    },
    240_000,
  );

  it(
    "enforces real Chromium native-fallback GUID progress limits and cross-origin iframe data: provenance",
    async () => {
      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-e2e-native-"));
      trackedDirs.add(workDir);
      const homeDir = path.join(workDir, "home");
      fs.mkdirSync(homeDir, { recursive: true });
      const store = new SqliteStateStore(path.join(homeDir, "state.db"));
      const policy = new PolicyEvaluator(store);
      const runtime = new PlaywrightBrowserRuntime({ homeDir, policy, store, paceMinIntervalMs: 0 });
      let nativePid: number | null = null;

      // Cross-origin iframe server on localhost (different origin from 127.0.0.1) with Files disabled.
      const iframeSrv = await startServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><body>
          <a id="iframe-data-dl" download="iframe-secret.txt" href="data:text/plain,iframe-secret">iframe dl</a>
          <script>
            window.addEventListener("message", (ev) => {
              if (ev.data === "trigger-iframe-dl") {
                document.getElementById("iframe-data-dl").click();
              }
            });
            window.parent.postMessage("iframe-ready", "*");
          </script>
        </body></html>`);
      });
      const iframePort = (iframeSrv.server.address() as { port: number }).port;
      const iframeOrigin = `http://localhost:${iframePort}`;

      const nativeSrv = await startServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><head><title>Native Fallback Test</title></head><body>
          <a id="blob-2mb" download="blob-2mb.bin">Blob 2MB</a>
          <a id="blob-8mb" download="blob-8mb.bin">Blob 8MB</a>
          <label><input id="agree" type="checkbox" style="position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden">Test checkbox <a href="#terms">Terms</a></label>
          <button id="del" type="button" onclick="this.remove()"><span>Delete item</span></button>
          <button id="deleted" type="button">Deleted items</button>
          <a id="main-data" download="main-note.txt" >Main Data</a>
          <button id="trigger-iframe" type="button">Trigger Iframe Data Download</button>
          <iframe id="xframe" src="${iframeOrigin}/frame"></iframe>
          <div id="harness-ready">booting</div>
          <script>
            function makeBlobUrl(bytes) {
              const arr = new Uint8Array(bytes);
              for (let i = 0; i < arr.length; i += 4096) arr[i] = (i >>> 12) & 0xff;
              return URL.createObjectURL(new Blob([arr], { type: "application/octet-stream" }));
            }
            document.getElementById("main-data").href = "data:application/octet-stream;base64," + "QUJD".repeat(1048576);
            document.getElementById("blob-2mb").href = makeBlobUrl(${2 * 1024 * 1024});
            document.getElementById("blob-8mb").href = makeBlobUrl(${8 * 1024 * 1024});
            window.addEventListener("message", (ev) => {
              if (ev.data === "iframe-ready") {
                document.getElementById("harness-ready").textContent = "READY";
              }
            });
            document.getElementById("trigger-iframe").addEventListener("click", () => {
              document.getElementById("xframe").contentWindow.postMessage("trigger-iframe-dl", "*");
            });
          </script>
        </body></html>`);
      });

      try {
        store.createProfile({
          id: "native",
          name: "Native Fallback",
          userDataDir: path.join(homeDir, "profiles", "native"),
          stagingEnabled: true,
        });
        const { client } = store.createClient("Native Agent");
        store.upsertPolicy({
          clientId: client.id,
          profileId: "native",
          origin: nativeSrv.origin,
          readAllowed: true,
          interactMode: "allow",
        });
        store.upsertPolicy({
          clientId: client.id,
          profileId: "native",
          origin: iframeOrigin,
          readAllowed: true,
          interactMode: "allow",
        });
        // Disable Files on the cross-origin iframe origin while keeping Files enabled on the parent origin.
        const snap = store.controls.read();
        store.controls.save(snap.revision, {
          ...snap.controls,
          hub: { ...snap.controls.hub, files: true },
          sites: { [iframeOrigin]: { files: false } },
        });

        const launchedNative = await runtime.launchProfile("native", { headless: true });
        nativePid = launchedNative.pid;
        trackedPids.add(nativePid);
        await runtime.navigate(client.id, "native", `${nativeSrv.origin}/`);
        await runtime.interact(client.id, "native", {
          type: "wait",
          selector: "#harness-ready",
          text: "READY",
          timeoutMs: 5_000,
        });

        // Prove browser telemetry works independently of deprecated Page events.
        const { tabs } = runtime as unknown as { tabs: ClientTabManager };
        const tab = tabs.getExistingTab("native", client.id)!;
        for (const type of ["check", "check", "uncheck"] as const) {
          const result = await runtime.interact(client.id, "native", { type, selector: "#agree" });
          expect(result.executed).toBe(true);
          expect(await tab.page.locator("#agree").isChecked()).toBe(type === "check");
        }
        expect(tab.page.url()).not.toContain("#terms");
        await expect(runtime.interact(client.id, "native", { type: "click", selector: "#del span" }))
          .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
        expect((await runtime.interact(client.id, "native", { type: "click", selector: "#deleted" })).executed).toBe(true);
        const deleteButton = tab.page.locator("#del");
        await deleteButton.focus();
        await expect(runtime.interact(client.id, "native", { type: "press", selector: "", key: "Enter" }))
          .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
        const box = (await deleteButton.boundingBox())!;
        await expect(runtime.interact(client.id, "native", { type: "click", selector: "", x: Math.floor(box.x + 2), y: Math.floor(box.y + 2) }))
          .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
        expect(await deleteButton.count()).toBe(1);
        const current = store.controls.read();
        store.controls.save(current.revision, {
          ...current.controls, hub: { ...current.controls.hub, submitAndDelete: true },
        });
        expect((await runtime.interact(client.id, "native", { type: "click", selector: "#del" })).executed).toBe(true);
        expect(await deleteButton.count()).toBe(0);
        const { cdpSession } = tab.interceptor as unknown as {
          cdpSession: { removeAllListeners(event: string): void };
        };
        cdpSession.removeAllListeners("Page.downloadWillBegin");
        cdpSession.removeAllListeners("Page.downloadProgress");

        // 1. Real Chromium native blob: download (2 MiB) succeeds via GUID-correlated telemetry.
        const blobOk = await runtime.interact(client.id, "native", {
          type: "capture_download",
          selector: "#blob-2mb",
        });
        expect(blobOk.executed).toBe(true);
        expect(blobOk.downloadReceipt?.bytes).toBe(2 * 1024 * 1024);

        // 2. Real Chromium native blob: download exceeding maxBytes (8 MiB vs 1 MiB cap) cancels fail-closed.
        await expect(
          runtime.interact(client.id, "native", {
            type: "capture_download",
            selector: "#blob-8mb",
            maxBytes: 1024 * 1024,
          }),
        ).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          details: { reasonCode: "DOWNLOAD_TOO_LARGE" },
        });

        // 3. Real Chromium main-frame data: download succeeds via verified CDP frameId provenance.
        const mainData = await runtime.interact(client.id, "native", {
          type: "capture_download",
          selector: "#main-data",
        });
        expect(mainData.executed).toBe(true);
        expect(mainData.downloadReceipt?.bytes).toBe(3 * 1024 * 1024);

        // 4. Real Chromium cross-origin OOPIF iframe data: download MUST fail closed (never attributed to parent page).
        await expect(
          runtime.interact(client.id, "native", {
            type: "capture_download",
            selector: "#trigger-iframe",
          }),
        ).rejects.toMatchObject({
          code: "ORIGIN_NOT_ALLOWED",
          details: { reasonCode: "ORIGIN_NOT_ALLOWED" },
        });
        const stagedNativeFiles = fs.readdirSync(path.join(homeDir, "staging", "native"));
        expect(stagedNativeFiles.some((f) => f.includes("iframe-secret"))).toBe(false);
      } finally {
        await runtime.stopProfileBrowser("native").catch(() => {});
        await runtime.detachAll().catch(() => {});
        if (nativePid) {
          await forceKillPid(nativePid, 1_000);
          trackedPids.delete(nativePid);
        }
        await new Promise<void>((resolve) => nativeSrv.server.close(() => resolve()));
        await new Promise<void>((resolve) => iframeSrv.server.close(() => resolve()));
        store.close();
        await removeTempDirWithRetry(workDir);
        trackedDirs.delete(workDir);
      }
    },
    60_000,
  );
});
