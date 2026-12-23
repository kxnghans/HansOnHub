# HansOnHub project review and open gaps

The December 23 audit covers the remote-agent release candidate. Earlier audits and live verification items follow. Actionable tasks live in the [delivery checklist](checklist.md).

## December 23 remote-agent release audit (Resolved)

Reviewed `fix/remote-agent-mcp-auth-vault` (`c3ba5519` -> current HEAD) against `qa` across two full `gpt-6.2-sol` (high) audit passes plus a dead-code/bloat pass. All 18 findings (`HH-51` through `HH-68`) and all 16 Pass 2 refinements are resolved and verified locally:

- **Portal & Takeover (`HH-51`, `HH-54`, `HH-55`, `HH-58`, `HH-61`, `HH-64`, `HH-66`)**: Replaced all three `formatRelativeTime` calls with `formatNotificationTimestamp` and added `portal-typecheck` to CI; sealed hosted Takeover typed/pasted text end to end across `<=190 B` RSA-OAEP PEM, `>190 B` PEM JWE, and bound JWK JWE while rejecting plaintext `type` over hosted Relay; preserved `deadlineMs`/`connGen` across contracts, Relay DO (with isolated 4-slot interactive + 2-slot control lanes and `outcome: "indeterminate"` on mutating timeouts), and daemon profile gate; authenticated Relay Takeover requests before buffering bodies; serialized resize + coordinate input with shared `viewportRev`, `unchanged` metadata merging, atomic abort-on-failure multiline paste, `O(1)` profile ownership indexes in both `WorkspaceView` and `App`, stage `Escape` focus exit, and `>=44px` controls.
- **Vault Sync, Login, QR & Pruning (`HH-52`, `HH-53`, `HH-57`, `HH-59`, `HH-67`, `HH-68`)**: Preserved explicit `profile_scope` on export/runtime; retired legacy wildcard IDs and fenced old-ID tombstones against `0027`; added pairing-identity cache validation, authoritative empty-cache clearing, paginated pull/push with strict JSON acks, decoupled lightweight `PATCH/nodes` heartbeat (<45s presence window) alongside change-only metadata/vault pushes, and `profile_sync_seq` seeding with `stale: true` retry convergence; gated QR exports on positively decoded non-provisioning sign-in payloads; bounded passkey-fallback `page.evaluate` calls by outer deadline.
- **Staging, Tabs & Interaction (`HH-56`, `HH-60`, `HH-62`, `HH-63`, `HH-65`)**: Atomic temp-file + `fsync` staging manifests with pre-rename `"pending"` provenance; rotating expired-profile sweep cursor; pre-start owner-bound download receipt journaling (`"running"` -> `"interrupted"` on restart); leak-free tab re-adoption disposer; quarantined surviving revoked-client tabs; extracted `upload-dispatch.ts` and `download-dispatch.ts` with direct typed MCP receipt compaction.
- **Measured Performance & Dead-Code Reduction**: `dist/cli.js` `2.70 MiB` -> `1.36 MiB` (`-49.7%`, `--format=cjs --minify` + pre-gzipped `src/dashboard/embedded-assets.ts` with live `Accept-Encoding: gzip` serving); `dist/cli.js --version` `134.05 ms` -> `16.53 ms` (`8.1x` faster); Cloud Portal initial `app` chunk `316.5 KB` -> `207 KB` (`-34.5%`, lazy `WorkspaceView`, dynamic `jose`, pure zero-Zod `origin-scope-pure.ts`); Portal CSS `-10.3 KB` (`-6.8%`); eliminated 2 wasted poll requests per Portal cycle (dead `cascadeRules` fetch), 7 dead files (5 unused Radix UI wrappers + 2 `.d.ts`), 7 unused packages, 17 dead exports/methods, and 411 KiB of lossless PNG bloat; added timer-driven CDP screencast idle-pause, zero-background-burn Portal polling, SQLite 4 MiB bounded cache + 32 MiB mmap PRAGMAs, and single-job Guest Portal build in `release.yml`. Verified with `576/576` unit tests (`9,485` assertions), `lint`, `typecheck`, `portal-typecheck`, `relay-typecheck`, `frozen-lockfile`, and `wrangler deploy --dry-run`. Live npm release, physical OS service checks, and hosted load benchmarks remain tracked in [checklist.md](checklist.md).

### Historical Pass 1 Audit Details (`HH-51`–`HH-68`, Resolved Above)

### P0

No P0 condition verified in the reviewed checkout.

### P1

#### HH-51 · Timestamped notifications can crash the Portal workspace

