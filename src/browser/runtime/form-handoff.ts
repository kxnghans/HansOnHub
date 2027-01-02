import { executeSaveToVaultHandoff, type SaveToVaultAdapter, type SaveToVaultStatus } from "../browser-permissions";
import type { LoginProvider } from "../vault/save-login";
import crypto from "node:crypto";
import { CompactEncrypt, compactDecrypt, importJWK } from "jose";
import type { ElementHandle, Frame, Page } from "playwright-core";
import {
  CompactJweSchema,
  type ChallengeResolvedSurface,
  type CompleteFormFieldSpec,
  type CompleteFormPayload,
  type RequestFormInputField,
} from "@hansonhub/contracts/agent-secrets";
import { HansonError, parseCanonicalOrigin } from "../../contracts";
import type { ChallengePublicJwk } from "../../crypto/challenge-e2ee";
import { isTrustedPaymentFrame } from "../vault/payments";
import { resolveRef } from "../element-refs";
import { getPageId, type SignInChallengeRegistry } from "../local-login";

export const COMPLETE_FORM_JWE_TYP = "hansonhub-complete-form-v1";
export const DEFAULT_COMPLETE_FORM_TTL_MS = 5 * 60 * 1000;
export const MAX_COMPLETE_FORM_FIELDS = 20;
export const MAX_COMPLETE_FORM_PLAINTEXT_BYTES = 16_384;
export const SECRET_FIELD_ATTR = "data-hansonhub-secret-field";

const RSA_PARAMS: RsaHashedKeyGenParams = {
  name: "RSA-OAEP",
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: "SHA-256",
};

export interface BoundFormFieldBinding {
  fieldId: string;
  spec: CompleteFormFieldSpec;
  frame: Frame;
  frameUrl: string;
  handle: ElementHandle<HTMLElement | SVGElement>;
  /** Local-only selector hint kept strictly in daemon memory; never sent to cloud or LLM. */
  selectorHint: string;
}

export interface BoundFormRecord {
  challengeId: string;
  clientId: string;
  profileId: string;
  tabId?: string;
  page: Page;
  pageId: string;
  origin: string;
  pageUrl: string;
  nonce: string;
  expiresAt: number;
  saveToVaultEligible: boolean;
  saveProvider?: LoginProvider;
  saveTargetId?: string;
  saveDestinationLabel?: string;
  saveConfigDigest?: string;
  publicJwk: ChallengePublicJwk;
  privateKey: CryptoKey;
  keyId: string;
  hasPaymentField: boolean;
  bindings: Map<string, BoundFormFieldBinding>;
}

export interface CompleteFormCreateResult {
  challengeId: string;
  status: "form_input_required";
  deliverySurface: "portal_only";
  origin: string;
  fieldCount: number;
  expiresAt: string;
  portalUrl: string;
  tabId?: string;
  summary: string;
  next_action: string;
}

export interface CompleteFormFulfillResult {
  ok: boolean;
  status:
    | "filled"
    | "not_found"
    | "expired"
    | "already_used"
    | "client_mismatch"
    | "portal_only_required"
    | "e2ee_required"
    | "invalid_e2ee_payload"
    | "binding_mismatch"
    | "origin_mismatch"
    | "validation_failed"
    | "stale_form_target";
  challengeId: string;
  filledFieldIds?: string[];
  saveToVaultAvailable?: boolean;
  saved?: boolean;
  saveStatus?: SaveToVaultStatus;
  saveReceipt?: string;
  saveErrorCode?: string;
  errorCode?: "STALE_FORM_TARGET";
  fallbackTier?: 3;
  message?: string;
}

function computeKeyId(jwk: JsonWebKey): string {
  const canonical = JSON.stringify({ kty: jwk.kty, n: jwk.n, e: jwk.e });
  return crypto.createHash("sha256").update(canonical).digest("base64url").slice(0, 16);
}

function deriveFieldId(field: RequestFormInputField, index: number): string {
  if (field.fieldId) return field.fieldId;
  const suffix = field.ref.replace(/^@/, "").replace(/[^a-zA-Z0-9_-]/g, "");
  return suffix ? `field_${suffix}` : `field_${index + 1}`;
}

