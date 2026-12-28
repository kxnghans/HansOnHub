import { createPublicKey, randomUUID, verify } from "node:crypto";
import { request } from "node:http";
import { z } from "zod";
import { getActiveRequestSignal } from "../../core/recovery";

export const ReviewedHttpProvider = z.object({
  kind: z.literal("http"),
  port: z.number().int().min(1).max(65535),
  version: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
  publicKey: z.string().min(1).max(512),
}).strict();

const reply = z.object({
  value: z.string().min(1).max(8192),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
}).strict();

/** Only send the public adapter ID, reviewed version and fresh nonce to the fixed loopback route.
 * Node HTTP avoids proxy environment variables, cookie jars, redirects and automatic decompression. */
export async function readReviewedHttp(provider: z.infer<typeof ReviewedHttpProvider>, adapterId: string) {
  const nonce = randomUUID();
  const { version, port } = provider;
  const parent = getActiveRequestSignal();
  const timeout = AbortSignal.timeout(5000);
  const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
  try {
    const key = createPublicKey(provider.publicKey);
    if (key.asymmetricKeyType !== "ed25519") throw Error();
    const text = await new Promise<string>((resolve, reject) => {
      const req = request({
        host: "127.0.0.1", port, method: "POST", path: "/v1/secret", agent: false, signal,
        headers: { "content-type": "application/json", accept: "application/json" },
      }, res => {
        const fail = () => { res.destroy(); reject(Error()); };
        res.on("error", reject);
        if (res.statusCode !== 200 || res.headers["content-type"]?.split(";")[0] !== "application/json") return fail();
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 16384) return fail();
          chunks.push(chunk);
        });
        res.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      });
      req.once("error", reject);
      req.end(JSON.stringify({ adapterId, version, nonce }));
    });
    const { value, signature } = reply.parse(JSON.parse(text));
    const message = Buffer.from(JSON.stringify(["hansonhub-vault-v1", adapterId, version, nonce, value]));
    if (!signal.aborted && verify(null, message, key, Buffer.from(signature, "base64url"))) return { value, locked: false };
  } catch { /* Never expose provider output, local paths or credential data. */ }
  return { locked: false, errorCode: "VAULT_PROVIDER_ERROR" as const };
}
