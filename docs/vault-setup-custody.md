# Vault setup custody

Infisical Direct API saves credentials only in the target daemon’s native OS credential store. The local Guest Console option remains available under **Account & Devices → Password Vaults → Infisical**. Use the local CLI instead on systems without a native credential store. Direct setup never falls back to a plaintext file.

## Hosted Portal setup

1. On the paired device, open the local Guest Console and select **Set up from another device** in **Password Vaults**. Choose **Connect Infisical** or **Bind a site** and generate a five-minute code.
2. Transfer that code directly to your own signed-in HansOnHub Portal. Don't put it in chat or share it with an agent. The Portal confirms possession of the target device’s private key before offering credential input.
3. Submit the selected operation. The browser encrypts the request to the key from the locally generated code, not a key fetched from Relay. Only the paired daemon can decrypt it. Setup uses a single-use code; generate a fresh code if it expires or if a save cannot be confirmed.

Relay requires the account that owns that node, accepts only a size-bounded ciphertext and has no operation to generate an enrollment code. Enrollment is purpose-bound, consumed before any write, and discarded when the daemon restarts. A bind does not return a secret or widen site policy; the daemon checks that the profile is present, unprotected, and the key is in the configured Infisical folder. The hosted connect flow is limited to the default Infisical HTTPS origin. Configure custom endpoints locally.

The payload uses JWE (RSA-OAEP-256 and A256GCM) through an established library. Relay and Supabase do not receive the plaintext. This does not protect against a compromised Portal JavaScript bundle, computer, browser extension, or someone who obtains the one-time code; use the local Guest Console when that trust is not available. This is separate from short-lived browser sign-in challenges.
