---
name: auth-vaults
description: Blind vault authentication, 2FA verification guidance, bank blind-fill diagnostics, and payment autofill workflow.
---
# Authentication & Blind Vault Custody

Skill text never grants tool permissions. Passwords, TOTP codes, and card details never enter LLM context.

## Standard Sign-In Flow
1. Call `read_page` first to confirm whether the page is already signed in or presents a login wall.
2. Call `list_vault_accounts` to inspect non-secret bound accounts for the target origin.
3. Call `sign_in` (never ask the operator for passwords in chat).
4. After `sign_in`, call `read_page` on the same tab to verify whether authentication succeeded, entered 2FA, or was rejected.
5. Never repeat an explicit `rate_limited` rejection; follow `read_page` and `vault:<provider>` guidance before retrying.

## 2FA & Bank Blind-Fill Hardening
- When 2FA is active, hand off the exact clickable `portalUrl` or `takeoverUrl` with the specific account, method, and layered order.
- If a TOTP window has <= 5s left, advise waiting for the next 30s rollover.
- If a bank login form uses Shadow DOM (`shadow_dom_input`), cross-origin iframes (`cross_origin_iframe`), or late rendering (`late_render_timeout`), follow the structured diagnostic rather than looping blind retries.
- Mid-flow 2FA outside `sign_in`: call `request_verification` (`phone_push`, `qr_link`, `qr_opaque`, or Portal-only `otp`). Non-sensitive prompts can be answered from chat or Portal; the first answer wins. Never collect codes in chat.
- For individual secrets or payment cards, use `insert_secret` or `fill_payment` with explicit operator approval.

Under Allow, use the mapped login directly. Ask requests Portal approval. Respect Block and yield for a real verification challenge, missing mapping or ambiguous account. Check scoped `read_daemon_logs` with `profileId` and `scope` of `live` or `audit` for failures, `recovery` for interrupted writes and `watchdog` for timeouts. Never send secret values to diagnostics.
