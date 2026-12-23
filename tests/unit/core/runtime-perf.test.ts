import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../../src/core/db";

describe("SQLite runtime performance & bounded RAM pragmas", () => {
  test("configures MEMORY temp_store, 4 MiB cache_size, and 32 MiB mmap_size on file-backed DB", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hoh-runtime-perf-"));
    const dbPath = path.join(dir, "state.sqlite");
    const db = openDatabase(dbPath);
    try {
      const tempStore = db.query<{ temp_store: number }, []>("PRAGMA temp_store;").get();
      const cacheSize = db.query<{ cache_size: number }, []>("PRAGMA cache_size;").get();
      const mmapSize = db.query<{ mmap_size: number }, []>("PRAGMA mmap_size;").get();

      // temp_store=2 means MEMORY.
      expect(tempStore?.temp_store).toBe(2);
      expect(cacheSize?.cache_size).toBe(-4000);
      expect(mmapSize?.mmap_size).toBe(33554432);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
