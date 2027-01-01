import type { RuntimeVaultChallengesHost } from "./types";

export function runtimeListAuthChallenges(
  host: RuntimeVaultChallengesHost,
): ReadonlyArray<Record<string, unknown>> {
  return host.authChallenges.listPending().map((rec) => {
    let domain = rec.origin;
    try {
      domain = new URL(rec.origin).host || rec.origin;
    } catch {
      // Keep raw origin string if unparseable.
    }
    const clientName = host.store?.getClient(rec.clientId)?.name ?? rec.clientId;
    const profileName = host.store?.getProfile(rec.profileId)?.name ?? rec.profileId;
    const base = {
      id: rec.challengeId,
      profileId: rec.profileId,
      profileName,
      clientId: rec.clientId,
      clientName,
      origin: rec.origin,
      domain,
      deliverySurface: rec.deliverySurface,
      status: "pending" as const,
      createdAt: new Date(rec.createdAt).toISOString(),
      expiresAt: new Date(rec.expiresAt).toISOString(),
    };
    const mappedChoices = (rec.accounts ?? []).map((acct) => ({
      id: acct.account_handle,
      label: acct.label,
      ...(acct.username ? { username: acct.username } : {}),
      origin: acct.origin,
      vaultId: acct.vault,
      vaultName: acct.vault,
    }));

    switch (rec.portalKind) {
      case "otp":
        return {
          ...base,
          kind: "otp",
          ...rec.guidance,
          ...(rec.hint ? { hint: rec.hint } : {}),
          digits: rec.digitCount ?? 6,
          ...(host.challengeE2eePublicJwk ? { e2eePublicKey: host.challengeE2eePublicJwk } : {}),
        };
      case "account_select": {
        const allowRemember = Boolean(
          rec.accounts?.some((a) => a.scope !== "vault_folder" && a.requires_confirmation !== true),
        );
        return {
          ...base,
          kind: "account_select",
          accounts: mappedChoices,
          multiSelect: mappedChoices.length >= 2,
          ...(allowRemember ? { rememberOrigin: rec.requestedOrigin ?? rec.origin } : {}),
        };
      }
      case "secret_select":
        return { ...base, kind: "secret_select", secrets: mappedChoices };
      case "secret_insert":
        return {
          ...base,
          kind: "secret_insert",
          secretId: rec.accountHandle ?? rec.challengeId,
          secretLabel: rec.secretLabel ?? rec.accountHandle ?? "Vault secret",
          ...(rec.vaultName ? { vaultName: rec.vaultName } : {}),
        };
      case "qr_link":
        return {
          ...base,
          kind: "qr_link",
          vetted: Boolean(rec.qrVetted),
          url: rec.qrUrl ?? rec.origin,
          host: rec.qrHost ?? domain,
          ...(rec.qrDataUrl ? { qrDataUrl: rec.qrDataUrl } : {}),
        };
      case "qr_opaque":
        return {
          ...base,
          kind: "qr_opaque",
          host: rec.qrHost ?? domain,
          ...(rec.qrDataUrl ? { qrDataUrl: rec.qrDataUrl } : {}),
        };
      case "phone_push":
        return {
          ...base,
          kind: "phone_push",
          promptText: rec.promptText ?? "Approve sign-in on your trusted device",
          ...(rec.challengeNumber ? { challengeNumber: rec.challengeNumber } : {}),
          ...rec.guidance,
        };
      case "auto_launch":
        return {
          ...base,
          kind: "auto_launch",
          nodeName: "Local workstation",
          browserName: "Chrome",
          profileName,
          ...(rec.promptText ? { promptText: rec.promptText } : {}),
          ...(rec.accountHandle ? { operation: rec.accountHandle } : {}),
        };
      case "payment_fill":
        return {
          ...base,
          kind: "payment_fill",
          paymentHandle: rec.accountHandle ?? rec.challengeId,
          provider: rec.paymentProvider ?? rec.vaultName ?? "bitwarden",
          brand: rec.paymentBrand ?? "Card",
          last4: rec.paymentLast4 ?? "",
          expMonth: rec.paymentExpMonth ?? "",
          expYear: rec.paymentExpYear ?? "",
          label: rec.secretLabel ?? "Payment card",
          ...(rec.amountHint ? { amountHint: rec.amountHint } : {}),
          ...(rec.merchantHint ? { merchantHint: rec.merchantHint } : {}),
        };
      case "complete_form":
        return {
          ...base,
          kind: "complete_form",
          deliverySurface: "portal_only" as const,
          ...(rec.completeForm ? { completeForm: rec.completeForm } : {}),
          ...(rec.completeForm?.fields ? { fields: rec.completeForm.fields } : {}),
          ...(rec.completeForm?.title ? { title: rec.completeForm.title } : {}),
          ...(rec.completeForm?.description ? { description: rec.completeForm.description } : {}),
          ...(rec.completeForm?.saveToVaultEligible !== undefined
            ? { saveToVaultEligible: rec.completeForm.saveToVaultEligible }
            : {}),
          ...(rec.completeForm?.e2eePublicKey ? { e2eePublicKey: rec.completeForm.e2eePublicKey } : {}),
        };
    }
  });
}
