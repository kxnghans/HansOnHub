import { useState } from "react";
import { CompactEncrypt, importJWK } from "jose";
import type { CompleteFormFieldSpec } from "@hansonhub/contracts/agent-secrets";
import type {
  ChallengeResponsePayload,
  PortalAdapter,
  PortalLiveChallenge,
} from "../types";
import { formatHost } from "../utils/workspace";
import { ClientBadge } from "./ClientBadge";
import { PortalIcon } from "./Icons";
import { NotificationAge } from "./NotificationAge";
import { SiteFavicon } from "./SiteFavicon";

export type CompleteFormChallenge = Extract<PortalLiveChallenge, { kind: "complete_form" }>;

const MASKED_INPUT_TYPES = new Set<CompleteFormFieldSpec["inputType"]>([
  "password",
  "ssn",
  "cvv",
]);

function isMaskedField(field: CompleteFormFieldSpec): boolean {
  return field.sensitive === true || MASKED_INPUT_TYPES.has(field.inputType);
}

function resolveInputMode(
  inputType: CompleteFormFieldSpec["inputType"],
): "text" | "numeric" | "tel" {
  if (inputType === "cvv" || inputType === "ssn" || inputType === "date") return "numeric";
  if (inputType === "tel") return "tel";
  return "text";
}

function resolveHtmlInputType(
  field: CompleteFormFieldSpec,
  revealed: boolean,
): "text" | "password" | "tel" | "date" {
  if (isMaskedField(field)) return revealed ? "text" : "password";
  if (field.inputType === "tel") return "tel";
  if (field.inputType === "date") return "date";
  return "text";
}

function resolveAutoComplete(inputType: CompleteFormFieldSpec["inputType"]): string {
  if (inputType === "password") return "current-password";
  if (inputType === "cvv") return "cc-csc";
  if (inputType === "tel") return "tel";
  return "off";
}

function isStaleOrNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /\b404\b|not found|expired|already resolved|stale|no longer pending/i.test(msg);
}

export interface CompleteFormEncryptionBinding {
  challengeId: string;
  profileId: string;
  origin: string;
  nonce: string;
  expiresAtMs: number;
  saveProvider?: "bitwarden" | "1password";
}

/**
 * Encrypt multi-field form values into a compact 5-part JWE (`RSA-OAEP-256` + `A256GCM`)
 * using the challenge's ephemeral public JWK. When `binding` is supplied (standard daemon
 * Complete Form challenges), binds `challengeId`, `profileId`, `origin`, `nonce`, and `exp`
 * with protected header `typ: "hansonhub-complete-form-v1"` and `kid`. Fails closed when
 * the key is missing or invalid.
 */
export async function encryptCompleteFormValues(
  publicKeyJwk: JsonWebKey | undefined,
  values: Readonly<Record<string, string>>,
  binding?: CompleteFormEncryptionBinding,
): Promise<string> {
  if (!publicKeyJwk || typeof publicKeyJwk !== "object" || !publicKeyJwk.kty) {
    throw new Error("End-to-end encryption key is unavailable for this form.");
  }
  const key = await importJWK(publicKeyJwk, "RSA-OAEP-256");
  const payload = binding
    ? {
        challengeId: binding.challengeId,
        profileId: binding.profileId,
        origin: binding.origin,
        nonce: binding.nonce,
        exp: binding.expiresAtMs,
        saveProvider: binding.saveProvider,
        values,
      }
    : values;
  const kid =
    typeof (publicKeyJwk as JsonWebKey & { kid?: unknown }).kid === "string" &&
    (publicKeyJwk as JsonWebKey & { kid?: string }).kid
      ? (publicKeyJwk as JsonWebKey & { kid?: string }).kid
      : undefined;
  const protectedHeader = binding
    ? {
        alg: "RSA-OAEP-256" as const,
        enc: "A256GCM" as const,
        typ: "hansonhub-complete-form-v1",
        ...(kid ? { kid } : {}),
      }
    : { alg: "RSA-OAEP-256" as const, enc: "A256GCM" as const };
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  try {
    return await new CompactEncrypt(plaintext)
      .setProtectedHeader(protectedHeader)
      .encrypt(key);
  } finally {
    plaintext.fill(0);
  }
}

interface CompleteFormCardProps {
  challenge: CompleteFormChallenge;
  adapter: PortalAdapter;
  clientLabel: string;
  highlighted?: boolean;
  nowMs?: number;
  onRefresh: () => void;
  onResolved: (id: string) => void;
  onNotify?: (message: string, tone?: "good" | "info" | "danger") => void;
}

