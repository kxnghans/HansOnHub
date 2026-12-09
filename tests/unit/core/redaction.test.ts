import { describe, expect, it } from "bun:test";
import { redactRecord, redactSensitiveValue } from "../../../src/core/redaction";

describe("redactSensitiveValue", () => {
  it("redacts bearer tokens, hsn tokens, and auth/cookie headers", () => {
    const raw = [
      "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456",
      "Cookie: session=supersecret; csrf=token123",
      "Set-Cookie: sid=xyz987; HttpOnly; Path=/",
      "Client key hsn_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
    ].join("\n");

    const redacted = redactSensitiveValue(raw);

    expect(redacted).not.toContain("supersecret");
    expect(redacted).not.toContain("xyz987");
    expect(redacted).not.toContain("eyJhbGci");
    expect(redacted).not.toContain("hsn_AbCdEfGh");
    expect(redacted).toContain("Authorization: [REDACTED]");
    expect(redacted).toContain("Cookie: [REDACTED]");
    expect(redacted).toContain("Set-Cookie: [REDACTED]");
    expect(redacted).toContain("[REDACTED_TOKEN]");
  });

  it("redacts URL credentials, query strings, and fragments while keeping host and path", () => {
    const input = "Redirected to https://alice:s3cr3t@app.example.com/inbox?code=oauth123&next=/home#access_token=abc";
    const redacted = redactSensitiveValue(input);

    expect(redacted).toBe(
      "Redirected to https://[REDACTED]@app.example.com/inbox?[REDACTED]#[REDACTED]"
    );
    expect(redacted).not.toContain("alice");
    expect(redacted).not.toContain("s3cr3t");
    expect(redacted).not.toContain("oauth123");
    expect(redacted).not.toContain("access_token");
  });

  it("redacts long hex and high-entropy base64 secrets without breaking plain identifiers", () => {
    const hexSecret = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4";
    const base64Secret = "QWxhZGRpbjpvcGVuIHNlc2FtZTEyMzQ1Njc4OTA=";
    const safeText = "profile=work-profile status=authenticated origin=https://example.com";

    expect(redactSensitiveValue(`hash=${hexSecret}`)).toBe("hash=[REDACTED_SECRET]");
    expect(redactSensitiveValue(`blob ${base64Secret}`)).toBe("blob [REDACTED_SECRET]");
    expect(redactSensitiveValue(safeText)).toBe(safeText);
  });
});

describe("redactRecord", () => {
  it("recursively redacts sensitive keys and nested string secrets without mutating input", () => {
    const original = {
      clientId: "cli_1234",
      origin: "https://example.com/path?token=leaked",
      headers: {
        authorization: "Bearer secret_value",
        "set-cookie": "sid=abc",
        accept: "application/json",
      },
      nested: [
        {
          password: "my-password",
          html: "<html>private inbox</html>",
          text: "sensitive page content",
          body: '{"secret":"value"}',
          note: "used hsn_1234567890abcdef1234567890",
        },
      ],
      count: 2,
      ok: true,
    };

    const snapshot = structuredClone(original);
    const redacted = redactRecord(original);

    expect(original).toEqual(snapshot);
    expect(redacted.clientId).toBe("cli_1234");
    expect(redacted.origin).toBe("https://example.com/path?[REDACTED]");
    expect(redacted.headers.authorization).toBe("[REDACTED]");
    expect(redacted.headers["set-cookie"]).toBe("[REDACTED]");
    expect(redacted.headers.accept).toBe("application/json");
    expect(redacted.nested[0]?.password).toBe("[REDACTED]");
    expect(redacted.nested[0]?.html).toBe("[REDACTED]");
    expect(redacted.nested[0]?.text).toBe("[REDACTED]");
    expect(redacted.nested[0]?.body).toBe("[REDACTED]");
    expect(redacted.nested[0]?.note).toBe("used [REDACTED_TOKEN]");
    expect(redacted.count).toBe(2);
    expect(redacted.ok).toBe(true);
  });

  it("handles circular object references safely", () => {
    const cyclic: { name: string; self?: unknown } = { name: "ok" };
    cyclic.self = cyclic;

    const redacted = redactRecord(cyclic);
    expect(redacted.name).toBe("ok");
    expect(redacted.self).toBe("[CIRCULAR]");
  });
});
