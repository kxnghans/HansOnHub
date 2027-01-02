import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loginWriter } from "../../../src/browser/vault/save-login";

test.skipIf(process.platform === "win32")("vault CLIs receive login values only on stdin and respect disabled providers", async () => {
  const home = mkdtempSync(join(tmpdir(), "hh-login-"));
  try {
    for (const [id, name] of [["1password", "op"], ["bitwarden", "bw"]] as const) {
      const executable = join(home, name);
      writeFileSync(executable, '#!/bin/sh\necho "$@" > "$0.args"\ncat > "$0.item"\n', {mode:0o700});
      writeFileSync(join(home, "credential-providers.json"), JSON.stringify({
        selectedVault:id, providers:{[id]:{kind:"cli", executable, valuePath:[]}}, logins:[],
      }));
      expect(loginWriter(home,[{id, enabled:false}])).toBeUndefined();
      const writer = loginWriter(home)!;
      const origin = "https://login.example.org";
      const result = await writer.writeEntry({origin, username:"sample-user", secretValue:"sample-value", accountLabel:"test"});
      expect(result).toEqual({saved:true, status:"saved"});
      expect(readFileSync(executable + ".args","utf8")).not.toContain("sample-");
      const raw = readFileSync(executable + ".item","utf8");
      const item = JSON.parse(name === "bw" ? Buffer.from(raw,"base64").toString() : raw);
      expect(name === "bw" ? item.login.password : item.fields[1].value).toBe("sample-value");
      expect(name === "bw" ? item.login.uris[0].uri : item.urls[0].href).toBe(origin);
    }
  } finally { rmSync(home,{recursive:true,force:true}); }
});