function isSensitiveInputType(inputType: CompleteFormFieldSpec["inputType"]): boolean {
  return inputType === "password" || inputType === "ssn" || inputType === "cvv";
}

function zeroizeStringMap(values: Record<string, string>): void {
  for (const key of Object.keys(values)) {
    values[key] = "";
    delete values[key];
  }
}

function zeroizeBytes(bytes: Uint8Array | null | undefined): void {
  if (bytes) bytes.fill(0);
}

async function generateChallengeKeyPair(): Promise<{
  privateKey: CryptoKey;
  publicJwk: ChallengePublicJwk;
  keyId: string;
}> {
  const pair = (await globalThis.crypto.subtle.generateKey(RSA_PARAMS, true, [
    "encrypt",
    "decrypt",
  ])) as CryptoKeyPair;
  const exported = await globalThis.crypto.subtle.exportKey("jwk", pair.publicKey);
  const keyId = computeKeyId(exported);
  const publicJwk: ChallengePublicJwk = {
    kty: exported.kty, n: exported.n, e: exported.e, alg: "RSA-OAEP-256", ext: true, key_ops: ["encrypt"], kid: keyId,
  };
  return { privateKey: pair.privateKey, publicJwk, keyId };
}

/**
 * Encrypt a `{ [fieldId]: value }` map into a compact JWE (`RSA-OAEP-256` + `A256GCM`)
 * strictly bound to `challengeId`, `profileId`, `origin`, `nonce`, and `exp`.
 */
export async function encryptCompleteFormValues(params: {
  publicKeyJwk: ChallengePublicJwk;
  challengeId: string;
  profileId: string;
  origin: string;
  nonce: string;
  expiresAtMs: number;
  values: Record<string, string>;
  saveProvider?: LoginProvider;
  saveTargetId?: string;
  saveConfigDigest?: string;
}): Promise<string> {
  const key = await importJWK(params.publicKeyJwk, "RSA-OAEP-256");
  const kid = params.publicKeyJwk.kid ?? computeKeyId(params.publicKeyJwk);
  const payloadBytes = new TextEncoder().encode(
    JSON.stringify({
      challengeId: params.challengeId,
      profileId: params.profileId,
      origin: params.origin,
      nonce: params.nonce,
      exp: params.expiresAtMs,
      values: params.values,
      saveProvider: params.saveProvider,
      ...(params.saveTargetId ? { saveTargetId: params.saveTargetId } : {}),
      ...(params.saveConfigDigest ? { saveConfigDigest: params.saveConfigDigest } : {}),
    }),
  );
  try {
    if (payloadBytes.length === 0 || payloadBytes.length > MAX_COMPLETE_FORM_PLAINTEXT_BYTES) {
      throw new Error("Complete form payload size out of bounds");
    }
    return await new CompactEncrypt(payloadBytes)
      .setProtectedHeader({ alg: "RSA-OAEP-256", enc: "A256GCM", typ: COMPLETE_FORM_JWE_TYP, kid })
      .encrypt(key);
  } finally {
    zeroizeBytes(payloadBytes);
  }
}

