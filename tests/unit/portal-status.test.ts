import { describe, expect, test } from "bun:test";
import { computePortalStatusBadge } from "../../portal/src/utils/portal-status";

const online = { status: "online" } as const;
const offline = { status: "offline" } as const;

describe("Portal connectivity badge", () => {
  test("signed out wins over cached online and pause data", () => {
    expect(computePortalStatusBadge("cloud", { connected: true, paused: true }, [online], true))
      .toEqual({ tone: "muted", label: "Signed out" });
  });

  test("offline and unpaired render neutral instead of warning or online", () => {
    expect(computePortalStatusBadge("cloud", { connected: false, paused: false }, [offline], false))
      .toEqual({ tone: "muted", label: "Paired devices offline" });
    expect(computePortalStatusBadge("cloud", { connected: false, paused: false }, [], false))
      .toEqual({ tone: "muted", label: "No device paired" });
    expect(computePortalStatusBadge("local", { connected: false, paused: false }, [], false))
      .toEqual({ tone: "muted", label: "Offline" });
  });

  test("connected sessions distinguish online from intentionally paused", () => {
    expect(computePortalStatusBadge("cloud", { connected: true, paused: false }, [online, online], false))
      .toEqual({ tone: "good", label: "2 devices online" });
    expect(computePortalStatusBadge("local", { connected: true, paused: true }, [], false))
      .toEqual({ tone: "warn", label: "Paused" });
    expect(computePortalStatusBadge("cloud", { connected: false, paused: true }, [{ status: "paused" }], false))
      .toEqual({ tone: "warn", label: "Paused" });
  });
});
