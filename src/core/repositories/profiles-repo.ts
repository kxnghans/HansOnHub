import type { Database } from "bun:sqlite";
import type { CreateProfileParams, UpdateProfileParams } from "../../contracts/interfaces";
import {
  DisplayNameSchema,
  HansonError,
  ProfileBrowseModeSchema,
  SafeIdentifierSchema,
  parseLoopbackCdpUrl,
} from "../../contracts/schemas";
import type { ProfileBrowseMode, ProfileRecord } from "../../contracts/types";
import type { ControlStore } from "../controls";
import { mapProfileRow, nowIso, randomHex, type ProfileRow } from "./shared";

/** SQLite repository managing local browser profile metadata and browser pinning. */
export class ProfilesRepository {
  constructor(
    private readonly db: Database,
    private readonly controls: ControlStore
  ) {}

  pinBrowser(
    id: string,
    kind: NonNullable<ProfileRecord["browserKind"]>,
    browserPath?: string
  ): void {
    this.db.run("UPDATE profiles SET browser_kind=?, browser_path=? WHERE id=?", [
      kind,
      browserPath ?? null,
      id,
    ]);
  }

  listProfiles(): ProfileRecord[] {
    const rows = this.db
      .query<ProfileRow, []>(
        `SELECT id, name, user_data_dir, created_at, updated_at,
                auto_launch, is_protected, browse_mode, staging_enabled, unmanaged, cdp_url, profile_directory, browser_kind, browser_path
         FROM profiles
         ORDER BY created_at ASC`
      )
      .all();
    const { controls } = this.controls.read();
    return rows.map((row) => this.controls.profile(mapProfileRow(row), controls));
  }

  getProfile(profileId: string): ProfileRecord | null {
    // Prefer exact primary-key match; fall back to case-insensitive lookup for legacy mixed-case rows.
    const exact = this.db
      .query<ProfileRow, [string]>(
        `SELECT id, name, user_data_dir, created_at, updated_at,
                auto_launch, is_protected, browse_mode, staging_enabled, unmanaged, cdp_url, profile_directory, browser_kind, browser_path
         FROM profiles
         WHERE id = ?`
      )
      .get(profileId);
    if (exact) {
      return this.controls.profile(mapProfileRow(exact));
    }

    const caseFolded = this.db
      .query<ProfileRow, [string]>(
        `SELECT id, name, user_data_dir, created_at, updated_at,
                auto_launch, is_protected, browse_mode, staging_enabled, unmanaged, cdp_url, profile_directory, browser_kind, browser_path
         FROM profiles
         WHERE lower(id) = lower(?)
         ORDER BY id ASC
         LIMIT 1`
      )
      .get(profileId);
    return caseFolded ? this.controls.profile(mapProfileRow(caseFolded)) : null;
  }

  createProfile(params: CreateProfileParams): ProfileRecord {
    const parsedName = DisplayNameSchema.safeParse(params.name);
    if (!parsedName.success) {
      throw new HansonError("VALIDATION_ERROR", "Profile name must be 1-80 characters");
    }

    const userDataDir = params.userDataDir.trim();
    if (!userDataDir) {
      throw new HansonError("VALIDATION_ERROR", "Profile userDataDir is required");
    }

    const id = params.id ? params.id.trim() : `prof_${randomHex(6)}`;
    const parsedId = SafeIdentifierSchema.safeParse(id);
    if (!parsedId.success) {
      throw new HansonError("VALIDATION_ERROR", "Profile id contains invalid characters");
    }

    const parsedBrowseMode = ProfileBrowseModeSchema.safeParse(params.browseMode ?? "locked");
    if (!parsedBrowseMode.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid browseMode value");
    }

    const isProtected = params.isProtected === true;
    if (isProtected && parsedBrowseMode.data === "open_browsing") {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Protected profiles cannot enable open_browsing mode"
      );
    }

    const normalizedCdpUrl =
      params.cdpUrl !== undefined && params.cdpUrl !== null && params.cdpUrl.trim().length > 0
        ? parseLoopbackCdpUrl(params.cdpUrl)
        : null;

    if (this.getProfile(parsedId.data)) {
      throw new HansonError("PROFILE_ALREADY_EXISTS", `Profile '${parsedId.data}' already exists`);
    }

    const dirCollision = this.db
      .query<{ id: string }, [string, string | null, string | null]>(
        "SELECT id FROM profiles WHERE lower(user_data_dir)=lower(?) AND (profile_directory IS NULL OR ? IS NULL OR lower(profile_directory)=lower(?)) LIMIT 1"
      )
      .get(userDataDir, params.profileDirectory ?? null, params.profileDirectory ?? null);
    if (dirCollision) {
      throw new HansonError(
        "PROFILE_ALREADY_EXISTS",
        `Profile directory already belongs to '${dirCollision.id}'`
      );
    }

