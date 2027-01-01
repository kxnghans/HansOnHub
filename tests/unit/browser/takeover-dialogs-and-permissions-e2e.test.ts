import { describe, expect, test } from "bun:test";
import type { Dialog, Page } from "playwright-core";
import { HansonError } from "../../../src/contracts";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";
import { ClientTabManager, type OwnedClientTab } from "../../../src/browser/tab-manager";
import {
  TakeoverInputEventSchema,
  TakeoverSessionManager,
} from "../../../src/browser/takeover-session";
import {
  runtimeGetTakeoverFrame,
  runtimeSendTakeoverInput,
} from "../../../src/browser/runtime/takeover-control";
import type { RuntimeContext } from "../../../src/browser/runtime/types";

type CdpCall = { method: string; params?: Record<string, unknown> };

function createMockPageAndCdp(url = "https://app.example.com/settings") {
  const cdpCalls: CdpCall[] = [];
  let newCdpSessionCount = 0;
  let detachedCount = 0;
  let shotCount = 0;

  const makeCdp = () => ({
    on: () => {},
    off: () => {},
    detach: async () => {
      detachedCount += 1;
    },
    send: async (method: string, params?: Record<string, unknown>) => {
      cdpCalls.push({ method, params });
      if (method === "Page.captureScreenshot") {
        shotCount += 1;
        return { data: `img-${shotCount}` };
      }
      return {};
    },
  });

  const page = {
    isClosed: () => false,
    once: () => {},
    off: () => {},
    url: () => url,
    title: async () => "Settings",
    viewportSize: () => ({ width: 1280, height: 800 }),
    evaluate: async () => ({
      editable: false,
      hasSelection: false,
      hasLoginForm: false,
      text: "",
      url,
      hasWebAuthnInput: false,
    }),
    context: () => ({
      pages: () => [page],
      newCDPSession: async () => {
        newCdpSessionCount += 1;
        return makeCdp();
      },
    }),
  } as unknown as Page;

  return {
    page,
    cdpCalls,
    getNewCdpSessionCount: () => newCdpSessionCount,
    getDetachedCount: () => detachedCount,
  };
}

function registerDialogOnTab(
  tabs: ClientTabManager,
  page: Page,
  dialog: {
    type: string;
    message: string;
    defaultValue?: string;
    onAccept?: (text?: string) => void;
    onDismiss?: () => void;
  },
) {
  const fakeDialog = {
    type: () => dialog.type,
    message: () => dialog.message,
    defaultValue: () => dialog.defaultValue ?? "",
    accept: async (text?: string) => {
      dialog.onAccept?.(text);
    },
    dismiss: async () => {
      dialog.onDismiss?.();
    },
  } as unknown as Dialog;

  const internals = tabs as unknown as {
    tabsById: Map<string, OwnedClientTab>;
  };
  internals.tabsById.set("tab-live-dialog", {
    tabId: "tab-live-dialog",
    profileId: "work",
    clientId: "client-a",
    page,
    interceptor: { ownsPopupPage: () => false },
    pendingDialog: fakeDialog,
    pendingDialogId: null,
    armedDialog: null,
    lastHandledDialog: null,
  } as unknown as OwnedClientTab);
}

function makeRuntimeCtx(
  store: SqliteStateStore,
  tabs: ClientTabManager,
  takeoverSessions: TakeoverSessionManager,
): RuntimeContext {
  return {
    store,
    tabs,
    takeoverSessions,
  } as unknown as RuntimeContext;
}

