import type { McpToolRegistrationContext } from "./shared";
import { registerPaymentVerificationTools } from "./vault-payment/payment-verification-tools";
import { registerVaultAuthTools } from "./vault-payment/vault-auth-tools";

export function registerVaultPaymentTools(ctx: McpToolRegistrationContext): void {
  registerVaultAuthTools(ctx);
  registerPaymentVerificationTools(ctx);
}
