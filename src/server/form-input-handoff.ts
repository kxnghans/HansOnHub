import crypto from "node:crypto";
import {
  buildFormInputAad,
  FormInputJweEnvelopeSchema,
  type FormInputAadBinding,
  type FormInputJweEnvelope,
  type FormInputRequest,
} from "../../packages/contracts/src/form-input-handoff";
import { HansonError } from "../contracts";

function base64UrlToBuffer(b64u: string): Buffer {
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "=");
  return Buffer.from(padded, "base64");
}

export class FormInputHandoffRegistry {
  private readonly pending = new Map<string, FormInputRequest>();
  private readonly consumedNonces = new Set<string>();

  public register(req: FormInputRequest): FormInputRequest {
    this.pending.set(req.requestId, req);
    return req;
  }

  public get(requestId: string): FormInputRequest | null {
    const req = this.pending.get(requestId);
    if (!req) return null;
    if (Date.parse(req.expiresAt) <= Date.now()) {
      this.pending.delete(requestId);
      return null;
    }
    return req;
  }

  public clear(requestId: string): boolean {
    return this.pending.delete(requestId);
  }

  /**
   * Decrypt and strictly verify a hybrid RSA-OAEP-256 + A256GCM JWE form-input payload.
   * Enforces exact (requestId, profileId, tabId, origin, fieldRefs, operatorId, nonce) AAD binding,
   * single-use nonce consumption, and fill-only semantics (never implies submit).
   */
  public consumeAndDecrypt(params: {
    requestId: string;
    privateKey: crypto.KeyObject;
    envelope: FormInputJweEnvelope;
    expectedTabId: string;
    expectedOrigin: string;
    operatorId: string;
  }): { request: FormInputRequest; fieldValues: Record<string, string>; fillOnly: true } {
    const req = this.get(params.requestId);
    if (!req) {
      throw new HansonError(
        "NOT_FOUND",
        "Form input handoff request was not found or has expired.",
        { reasonCode: "FORM_INPUT_NOT_FOUND", status: 404 },
      );
    }
    if (req.tabId !== params.expectedTabId) {
      throw new HansonError("FORBIDDEN", "Form input handoff tab mismatch.", {
        reasonCode: "TAB_MISMATCH",
      });
    }
    if (req.origin !== params.expectedOrigin) {
      throw new HansonError("FORBIDDEN", "Form input handoff origin mismatch.", {
        reasonCode: "ORIGIN_MISMATCH",
      });
    }
    if (req.operatorId && req.operatorId !== params.operatorId) {
      throw new HansonError("FORBIDDEN", "Form input handoff operator mismatch.", {
        reasonCode: "OPERATOR_MISMATCH",
      });
    }
    if (this.consumedNonces.has(req.nonce)) {
      throw new HansonError("FORBIDDEN", "Form input handoff nonce already consumed.", {
        reasonCode: "NONCE_REPLAY",
      });
    }

    const parsedEnvelope = FormInputJweEnvelopeSchema.parse(params.envelope);
    const expectedBinding: FormInputAadBinding = {
      requestId: req.requestId,
      profileId: req.profileId,
      tabId: req.tabId,
      origin: req.origin,
      fieldRefs: req.fields.map((f) => f.ref),
      operatorId: params.operatorId,
      nonce: req.nonce,
      fillOnly: true,
    };
    const expectedAadJson = buildFormInputAad(expectedBinding);
    const providedAadJson = base64UrlToBuffer(parsedEnvelope.aad).toString("utf8");
    if (providedAadJson !== expectedAadJson) {
      throw new HansonError("FORBIDDEN", "Form input handoff AAD binding mismatch.", {
        reasonCode: "AAD_BINDING_MISMATCH",
      });
    }

    let rawCek: Buffer;
    try {
      rawCek = crypto.privateDecrypt(
        { key: params.privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
        base64UrlToBuffer(parsedEnvelope.encryptedKey),
      );
    } catch {
      throw new HansonError("FORBIDDEN", "Failed to unwrap form input JWE key.", {
        reasonCode: "INVALID_JWE_KEY",
      });
    }

    const iv = base64UrlToBuffer(parsedEnvelope.iv);
    const combined = base64UrlToBuffer(parsedEnvelope.ciphertext);
    if (combined.length < 17) {
      throw new HansonError("FORBIDDEN", "Malformed AES-GCM ciphertext.", {
        reasonCode: "INVALID_JWE_CIPHERTEXT",
      });
    }
    const authTag = combined.subarray(combined.length - 16);
    const ciphertext = combined.subarray(0, combined.length - 16);

    let plaintext: string;
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", rawCek, iv);
      decipher.setAAD(Buffer.from(expectedAadJson, "utf8"));
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      plaintext = decrypted.toString("utf8");
    } catch {
      throw new HansonError("FORBIDDEN", "Failed to authenticate form input JWE payload.", {
        reasonCode: "INVALID_JWE_AUTH_TAG",
      });
    }

    let parsedValues: unknown;
    try {
      parsedValues = JSON.parse(plaintext);
    } catch {
      throw new HansonError("VALIDATION_ERROR", "Decrypted form input payload is not valid JSON.");
    }
    if (!parsedValues || typeof parsedValues !== "object" || Array.isArray(parsedValues)) {
      throw new HansonError("VALIDATION_ERROR", "Decrypted form input payload must be a field map.");
    }

    const allowedRefs = new Set(req.fields.map((f) => f.ref));
    const fieldValues: Record<string, string> = {};
    for (const [ref, val] of Object.entries(parsedValues as Record<string, unknown>)) {
      if (!allowedRefs.has(ref)) {
        throw new HansonError("FORBIDDEN", `Unexpected field ref "${ref}" in form input payload.`, {
          reasonCode: "FIELD_MISMATCH",
        });
      }
      if (typeof val !== "string") {
        throw new HansonError("VALIDATION_ERROR", `Field "${ref}" value must be a string.`);
      }
      fieldValues[ref] = val;
    }

    this.consumedNonces.add(req.nonce);
    this.pending.delete(req.requestId);
    return { request: req, fieldValues, fillOnly: true };
  }
}