export function CompleteFormCard({
  challenge,
  adapter,
  clientLabel,
  highlighted,
  nowMs,
  onRefresh,
  onResolved,
  onNotify,
}: CompleteFormCardProps) {
  const { completeForm } = challenge;
  const fields = completeForm.fields;
  const hasPublicKey = Boolean(completeForm.e2eePublicKey?.kty);

  const [values, setValues] = useState<Record<string, string>>({});
  const [revealedFields, setRevealedFields] = useState<Record<string, boolean>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saveFor, setSaveFor] = useState("");
  const save = saveFor === challenge.id && !!completeForm.saveProvider;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const cardClass = [
    "panel-card needs-you-strip is-urgent-challenge complete-form-card",
    highlighted ? "is-search-highlight" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const clearSensitiveState = () => {
    setValues({});
    setRevealedFields({});
    setFieldErrors({});
  };

  const updateField = (field: CompleteFormFieldSpec, raw: string) => {
    const next = field.maxLength ? raw.slice(0, field.maxLength) : raw;
    setValues((prev) => ({ ...prev, [field.fieldId]: next }));
    setFieldErrors((prev) => {
      if (!prev[field.fieldId]) return prev;
      const copy = { ...prev };
      delete copy[field.fieldId];
      return copy;
    });
    if (error) setError("");
  };

  const toggleReveal = (fieldId: string) => {
    setRevealedFields((prev) => ({ ...prev, [fieldId]: !prev[fieldId] }));
  };

  const handleRespond = async (payload: ChallengeResponsePayload) => {
    if (!adapter.respondChallenge) return;
    const result = await adapter.respondChallenge(challenge.id, payload, challenge.nodeId);
    clearSensitiveState();
    onResolved(challenge.id);
    if (result === "stale") {
      onNotify?.("That form request already expired or was handled.", "info");
      onRefresh();
      return;
    }
    const tone = payload.decision === "submit" && (!save || result === "saved") ? "good" : "info";
    const msg =
      payload.decision === "submit"
        ? result === "saved" ? "Filled and saved to vault" : save ? "Filled. Check your vault before retrying." : "Form filled"
        : payload.decision === "deny"
          ? "Request denied"
          : "Request canceled";
    onNotify?.(msg, tone);
    onRefresh();
  };

  const handleCancelOrDeny = async (decision: "deny" | "cancel") => {
    if (!adapter.respondChallenge || busy) return;
    setBusy(true);
    setError("");
    try {
      await handleRespond({ decision, resolvedBySurface: "portal" });
    } catch (err) {
      if (isStaleOrNotFoundError(err)) {
        clearSensitiveState();
        onResolved(challenge.id);
        onNotify?.("That form request already expired or was handled.", "info");
        onRefresh();
        return;
      }
      setError(err instanceof Error && err.message ? err.message : "Could not send response.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async () => {
    if (!adapter.respondChallenge || busy) return;

    const nextFieldErrors: Record<string, string> = {};
    const payloadValues: Record<string, string> = {};
    for (const field of fields) {
      const value = (values[field.fieldId] ?? "").trim();
      if (field.required && !value) {
        nextFieldErrors[field.fieldId] = `${field.label} is required.`;
      } else if (field.maxLength && value.length > field.maxLength) {
        nextFieldErrors[field.fieldId] = `Max ${field.maxLength} characters.`;
      } else if (value) {
        payloadValues[field.fieldId] = values[field.fieldId] ?? "";
      }
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setError("Complete all required fields before submitting.");
      return;
    }

    if (!hasPublicKey) {
      setError("Encryption is unavailable for this form. Use Take over instead.");
      return;
    }

    setBusy(true);
    setError("");

    // Snapshot and immediately scrub plaintext values from React state before async work.
    const toEncrypt = { ...payloadValues };
    clearSensitiveState();

    try {
      const parsedExpiry = Date.parse(completeForm.expiresAt ?? challenge.expiresAt ?? "");
      const expiresAtMs = Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + 5 * 60_000;
      const binding: CompleteFormEncryptionBinding | undefined =
        completeForm.nonce && challenge.profileId && challenge.origin
          ? {
              challengeId: challenge.id,
              profileId: challenge.profileId,
              origin: challenge.origin,
              nonce: completeForm.nonce,
              expiresAtMs,
              saveProvider: save ? completeForm.saveProvider : undefined,
            }
          : undefined;
      const sealedFormValues = await encryptCompleteFormValues(
        completeForm.e2eePublicKey,
        toEncrypt,
        binding,
      );
      for (const key of Object.keys(toEncrypt)) {
        toEncrypt[key] = "";
      }
      await handleRespond({
        decision: "submit",
        sealedFormValues,
        resolvedBySurface: "portal",
      });
    } catch (err) {
      for (const key of Object.keys(toEncrypt)) {
        toEncrypt[key] = "";
      }
      if (isStaleOrNotFoundError(err)) {
        onResolved(challenge.id);
        onNotify?.("That form request already expired or was handled.", "info");
        onRefresh();
        return;
      }
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Could not encrypt and submit form values. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const targetOrigin = challenge.origin || challenge.domain;
  const hasSensitiveField = fields.some(isMaskedField);
  const useCompactGrid = !hasSensitiveField && fields.length >= 2 && fields.length <= 6;

  return (
    <section
      data-focus-id={`challenge:${challenge.id}`}
      className={cardClass}
      aria-label={completeForm.title || "Complete form"}
    >
      <div className="needs-you-head">
        <div className="needs-you-title-row">
          <span className="needs-you-icon is-accent" aria-hidden="true">
            <PortalIcon name={hasSensitiveField ? "lock" : "clipboard"} size={14} />
          </span>
          <strong>{completeForm.title || (hasSensitiveField ? "Complete form" : "Agent needs details")}</strong>
          <span className="needs-you-sep" aria-hidden="true">·</span>
          <ClientBadge client={clientLabel} size="xs" />
        </div>
        <div className="needs-you-head-meta">
          <NotificationAge timestamp={challenge.createdAt} nowMs={nowMs} />
          <span className="badge is-good">{hasSensitiveField ? "Encrypted" : "Form input"}</span>
        </div>
      </div>

      <div className="needs-you-meta-line">
        <SiteFavicon
          originOrHost={targetOrigin}
          mode={adapter.mode}
          size={13}
          className="site-favicon-inline"
        />
        <span className="mono">{formatHost(targetOrigin)}</span>
        {completeForm.description ? (
          <>
            <span className="needs-you-vdivider" aria-hidden="true" />
            <span>{completeForm.description}</span>
          </>
        ) : !hasSensitiveField ? (
          <>
            <span className="needs-you-vdivider" aria-hidden="true" />
            <span>Fill here or reply in chat</span>
          </>
        ) : null}
      </div>

      <form
        className="complete-form-fields"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit();
        }}
      >
        <div className={useCompactGrid ? "complete-form-fields-grid" : "complete-form-fields"}>
        {fields.map((field) => {
          const masked = isMaskedField(field);
          const revealed = Boolean(revealedFields[field.fieldId]);
          const value = values[field.fieldId] ?? "";
          const inputId = `cf-${challenge.id}-${field.fieldId}`;
          const fieldErr = fieldErrors[field.fieldId];

          return (
            <div key={field.fieldId} className="field-group complete-form-field">
              <label className="field-label" htmlFor={inputId}>
                <span>{field.label}</span>
                {field.required && <span className="complete-form-req" aria-hidden="true"> *</span>}
              </label>

              {field.inputType === "select" ? (
                <select
                  id={inputId}
                  className="select-input"
                  value={value}
                  required={field.required}
                  disabled={busy}
                  aria-invalid={Boolean(fieldErr)}
                  onChange={(e) => updateField(field, e.target.value)}
                >
                  <option value="">Select…</option>
                  {(field.options ?? []).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : (
                <div className={masked ? "complete-form-input-wrap is-masked" : "complete-form-input-wrap"}>
                  <input
                    id={inputId}
                    type={resolveHtmlInputType(field, revealed)}
                    inputMode={resolveInputMode(field.inputType)}
                    autoComplete={resolveAutoComplete(field.inputType)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className={
                      field.inputType === "cvv" || field.inputType === "ssn"
                        ? "text-input mono complete-form-input"
                        : "text-input complete-form-input"
                    }
                    placeholder={field.mask || ""}
                    maxLength={field.maxLength}
                    required={field.required}
                    disabled={busy}
                    value={value}
                    aria-invalid={Boolean(fieldErr)}
                    onInput={(e) => updateField(field, e.currentTarget.value)}
                    onChange={(e) => updateField(field, e.target.value)}
                  />
                  {masked && (
                    <button
                      type="button"
                      className="complete-form-reveal-btn"
                      aria-label={revealed ? `Hide ${field.label}` : `Show ${field.label}`}
                      aria-pressed={revealed}
                      disabled={busy}
                      onClick={() => toggleReveal(field.fieldId)}
                    >
                      <PortalIcon name={revealed ? "eyeOff" : "eye"} size={15} />
                    </button>
                  )}
                </div>
              )}

              {fieldErr && (
                <span className="complete-form-field-error" role="alert">
                  {fieldErr}
                </span>
              )}
            </div>
          );
        })}
        </div>


        {completeForm.saveProvider && (
          <label className="needs-you-choice-row">
            <input type="checkbox" checked={save} disabled={busy}
              onChange={e => setSaveFor(e.target.checked ? challenge.id : "")} />
            <span>Save login to {completeForm.saveProvider === "bitwarden" ? "Bitwarden" : "1Password (Private)"}</span>
          </label>
        )}
        {!hasPublicKey && (
          <p className="needs-you-error" role="alert">
            Encryption key missing. Wait for the device to publish a key.
          </p>
        )}

        {error && (
          <p className="needs-you-error" role="alert">
            {error}
          </p>
        )}

        <div className="needs-you-footer is-end">
          <button
            type="button"
            className="btn-secondary btn-sm approval-btn-deny"
            disabled={busy}
            onClick={() => void handleCancelOrDeny("deny")}
          >
            Deny
          </button>
          <button
            type="submit"
            className="btn-primary btn-sm"
            disabled={busy || !hasPublicKey || !adapter.respondChallenge}
          >
            {busy ? "Encrypting…" : hasSensitiveField ? "Submit securely" : "Send"}
          </button>
        </div>
      </form>
    </section>
  );
}