async function decryptAndVerifyCompleteFormJwe(
  sealed: string,
  bound: BoundFormRecord,
  nowMs: number,
): Promise<{ ok: true; values: Record<string, string>; save: boolean } | { ok: false; status: "invalid_e2ee_payload" | "binding_mismatch" | "expired" | "origin_mismatch" }> {
  let plainBytes: Uint8Array | null = null;
  try {
    const result = await compactDecrypt(sealed, bound.privateKey, {
      keyManagementAlgorithms: ["RSA-OAEP-256"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    plainBytes = result.plaintext;
    if (result.protectedHeader.typ !== COMPLETE_FORM_JWE_TYP) return { ok: false, status: "invalid_e2ee_payload" };
    if (result.protectedHeader.kid && result.protectedHeader.kid !== bound.keyId) return { ok: false, status: "invalid_e2ee_payload" };
    if (plainBytes.length === 0 || plainBytes.length > MAX_COMPLETE_FORM_PLAINTEXT_BYTES) return { ok: false, status: "invalid_e2ee_payload" };
    const decoded = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plainBytes)) as Record<string, unknown>;
    if (decoded.challengeId !== bound.challengeId || decoded.profileId !== bound.profileId || decoded.nonce !== bound.nonce) {
      return { ok: false, status: "binding_mismatch" };
    }
    if (typeof decoded.origin !== "string" || decoded.origin !== bound.origin) return { ok: false, status: "origin_mismatch" };
    if (typeof decoded.exp !== "number" || !Number.isFinite(decoded.exp) || decoded.exp <= nowMs) return { ok: false, status: "expired" };
    const rawValues = decoded.values;
    if (!rawValues || typeof rawValues !== "object" || Array.isArray(rawValues)) return { ok: false, status: "invalid_e2ee_payload" };
    const values: Record<string, string> = Object.create(null);
    for (const [k, v] of Object.entries(rawValues)) {
      if (typeof v !== "string") { zeroizeStringMap(values); return { ok: false, status: "invalid_e2ee_payload" }; }
      values[k] = v;
    }
    const saveMatch =
      !!bound.saveProvider &&
      decoded.saveProvider === bound.saveProvider &&
      (!bound.saveTargetId || decoded.saveTargetId === bound.saveTargetId) &&
      (!bound.saveConfigDigest || decoded.saveConfigDigest === bound.saveConfigDigest);
    return { ok: true, values, save: saveMatch };
  } catch {
    return { ok: false, status: "invalid_e2ee_payload" };
  } finally {
    zeroizeBytes(plainBytes);
  }
}

async function resolveBoundSelectorHint(handle: ElementHandle<HTMLElement | SVGElement>, ref: string): Promise<string> {
  try {
    const hint = await handle.evaluate((el) => {
      if (el.id) return `#${el.id}`;
      const name = el.getAttribute("name");
      if (name) return `${el.tagName.toLowerCase()}[name="${name.replace(/"/g, '\\"')}"]`;
      return el.tagName.toLowerCase();
    });
    return typeof hint === "string" && hint.trim() ? hint.trim() : ref;
  } catch {
    return ref;
  }
}

async function markIframeHostSecret(frame: Frame, page: Page): Promise<void> {
  if (frame === page.mainFrame()) return;
  try {
    const frameEl = await frame.frameElement();
    await frameEl.evaluate((el, attr) => {
      if (typeof (el as { setAttribute?: (k: string, v: string) => void }).setAttribute === "function") {
        (el as Element).setAttribute(attr, "1");
      }
    }, SECRET_FIELD_ATTR);
  } catch {
    // Cross-origin frameElement marking is best-effort.
  }
}

function trustedFieldFrame(frame: Frame, page: Page, origin: string, type: CompleteFormFieldSpec["inputType"]) {
  return type === "cvv" ? isTrustedPaymentFrame(frame, page.mainFrame(), origin)
    : parseCanonicalOrigin(frame.url()) === origin;
}

async function verifyBindingLive(binding: BoundFormFieldBinding, bound: BoundFormRecord): Promise<boolean> {
  try {
    if (typeof binding.frame.isDetached === "function" && binding.frame.isDetached()) return false;
    if (binding.frame.url() !== binding.frameUrl || parseCanonicalOrigin(bound.page.url()) !== bound.origin ||
        !trustedFieldFrame(binding.frame, bound.page, bound.origin, binding.spec.inputType)) return false;
    return (await binding.handle.evaluate((el) => el.isConnected && (!el.ownerDocument || el.ownerDocument === document))) === true;
  } catch {
    return false;
  }
}

async function fillSingleBoundField(binding: BoundFormFieldBinding, value: string, bound: BoundFormRecord): Promise<boolean> {
  if (!(await verifyBindingLive(binding, bound))) return false;
  try {
    await binding.handle.evaluate((el, attr) => { el.setAttribute(attr, "1"); }, SECRET_FIELD_ATTR);
    await markIframeHostSecret(binding.frame, bound.page);
    if (binding.spec.inputType === "select" && typeof binding.handle.selectOption === "function") {
      await binding.handle.selectOption(value);
    } else {
      await binding.handle.fill(value);
    }
    return true;
  } catch {
    return false;
  }
}

const MAX_BOUND_FORMS = 64;

function disposeBindings(bindings: Iterable<BoundFormFieldBinding>): void {
  for (const binding of bindings) {
    if (typeof binding.handle.dispose === "function") {
      void binding.handle.dispose().catch(() => {});
    }
  }
}

/**
 * In-memory manager for Tier 2 `complete_form` challenges.
 * Binds live `@e...` refs strictly inside local daemon memory with per-challenge
 * ephemeral RSA-OAEP-256 + A256GCM keys (forward secrecy, single-use, fill-only).
 */
export class CompleteFormHandoffManager {
  private readonly records = new Map<string, BoundFormRecord>();

  public pruneExpired(nowMs = Date.now()): number {
    let removed = 0;
    for (const [id, rec] of this.records) {
      if (rec.expiresAt <= nowMs) {
        disposeBindings(rec.bindings.values());
        rec.bindings.clear();
        this.records.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  public async createChallenge(params: {
    authChallenges: SignInChallengeRegistry;
    clientId: string;
    profileId: string;
    tabId?: string;
    page: Page;
    origin: string;
    fields: ReadonlyArray<RequestFormInputField>;
    title?: string;
    description?: string;
    saveToVaultEligible?: boolean;
    saveProvider?: LoginProvider;
    saveTargetId?: string;
    saveDestinationLabel?: string;
    saveConfigDigest?: string;
    portalUrl: string;
    ttlMs?: number;
    resolveFieldRef?: (page: Page, ref: string) => Promise<{ handle: ElementHandle<HTMLElement | SVGElement>; targetUrl: string }>;
  }): Promise<CompleteFormCreateResult> {
    this.pruneExpired();
    const origin = parseCanonicalOrigin(params.origin);
    if (!origin.startsWith("https://") || parseCanonicalOrigin(params.page.url()) !== origin) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "The form must belong to the active HTTPS origin.");
    }
    if (params.fields.length === 0 || params.fields.length > MAX_COMPLETE_FORM_FIELDS) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `request_form_input requires between 1 and ${MAX_COMPLETE_FORM_FIELDS} fields`,
      );
    }

    const resolveFn = params.resolveFieldRef ?? resolveRef;
    const bindings = new Map<string, BoundFormFieldBinding>();
    const specs: CompleteFormFieldSpec[] = [];
    const seenIds = new Set<string>();

    try {
      for (let i = 0; i < params.fields.length; i += 1) {
        const field = params.fields[i]!;
        const fieldId = deriveFieldId(field, i);
        if (seenIds.has(fieldId)) {
          throw new HansonError("VALIDATION_ERROR", `Duplicate form fieldId "${fieldId}"`);
        }
        seenIds.add(fieldId);

        const resolved = await resolveFn(params.page, field.ref);
        const ownerFrame = await resolved.handle.ownerFrame();
        if (!ownerFrame || !trustedFieldFrame(ownerFrame, params.page, origin, field.inputType)) {
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Use Take Over for fields on another origin.");
        }
        const frameUrl = ownerFrame.url();
        const selectorHint = await resolveBoundSelectorHint(resolved.handle, field.ref);

        const spec: CompleteFormFieldSpec = {
          fieldId,
          ref: field.ref,
          label: field.label,
          inputType: field.inputType,
          ...(field.mask ? { mask: field.mask } : {}),
          ...(field.maxLength !== undefined ? { maxLength: field.maxLength } : {}),
          ...(field.required !== undefined ? { required: field.required } : {}),
          ...(field.options ? { options: field.options } : {}),
          sensitive: isSensitiveInputType(field.inputType),
          ...(field.saveToVaultKey ? { saveToVaultKey: field.saveToVaultKey } : {}),
        };
        specs.push(spec);
        // The ref cache owns the original handle and may recycle it on the next read.
        const handle = await resolved.handle.evaluateHandle(el => el);
        bindings.set(fieldId, { fieldId, spec, frame: ownerFrame, frameUrl, handle, selectorHint });
      }

      const ttlMs = params.ttlMs ?? DEFAULT_COMPLETE_FORM_TTL_MS;
      const nonce = crypto.randomBytes(24).toString("base64url");
      const { privateKey, publicJwk, keyId } = await generateChallengeKeyPair();
      const expiresAtMs = Date.now() + ttlMs;
      const expiresAt = new Date(expiresAtMs).toISOString();
      const pageId = getPageId(params.page);
      const pageUrl = params.page.url();
      const saveEligibleForm = params.saveToVaultEligible && specs.length === 2 &&
        specs.some(f => f.inputType === "text" && f.saveToVaultKey === "username") &&
        specs.some(f => f.inputType === "password" && f.saveToVaultKey === "password");
      const saveProvider = saveEligibleForm ? params.saveProvider : undefined;
      const saveTargetId = saveProvider ? params.saveTargetId : undefined;
      const saveDestinationLabel = saveProvider ? params.saveDestinationLabel : undefined;
      const saveConfigDigest = saveProvider ? params.saveConfigDigest : undefined;
      const saveToVaultEligible = !!saveProvider;

      const completeForm: CompleteFormPayload = {
        ...(params.title ? { title: params.title } : {}),
        ...(params.description ? { description: params.description } : {}),
        fields: specs,
        saveToVaultEligible,
        saveProvider,
        ...(saveTargetId ? { saveTargetId } : {}),
        ...(saveDestinationLabel ? { saveDestinationLabel } : {}),
        ...(saveConfigDigest ? { saveConfigDigest } : {}),
        e2eePublicKey: publicJwk,
        nonce,
        expiresAt,
      };
      const challenge = params.authChallenges.create({
        clientId: params.clientId, profileId: params.profileId, origin, pageId, pageUrl,
        kind: "complete_form", portalKind: "complete_form", deliverySurface: "portal_only",
        completeForm, nonce, ttlMs,
      });

      while (this.records.size >= MAX_BOUND_FORMS) {
        const oldest = this.records.keys().next().value;
        if (!oldest) break;
        params.authChallenges.cancel(oldest);
        this.cleanup(oldest);
      }
      this.records.set(challenge.challengeId, {
        challengeId: challenge.challengeId, clientId: params.clientId, profileId: params.profileId,
        ...(params.tabId ? { tabId: params.tabId } : {}),
        page: params.page, pageId, origin, pageUrl, nonce, expiresAt: expiresAtMs,
        saveToVaultEligible,
        saveProvider,
        ...(saveTargetId ? { saveTargetId } : {}),
        ...(saveDestinationLabel ? { saveDestinationLabel } : {}),
        ...(saveConfigDigest ? { saveConfigDigest } : {}),
        publicJwk, privateKey, keyId, bindings,
        hasPaymentField: specs.some(field => field.inputType === "cvv"),
      });

      return {
        challengeId: challenge.challengeId,
        status: "form_input_required",
        deliverySurface: "portal_only",
        origin,
        fieldCount: specs.length,
        expiresAt,
        portalUrl: params.portalUrl,
        ...(params.tabId ? { tabId: params.tabId } : {}),
        summary: `Created encrypted Complete Form request (${specs.length} field${specs.length === 1 ? "" : "s"}) on ${origin}.`,
        next_action: "Ask the operator to fill the Complete Form card in Control Portal. Values are E2EE blind-filled and never submitted.",
      };
    } catch (error) {
      disposeBindings(bindings.values());
      throw error;
    }
  }

  public getBinding(challengeId: string): BoundFormRecord | undefined {
    return this.records.get(challengeId);
  }

  public cleanup(challengeId: string, disposeHandles = true): void {
    const rec = this.records.get(challengeId);
    if (!rec) return;
    if (disposeHandles) disposeBindings(rec.bindings.values());
    rec.bindings.clear();
    this.records.delete(challengeId);
  }

  public disposeAll(): void {
    for (const rec of this.records.values()) {
      disposeBindings(rec.bindings.values());
      rec.bindings.clear();
    }
    this.records.clear();
  }

  public async fulfillChallenge(params: {
    authChallenges: SignInChallengeRegistry;
    challengeId: string;
    sealedFormValues?: string;
    formValues?: Record<string, string>;
    authorize?: (bound: BoundFormRecord) => boolean;
    saveToVault?: boolean;
    writer?: (scope: { clientId: string; profileId: string; origin: string; targetId?: string; configDigest?: string }) => SaveToVaultAdapter | undefined;
    resolvedBySurface?: ChallengeResolvedSurface;
    expectedClientId?: string;
    nowMs?: number;
  }): Promise<CompleteFormFulfillResult> {
    const now = params.nowMs ?? Date.now();
    const challengeId = params.challengeId;

    // Sensitive complete_form inputs MUST come strictly from Control Portal.
    if (params.resolvedBySurface === "chat") {
      return { ok: false, status: "portal_only_required", challengeId, message: "Complete Form inputs must be submitted via Control Portal." };
    }
    // Fail-closed: plaintext form values are NEVER accepted.
    if (params.formValues !== undefined) {
      return { ok: false, status: "e2ee_required", challengeId, message: "Plaintext formValues are rejected; use E2EE sealedFormValues." };
    }

    const sealed = typeof params.sealedFormValues === "string" ? params.sealedFormValues.trim() : "";
    if (!sealed || !CompactJweSchema.safeParse(sealed).success) {
      return { ok: false, status: "e2ee_required", challengeId, message: "A valid compact JWE sealedFormValues envelope is required." };
    }

    const bound = this.records.get(challengeId);
    const resolution = params.authChallenges.getResolution(challengeId);
    if (!bound) {
      if (resolution?.state === "consumed") return { ok: false, status: "already_used", challengeId };
      if (resolution?.state === "expired") return { ok: false, status: "expired", challengeId };
      return { ok: false, status: "not_found", challengeId };
    }

    if (params.expectedClientId && bound.clientId !== params.expectedClientId) {
      return { ok: false, status: "client_mismatch", challengeId };
    }

    if (bound.expiresAt <= now) {
      this.cleanup(challengeId);
      params.authChallenges.cancel(challengeId);
      return { ok: false, status: "expired", challengeId };
    }

    if (bound.page.isClosed()) {
      this.cleanup(challengeId);
      params.authChallenges.cancel(challengeId);
      return {
        ok: false,
        status: "stale_form_target",
        challengeId,
        errorCode: "STALE_FORM_TARGET",
        fallbackTier: 3,
        message: "The bound tab closed before form fill. Escalate to Tier 3 takeover_handoff.",
      };
    }

    const liveOrigin = (() => {
      try {
        return parseCanonicalOrigin(bound.page.url());
      } catch {
        return null;
      }
    })();
    if (!liveOrigin || liveOrigin !== bound.origin) {
      return { ok: false, status: "origin_mismatch", challengeId, message: "Active page origin no longer matches the bound form origin." };
    }

    const decrypted = await decryptAndVerifyCompleteFormJwe(sealed, bound, now);
    if (!decrypted.ok) {
      return { ok: false, status: decrypted.status, challengeId };
    }

    const values = decrypted.values;
    try {
      const submittedKeys = Object.keys(values);
      if (submittedKeys.length === 0) {
        return { ok: false, status: "validation_failed", challengeId, message: "No field values provided." };
      }
      for (const fieldId of submittedKeys) {
        const binding = bound.bindings.get(fieldId);
        if (!binding) {
          return { ok: false, status: "validation_failed", challengeId, message: `Unknown fieldId "${fieldId}".` };
        }
        const val = values[fieldId]!;
        if (binding.spec.maxLength !== undefined && val.length > binding.spec.maxLength) {
          return { ok: false, status: "validation_failed", challengeId, message: `Field "${fieldId}" exceeds maxLength.` };
        }
        if (binding.spec.inputType === "select" && binding.spec.options && !binding.spec.options.includes(val)) {
          return { ok: false, status: "validation_failed", challengeId, message: `Field "${fieldId}" value is not an allowed option.` };
        }
      }
      for (const [fieldId, binding] of bound.bindings.entries()) {
        if (binding.spec.required && (!values[fieldId] || values[fieldId]!.trim().length === 0)) {
          return { ok: false, status: "validation_failed", challengeId, message: `Required field "${fieldId}" is missing.` };
        }
      }

      if (params.authorize && !params.authorize(bound)) {
        this.cleanup(challengeId);
        params.authChallenges.cancel(challengeId);
        return { ok: false, status: "binding_mismatch", challengeId };
      }
      const consumed = params.authChallenges.consume(challengeId, {
        clientId: bound.clientId,
        profileId: bound.profileId,
        origin: bound.origin,
        pageId: bound.pageId,
        kind: "complete_form",
        expectedNonce: bound.nonce,
        resolvedBySurface: "portal",
      });
      if (!consumed.ok) {
        return {
          ok: false,
          status: consumed.reason === "CHALLENGE_ALREADY_USED" ? "already_used" : consumed.reason === "CHALLENGE_EXPIRED" ? "expired" : "binding_mismatch",
          challengeId,
        };
      }

      // Single-use: snapshot bindings, then detach record immediately so private key cannot be reused.
      const boundEntries = [...bound.bindings.entries()];
      this.cleanup(challengeId, false);

      const filledFieldIds: string[] = [];

      try {
        for (const [fieldId, binding] of boundEntries) {
          if (!(fieldId in values)) continue;
          const val = values[fieldId]!;
          const ok = (!params.authorize || params.authorize(bound)) &&
            await fillSingleBoundField(binding, val, bound);
          if (!ok) {
            return {
              ok: false,
              status: "stale_form_target",
              challengeId,
              filledFieldIds,
              errorCode: "STALE_FORM_TARGET",
              fallbackTier: 3,
              message: "One or more bound form inputs became stale. Escalate to Tier 3 takeover_handoff.",
            };
          }
          filledFieldIds.push(fieldId);

        }
      } finally {
        disposeBindings(boundEntries.map(([, b]) => b));
      }

      let saved: boolean | undefined;
      let saveStatus: SaveToVaultStatus | undefined;
      let saveReceipt: string | undefined;
      let saveErrorCode: string | undefined;
      if (decrypted.save) {
        saved = false;
        saveStatus = "failed";
        const writer = params.writer?.({
          clientId: bound.clientId,
          profileId: bound.profileId,
          origin: bound.origin,
          ...(bound.saveTargetId ? { targetId: bound.saveTargetId } : {}),
          ...(bound.saveConfigDigest ? { configDigest: bound.saveConfigDigest } : {}),
        });
        const targetMatches =
          !!writer &&
          writer.provider === bound.saveProvider &&
          (!bound.saveTargetId || writer.targetId === bound.saveTargetId) &&
          (!bound.saveConfigDigest || writer.configDigest === bound.saveConfigDigest);
        if (!targetMatches) {
          saveErrorCode = "SAVE_TARGET_MISMATCH";
        } else if (params.authorize && !params.authorize(bound)) {
          saveErrorCode = "SAVE_AUTHORIZATION_REVOKED";
        } else {
          const value = (key: string) => values[boundEntries.find(([, b]) => b.spec.saveToVaultKey === key)![0]] ?? "";
          try {
            const outcome = await executeSaveToVaultHandoff({
              adapter: writer,
              operatorApproved: true,
              origin: bound.origin,
              username: value("username"),
              secretValue: value("password"),
            });
            saved = outcome.saved;
            saveStatus = outcome.status;
            saveReceipt = outcome.receipt;
            saveErrorCode = outcome.errorCode;
          } catch {
            saved = false;
            saveStatus = "failed";
            saveErrorCode = "SAVE_HANDOFF_FAILED";
          }
        }
      }
      return {
        ok: true,
        status: "filled",
        ...(saved !== undefined ? { saved } : {}),
        ...(saveStatus ? { saveStatus } : {}),
        ...(saveReceipt ? { saveReceipt } : {}),
        ...(saveErrorCode ? { saveErrorCode } : {}),
        challengeId,
        filledFieldIds,
        saveToVaultAvailable: bound.saveToVaultEligible,
      };
    } finally {
      zeroizeStringMap(values);
    }
  }
}