describe("Take Over live JS dialogs & browser permissions E2E", () => {
  test("TakeoverInputEventSchema validates resolve_dialog and resolve_permission strictly", () => {
    expect(
      TakeoverInputEventSchema.parse({
        type: "resolve_dialog",
        dialogId: "dlg_1",
        action: "accept",
        promptText: "hello",
      }),
    ).toEqual({
      type: "resolve_dialog",
      dialogId: "dlg_1",
      action: "accept",
      promptText: "hello",
    });

    expect(
      TakeoverInputEventSchema.parse({
        type: "resolve_permission",
        promptId: "perm_1",
        origin: "https://app.example.com",
        permission: "geolocation",
        decision: "allow_once",
      }),
    ).toEqual({
      type: "resolve_permission",
      promptId: "perm_1",
      origin: "https://app.example.com",
      permission: "geolocation",
      decision: "allow_once",
    });

    expect(() =>
      TakeoverInputEventSchema.parse({
        type: "resolve_dialog",
        dialogId: "dlg_1",
        action: "allow",
      }),
    ).toThrow();

    expect(() =>
      TakeoverInputEventSchema.parse({
        type: "resolve_permission",
        promptId: "perm_1",
        origin: "https://app.example.com",
        permission: "geolocation",
        decision: "remember_site",
      }),
    ).toThrow();
  });

  test("surfaces active JS dialog on TakeoverFrameSnapshot and resolves/clears it via runtimeSendTakeoverInput", async () => {
    const store = new SqliteStateStore(":memory:");
    const takeoverSessions = new TakeoverSessionManager();
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-dlg-e2e" });
      const tabs = new ClientTabManager(new PolicyEvaluator(store), undefined, store);
      const mock = createMockPageAndCdp("https://checkout.example.com/confirm");
      const ctx = makeRuntimeCtx(store, tabs, takeoverSessions);

      let acceptedText: string | undefined;
      let dismissed = false;
      registerDialogOnTab(tabs, mock.page, {
        type: "prompt",
        message: "Enter confirmation code",
        defaultValue: "ABC",
        onAccept: (text) => {
          acceptedText = text;
        },
        onDismiss: () => {
          dismissed = true;
        },
      });

      const started = await takeoverSessions.start("work", mock.page, {
        mode: "control",
        sessionId: "sess-1",
      });

      // Pulling the latest frame via runtime wires dialog handlers and surfaces the live dialog verbatim.
      const polled = await runtimeGetTakeoverFrame(ctx, "work");
      expect(polled).not.toBeNull();
      expect("unchanged" in polled!).toBe(false);
      const liveDialog = (polled as { dialogPrompt?: { dialogId: string; dialogType: string; origin: string; message: string; defaultValue?: string } | null }).dialogPrompt;
      expect(liveDialog).toMatchObject({
        dialogType: "prompt",
        origin: "https://checkout.example.com",
        message: "Enter confirmation code",
        defaultValue: "ABC",
      });

      // Stale dialogId does NOT resolve or clear the active dialog.
      const afterStale = await runtimeSendTakeoverInput(
        ctx,
        "work",
        {
          type: "resolve_dialog",
          dialogId: "dlg_stale",
          action: "dismiss",
        },
        { lockId: started.lockId, sessionId: "sess-1" },
      );
      expect(dismissed).toBe(false);
      expect(afterStale?.dialogPrompt?.dialogId).toBe(liveDialog!.dialogId);

      // Exact dialogId resolves the dialog with promptText and clears dialogPrompt on the returned frame.
      const afterAccept = await runtimeSendTakeoverInput(
        ctx,
        "work",
        {
          type: "resolve_dialog",
          dialogId: liveDialog!.dialogId,
          action: "accept",
          promptText: "XYZ-99",
        },
        { lockId: started.lockId, sessionId: "sess-1" },
      );
      expect(acceptedText).toBe("XYZ-99");
      expect(dismissed).toBe(false);
      expect(afterAccept?.dialogPrompt).toBeNull();
      expect(tabs.getActiveTakeoverDialogPrompt(mock.page)).toBeNull();

      // Test dismiss flow on a confirm dialog as well.
      registerDialogOnTab(tabs, mock.page, {
        type: "confirm",
        message: "Leave page?",
        onDismiss: () => {
          dismissed = true;
        },
      });
      const confirmFrame = await runtimeGetTakeoverFrame(ctx, "work");
      const confirmDialog = confirmFrame?.dialogPrompt;
      expect(confirmDialog?.dialogType).toBe("confirm");
      expect(confirmDialog?.message).toBe("Leave page?");

      const afterDismiss = await runtimeSendTakeoverInput(
        ctx,
        "work",
        {
          type: "resolve_dialog",
          dialogId: confirmDialog!.dialogId,
          action: "dismiss",
        },
        { lockId: started.lockId, sessionId: "sess-1" },
      );
      expect(dismissed).toBe(true);
      expect(afterDismiss?.dialogPrompt).toBeNull();
    } finally {
      await takeoverSessions.stopAll();
      store.close();
    }
  });

  test("resolve_permission maps decisions to CDP Browser.setPermission and fails closed on disallowed permissions/origins", async () => {
    const store = new SqliteStateStore(":memory:");
    const takeoverSessions = new TakeoverSessionManager();
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-perm-e2e" });
      const tabs = new ClientTabManager(new PolicyEvaluator(store), undefined, store);
      const mock = createMockPageAndCdp("https://maps.example.com/");
      const ctx = makeRuntimeCtx(store, tabs, takeoverSessions);

      const started = await takeoverSessions.start("work", mock.page, {
        mode: "control",
        sessionId: "sess-perm",
      });
      const owner = { lockId: started.lockId, sessionId: "sess-perm" };

      // allow_once -> granted
      await runtimeSendTakeoverInput(
        ctx,
        "work",
        {
          type: "resolve_permission",
          promptId: "perm_1",
          origin: "https://maps.example.com",
          permission: "geolocation",
          decision: "allow_once",
        },
        owner,
      );

      // remember -> granted
      await runtimeSendTakeoverInput(
        ctx,
        "work",
        {
          type: "resolve_permission",
          promptId: "perm_2",
          origin: "https://maps.example.com",
          permission: "notifications",
          decision: "remember",
        },
        owner,
      );

      // deny -> denied
      await runtimeSendTakeoverInput(
        ctx,
        "work",
        {
          type: "resolve_permission",
          promptId: "perm_3",
          origin: "https://maps.example.com",
          permission: "audioCapture",
          decision: "deny",
        },
        owner,
      );

      const permissionCalls = mock.cdpCalls.filter((c) => c.method === "Browser.setPermission");
      expect(permissionCalls).toEqual([
        {
          method: "Browser.setPermission",
          params: {
            origin: "https://maps.example.com",
            permission: { name: "geolocation" },
            setting: "granted",
          },
        },
        {
          method: "Browser.setPermission",
          params: {
            origin: "https://maps.example.com",
            permission: { name: "notifications" },
            setting: "granted",
          },
        },
        {
          method: "Browser.setPermission",
          params: {
            origin: "https://maps.example.com",
            permission: { name: "audioCapture" },
            setting: "denied",
          },
        },
      ]);
      // Every transient CDP session created for permission updates is cleanly detached.
      expect(mock.getDetachedCount()).toBe(3);

      const cdpSessionsBeforeInvalid = mock.getNewCdpSessionCount();
      // Disallowed permission fails closed without opening a CDP session or calling Browser.setPermission.
      let unsupportedErr: unknown = null;
      try {
        await runtimeSendTakeoverInput(
          ctx,
          "work",
          {
            type: "resolve_permission",
            promptId: "perm_bad",
            origin: "https://maps.example.com",
            permission: "all_urls",
            decision: "allow_once",
          },
          owner,
        );
      } catch (err) {
        unsupportedErr = err;
      }
      expect(unsupportedErr).toBeInstanceOf(HansonError);
      expect((unsupportedErr as HansonError).code).toBe("VALIDATION_ERROR");
      expect((unsupportedErr as HansonError).details?.reasonCode).toBe("UNSUPPORTED_BROWSER_PERMISSION");
      expect(mock.getNewCdpSessionCount()).toBe(cdpSessionsBeforeInvalid);

      // Invalid origin fails closed inside applyBrowserPermission.
      let originErr: unknown = null;
      try {
        await runtimeSendTakeoverInput(
          ctx,
          "work",
          {
            type: "resolve_permission",
            promptId: "perm_bad_origin",
            origin: "javascript:alert(1)",
            permission: "geolocation",
            decision: "allow_once",
          },
          owner,
        );
      } catch (err) {
        originErr = err;
      }
      expect(originErr).toBeInstanceOf(HansonError);
      expect((originErr as HansonError).code).toBe("VALIDATION_ERROR");
      expect((originErr as HansonError).details?.reasonCode).toBe("INVALID_PERMISSION_ORIGIN");
      expect(mock.cdpCalls.filter((c) => c.method === "Browser.setPermission")).toHaveLength(3);
    } finally {
      await takeoverSessions.stopAll();
      store.close();
    }
  });

  test("Watch mode rejects resolve_dialog and resolve_permission as read-only", async () => {
    const store = new SqliteStateStore(":memory:");
    const takeoverSessions = new TakeoverSessionManager();
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hh-watch-perm" });
      const tabs = new ClientTabManager(new PolicyEvaluator(store), undefined, store);
      const mock = createMockPageAndCdp();
      const ctx = makeRuntimeCtx(store, tabs, takeoverSessions);

      await takeoverSessions.start("work", mock.page, {
        mode: "watch",
        sessionId: "sess-watch",
      });

      await expect(
        runtimeSendTakeoverInput(ctx, "work", {
          type: "resolve_dialog",
          dialogId: "dlg_1",
          action: "accept",
        }),
      ).rejects.toThrow(/Watch mode/);

      await expect(
        runtimeSendTakeoverInput(ctx, "work", {
          type: "resolve_permission",
          promptId: "perm_1",
          origin: "https://app.example.com",
          permission: "geolocation",
          decision: "allow_once",
        }),
      ).rejects.toThrow(/Watch mode/);
      expect(mock.cdpCalls.filter((c) => c.method === "Browser.setPermission")).toHaveLength(0);
    } finally {
      await takeoverSessions.stopAll();
      store.close();
    }
  });
});
