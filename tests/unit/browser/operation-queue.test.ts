import { expect, test } from "bun:test";
import { OperationQueue, withOperationDeadline } from "../../../src/browser/runtime/operation-queue";
import { assertRequestNotAborted, getActiveRequestSignal, mcpRequestSignal } from "../../../src/core/recovery";

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { open, wait };
}

test("timeout retains both tab and profile write ownership through late settlement", async () => {
  const tabs = new OperationQueue(), writes = new OperationQueue();
  const blocked = gate();
  const events: string[] = [];
  const first = withOperationDeadline(20, () => tabs.run("p:c", () => writes.run("p", async () => {
    await blocked.wait;
    assertRequestNotAborted();
    events.push("late input");
  }), "A"));
  await expect(first).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });
  expect(tabs.active.size).toBe(1);
  expect(writes.active.size).toBe(1);
  const second = tabs.run("p:c", async () => events.push("same tab"), "A");
  const other = writes.run("p", async () => events.push("other client"));
  await tabs.run("p:c", async () => events.push("other tab"), "B");
  expect(events).toEqual(["other tab"]);
  blocked.open();
  await Promise.all([second, other]);
  expect(events.sort()).toEqual(["other client", "other tab", "same tab"]);
  expect(tabs.active.size + writes.active.size).toBe(0);
});

test("cancelled active-tab waiter drops its barrier without dispatch or loss of caller context", async () => {
  const queue = new OperationQueue();
  const blocked = gate();
  const first = queue.run("p:c", () => blocked.wait, "A");
  const client = new AbortController();
  let invoked = false;
  const pending = mcpRequestSignal.run(client.signal, () =>
    withOperationDeadline(500, () => queue.run("p:c", async () => { invoked = true; })));
  const other = queue.run("p:c", async () => expect(getActiveRequestSignal()).toBeUndefined(), "B");
  client.abort();
  await expect(pending).rejects.toMatchObject({ code: "REQUEST_ABORTED" });
  await other;
  expect(queue.active.size).toBe(1);
  blocked.open();
  await first;
  expect(invoked).toBe(false);
  expect(queue.active.size).toBe(0);
});

test("implicit target waits for explicit work and prevents later explicit work overtaking it", async () => {
  const queue = new OperationQueue();
  const blocked = gate();
  const order: string[] = [];
  const first = queue.run("p:c", () => blocked.wait, "A");
  const implicit = queue.run("p:c", async () => { order.push("implicit"); throw Error("failed"); });
  const last = queue.run("p:c", async () => order.push("B"), "B");
  expect(order).toEqual([]);
  blocked.open();
  await expect(implicit).rejects.toThrow("failed");
  await Promise.all([first, last]);
  expect(order).toEqual(["implicit", "B"]);
  expect(queue.active.size).toBe(0);
});
