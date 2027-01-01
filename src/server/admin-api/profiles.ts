import path from "node:path";
import {
  getRemoteDebuggingInspectUrl,
  inferBrowserKindFromUserDataDir,
  matchDefaultBrowserSpec,
  probeDevToolsActivePort,
  resolveDefaultBrowserTarget,
} from "../../browser/default-browser-attach";
import { discoverLocalProfiles } from "../../browser/profile-discovery";
import {
  AttachProfileInputSchema,
  ClearCookiesInputSchema,
  CreateProfileInputSchema,
  HansonError,
  LaunchProfileInputSchema,
  SafeIdentifierSchema,
  UpdateProfileInputSchema,
  getProfileDir,
} from "../../contracts/index.ts";
import { jsonResponse, readJsonBody } from "../http.ts";
import {
  deriveProfileId,
  ensureProfileBrowserStopped,
  parseInput,
  removeProfileUserDataDirSafe,
  safeDecodePathParam,
  type AdminRouteContext,
  type AdminStatusHelpers,
} from "./shared.ts";

export async function handleProfileRoutes(
  ctx: AdminRouteContext,
  statusHelpers: AdminStatusHelpers,
  request: Request,
  method: string,
  pathname: string,
): Promise<Response | null> {
  const { homeDir, store, browser, lifecycleGate } = ctx;

  if (pathname === "/api/profiles/discover" && method === "GET") {
    return jsonResponse({ profiles: await discoverLocalProfiles() });
  }

  if (pathname === "/api/profiles" && method === "GET") {
    const enriched = await statusHelpers.buildEnrichedProfiles();
    return jsonResponse({ profiles: enriched });
  }

  if (pathname === "/api/profiles" && method === "POST") {
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(CreateProfileInputSchema, rawBody);
    const profileId = parsed.id ?? deriveProfileId(parsed.name);

    return await lifecycleGate.runForProfile(profileId, async () => {
      if (store.getProfile(profileId)) {
        throw new HansonError("PROFILE_ALREADY_EXISTS", `Profile "${profileId}" already exists`);
      }

      const userDataDir = getProfileDir(profileId, homeDir);
      const profile = store.createProfile({
        id: profileId,
        name: parsed.name,
        userDataDir,
        autoLaunch: parsed.autoLaunch,
        isProtected: parsed.isProtected,
        browseMode: parsed.browseMode,
        stagingEnabled: parsed.stagingEnabled,
      });

      store.appendAudit({
        profileId: profile.id,
        action: "admin.profile.create",
        decision: "allow",
        reasonCode: "OK",
      });

      return jsonResponse({ profile }, 201);
    });
  }

  if (pathname === "/api/profiles/attach" && method === "POST") {
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(AttachProfileInputSchema, rawBody);
    const profileId = parsed.id ?? deriveProfileId(parsed.name);

    return await lifecycleGate.runForProfile(profileId, async () => {
      if (store.getProfile(profileId)) {
        throw new HansonError("PROFILE_ALREADY_EXISTS", `Profile "${profileId}" already exists`);
      }

      let resolvedUserDataDir = parsed.userDataDir
        ? path.resolve(parsed.userDataDir)
        : `external-cdp:${profileId}`;
      let resolvedBrowserKind = parsed.userDataDir
        ? inferBrowserKindFromUserDataDir(resolvedUserDataDir)
        : undefined;
      let remoteDebuggingActive: boolean | undefined;
      let inspectUrl: string | undefined;

      if (parsed.defaultBrowser) {
        const target = await resolveDefaultBrowserTarget(parsed.defaultBrowser);
        resolvedUserDataDir = target.userDataDir;
        resolvedBrowserKind = target.browserKind;
        remoteDebuggingActive = target.remoteDebuggingActive;
        inspectUrl = target.inspectUrl;
      } else if (parsed.userDataDir && !parsed.profileDirectory) {
        const probe = await probeDevToolsActivePort(resolvedUserDataDir);
        const matched = matchDefaultBrowserSpec(resolvedUserDataDir);
        if (probe.live || matched) {
          remoteDebuggingActive = probe.live;
          inspectUrl = matched?.inspectUrl ?? getRemoteDebuggingInspectUrl(resolvedBrowserKind);
        }
      }

      const profile = store.createProfile({
        id: profileId,
        name: parsed.name,
        userDataDir: resolvedUserDataDir,
        profileDirectory: parsed.profileDirectory,
        autoLaunch: parsed.autoLaunch,
        isProtected: parsed.isProtected ?? true,
        browseMode: parsed.browseMode,
        stagingEnabled: parsed.stagingEnabled,
        unmanaged: true,
        cdpUrl: parsed.cdpUrl ?? null,
      });
      if (resolvedBrowserKind) {
        store.pinBrowser?.(profile.id, resolvedBrowserKind, `external-cdp:${resolvedUserDataDir}`);
      }

      store.appendAudit({
        profileId: profile.id,
        action: "admin.profile.attach",
        decision: "allow",
        reasonCode: "OK",
      });

      return jsonResponse(
        {
          profile: store.getProfile(profile.id) ?? profile,
          ...(remoteDebuggingActive !== undefined ? { remoteDebuggingActive } : {}),
          ...(inspectUrl ? { inspectUrl } : {}),
        },
        201,
      );
    });
  }

  const profileActionMatch = /^\/api\/profiles\/([^/]+)\/(launch|stop|status|clear-cookies)$/.exec(
    pathname,
  );
  if (profileActionMatch) {
    const rawProfileId = safeDecodePathParam(profileActionMatch[1], "profileId");
    const actionName = profileActionMatch[2];
    const profileId = parseInput(SafeIdentifierSchema, rawProfileId);

    if (actionName === "clear-cookies" && method === "POST") {
      const rawBody = await readJsonBody(request);
      const parsed = parseInput(ClearCookiesInputSchema, rawBody);
      const profile = store.getProfile(profileId);
      if (!profile) {
        throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
      }
      if (!browser.clearOriginStorage) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          "Per-origin cookie clearing is not supported by the active browser runtime",
        );
      }

      await browser.clearOriginStorage(profileId, parsed.origin);

      store.appendAudit({
        profileId,
        origin: parsed.origin,
        action: "admin.profile.clear_cookies",
        decision: "allow",
        reasonCode: "OK",
      });

      return jsonResponse({ cleared: true, profileId, origin: parsed.origin });
    }

    if (actionName === "launch" && method === "POST") {
      const rawBody = await readJsonBody(request, { allowEmpty: true });
      const parsed = parseInput(LaunchProfileInputSchema, rawBody);

      return await lifecycleGate.runForProfile(profileId, async () => {
        const profile = store.getProfile(profileId);
        if (!profile) {
          throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
        }

        const runtime = await browser.launchProfile(profileId, parsed);

        store.appendAudit({
          profileId,
          action: "admin.profile.launch",
          decision: "allow",
          reasonCode: "OK",
        });

        return jsonResponse({ runtime });
      });
    }

    if (actionName === "stop" && method === "POST") {
      return await lifecycleGate.runForProfile(profileId, async () => {
        const profile = store.getProfile(profileId);
        if (!profile) {
          throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
        }

        const stopped = await browser.stopProfileBrowser(profileId);
        store.appendAudit({
          profileId,
          action: "admin.profile.stop",
          decision: "allow",
          reasonCode: stopped ? "STOPPED" : "ALREADY_STOPPED",
        });
        return jsonResponse({ profileId, stopped });
      });
    }

    if (actionName === "status" && method === "GET") {
      const profile = store.getProfile(profileId);
      if (!profile) {
        throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
      }

      const runtimeStatus = await browser.getProfileRuntimeStatus(profileId);
      return jsonResponse({
        profileId,
        runtimeState: browser.getProfileRuntimeState?.(profileId),
        running: runtimeStatus.running,
        attached: runtimeStatus.attached,
        runtime: runtimeStatus.runtime,
      });
    }
  }

  const profileIdMatch = /^\/api\/profiles\/([^/]+)$/.exec(pathname);
  if (profileIdMatch && method === "PATCH") {
    const profileId = parseInput(
      SafeIdentifierSchema,
      safeDecodePathParam(profileIdMatch[1], "profileId"),
    );
    const rawBody = await readJsonBody(request);
    const parsed = parseInput(UpdateProfileInputSchema, rawBody);

    const profile = store.updateProfile(profileId, parsed);
    if (profile.isProtected) {
      await (browser as { revokeDisallowedTakeoverSessions?: () => Promise<void> })
        .revokeDisallowedTakeoverSessions?.()
        .catch(() => {});
    }
    store.appendAudit({
      profileId: profile.id,
      action: "admin.profile.update",
      decision: "allow",
      reasonCode: "OK",
    });

    return jsonResponse({ profile });
  }

  if (profileIdMatch && method === "DELETE") {
    const profileId = parseInput(
      SafeIdentifierSchema,
      safeDecodePathParam(profileIdMatch[1], "profileId"),
    );

    return await lifecycleGate.runForProfile(profileId, async () => {
      const profile = store.getProfile(profileId);
      if (!profile) {
        throw new HansonError("PROFILE_NOT_FOUND", `Profile "${profileId}" not found`);
      }

      if (profile.unmanaged === true) {
        // Unmanaged external profiles unlink cleanly without deleting userDataDir on disk
        // or terminating an external browser attached via CDP.
        if (browser.detachProfile) {
          await browser.detachProfile(profileId);
        }
      } else {
        // Confirm Chromium is stopped and wipe disk state before deleting the SQLite row so an
        // unconfirmed shutdown or locked directory fails cleanly with 500 for safe retry.
        await ensureProfileBrowserStopped(browser, profileId);
        removeProfileUserDataDirSafe(profile.userDataDir, homeDir);
      }

      browser.clearBlockedOrigins?.({ profileId });
      const deleted = store.deleteProfile(profileId);

      store.appendAudit({
        profileId,
        action: "admin.profile.delete",
        decision: "allow",
        reasonCode: profile.unmanaged === true ? "UNLINKED" : "OK",
      });

      return jsonResponse({ deleted, profileId, unmanaged: profile.unmanaged === true });
    });
  }

  return null;
}
