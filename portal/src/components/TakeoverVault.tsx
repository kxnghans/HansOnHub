import { rankVaultSearchItems } from "@hansonhub/contracts/vault-search";
import { compactDecrypt } from "jose";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PortalAdapter, TakeoverCallResult, TakeoverVaultAccount } from "../types";
import { PortalIcon, VaultIdentityIcon } from "./Icons";
import { SiteFavicon } from "./SiteFavicon";

const PREVIEW_MS = 15_000;
const SERVER_SEARCH_DEBOUNCE_MS = 280;

type Reveal = (id: string, publicKeyJwk: JsonWebKey, scope?: "origin" | "search") => Promise<TakeoverCallResult>;

// Only the public half is exportable. Clear the key even if the network response is still pending.
function PasswordWell({ id, scope, reveal, hide, fill }: {
  id: string; scope?: "origin" | "search"; reveal: Reveal; hide: () => void; fill: () => void;
}) {
  const code = useRef<HTMLElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const node = code.current!;
    let privateKey: CryptoKey | undefined;
    let disposed = false;
    let timer: number | undefined;
    const clear = () => {
      disposed = true;
      privateKey = undefined;
      node.textContent = "";
      window.clearTimeout(timer);
    };
    const dismiss = () => { clear(); hide(); };
    const onVisibility = () => { if (document.hidden) dismiss(); };
    window.addEventListener("pagehide", dismiss);
    window.addEventListener("beforeunload", dismiss);
    document.addEventListener("visibilitychange", onVisibility);
    const open = async () => {
      const publicKeyJwk = await crypto.subtle.generateKey({
        name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256",
      }, false, ["encrypt", "decrypt"]).then(pair => {
        if (!disposed) privateKey = pair.privateKey;
        return crypto.subtle.exportKey("jwk", pair.publicKey);
      });
      if (disposed) return;
      const result = await reveal(id, publicKeyJwk, scope);
      if (disposed || !privateKey) return;
      if (!result || !("sealed" in result) || !result.sealed) throw new Error();
      const { plaintext } = await compactDecrypt(result.sealed, privateKey, {
        keyManagementAlgorithms: ["RSA-OAEP-256"], contentEncryptionAlgorithms: ["A256GCM"],
      });
      privateKey = undefined;
      try {
        if (disposed) return;
        const { password } = JSON.parse(new TextDecoder().decode(plaintext));
        if (typeof password !== "string" || !password) throw new Error();
        // Keep plaintext out of React props, state, and retained render trees.
        node.textContent = password;
        timer = window.setTimeout(dismiss, PREVIEW_MS);
        setReady(true);
      } finally {
        plaintext.fill(0);
      }
    };
    void open().catch(() => {
      privateKey = undefined;
      if (!disposed) setError("Preview unavailable.");
    });
    return () => {
      clear();
      window.removeEventListener("pagehide", dismiss);
      window.removeEventListener("beforeunload", dismiss);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [id, scope, reveal, hide]);

  const copy = async () => {
    try {
      if (code.current?.textContent) await navigator.clipboard.writeText(code.current.textContent);
    } catch { setError("Copy unavailable."); }
  };
  return <div className="takeover-password-well">
    <code ref={code} hidden={!ready} translate="no" />
    {!ready && <span role="status">{error || "Opening…"}</span>}
    {ready && <>
      <button type="button" aria-label="Copy password" title={error || "Copy secret"} onClick={copy}>
        <PortalIcon name="copy" size={16} />
      </button>
      <button type="button" className="takeover-vault-fill" onClick={fill}>Fill</button>
      <span className="takeover-vault-countdown" style={{ animationDuration: `${PREVIEW_MS}ms` }} />
    </>}
  </div>;
}

type Props = {
  adapter: PortalAdapter;
  profileId: string;
  nodeId?: string;
  sessionId: string;
  lockId?: string;
  origin: string;
  sheetOpen: boolean;
  keyboardTarget: Promise<boolean> | null;
  onOpen: () => void;
  onClose: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDone: () => void;
  onFill: (accountId: string, mode: "login" | "totp" | "secret", scope?: "origin" | "search") => void;
};

