import { describe, expect, test } from "bun:test";
import { superviseServiceChild } from "../../../src/cli/service-supervisor";

describe("Windows service supervision", () => {
  test("waits after watchdog exit and stops on clean operator exit", async () => {
    const exits = [75, 0];
    const delays: number[] = [];
    const code = await superviseServiceChild({
      runChild: async () => exits.shift() ?? 99,
      sleep: async (ms) => { delays.push(ms); },
    });
    expect(code).toBe(0);
    expect(delays).toEqual([1000]);
    expect(exits).toHaveLength(0);
  });

  test("backs off and stops after five retries in a minute", async () => {
    let elapsed = 0;
    let runs = 0;
    const delays: number[] = [];
    const code = await superviseServiceChild({
      runChild: async () => { runs += 1; return 1; },
      now: () => elapsed,
      sleep: async (ms) => { delays.push(ms); elapsed += ms; },
    });
    expect(code).toBe(1);
    expect(runs).toBe(6);
    expect(delays).toEqual([1000, 2000, 4000, 8000, 10000]);
  });

  test("does not count old exits toward the crash loop cap", async () => {
    let loops = 0;
    let elapsed = 0;
    const delays: number[] = [];
    const code = await superviseServiceChild({
      runChild: async () => { elapsed += 120_000; return ++loops < 8 ? 75 : 0; },
      now: () => elapsed,
      sleep: async (ms) => { delays.push(ms); },
    });
    expect(code).toBe(0);
    expect(delays).toEqual(Array(7).fill(1000));
  });
});

test("an uninstall stop request during backoff suppresses the pending restart", async () => {
  let stopped = false;
  let runs = 0;
  const result = await superviseServiceChild({
    runChild: async () => { runs += 1; return 75; },
    sleep: async () => { stopped = true; },
    shouldStop: () => stopped,
  });
  expect(result).toBe(0);
  expect(runs).toBe(1);
});