    const now = nowIso();
    const autoLaunch = params.autoLaunch === true;
    const stagingEnabled = params.stagingEnabled === true;
    const unmanaged = params.unmanaged === true;

    try {
      this.db
        .query(
          `INSERT INTO profiles
            (id, name, user_data_dir, created_at, updated_at,
             auto_launch, is_protected, browse_mode, staging_enabled, unmanaged, cdp_url, profile_directory)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          parsedId.data,
          parsedName.data,
          userDataDir,
          now,
          now,
          autoLaunch ? 1 : 0,
          isProtected ? 1 : 0,
          parsedBrowseMode.data,
          stagingEnabled ? 1 : 0,
          unmanaged ? 1 : 0,
          normalizedCdpUrl,
          params.profileDirectory ?? null
        );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("UNIQUE") || msg.includes("PRIMARY KEY")) {
        throw new HansonError("PROFILE_ALREADY_EXISTS", `Profile '${parsedId.data}' already exists`);
      }
      throw err;
    }

    if (params.autoLaunch !== undefined || params.stagingEnabled !== undefined) {
      this.controls.override(parsedId.data, {
        ...(params.autoLaunch !== undefined ? { autoLaunchBrowser: autoLaunch ? "allow" : "block" } : {}),
        ...(params.stagingEnabled !== undefined ? { files: stagingEnabled } : {}),
      });
    }
    return this.controls.profile({
      id: parsedId.data,
      name: parsedName.data,
      userDataDir,
      createdAt: now,
      updatedAt: now,
      autoLaunch,
      isProtected,
      browseMode: parsedBrowseMode.data,
      stagingEnabled,
      unmanaged,
      cdpUrl: normalizedCdpUrl,
      profileDirectory: params.profileDirectory,
    });
  }

  updateProfile(profileId: string, patch: UpdateProfileParams): ProfileRecord {
    const existing = this.getProfile(profileId);
    if (!existing) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${profileId}' not found`);
    }

    let nextName = existing.name;
    if (patch.name !== undefined) {
      const parsedName = DisplayNameSchema.safeParse(patch.name);
      if (!parsedName.success) {
        throw new HansonError("VALIDATION_ERROR", "Profile name must be 1-80 characters");
      }
      nextName = parsedName.data;
    }

    const nextAutoLaunch =
      patch.autoLaunch !== undefined ? patch.autoLaunch : (existing.autoLaunch ?? false);
    const nextProtected =
      patch.isProtected !== undefined ? patch.isProtected : (existing.isProtected ?? false);
    const nextStagingEnabled =
      patch.stagingEnabled !== undefined
        ? patch.stagingEnabled
        : (existing.stagingEnabled ?? false);

    let nextBrowseMode: ProfileBrowseMode = existing.browseMode ?? "locked";
    if (patch.browseMode !== undefined) {
      const parsedBrowseMode = ProfileBrowseModeSchema.safeParse(patch.browseMode);
      if (!parsedBrowseMode.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid browseMode value");
      }
      nextBrowseMode = parsedBrowseMode.data;
    }

    if (nextProtected && nextBrowseMode === "open_browsing") {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Protected profiles cannot enable open_browsing mode"
      );
    }

    const updatedAt = nowIso();
    this.db
      .query(
        `UPDATE profiles
         SET name = ?, auto_launch = ?, is_protected = ?, browse_mode = ?, staging_enabled = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextName,
        nextAutoLaunch ? 1 : 0,
        nextProtected ? 1 : 0,
        nextBrowseMode,
        nextStagingEnabled ? 1 : 0,
        updatedAt,
        existing.id
      );

    if (patch.autoLaunch !== undefined || patch.stagingEnabled !== undefined) {
      this.controls.override(existing.id, {
        ...(patch.autoLaunch !== undefined ? { autoLaunchBrowser: nextAutoLaunch ? "allow" : "block" } : {}),
        ...(patch.stagingEnabled !== undefined ? { files: nextStagingEnabled } : {}),
      });
    }
    return {
      ...existing,
      name: nextName,
      autoLaunch: nextAutoLaunch,
      isProtected: nextProtected,
      browseMode: nextBrowseMode,
      stagingEnabled: nextStagingEnabled,
      updatedAt,
    };
  }

  deleteProfile(profileId: string): boolean {
    const existing = this.getProfile(profileId);
    if (!existing) {
      return false;
    }
    // Always delete by exact primary key so legacy case-colliding rows are never bulk-deleted.
    const result = this.db.query(`DELETE FROM profiles WHERE id = ?`).run(existing.id);
    if (result.changes) this.controls.override(existing.id, null);
    return result.changes > 0;
  }
}