export function TakeoverVault({ adapter, profileId, nodeId, sessionId, lockId, origin, sheetOpen, keyboardTarget,
  onOpen, onClose, onCopy, onPaste, onDone, onFill }: Props) {
  // The keyboard is focused speculatively on touch. Wait for the remote field before querying a vault.
  const [confirmed, setConfirmed] = useState(!keyboardTarget);
  const shouldLoad = sheetOpen || confirmed;
  const [accounts, setAccounts] = useState<TakeoverVaultAccount[]>([]);
  const [status, setStatus] = useState("Loading…");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<TakeoverVaultAccount[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogTruncated, setCatalogTruncated] = useState(false);
  const [remoteSearchResults, setRemoteSearchResults] = useState<TakeoverVaultAccount[] | null>(null);
  const [searchStatus, setSearchStatus] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  let host = origin || "Site";
  try {
    if (origin) host = new URL(origin).hostname || host;
  } catch {
    // Keep fallback hostname label when origin is not a full URL.
  }

  const hide = useCallback(() => setExpanded(null), []);
  const reveal = useCallback<Reveal>((accountId, publicKeyJwk, scope) =>
    adapter.takeover!(profileId, "reveal_vault_secret", {
      nodeId, sessionId, lockId, origin, accountId, publicKeyJwk, ...(scope ? { scope } : {}),
    }),
    [adapter, profileId, nodeId, sessionId, lockId, origin]);

  useEffect(() => {
    if (!sheetOpen) {
      setSearchOpen(false);
      setQuery("");
      setExpanded(null);
    }
  }, [sheetOpen]);

  useEffect(() => {
    if (confirmed || !keyboardTarget) return;
    let current = true;
    void keyboardTarget.then(editable => { if (current && editable) setConfirmed(true); });
    return () => { current = false; };
  }, [confirmed, keyboardTarget]);

  useEffect(() => {
    if (!shouldLoad) return;
    if (!lockId || !origin.startsWith("https://") || !adapter.takeover) {
      setStatus("Vault unavailable.");
      return;
    }
    let current = true;
    const load = async () => {
      const result = await adapter.takeover!(profileId, "list_vault_accounts", { nodeId, sessionId, lockId, origin });
      if (!current) return;
      if (!result || !("accounts" in result) || !Array.isArray(result.accounts)) throw new Error();
      setAccounts(result.accounts);
      setStatus(result.accounts.length ? "" : "No matching logins.");
    };
    void load().catch(() => { if (current) setStatus("Vault locked or unavailable."); });
    return () => { current = false; };
  }, [adapter, profileId, nodeId, sessionId, lockId, origin, shouldLoad]);

  // Fetch the vault metadata catalog ONCE per search session (1 wire request total for <=500 items).
  useEffect(() => {
    if (!sheetOpen || !searchOpen || catalog !== null || catalogFailed) return;
    if (!lockId || !origin.startsWith("https://") || !adapter.takeover) {
      setSearchStatus("Vault unavailable.");
      return;
    }
    let current = true;
    setSearchStatus("Loading vaults…");
    void adapter.takeover!(profileId, "list_vault_accounts", {
      nodeId, sessionId, lockId, origin, query: "",
    }).then(result => {
      if (!current) return;
      if (!result || !("accounts" in result) || !Array.isArray(result.accounts)) throw new Error();
      setCatalog(result.accounts);
      setCatalogFailed(false);
      setCatalogTruncated(Boolean("truncated" in result && result.truncated));
      setSearchStatus(result.accounts.length ? "" : "No vault items found.");
    }).catch(() => {
      if (current) {
        setCatalogFailed(true);
        setSearchStatus("Vault search unavailable.");
      }
    });
    return () => { current = false; };
  }, [adapter, profileId, nodeId, sessionId, lockId, origin, sheetOpen, searchOpen, catalog, catalogFailed]);

  // Only query the daemon again on keystrokes if the catalog exceeded 500 items (truncated).
  useEffect(() => {
    if (!sheetOpen || !searchOpen || !catalogTruncated) {
      setRemoteSearchResults(null);
      return;
    }
    const trimmed = query.trim().slice(0, 120);
    if (!trimmed) {
      setRemoteSearchResults(null);
      return;
    }
    let current = true;
    const timer = window.setTimeout(() => {
      void adapter.takeover!(profileId, "list_vault_accounts", {
        nodeId, sessionId, lockId, origin, query: trimmed,
      }).then(result => {
        if (!current) return;
        if (!result || !("accounts" in result) || !Array.isArray(result.accounts)) return;
        setRemoteSearchResults(result.accounts);
      }).catch(() => {});
    }, SERVER_SEARCH_DEBOUNCE_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [adapter, profileId, nodeId, sessionId, lockId, origin, sheetOpen, searchOpen, catalogTruncated, query]);

  // Instant (<1ms) client-side typo-tolerant fuzzy ranking over the cached catalog.
  const filteredSearchItems = useMemo(() => {
    if (!searchOpen) return [];
    if (catalogTruncated && remoteSearchResults !== null && query.trim()) return remoteSearchResults;
    if (!catalog) return [];
    return rankVaultSearchItems(catalog, query, host, 30);
  }, [searchOpen, catalogTruncated, remoteSearchResults, catalog, query, host]);

  const openSearch = () => {
    setExpanded(null);
    if (catalogFailed) setCatalogFailed(false);
    setSearchOpen(true);
    window.requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  const exitSearch = () => {
    setExpanded(null);
    setQuery("");
    setSearchOpen(false);
  };

  const otp = accounts.filter(item => item.hasTotp);
  if (!sheetOpen) return (
    <div className="takeover-accessory" role="toolbar" aria-label="Keyboard tools"
      onMouseDown={event => event.preventDefault()}>
      <button type="button" onClick={onOpen} disabled={!origin || !lockId}>
        <PortalIcon name="key" size={16} /> Vaults
        {accounts.length > 0 && <span className="takeover-vault-count">{accounts.length}</span>}
      </button>
      <button type="button" aria-label="Copy" onClick={onCopy}><PortalIcon name="copy" size={17} /></button>
      <button type="button" aria-label="Paste" onClick={onPaste}><PortalIcon name="clipboard" size={17} /></button>
      {otp.length > 0 && <button type="button" aria-label="Fill 2FA code"
        onClick={() => otp.length === 1 ? onFill(otp[0]!.id, "totp", otp[0]!.scope) : onOpen()}>
        <PortalIcon name="clock" size={17} />
      </button>}
      <button type="button" className="takeover-accessory-done" onClick={onDone}>Done</button>
    </div>
  );

  const visibleItems = searchOpen ? filteredSearchItems : accounts;
  const visibleStatus = searchOpen
    ? (catalog === null ? searchStatus : (visibleItems.length ? "" : (searchStatus || "No matching vault items.")))
    : status;

  return (
    <div className="takeover-vault-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label="Vaults" className="takeover-vault-sheet">
        {searchOpen ? (
          <header className="takeover-vault-search-header">
            <PortalIcon name="search" size={16} />
            <input
              ref={searchInputRef}
              type="search"
              className="takeover-vault-search-input"
              aria-label="Search vaults"
              placeholder="Search vaults…"
              maxLength={120}
              autoFocus
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={query}
              onInput={event => { setExpanded(null); setQuery(event.currentTarget.value); }}
              onChange={event => { setExpanded(null); setQuery(event.target.value); }}
              onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); exitSearch(); } }}
            />
            <button type="button" aria-label="Exit vault search" onClick={exitSearch}>
              <PortalIcon name="close" size={17} />
            </button>
          </header>
        ) : (
          <header>
            <SiteFavicon originOrHost={origin} mode={adapter.mode} size={18} className="site-favicon-inline" />
            <strong>{host}</strong>
            <PortalIcon name="lock" size={14} />
            <span className="takeover-vault-count">{accounts.length}</span>
            <button type="button" aria-label="Search vaults" onClick={openSearch}>
              <PortalIcon name="search" size={16} />
            </button>
            <button type="button" autoFocus aria-label="Close vaults" onClick={onClose}>
              <PortalIcon name="close" size={17} />
            </button>
          </header>
        )}
        {visibleStatus && <p role="status">{visibleStatus}</p>}
        <div className="takeover-vault-list">
          {visibleItems.map(account => {
            const isSecret = account.kind === "secret";
            const name = isSecret
              ? (account.label || account.username || "Secret")
              : (account.username || account.label || "Login");
            const showSub = searchOpen || account.scope === "search";
            const sub = showSub
              ? (account.host && account.host !== name ? account.host : (account.label && account.label !== name ? account.label : ""))
              : "";
            const rowScope = searchOpen ? "search" : account.scope;
            const itemKey = `${account.provider}:${account.id}`;
            const shown = expanded === itemKey;
            const fill = () => onFill(account.id, isSecret ? "secret" : "login", rowScope);
            return <div className="takeover-vault-item" key={itemKey}>
              <div className="takeover-vault-row">
                <button type="button" className="takeover-vault-login" onClick={fill} aria-label={`Fill ${name}`}>
                  <span className="takeover-vault-provider">
                    <VaultIdentityIcon vaultId={account.provider.toLowerCase()} size={18} />
                  </span>
                  <span className="takeover-vault-meta">
                    <span className="takeover-vault-name">{name}</span>
                    {sub && <span className="takeover-vault-sub">{sub}</span>}
                  </span>
                </button>
                {account.hasTotp && <button type="button" aria-label={`Fill 2FA code for ${name}`}
                  onClick={() => onFill(account.id, "totp", rowScope)}><PortalIcon name="clock" size={17} /></button>}
                <button type="button" aria-label={`${shown ? "Hide" : "Show"} ${isSecret ? "secret" : "password"} for ${name}`} aria-expanded={shown}
                  onClick={() => setExpanded(shown ? null : itemKey)}>
                  <PortalIcon name={shown ? "eyeOff" : "eye"} size={18} />
                </button>
                <PortalIcon name="chevronRight" size={13} />
              </div>
              {shown && <PasswordWell id={account.id} scope={rowScope} reveal={reveal} hide={hide} fill={fill} />}
            </div>;
          })}
        </div>
      </section>
    </div>
  );
}
