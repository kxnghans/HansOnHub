import { expect, test } from "bun:test";
import { ResidentMemoryWindow } from "../../../src/server/runtime-health";

test("daemon RSS trend bounds samples and reports movement separately from a single reading", () => {
  const trend = new ResidentMemoryWindow();
  const mib = 1024 * 1024;
  expect(trend.summary(0)).toBeNull();
  trend.observe(80 * mib, 0);
  trend.observe(20 * mib, 8);
  expect(trend.summary(9)?.deltaMiB).toBeNull();
  for (let i = 1; i <= 31; i++) trend.observe((i === 2 ? 150 : 100) * mib, i * 30_000);
  expect(trend.summary(930_000)).toEqual({
    samples: 31, spanSeconds: 900, latestMiB: 100, peakMiB: 150, deltaMiB: 0,
  });
  expect(trend.summary(960_000)?.deltaMiB).toBe(-50);
  trend.observe(110.25 * mib, 990_000);
  expect(trend.summary(990_000)?.deltaMiB).toBe(10.3);
  expect(trend.summary(2_000_000)).toBeNull();
  trend.observe(mib, 2_000_000);
  expect(trend.summary(1)).toBeNull();
});