**Correctness and remote operability.** Commit `640b2ef` replaced the relative-time import while three render branches still call it. Portal TypeScript reports `TS2304` at each call. Vite transpiles the unresolved references, so a timestamped vault-plugin proposal, fallback policy proposal, or fallback approval can interrupt the workspace render when that row is selected. Use the imported timestamp formatter across all three cards and render each populated notification group in the regression fixture. Require the Portal typecheck alongside both builds. [Imports](../portal/src/views/WorkspaceView.tsx#L33) · [Vault row](../portal/src/views/WorkspaceView.tsx#L741) · [Policy row](../portal/src/views/WorkspaceView.tsx#L798) · [Approval row](../portal/src/views/WorkspaceView.tsx#L857) · [Shared formatter](../portal/src/utils/workspace.ts#L150) · [CI gate](../.github/workflows/ci.yml#L40)

```diff
- {formatRelativeTime(item.createdAt)}
+ {formatNotificationTimestamp(item.createdAt, nowTick)}
```

#### HH-52 · Account vault sync broadens profile-specific bindings

**Least privilege and control inheritance.** The exporter in `c3ba5519` writes `profile_scope: "*"` for both heuristic/Google logins and named secrets, regardless of the local binding's profile. Its deduplication IDs also omit the profile. The importer preserves the wildcard and the resolver matches it on other profiles with enabled providers and an eligible origin. The normal client, origin, and provider checks still run, but the original profile restriction is lost. Preserve explicit scopes, include scope and provider identity in deduplication, and make wildcard export an intentional operator choice. Reconcile previously widened rows and cover matching profile IDs, other profiles, and explicitly wildcard bindings across paired nodes. [Login export](../src/browser/vault/setup.ts#L516) · [Secret export](../src/browser/vault/setup.ts#L549) · [Importer](../src/browser/vault/setup.ts#L594) · [Login resolution](../src/browser/vault/bindings.ts#L472) · [Secret resolution](../src/browser/vault/bindings.ts#L605)

#### HH-53 · Revoked vault mappings can survive on paired nodes

**Revocation, credential routing, and partition recovery.** The pull API returns the same empty array for a successful empty snapshot, an unsupported capability, and rejected or invalid replies. The coordinator writes the cache only for a nonempty result. The resolver continues to load that cache from the node home. This leaves the final removed binding available locally. The sibling SQL also clears `revoked_at` on upsert, while the coordinator pushes existing local registrations before pulling, so a node with the old entry can republish a revoked mapping on its next successful cycle. Distinguish authoritative empty snapshots from failures, bind the cache to pairing identity, and make revocation monotonic across retries and reconnects. Exercise deletion of the last entry, a stale publisher, an account switch, and a transient read failure. [Pull result](../src/cloud/sync.ts#L864) · [Coordinator](../src/cloud/coordinator.ts#L571) · [Cache consumer](../src/browser/vault/bindings.ts#L410) · [Cloud upsert](https://github.com/kxnghans/hansonhub-cloud/blob/caa8a3537d50cdcb0d699dc979d80a7e1e2b0ea5/supabase/migrations/0026_account_vault_bindings_and_profile_sync.sql#L188-L204)

#### HH-54 · Cloud Takeover sends typed text through the Relay in plaintext

**Credential confidentiality and node-first custody.** The ordinary hosted keyboard and paste paths supply text events to the cloud adapter, which serializes that text in the request body. The Durable Object forwards the parsed payload, and the daemon calls the plain input dispatcher. HTTPS secures transport to the Relay, while the Relay itself receives the text. A node-side sealed-input API exists and has unit coverage, but the ordinary hosted path does not call it. Route hosted text through the existing session-bound sealed-input path. Preserve local Guest keyboard behavior and normal hosted pointer actions, and assert at the hosted transport boundary that typed and pasted text remains sealed. [Keyboard and paste](../portal/src/components/Recovery.tsx#L662) · [Cloud request](../portal/src/adapters/cloud.ts#L423) · [Relay dispatch](../relay/src/node-relay-do.ts#L1290) · [Daemon input](../src/server/daemon.ts#L567) · [Node sealed input](../src/browser/runtime.ts#L495)

#### HH-55 · Takeover can apply input after the Relay has timed out

**Bounded resource use and mutation outcomes.** The DO includes a deadline and connection generation when it sends a Takeover request. The shared decoder omits those fields. An in-memory parse returned only the base fields, and the node's Takeover dispatcher neither checks a deadline nor revalidates the socket when work reaches the profile lifecycle gate. The DO's timeout deletes its waiter and returns 504. It leaves queued work in the daemon eligible to execute. The Takeover handler also has no corresponding per-node admissions cap, unlike MCP forwarding. Bound interactive work separately from MCP, preserve freshness metadata through the wire contract, and check it at actual dispatch. Return an outcome that distinguishes a rejected-before-dispatch event from an unconfirmed mutation. Preserve legacy compatibility through negotiated support. Verify queued input across timeout, disconnect and reconnect, and ensure stop and resume have capacity during saturation. [Wire schema](../packages/contracts/src/relay.ts#L171) · [Node dispatch](../src/cloud/relay-client.ts#L540) · [Profile queue](../src/server/takeover-guard.ts#L13) · [Relay timeout](../relay/src/node-relay-do.ts#L1301) · [MCP admission comparison](../relay/src/node-relay-do.ts#L949)

#### HH-56 · Interrupted staged-file publication can strand data and invalidate a profile's manifest

**Crash consistency and recoverability.** The capture renames the completed file before recording ownership. A crash between those operations leaves a finalized file without provenance, which managed cleanup and MCP reads deny. The manifest writer also truncates and rewrites the existing file in place, so a crash during that write can make previously valid captures fail closed across listing, reads, uploads, and cleanup. Publish through a recoverable on-disk state transition and replace the manifest atomically, or store per-file metadata in a transactional repository with a reconciliation step for the rename boundary. Keep provenance checks and never recover ownership from a filename alone. Inject failures before and after publication and migrate existing manifests without disturbing manually staged files. [Manifest write](../src/browser/staging.ts#L227) · [Publish order](../src/browser/staging.ts#L894) · [Cleanup eligibility](../src/browser/staging.ts#L336) · [Read rejection](../src/browser/staging.ts#L1039)

#### HH-57 · QR image export can proceed without a safety classification

**Secret custody and input classification.** The screenshot fallback keeps an image when rasterization fails, and the final suppression predicate cannot classify undecoded image content. When page context also yields no classification, the flow can attach that image to the hosted QR challenge. The source therefore permits an unclassified image through a path that promises to keep provisioning material on the node. Require a positive local classification before exporting an image through the challenge feed. Keep supported decoded sign-in QR flows and route unknown cases to the operator handoff. Cover failed decoding, verified sign-in images, and locally withheld provisioning images with synthetic fixtures. [Fallback and suppression](../src/browser/login/auth-wall-detection.ts#L520) · [Challenge creation](../src/browser/login/heuristic-sign-in.ts#L333) · [Hosted challenge serialization](../src/browser/runtime/vault-challenges.ts#L429) · [Daemon response](../src/server/daemon.ts#L465)

### P2

#### HH-58 · Takeover keyboard handling duplicates keys and loses paste ordering

**Exactly-once input and accessibility.** The focused textarea forwards Backspace, Enter, Tab, and arrows without stopping the key event. The parent viewport handles the bubbling event and dispatches it again. Multiline paste also starts independent requests for segments and Enter, so the daemon's arrival order can differ from paste order. Give each event one handler, respect IME composition, and serialize textual input for one takeover session before submitting it to either adapter. Cover keyboard corrections, tabbing, multiline paste, focus restoration, and reversed request completion. [Paste and proxy handler](../portal/src/components/Recovery.tsx#L662) · [Parent handler](../portal/src/components/Recovery.tsx#L705) · [Nested elements](../portal/src/components/Recovery.tsx#L922)

#### HH-59 · Account vault sync silently omits rows

**Completeness and observability.** Local export and outgoing sync both truncate to 200 rows without a continuation. The POST ignores HTTP status and its applied count. The sibling schema keys rows globally by deterministic `id` and filters conflicting updates to the same owner, so an identical generated ID in a second account can be silently omitted. Key the records by account and their intended scoped identity, send bounded pages with an acknowledgement, and surface redacted sync status. Preserve the existing page-size limit and cover the 201st row and two accounts with identical metadata. [ID derivation](../src/browser/vault/setup.ts#L513) · [Export cap](../src/browser/vault/setup.ts#L579) · [Client POST](../src/cloud/sync.ts#L919) · [HTTP status handling](../src/cloud/sync.ts#L363) · [Cloud key](https://github.com/kxnghans/hansonhub-cloud/blob/caa8a3537d50cdcb0d699dc979d80a7e1e2b0ea5/supabase/migrations/0026_account_vault_bindings_and_profile_sync.sql#L14-L18) · [Cloud upsert result](https://github.com/kxnghans/hansonhub-cloud/blob/caa8a3537d50cdcb0d699dc979d80a7e1e2b0ea5/supabase/migrations/0026_account_vault_bindings_and_profile_sync.sql#L188-L206)

#### HH-60 · Failed tab re-adoption leaves page listeners attached

**Lifecycle ownership.** The durable-tab path registers four telemetry listeners and a dialog handler before interceptor attach. On transient failure it intentionally leaves the page alive, removes only in-memory indexes, and retries on a later call. The old callbacks stay on the same page on every retry, retaining failed tab state. Install them after successful attach or remove them through one disposer on failed bind and normal release. Verify repeated attach failures followed by success yield one callback per event and no page closure. [Listener registration](../src/browser/tab-manager.ts#L449) · [Failed re-adoption](../src/browser/tab-manager.ts#L498) · [Retry path](../src/browser/runtime.ts#L1732)

#### HH-61 · Failed Takeover resizing can leave a stale, non-retryable viewport

**UI state consistency and correct input coordinates.** The resize effect records its deduplication key before the request, suppresses request errors, and treats the same size as already applied on later observer events. A lost resize can leave the remote viewport in its previous mode while the Portal toggle reflects its new value. Input and polls also replace the displayed frame without a shared frame or viewport revision. Acknowledge viewport configuration before recording it as applied, discard older responses, and keep coordinate events tied to the acknowledged frame. Retain responsive fit, desktop mode, and keyboard resizing. [Resize key and response](../portal/src/components/Recovery.tsx#L349) · [Frame polling](../portal/src/components/Recovery.tsx#L312) · [Coordinate input](../portal/src/components/Recovery.tsx#L568)

#### HH-62 · Expired staging and async capture receipts recover on different schedules

**Disk lifecycle and recoverability.** The production staging sweep is called only when staging another capture for the same profile. Reads hide expired captures while their bytes remain, and crash-orphaned partial files can remain on inactive profiles. Async receipts live only in a process map, are removed after five minutes, and become indistinguishable from unavailable IDs after restart or eviction. Add a bounded startup/idle sweep for known staging profiles and persist minimal owner-bound result state where needed to reconcile late retrieval or interrupted delivery. Preserve manual files, live authorization, and the no-blind-retry rule for unconfirmed delivery. [Sweep caller](../src/browser/staging.ts#L694) · [Listing expiry](../src/browser/staging.ts#L960) · [Job storage](../src/browser/download-jobs.ts#L168) · [Eviction](../src/browser/download-jobs.ts#L210) · [Receipt lookup](../src/browser/download-jobs.ts#L343)

#### HH-63 · Reconciliation drops ownership of surviving revoked-client tabs

**Durable tab isolation.** The restart loop unconditionally deletes rows for revoked or missing clients before checking whether the target still exists. A surviving page is never registered, then enters the normal unowned classification when reconciliation completes. Guarded cleanup can consequently classify an old agent tab as operator-opened, and the original ownership becomes unrecoverable. Retain a quarantined ownership record until verified close or explicit operator disposition. Keep revoked clients denied and preserve the last-window guard. [Row deletion](../src/browser/tab-manager.ts#L244) · [Reconciliation completion](../src/browser/runtime.ts#L1732) · [Unowned eligibility](../src/browser/runtime.ts#L1996) · [Unowned close](../src/browser/runtime.ts#L2145)

#### HH-64 · Notification rendering repeatedly scans all profiles

**Algorithmic efficiency and responsiveness.** Approval, proposal, and blocked-site ownership is calculated per row. The resolver uses a linear exact lookup followed by another full filter for the unique-profile fallback. The memo is also invalidated by the clock used for notification expiry. For `R` rows and `P` profiles that is worst-case `O(R × P)` per regroup, plus a separate protected-owner scan. Build exact and unique-profile indexes once per profile snapshot and reuse the selected profile for protection checks. Preserve ambiguous-ID handling, node scoping, and expiry. [Notification grouping](../portal/src/views/WorkspaceView.tsx#L344) · [Protected-owner check](../portal/src/views/WorkspaceView.tsx#L508) · [Lookup implementation](../portal/src/utils/workspace.ts#L542) · [Clock](../portal/src/hooks/usePortalSnapshot.ts#L120)

#### HH-65 · The interaction dispatcher couples three different operation lifecycles

**Cohesion and type safety.** `interaction.ts` is 1,943 lines, up 1,175 net lines from `qa`. The `authorizeAndDispatch` body starts at line 503 and combines normal pointer/form actions, direct and chooser uploads, capture approvals, async job delivery, and write journaling. The large-file response path similarly narrows unknown nested data using casts before mutating it to fit the MCP envelope. Keep a shared, typed authorization and dispatch context and extract existing upload, download, and compact receipt policy into focused modules. Preserve preflight order, exact origin/byte bindings, single-use approvals and all receipt forms. Base this split on existing test coverage and avoid extraction that adds a second policy layer. [Dispatcher](../src/browser/page/interaction.ts#L503) · [Upload](../src/browser/page/interaction.ts#L1147) · [Download](../src/browser/page/interaction.ts#L1237) · [Receipt shaping](../src/server/mcp-tools.ts#L1120)

#### HH-67 · Passkey fallback can click the same password action twice and overrun its deadline

**Bounded sign-in and idempotence.** The fallback tracks whether it clicked a password option, but that flag only controls the next poll delay. A still-visible password option can be clicked again after the first 4.5-second wait. The second wait is independent of the outer 5.5-second budget, and it waits on the first matching password element even when a different match becomes visible first. Bound waits by the remaining deadline, consume each verified fallback control once per document, and use the same visible, editable password criteria before and after the click. Preserve alternate sign-in menus, pinned origins, and immediate OTP handoff. [Fallback state](../src/browser/login/heuristic-sign-in.ts#L814) · [Password visibility](../src/browser/login/heuristic-sign-in.ts#L865) · [Click decision](../src/browser/login/heuristic-sign-in.ts#L875) · [Follow-up wait](../src/browser/login/heuristic-sign-in.ts#L922)

#### HH-68 · Failed profile pruning can leave stale Portal profiles under a healthy node

**Control-plane convergence and observability.** The branch adds a separate hosted prune operation after successfully pushing profile pages. The caller discards the response, including non-success HTTP status, and swallows transport errors. The coordinator records the main snapshot as synced while the Portal still loads the stale profile from the hosted table. Keep primary heartbeat and profile upserts independent, record a bounded redacted prune failure, and retry on the next complete inventory with the same node scope. Verify final-profile deletion, a failed prune after uploads, and reconnect after a local profile was recreated. [Prune request](../src/cloud/sync.ts#L718) · [HTTP response contract](../src/cloud/sync.ts#L363) · [Sync status](../src/cloud/coordinator.ts#L587) · [Portal profile query](../portal/src/adapters/cloud.ts#L1204)

### P3

#### HH-66 · Takeover modal focus and touch targets fall short of the Portal contract

**Keyboard accessibility and touch operation.** The custom portal sets `aria-modal` and locks page scrolling, but the opening effect does not move or contain focus or restore the trigger on close. The stage removes its focus outline. Takeover header controls are 38 px, dock controls are 36 px, and the non-swipe clear button is 24 px. Reuse the shared accessible dialog behavior while preserving the fullscreen skin and keyboard forwarding. Give the stage a tokenized focus indicator, make the controls' hit areas at least 44 px, and honor reduced motion for the notification swipe transition while preserving swipe and button dismissal. [Open effect](../portal/src/components/Recovery.tsx#L270) · [Modal markup](../portal/src/components/Recovery.tsx#L806) · [Header controls](../portal/src/styles/workspace.css#L3146) · [Stage focus](../portal/src/styles/workspace.css#L3240) · [Dock controls](../portal/src/styles/workspace.css#L3331) · [Notification targets](../portal/src/views/workspace-notifications.css#L258) · [Shared dialog](../packages/ui/src/components/Dialog.tsx#L1)

### High-Leverage Performance & Size Optimization Opportunities

All size values are bytes. Portal and CLI builds were produced in memory from the current checkout with the installed Bun 1.5.0 toolchain. Gzip uses level 9 and is a comparison baseline. The existing dist files were left unchanged.

| Artifact | Raw | Gzip |
| --- | ---: | ---: |
| Guest initial JavaScript | 831,452 | 245,968 |
| Portal stylesheet, either mode | 149,435 | 25,292 |
| Cloud initial JavaScript, four static chunks | 889,761 | 256,664 |
| Cloud initial JavaScript, app / React / Supabase / TanStack | 316,522 / 223,231 / 232,818 / 117,190 | 88,875 / 68,601 / 60,230 / 38,958 |
| Cloud Account route chunk | 159,319 | 45,433 |
| CLI JavaScript, current build | 2,703,116 | 621,172 |
| CLI JavaScript, whitespace-minified candidate | 2,369,564 | 584,898 |
| CLI JavaScript, fully minified candidate | 2,007,623 | 538,834 |
| Relay entry, minified Bun browser-target estimate | 165,701 | 47,684 |

1. **Takeover bandwidth and input latency.** Polling at 1.5 seconds schedules up to 40 full-frame requests per visible minute before input refreshes. The hosted JWT path uses two serial Supabase calls per request, or up to 80 auth/ownership calls per idle visible minute. A successful non-move input adds 120 ms of settle time, a barrier check, and screenshot/title/active-element work while holding the profile gate. Add a frame revision with unchanged responses, coalesce passive refreshes and pointer motion, and separate input acknowledgement from frame capture while preserving click-to-keyboard metadata, current owner checks, and bounded CDP fallback. Measure p95 input-to-paint and idle relay work before considering a longer-lived channel. [Portal polling](../portal/src/components/Recovery.tsx#L305) · [Input refresh](../portal/src/components/Recovery.tsx#L538) · [Owner lookup](../relay/src/index.ts#L488) · [Capture on input](../src/browser/takeover-session.ts#L952)
2. **Native capture and staged reads.** Chromium first writes a native browser artifact. The daemon then streams it into a second full-size file and hashes it before publishing. On the same filesystem, a safe artifact adoption path can remove one full-size write and reduce peak duplicate storage. Keep a bounded streaming copy for cross-device or unsupported cases, and preserve GUID authorization, digest, permissions, disk reserve and crash recovery. For repeated reads, avoiding synchronous filesystem calls and full manifest parsing per chunk can improve MCP tail latency. Likewise, page the authorized metadata before sorting/statting an entire directory while preserving current order and listing limits. [Native artifact](../src/browser/staging.ts#L741) · [Staging copy](../src/browser/staging.ts#L848) · [Listing](../src/browser/staging.ts#L947) · [Chunk read](../src/browser/staging.ts#L1039)
3. **Cloud control-cycle latency.** Seven independent reads after account state and pairing rotation are serial. Run them as a bounded parallel group or fetch them as one authenticated snapshot RPC, then apply them in the existing deterministic order with the same failure semantics. The default 10-second cycle also attempts a vault POST and GET when pairing supports it and local vault rows exist, or up to 12 vault requests per minute per node. After revocation semantics are fixed, use versioned checks and change-only publication. Preserve pause precedence, approval expiry, grant consumption, and proposal quarantine. [Default cadence](../src/cloud/coordinator.ts#L21) · [Serial pulls](../src/cloud/coordinator.ts#L356) · [Vault sync](../src/cloud/coordinator.ts#L571)
4. **Tab reconciliation and MCP catalog.** Every candidate page target lookup currently attaches, queries and detaches a CDP session, serially across pages. Reuse known page IDs for the lifetime of a browser connection and bound concurrency for misses while retaining failure guards. SQLite `EXPLAIN QUERY PLAN` on the actual migration uses `idx_agent_tabs_profile_client` and a temporary sort for both profile filters. Check whether a small ordering index or a single-pass stable partition is worth it only after reducing CDP round trips. Separately, cache the four public MCP catalog variants by Files and Advanced visibility so sessions and control updates stop recompiling the same Zod schemas and hashing identical descriptors. Recheck permissions on every list/call and preserve revisions and notification semantics. [Target lookup](../src/browser/launcher.ts#L75) · [Reconciliation](../src/browser/tab-manager.ts#L213) · [SQL ordering](../src/core/store.ts#L443) · [Catalog generation](../src/server/mcp-tools.ts#L2396)
5. **Portal entry size and React work.** Cloud entry imports Workspace eagerly, including Takeover and challenge modules, even on signed-out, consent, and pairing paths. Split the workspace and heavy interactive features where they are entered and preload the appropriate feature on navigation intent. Preserve the callback routes, local/offline dashboard, and both themes. Apply the notification index from HH-64 and keep frame updates scoped to the overlay. Guest currently uses one inlined JS file, so a Guest split requires deterministic packaging and allowlisted serving of every local chunk. [Entry](../portal/src/main-cloud.tsx#L1) · [Workspace import](../portal/src/App.tsx#L49) · [Eager workspace features](../portal/src/views/WorkspaceView.tsx#L1) · [Guest build](../portal/vite.config.ts#L78) · [Static serving](../src/server/http.ts#L28)
6. **CLI distribution and startup.** Full minification reduced the in-memory JavaScript artifact by 695,493 raw bytes and 82,338 gzip bytes. A whitespace-only change reduced it by 333,552 raw bytes. These are candidate measurements, with binary size and executable behavior still to verify. The median of 11 warm `--help` processes was 140.0 ms from source and 129.2 ms from the existing bundle on this Mac. Render help/version before loading the runtime command graph, and verify parse failures, normal commands, source mode, npm fallback, and native smoke tests. The shipped dashboard files account for 1,081,468 raw source-asset bytes embedded as text. For a further reduction, test a compact embedded representation and retain the standalone fallback, CSP, and exact decoded assets. [Build command](../package.json#L54) · [CLI entry](../src/cli/index.ts#L1) · [Eager runtime dependencies](../src/cli/commands.ts#L1) · [Embedded assets](../src/server/http.ts#L5)
7. **Release builds, tests, and dead weight.** The release matrix builds the same Guest Portal on nine targets before compiling binaries. Build the verified Guest assets once per input revision, share the exact files across all nine targets and keep per-platform smoke tests. The unit suite took 49.74 seconds on this Mac. The three-size Chromium transfer case took 104.60 seconds of the 125.36-second E2E run. Profile capture, hashing, and upload separately, then run independent fixtures in isolated processes where timing improves without increasing shared-disk contention. Preserve the 22, 54, and 637 MiB checks. The Portal declares a direct Radix Tabs dependency with no direct source import. The shared UI Tabs wrapper still uses and declares it, so removing the redundant declaration preserves behavior. The two README hero PNGs total 2,181,648 bytes and are both in use. Compare pixel-identical lossless encodings before changing them, preserving both images and their theme selection. [Release matrix](../.github/workflows/release.yml#L37) · [Repeated build](../.github/workflows/release.yml#L97) · [Transfer fixture](../tests/e2e/large-file-transfer.test.ts#L219) · [Portal dependency](../portal/package.json#L13) · [Shared wrapper](../packages/ui/src/components/Tabs.tsx#L1) · [README assets](../README.md#L26)

### Verification and 72-hour failure scenarios

- **Code and build.** Lint and root/relay typechecks passed. Portal typecheck failed with the three HH-51 errors. Applying the documented three replacements in an in-memory TypeScript compiler host cleared all diagnostics. The full unit suite passed 534 tests with 8,988 assertions across 85 files. Real Chromium E2E passed 8 tests with 518 assertions across four files, including Chrome and Brave co-browsing on macOS. In-memory Guest, Cloud and CLI builds emitted bundles. Vite did not catch the missing Portal symbol.
- **Tenant and input boundaries.** Traced MCP active-client/profile/origin rechecks, staged upload authorization and file chooser binding, local and relay admin authentication, scoped vault resolution, passkey fallback, QR redaction, and Takeover transport. Checked relay generation checks, MCP body and concurrency limits, and the separate Takeover path. [Staged chooser](../src/browser/page/interaction.ts#L1192) · [Takeover auth](../relay/src/index.ts#L590) · [Relay reply fencing](../relay/src/node-relay-do.ts#L630)
- **Clock skew, network partition, and restart.** Exercise a revoked vault binding across a 72-hour disconnect with a stale publisher, late Takeover commands after queue expiry and WebSocket replacement, and crashes before/after staged publication and receipt delivery. Retain existing checks for reachability, owner consent, local/hosted pause, valid approval expiry and read denial. Use monotonic elapsed time for wait budgets and verify persisted wall-clock deadlines across skew. [Approval checks](../src/cloud/sync.ts#L808) · [Sync timeout](../src/cloud/sync.ts#L266) · [Capture watchdog](../src/browser/download-jobs.ts#L85)
- **UI and deployment boundaries.** Inspected JSX event ownership, keyboard and modal behavior, shared token use, reduced-motion rules and touch dimensions. Physical mobile keyboard, 60 FPS, hosted load, and standalone binary size checks remain open.

## December 15 sibling audit (Resolved in `v0.1.0-beta.6`)

Reviewed the `feat/hub-global-controls-and-icons` working copy at `b9bdfe1` alongside the cloud working copy at `9930123`. All P1/P2/P3 items below (`HH-42` through `HH-50`, plus the second-pass refinement findings from GPT-6.3 Astra Medium) are resolved in `v0.1.0-beta.6`:

- **HH-42**: Kept site and setting proposal decisions strictly scoped to the requesting client/profile/machine with no silent cross-client fan-out or implicit Hub-wide bulk updates.
- **HH-43**: Switched capability edits to per-client delta patching (`capabilityPatch`), ordered wildcard matching by specificity ahead of recency, added universal 2-letter ccTLD second-level public-suffix protection (`*.co.za`, `*.gov.gh`, etc.), and implemented transactional scope conversion (`convertPolicyScope` + `POST /api/policies/convert-scope` + `convert_node_policy_scope` RPC) preserving `expiresAt` and `actionRules`.
- **HH-44**: Threaded `resolveHansonHome()` into `mcp-stdio.ts`, lowered `MAX_STAGED_CHUNK_BYTES` to `160 KiB` (relay-safe), retained provenance for every existing staged file on disk, failed closed on unowned files for MCP clients, and enforced active origin read authorization (`canReadOrigin`) on listing and chunk reads.
- **HH-45**: Unified upload path normalization (`normalizeUploadStagingPaths`), rejecting conflicting forms and binding the exact structured file list for both approval hashing and execution.
- **HH-46**: Added `resetIdentityUiState()` and forced refreshes on sign-in and QA/Production environment switches so superseded in-flight loads never stall the first render.
- **HH-47**: Aligned macOS `launchd` (`KeepAlive.SuccessfulExit = false`) and Linux `systemd` (`KillMode=process`) templates with clean CLI stop and detached Chromium reattach.
- **HH-48**: Download size rejection coverage verified across unit and Chromium suites; tracked alongside browser CI stability.
- **HH-49**: Added 60-second slow-resource caching (`slowCache`) in `CloudSupabaseAdapter` and raised the background poll interval to 10 seconds.
- **HH-50**: Latched `blockedOpen` disclosure state on search reveal so highlight expiry never closes the section or drops focus.

### Detailed audit log (historical reference)

### P1

#### HH-42 · Proposal decisions change permissions and settings outside the request

The shared portal commits a site decision for the requesting client, then writes the chosen tier for other clients. Its setting handler commits a profile or machine decision and follows it with a Hub-wide update. A failure in the second write leaves the first decision committed while the UI reports a failed save. Keep each decision within its requested scope and make any broader change a separate, explicit operation. Regression coverage should include another client on the same site, another profile, and another machine. [Site decision](../portal/src/App.tsx#L817) · [Setting decision](../portal/src/App.tsx#L876) · [Guest bulk change](../portal/src/adapters/local.ts#L351)

```diff
  await adapter.decideSettingProposal(proposal.id, decision);
- if (decision === "approved") {
-   if (proposal.setting === "autoLaunch") {
-     await adapter.setHubControls({ autoLaunch: proposal.requestedValue });
-   } else if (proposal.setting === "stagingEnabled") {
-     await adapter.setHubControls({ fileStaging: proposal.requestedValue });
-   } else if (proposal.setting === "keepAwake") {
-     await adapter.setHubControls({ keepAwake: proposal.requestedValue });
-   }
- }
```

#### HH-43 · Grouped policy edits overwrite individual client rules

Reviewed rows combine multiple clients' modes and capability rules. The capability editor writes the combined mode and rules to each client, so a scoped edit can change another client's base mode and exceptions. Domain conversion reuses that combined grant, drops expiry, and commits the replacement and source revocations separately. Wildcard lookups also sort overlapping matches by modification time, so editing a broader rule can change which restriction applies. Patch each policy's selected fields, preserve expiry, convert scopes transactionally, and resolve wildcards by documented specificity. [Row aggregation](../portal/src/utils/workspace.ts#L172) · [Capability save and scope conversion](../portal/src/App.tsx#L704) · [Wildcard lookup](../src/core/store.ts#L839)

```diff
- interactMode: row.interactMode,
- actionRules: payload.actionRules,
+ interactMode: matched.interactMode,
+ actionRules: applyCapabilityPatch(matched.actionRules, changedCategories),
```

#### HH-44 · Staged reads differ across transports and lack capture ownership

A real stdio MCP call with a staged fixture returned `INTERNAL_ERROR` because the stdio constructor has no staging home. The maximum raw chunk also fills the Free Relay response budget in base64 before MCP adds JSON framing. The read tool authorizes profile visibility, while staged captures carry no client or origin provenance for applying a narrower read decision. Thread the existing home into stdio, size chunks for the serialized transport envelope, and authorize listing and reads against stored provenance. Exercise the same fixture through stdio, HTTP, and Free Relay. [Stdio constructor](../src/server/mcp-stdio.ts#L11) · [Read tool](../src/server/mcp-tools.ts#L1118) · [Capture storage](../src/browser/staging.ts#L194) · [Chunk size](../src/browser/staging.ts#L350) · [Relay response cap](../relay/src/node-relay-do.ts#L471)

#### HH-45 · Upload approval and execution use different file inputs

Approval hashing and execution use different precedence for legacy and multi-file upload arguments. An approval therefore may bind a different input from the ordered file list used by execution. Normalize upload arguments once, reject conflicting forms, and use the same structured file list for authorization and execution. Cover single-file and multi-file approvals and preserve legacy callers that send one valid form. [Approval binding](../src/browser/page-ops.ts#L1313) · [File selection](../src/browser/page-ops.ts#L1661)

#### HH-46 · Portal identity changes can skip their first refresh

Sign-in and the authenticated environment switch use a refresh that returns early if a load is already in flight. The adapter correctly retires the older response, but that can leave the portal displaying the previous environment or staying on sign-in with no automatic polling. Invalidate the old generation on identity change, start a forced load, and reset stale identity-specific UI state. Cover sign-in and QA/production switching with a delayed preceding load. [Refresh guard](../portal/src/App.tsx#L382) · [Sign-in](../portal/src/App.tsx#L589) · [Environment switch](../portal/src/App.tsx#L1136)

### P2

#### HH-47 · Service-manager behavior differs from CLI stop semantics

The macOS agent uses unconditional `KeepAlive`, so it can restart after a successful operator stop. The Linux unit leaves systemd's default control-group shutdown behavior in effect. Chromium is detached by the launcher but remains in the service group, so stopping the unit can terminate browsers that the daemon expects to reattach. Align launchd's restart condition with the watchdog exit and give managed browsers an explicit lifetime outside the daemon unit. Verify installed stop and recycle on macOS and Linux. [Service templates](../src/cli/service.ts#L117) · [Chromium launcher](../src/browser/launcher.ts#L559) · [Apple launchd](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) · [systemd KillMode](https://www.freedesktop.org/software/systemd/man/latest/systemd.kill.html)

#### HH-48 · Chromium download size rejection timed out in the full suite

The full Windows suite observed a timeout waiting for a download where the test expected `DOWNLOAD_TOO_LARGE`. The same file passed in isolation. The failing path waits for the response-stage CDP interceptor or native download notification. Instrument those outcomes and confirm repeated small and oversized captures under each CI browser before tuning timeouts. This differs from the prior teardown lock. [Size assertion](../tests/unit/browser/hardening-and-staging.test.ts#L451) · [Response-stage capture](../src/browser/interceptor.ts#L995)

#### HH-49 · Portal polling reloads the full account bundle

A visible signed-in tab can refresh every five seconds. One hosted snapshot requests auth settings, account and machine state, policies, request lists, analytics, and a retention sweep before optional fallback requests. This can reach about 250 requests per minute per tab. Give requests and node status their own polling path, refresh slower resources on demand, and bound and cancel superseded loads. [Poll schedule](../portal/src/App.tsx#L417) · [Hosted snapshot](../portal/src/adapters/cloud.ts#L679)

### P3

#### HH-50 · A blocked search result loses focus when its highlight ends

Selecting a blocked result opens its disclosure via a transient highlight. Clearing that highlight closes the disclosure and can hide the focused result. Keep the disclosure open after keyboard navigation until the user closes it. [Highlight timer](../portal/src/App.tsx#L543) · [Blocked disclosure](../portal/src/components/ProfilePolicies.tsx#L752)

### Verification and prior findings

Lint, root, portal and relay type checks, CLI bundle, standalone Windows executable, npm pack manifest, and Wrangler dry run passed. Fresh Guest and hosted builds matched all six portal files. Both real Chromium E2E tests passed. The first full suite passed 209 of 210 tests after the download timeout. The affected file passed in isolation, and the second full run passed all 210 tests.

The direct policy PATCH, adapter refresh and approval checks, Pending tab behavior, and combobox improvements from the first audit are present. HH-42, HH-43, HH-46, and HH-50 cover distinct paths introduced or exposed by the current UI. Windows Script Host preserved both Unicode fixture paths and forwarded the watchdog exit code. The original Windows SPA teardown ran successfully in this pass.

Executor confirmed the existing beta.5 connection and live relay synchronization. It had zero visible profiles for that client, so authenticated site use, fresh OAuth consent, and full hardware onboarding remain open. Recovery after a lost pairing rotation response or keychain failure also remains open in the [rollout checklist](checklist.md#phase-1-pre-launch-blockers-live-oauth-verification-and-relay-benchmarks).

## Sibling project audit (Resolved in `v0.1.0-beta.4`)

The beta.4 changes below addressed the original reports `HH-32` through `HH-41`. Follow-up findings and remaining verification are in the [December 15 audit](#december-15-sibling-audit).

- **HH-32 (Live relay credential rotation)**: Added `NodeRelayClient.replacePairingSecret` with cumulative redaction and reconnect, called from `DaemonServer` `onSecretRotated` only after keychain persistence succeeds, with scrubbed error auditing on persistence failure.
- **HH-33 (Portal single-flight refresh & generation guards)**: Added `StaleSessionError`, monotonic `sessionGeneration` in [cloud.ts](../portal/src/adapters/cloud.ts), single-flight `refreshSessionOnce` retry on `401`, and `refreshSeqRef` commit guards in [App.tsx](../portal/src/App.tsx).
- **HH-34 (Approval race verification)**: `decideApproval` now sends `&select=id,status` + `Prefer: return=representation`, validates single-row ID/status before emitting telemetry, and triggers a refresh on conflict.
- **HH-35 (Preserve local action rules & expiry)**: Added `SqliteStateStore.updatePolicyTier` + `PATCH /api/policies/:id` preserving existing `actionRules` and `expiresAt`, wired `adapter.updatePolicyTier` into reviewed site edits, displayed `Action: <category>` on scoped proposals, and locked resolved scoped proposal edits.
- **HH-36 (RSS watchdog recycle)**: Propagated `reason: "watchdog"` through daemon shutdown; `HANSONHUB_SERVICE=1` exits with code `75` for OS supervisor restarts while standalone mode respawns cleanly after releasing the port.
- **HH-37 (Windows VBS Unicode launcher)**: Encodes `HansOnHubDaemon.vbs` with UTF-16LE BOM via `encodeServiceDefinition` so non-ASCII paths round-trip cleanly under Windows Script Host.
- **HH-38 (Periodic 14-day history pruning & upload cutoff)**: Scheduled an `.unref()` periodic `pruneExpiredRequests(14)` timer in `DaemonServer` (cleared on stop) and filtered terminal records older than 14 days from cloud upload snapshots.
- **HH-39 (Freeze Pending auto-switch)**: Operator decisions freeze automatic tab switching (`userTouchedTabRef.current = true`), and Pending stays open while resolved rows remain visible.
- **HH-40 (Windows E2E teardown hardening)**: Surfacing daemon stop failures, waiting for test-owned Chromium processes, and retrying transient Windows `EBUSY`/`EPERM`/`ENOTEMPTY` directory removals in [mvp.test.ts](../tests/e2e/mvp.test.ts).
- **HH-41 (Search combobox & focus management)**: Added `role="combobox"`, `aria-activedescendant`, active option `scrollIntoView`, mobile trigger focus restoration in [PortalSearchModal.tsx](../portal/src/components/PortalSearchModal.tsx), and destination focus in [WorkspaceView.tsx](../portal/src/views/WorkspaceView.tsx).

## Resolved findings

### HH-01 through HH-24 (MVP core, relay, OAuth 2.1, staging, and 2-repo split)

- **Profile cleanup, relay admission, buffered GET, heartbeat reconnect, and approval focus (`HH-01` through `HH-05`)**: Serialized profile deletion and Guest Reset disk cleanup (`ProfileLifecycleGate`), pre-body-read Bearer and DO admission caps (`429 RELAY_BUSY`, `408 REQUEST_TIMEOUT`), prompt `405` on buffered relay `GET`, unanswered ping heartbeat timeout reconnect (`4000`), and Guest Console approval keyboard focus preservation.
- **Multi-tenant relay, Supabase hardening, brand alignment, opener tracking, and pacing (`HH-06` through `HH-10`)**: Per-node SHA-256 relay verification via Supabase (`60s` positive isolate cache), forced RLS and pairing RPCs (`0002`), `hansonhub` CLI ergonomics (`init --auto`, `doctor --fix`, `config`, `pair`, `service install`, `update`), CDP target opener tracking preserving manual operator tabs (`HH-09`), and `InteractionPacer` (`350ms` default write pacing, `HH-10`).
- **Universal OAuth 2.1, `login`, bidirectional grants, webhooks, npm packaging, and Tailscale `allowedHosts` (`HH-11` through `HH-16`)**: Universal `/mcp` OAuth 2.1 + PKCE advertising fragment-free `https://hansonhub.dev/oauth`, loopback `hansonhub login`, synced blocked companion origins and remote cloud grants (`0003`), secret-free `approvalWebhookUrl`, `SSO_REDIRECT_NEEDS_REAUTH` hints, `@hansonhub/cli` npm packaging + `v0.1.0-beta.2` GitHub Releases with npm OIDC Trusted Publishing and `SHA256SUMS.txt`, and opt-in `allowedHosts` for private Tailscale Serve HTTPS proxying.
- **SSRF hard-blocking, capped Free Relay, tiered policies, Custom tunnels, browser hardening, staging, and 2-repo split (`HH-17` through `HH-24`)**: Default `SSRF_BLOCKED` on loopback/private ranges, `DAEMON_VERSION` from `package.json`, Supabase `0004` entitlements and monthly relay caps (`429 RELAY_MONTHLY_CAP_EXCEEDED`, `503 NODES_PAUSED`), SQLite v2 tiered `Auto`/`Ask`/`Block` rules with hard-blocked `password_change`/`account_delete`, client scopes, `Protected`/`Open Browsing` profile modes, curated SPA companion presets, `token rotate`, `pause [--resume]`, 1-command `up --tunnel`, opt-in `autoLaunch`, upfront selector diagnostics, CDP `Storage.clearDataForOrigin`, unlink-safe `profile attach`, sandboxed `HANSONHUB_HOME/staging/` (`upload_file`, `capture_download` with header-stage size rejection and SHA-256 receipts), native JS dialogs, waits, scoped popups, zero-raw-color ESLint enforcement, and the clean split into private `kxnghans/hansonhub-cloud`.

### HH-25 through HH-30 (QA candidate hardening)

- **Version-pinned `npx` MCP onboarding and release preflight (`HH-25`, `HH-30`)**: [onboarding.ts](../src/contracts/onboarding.ts) generates durable version-pinned `npx` MCP invocations for one-shot installs, and [release.yml](../.github/workflows/release.yml) runs shared tag/version verification and clean-directory tarball install checks before both GitHub Release and npm publication.
- **Revocable node-secret sync and independent local vs. hosted pause (`HH-26`, `HH-27`)**: Hosted daemon sync runs through `sync_paired_node` with the 30-day revocable pairing secret (`relaySecret`), surviving browser access-token expiry and daemon restarts. Local pause and hosted account pause persist independently so hosted resume never clears a local emergency pause.
- **Idempotent relay usage refunds and per-action policy preservation (`HH-28`, `HH-29`)**: [relay/src/index.ts](../relay/src/index.ts) pairs `reserve_relay_usage` with `release_rejected_relay_usage` so bad credentials, offline nodes, and `RELAY_BUSY` leave monthly quota intact. Partial cloud policy updates in [coordinator.ts](../src/cloud/coordinator.ts) and [store.ts](../src/core/store.ts) preserve existing local per-action rules.
- **HH-31, 5-level cascade, unified React Guest Console, token auto-refresh, idle watchdog, telemetry guardrails, and live relay deploy**: Closed `HH-31` with bounded multi-page snapshot sync (`buildPaginatedCloudSnapshots` / `pushPaginatedMetadataSnapshots`), shipped SQLite v3 4-tier control inheritance (with legacy cascade compatibility) + prompt-injection-safe `request_policy_change` MCP tool & Admin API, embedded the shared MIT Vite + React + TypeScript + Radix portal ([portal/](../portal/)) with the Dec 13 Winged-H Globe mark into [src/dashboard/](../src/dashboard/), added sliding-window pairing-secret rotation (`< 7 days` left) and rotating OAuth 2.1 `refresh_token` grants with replay family revocation, shipped the 250 MB idle RSS watchdog ([watchdog.ts](../src/server/watchdog.ts)), added canonical [telemetry.ts](../src/contracts/telemetry.ts) + ESLint PostHog bans, configured `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` GitHub Actions secrets for [.github/workflows/deploy-relay.yml](../.github/workflows/deploy-relay.yml), deployed `hansonhub-relay` live to `https://relay.hansonhub.dev` (confirmed `grant_types_supported: ["authorization_code","refresh_token"]` and `/health` OK), and cleaned up the Executor Cloudflare account description. Verified with `175/175` unit tests (`eslint`, `tsc`, `dist/cli.js`, `dist/hansonhub.exe`) and cross-viewport visual browser QA.

---

## Open gaps, pain points, and proposed mitigations

Each item is tagged **[Slam dunk]** (clear, low-risk work ready to execute) or **[Needs investigation]** (requires credentials, design, measurement, or hardware verification).

### Auth, live OAuth verification, relay deploy, and benchmarks

- **Live 1-click OAuth import and refresh verification [Needs investigation]**: `https://hansonhub.dev` and `https://relay.hansonhub.dev` (now advertising `authorization_code` + `refresh_token`) are live, and Google + GitHub OAuth + Resend SMTP are enabled in Supabase Auth. Log end-to-end 1-click OAuth import, silent refresh, and remote revoke tests in Executor (`apps.importCustom`), Claude (Custom Connector), and Cursor.
- **Live WebSocket Hibernation and relay load/failover benchmarks [Needs investigation]**: `NodeRelayDO` uses SQLite Durable Objects (`new_sqlite_classes`) and `acceptWebSocket`/`serializeAttachment` hibernation in [node-relay-do.ts](../relay/src/node-relay-do.ts). Confirm live hibernation behavior, peak Worker memory, 6-call `429 RELAY_BUSY` concurrency saturation (4 succeed, 2 return `429`), and live deploy failover reconnect timing.

### Data-plane cloud adapters, approval channels, and ecosystem wrappers

- **BYO cloud upload adapters for Google Drive, iCloud, and S3 [Needs investigation]**: Local sandboxed staging (`upload_file`, `capture_download` with header size checks and SHA-256 receipts) is shipped (`HH-22`), while direct host-to-cloud upload adapters returning a compact `fileId`/storage handle over the relay remain open as a Phase 2 fast-follow.
- **Interactive approval channels and platform wrappers [Needs investigation]**: Remote approval polling plus `approvalWebhookUrl` are live, and the canonical agent skill ([skills/hansonhub/SKILL.md](../skills/hansonhub/SKILL.md)) is shipped. Interactive push channels (MCP Elicitation, Discord, Telegram, PWA push) and thin post-launch marketplace plugin wrappers (`.mcpb`, Claude Code, Antigravity, Cursor, Gemini CLI) remain open.
- **Zero CLI telemetry in v1 [Decision locked]**: CLI telemetry remains off/absent at v1 launch for maximum Show HN trust; opt-out PostHog is deferred until post-launch funnel data is needed.

### Browser runtime, policy edge cases, and security boundaries

- **14-day dogfooding and opt-in `op`/`bw` vault testing [Needs investigation]**: Daily 14-day dogfooding across both hosted relay and private Tailscale Serve, plus locked-vault and user-presence TOTP testing for opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoff, remain open. CAPTCHA, hCaptcha, and passkeys still require headed human sign-in.
- **Unauthenticated loopback CDP port [Needs investigation]**: Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach across daemon restarts. Evaluate authenticated local browser control before supporting shared multi-user hosts.
- **Worker-dependent sites, GET side effects, complex portals, and destructive writes [Needs investigation]**: Test worker-heavy sites (currently blocked in agent tabs), evaluate per-path guards for mutating GET routes, test companion grants on OAuth/payment iframes, and refine which destructive writes force live approval even under relaxed rules.
- **Unmeasured runtime targets [Needs investigation]**: Benchmark 1-minute time-to-first-read and 1 to 5 concurrent session targets before publishing claims.

### Cross-OS hardware and hosted custody

- **Real macOS, Linux, and fresh Windows hardware checks [Needs investigation]**: Verify physical macOS GUI/Touch ID `LaunchAgent` + Keychain prompts, desktop Linux `systemd --user` + `secret-tool` + no-Chrome cold-start, WSL, containers, and fresh Windows hosts beyond GitHub Actions CI.
- **Phase 3 reliability and Phase 4 scale [Needs investigation]**: Ship proactive session-health heartbeats (`Healthy`/`Expiring`/`Needs Auth`) and community auth/allowlist recipes in Phase 3; defer any optional Go (`tsnet`) or Rust security sidecar until enterprise demand or runtime profiling requires it. Commercial **HansOn Cloud** ($29/mo) and **HansOn Teams** ($25/seat/mo) custody, isolation, and billing live in private `kxnghans/hansonhub-cloud`.
