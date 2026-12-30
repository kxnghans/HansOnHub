import crypto from "node:crypto";
import type { CDPSession, Page } from "playwright-core";
import type { NetworkResourceType } from "../contracts";

const WORKER_WS_BINDING_NAME = "__hansonhubWsCheck";
const WORKER_WS_ATTACH_KEY = "__hansonhubWsAttach";
const WORKER_GUARDED_KEY = "__hansonhubWorkerGuarded";

const DEDICATED_WORKER_TARGET_TYPE = "worker";
const OOPIF_TARGET_TYPE = "iframe";

const WORKER_AUTO_ATTACH_PARAMS = {
  autoAttach: true,
  waitForDebuggerOnStart: true,
  flatten: false,
  filter: [
    { type: "worker", exclude: false },
    { type: "iframe", exclude: false },
    { type: "shared_worker", exclude: true },
    { type: "service_worker", exclude: true },
    { type: "browser", exclude: true },
    { type: "tab", exclude: true },
    { type: "page", exclude: true },
  ],
};

/**
 * Intrinsic-hardened WebSocket and WebSocketStream policy guard evaluated inside dedicated
 * worker scopes. Every JS built-in used by the guard is captured into local bindings at t=0ms
 * before any untrusted worker code executes, and connections only open using the host-validated
 * canonical URL returned via CDP `Runtime.callFunctionOn`.
 */
function buildWorkerWsGuardBody(): string {
  return `
  const _ObjectCreate = Object.create;
  const _defineProperty = Object.defineProperty;
  const _defineProperties = Object.defineProperties;
  const _jsonStringify = JSON.stringify;
  const _ReflectConstruct = Reflect.construct;
  const _String = String;
  const _ArrayPush = Array.prototype.push;
  const _ArrayShift = Array.prototype.shift;
  const _NativeURL = globalThis.URL;
  const _NativeEventTarget = globalThis.EventTarget;
  const _NativeEvent = globalThis.Event;
  const _NativeMessageEvent = globalThis.MessageEvent;
  const _NativeCloseEvent = globalThis.CloseEvent;
  const _NativeDOMException = globalThis.DOMException;
  const _NativePromise = globalThis.Promise;
  const _PromiseThen = _NativePromise ? _NativePromise.prototype.then : null;
  const _NativeWS = globalThis.WebSocket;
  const _NativeWSS = globalThis.WebSocketStream;
  const _TypeError = TypeError;
  const _pending = _ObjectCreate(null);
  const _queued = [];
  let _hostNotify = null;
  let _seq = 1;
  const _resolveUrl = (raw) => {
    const s = _String(raw);
    try {
      const base = globalThis.location && globalThis.location.href;
      return base ? new _NativeURL(s, base).href : new _NativeURL(s).href;
    } catch {
      return s;
    }
  };
  const _sendCheck = (id, url) => {
    const payload = _jsonStringify({ id, url });
    if (typeof _hostNotify === "function") _hostNotify(payload);
    else _ArrayPush.call(_queued, payload);
  };
  if (typeof _NativeWS === "function") {
    const GuardedWebSocket = function WebSocket(rawUrl, protocols) {
      if (!(this instanceof GuardedWebSocket)) {
        throw new _TypeError("Failed to construct 'WebSocket': Please use the 'new' operator");
      }
      const target = new _NativeEventTarget();
      const url = _resolveUrl(rawUrl);
      const id = _seq++;
      let real = null;
      let state = 0;
      let binaryType = "blob";
      let queuedSends = [];
      let pendingClose = null;
      const handlers = _ObjectCreate(null);
      handlers.open = null;
      handlers.message = null;
      handlers.error = null;
      handlers.close = null;
      const selfWs = this;
      const emit = (name, ev) => {
        const h = handlers[name];
        if (typeof h === "function") {
          try { h.call(selfWs, ev); } catch {}
        }
        target.dispatchEvent(ev);
      };
      _defineProperties(this, {
        CONNECTING: { value: 0 }, OPEN: { value: 1 }, CLOSING: { value: 2 }, CLOSED: { value: 3 },
        url: { get: () => (real ? real.url : url) },
        readyState: { get: () => (real ? real.readyState : state) },
        bufferedAmount: { get: () => (real ? real.bufferedAmount : 0) },
        extensions: { get: () => (real ? real.extensions : "") },
        protocol: { get: () => (real ? real.protocol : "") },
        binaryType: {
          get: () => (real ? real.binaryType : binaryType),
          set: (v) => { binaryType = v; if (real) real.binaryType = v; },
        },
        onopen: { get: () => handlers.open, set: (v) => { handlers.open = typeof v === "function" ? v : null; } },
        onmessage: { get: () => handlers.message, set: (v) => { handlers.message = typeof v === "function" ? v : null; } },
        onerror: { get: () => handlers.error, set: (v) => { handlers.error = typeof v === "function" ? v : null; } },
        onclose: { get: () => handlers.close, set: (v) => { handlers.close = typeof v === "function" ? v : null; } },
      });
      this.addEventListener = (...args) => target.addEventListener(...args);
      this.removeEventListener = (...args) => target.removeEventListener(...args);
      this.dispatchEvent = (ev) => target.dispatchEvent(ev);
      this.send = (data) => {
        if (real) { real.send(data); return; }
        if (state === 0) { _ArrayPush.call(queuedSends, data); return; }
        throw new _NativeDOMException("WebSocket is not open", "InvalidStateError");
      };
      this.close = (code, reason) => {
        if (real) { real.close(code, reason); return; }
        if (state >= 2) return;
        state = 2;
        pendingClose = [code, reason];
      };
      _pending[id] = (allowed, approvedUrl) => {
        if (pendingClose) {
          state = 3;
          queuedSends = [];
          emit("close", new _NativeCloseEvent("close", {
            code: typeof pendingClose[0] === "number" ? pendingClose[0] : 1000,
            reason: typeof pendingClose[1] === "string" ? pendingClose[1] : "",
            wasClean: true,
          }));
          return;
        }
        if (!allowed || typeof approvedUrl !== "string") {
          state = 3;
          queuedSends = [];
          emit("error", new _NativeEvent("error"));
          emit("close", new _NativeCloseEvent("close", { code: 1008, reason: "Origin not allowed", wasClean: false }));
          return;
        }
        try {
          real = protocols === undefined
            ? _ReflectConstruct(_NativeWS, [approvedUrl])
            : _ReflectConstruct(_NativeWS, [approvedUrl, protocols]);
          real.binaryType = binaryType;
          real.onopen = () => {
            if (pendingClose) { real.close(pendingClose[0], pendingClose[1]); return; }
            for (let i = 0; i < queuedSends.length; i += 1) {
              try { real.send(queuedSends[i]); } catch {}
            }
            queuedSends = [];
            emit("open", new _NativeEvent("open"));
          };
          real.onmessage = (ev) => emit("message", new _NativeMessageEvent("message", {
            data: ev.data, origin: ev.origin, lastEventId: ev.lastEventId,
          }));
          real.onerror = () => emit("error", new _NativeEvent("error"));
          real.onclose = (ev) => emit("close", new _NativeCloseEvent("close", {
            code: ev.code, reason: ev.reason, wasClean: ev.wasClean,
          }));
        } catch {
          state = 3;
          emit("error", new _NativeEvent("error"));
          emit("close", new _NativeCloseEvent("close", { code: 1006, reason: "", wasClean: false }));
        }
      };
      _sendCheck(id, url);
    };
    _defineProperties(GuardedWebSocket, {
      CONNECTING: { value: 0 }, OPEN: { value: 1 }, CLOSING: { value: 2 }, CLOSED: { value: 3 },
    });
    _defineProperty(globalThis, "WebSocket", {
      value: GuardedWebSocket,
      configurable: false,
      writable: false,
    });
  }
  if (typeof _NativeWSS === "function") {
    const GuardedWebSocketStream = function WebSocketStream(rawUrl, options) {
      if (!(this instanceof GuardedWebSocketStream)) {
        throw new _TypeError("Failed to construct 'WebSocketStream': Please use the 'new' operator");
      }
      const url = _resolveUrl(rawUrl);
      const id = _seq++;
      let real = null;
      let pendingClose = null;
      let resolveOpened, rejectOpened, resolveClosed, rejectClosed;
      this.url = url;
      this.opened = new _NativePromise((res, rej) => { resolveOpened = res; rejectOpened = rej; });
      this.closed = new _NativePromise((res, rej) => { resolveClosed = res; rejectClosed = rej; });
      this.close = (info) => {
        if (real) { real.close(info); return; }
        pendingClose = info ?? {};
      };
      _pending[id] = (allowed, approvedUrl) => {
        if (!allowed || typeof approvedUrl !== "string") {
          const err = new _NativeDOMException("Origin not allowed", "SecurityError");
          rejectOpened(err);
          rejectClosed(err);
          return;
        }
        try {
          real = options === undefined
            ? _ReflectConstruct(_NativeWSS, [approvedUrl])
            : _ReflectConstruct(_NativeWSS, [approvedUrl, options]);
          if (pendingClose) real.close(pendingClose);
          if (_PromiseThen) {
            _PromiseThen.call(real.opened, resolveOpened, rejectOpened);
            _PromiseThen.call(real.closed, resolveClosed, rejectClosed);
          }
        } catch (err) {
          rejectOpened(err);
          rejectClosed(err);
        }
      };
      _sendCheck(id, url);
    };
    _defineProperty(globalThis, "WebSocketStream", {
      value: GuardedWebSocketStream,
      configurable: false,
      writable: false,
    });
  }
  _defineProperty(globalThis, ${JSON.stringify(WORKER_GUARDED_KEY)}, {
    value: true,
    configurable: false,
    enumerable: false,
    writable: false,
  });
  const _resolveWsDecision = (id, allowed, approvedUrl) => {
    const fn = _pending[id];
    if (typeof fn !== "function") return;
    delete _pending[id];
    fn(Boolean(allowed), approvedUrl);
  };
  const _connectHost = (notify) => {
    _hostNotify = notify;
    while (_queued.length > 0) {
      _hostNotify(_ArrayShift.call(_queued));
    }
    return _resolveWsDecision;
  };
`;
}

/**
 * Self-contained WebSocket fail-closed stub used exclusively for `data:` dedicated workers,
 * where `self.location.href` embeds the full source and cannot carry an unreadable attach token.
 * Preserves native `data:` worker computation, `postMessage`, and `fetch` (enforced by page Fetch).
 */
const DATA_WORKER_WS_DENY_PRELUDE = `(() => {
  if (globalThis[${JSON.stringify(WORKER_GUARDED_KEY)}]) return;
  const _dp = Object.defineProperty;
  const _ET = globalThis.EventTarget;
  const _Ev = globalThis.Event;
  const _CE = globalThis.CloseEvent;
  const _DE = globalThis.DOMException;
  const _Pr = globalThis.Promise;
  const _qt = typeof queueMicrotask === "function" ? queueMicrotask : (fn) => setTimeout(fn, 0);
  if (typeof globalThis.WebSocket === "function") {
    const BlockedWS = function WebSocket(url) {
      const t = new _ET();
      let onerror = null, onclose = null;
      Object.defineProperties(this, {
        CONNECTING: { value: 0 }, OPEN: { value: 1 }, CLOSING: { value: 2 }, CLOSED: { value: 3 },
        url: { value: String(url) }, readyState: { value: 3 }, bufferedAmount: { value: 0 },
        extensions: { value: "" }, protocol: { value: "" }, binaryType: { value: "blob", writable: true },
        onopen: { value: null, writable: true }, onmessage: { value: null, writable: true },
        onerror: { get: () => onerror, set: (v) => { onerror = typeof v === "function" ? v : null; } },
        onclose: { get: () => onclose, set: (v) => { onclose = typeof v === "function" ? v : null; } },
      });
      this.addEventListener = (...a) => t.addEventListener(...a);
      this.removeEventListener = (...a) => t.removeEventListener(...a);
      this.dispatchEvent = (e) => t.dispatchEvent(e);
      this.send = () => { throw new _DE("WebSocket is not open", "InvalidStateError"); };
      this.close = () => {};
      _qt(() => {
        const ee = new _Ev("error"); if (onerror) try { onerror.call(this, ee); } catch {} t.dispatchEvent(ee);
        const ce = new _CE("close", { code: 1008, reason: "Origin not allowed", wasClean: false });
        if (onclose) try { onclose.call(this, ce); } catch {} t.dispatchEvent(ce);
      });
    };
    _dp(globalThis, "WebSocket", { value: BlockedWS, configurable: false, writable: false });
  }
  if (typeof globalThis.WebSocketStream === "function") {
    const BlockedWSS = function WebSocketStream(url) {
      const err = new _DE("Origin not allowed", "SecurityError");
      this.url = String(url);
      this.opened = _Pr.reject(err);
      this.closed = _Pr.reject(err);
      this.close = () => {};
    };
    _dp(globalThis, "WebSocketStream", { value: BlockedWSS, configurable: false, writable: false });
  }
  _dp(globalThis, ${JSON.stringify(WORKER_GUARDED_KEY)}, { value: true, configurable: false, enumerable: false, writable: false });
})();`;

/**
 * Shared intrinsic-hardened `Worker` proxy snippet used both on agent pages (via `addInitScript`)
 * and inside `blob:` workers so nested `blob:`/`data:` workers inherit identical t=0ms protection.
 */
function buildWorkerProxyInstallerSnippet(): string {
  return `
  const _NativeWorker = globalThis.Worker;
  const _NativeBlob = globalThis.Blob;
  const _NativeURL2 = globalThis.URL;
  const _NativeXHR = globalThis.XMLHttpRequest;
  const _NativeMap = globalThis.Map;
  const _NativeWeakMap = globalThis.WeakMap;
  const _NativeTextDecoder = typeof globalThis.TextDecoder === "function" ? globalThis.TextDecoder : null;
  const _NativeArrayBuffer = globalThis.ArrayBuffer;
  const _ArrayBufferIsView = _NativeArrayBuffer && typeof _NativeArrayBuffer.isView === "function"
    ? _NativeArrayBuffer.isView.bind(_NativeArrayBuffer)
    : null;
  const _NativeUint8Array = globalThis.Uint8Array;
  const _ArrayIsArray = Array.isArray;
  const _ReflectConstruct2 = Reflect.construct;
  const _ReflectApply2 = Reflect.apply;
  const _jsonStringify2 = JSON.stringify;
  const _String2 = String;
  const _SymbolIterator = Symbol.iterator;
  const _RegExpTest = RegExp.prototype.test;
  const _BlobSchemeRe = /^blob:/i;
  const _DataSchemeRe = /^data:/i;
  const _UseStrictRe = /^\\s*(?:\\/\\*[\\s\\S]*?\\*\\/\\s*|\\/\\/[^\\n]*\\n\\s*)*["']use strict["']/;
  const _defineProperty2 = Object.defineProperty;
  const _getOwnPropDesc = Object.getOwnPropertyDescriptor;
  const _decodeURI = decodeURIComponent;
  const _encodeURI = encodeURIComponent;
  const _atob = typeof globalThis.atob === "function" ? globalThis.atob.bind(globalThis) : null;
  if (typeof _NativeWorker === "function" && typeof _NativeBlob === "function" && _NativeURL2 && typeof _NativeURL2.createObjectURL === "function") {
    const _NativeCreateObjectURL = _NativeURL2.createObjectURL;
    const _NativeRevokeObjectURL = typeof _NativeURL2.revokeObjectURL === "function" ? _NativeURL2.revokeObjectURL : null;
    const _createObjectURL = _NativeCreateObjectURL.bind(_NativeURL2);
    const _MapGet = _NativeMap.prototype.get;
    const _MapSet = _NativeMap.prototype.set;
    const _MapDelete = _NativeMap.prototype.delete;
    const _MapKeys = _NativeMap.prototype.keys;
    const _MapSizeGet = (_getOwnPropDesc(_NativeMap.prototype, "size") || {}).get;
    const _WeakMapGet = _NativeWeakMap.prototype.get;
    const _WeakMapSet = _NativeWeakMap.prototype.set;
    const _decoder = _NativeTextDecoder ? new _NativeTextDecoder("utf-8", { fatal: false }) : null;
    const _decodeBytes = _decoder && _NativeTextDecoder ? _NativeTextDecoder.prototype.decode.bind(_decoder) : null;
    const _strictBlobs = new _NativeWeakMap();
    const _blobRegistry = new _NativeMap();
    const _MAX_CAPTURED_BLOBS = 256;
    const _xhrOpen = _NativeXHR && _NativeXHR.prototype ? _NativeXHR.prototype.open : null;
    const _xhrSend = _NativeXHR && _NativeXHR.prototype ? _NativeXHR.prototype.send : null;
    const _xhrStatusGet = _NativeXHR && _NativeXHR.prototype ? (_getOwnPropDesc(_NativeXHR.prototype, "status") || {}).get : null;
    const _xhrTextGet = _NativeXHR && _NativeXHR.prototype ? (_getOwnPropDesc(_NativeXHR.prototype, "responseText") || {}).get : null;
    const _detectStrictParts = (parts) => {
      if (!_ArrayIsArray(parts)) return false;
      let prefix = "";
      for (let i = 0; i < parts.length && prefix.length < 256; i += 1) {
        const part = parts[i];
        if (typeof part === "string") {
          prefix += part.slice(0, 256 - prefix.length);
        } else if (part instanceof _NativeBlob) {
          if (_WeakMapGet.call(_strictBlobs, part)) return true;
          break;
        } else if (_decodeBytes && _ArrayBufferIsView && _ArrayBufferIsView(part)) {
          const len = part.byteLength < 256 - prefix.length ? part.byteLength : 256 - prefix.length;
          if (len > 0) {
            prefix += _decodeBytes(new _NativeUint8Array(part.buffer, part.byteOffset, len));
          }
        } else if (_decodeBytes && _NativeArrayBuffer && part instanceof _NativeArrayBuffer) {
          const len = part.byteLength < 256 - prefix.length ? part.byteLength : 256 - prefix.length;
          if (len > 0) {
            prefix += _decodeBytes(new _NativeUint8Array(part, 0, len));
          }
        } else {
          break;
        }
      }
      return prefix.length > 0 && _RegExpTest.call(_UseStrictRe, prefix);
    };
    // Track Blob strict-mode directives and URL.createObjectURL handles synchronously so
    // blob: workers can be wrapped via zero-copy Blob composition without synchronous XHR
    // (which fails on sites enforcing Permissions-Policy: sync-xhr=() such as Cloudflare Turnstile).
    const _GuardedBlob = new Proxy(_NativeBlob, {
      construct(target, argArray, newTarget) {
        const targetCtor = newTarget === _GuardedBlob ? _NativeBlob : newTarget;
        const blob = _ReflectConstruct2(target, argArray, targetCtor);
        try {
          if (argArray && argArray.length > 0 && _detectStrictParts(argArray[0])) {
            _WeakMapSet.call(_strictBlobs, blob, true);
          }
        } catch {}
        return blob;
      },
    });
    try {
      _defineProperty2(globalThis, "Blob", {
        value: _GuardedBlob,
        configurable: true,
        writable: true,
      });
    } catch {}
    const _GuardedCreateObjectURL = new Proxy(_NativeCreateObjectURL, {
      apply(target, thisArg, argArray) {
        const url = _ReflectApply2(target, thisArg, argArray);
        try {
          const obj = argArray && argArray[0];
          if (typeof url === "string" && obj instanceof _NativeBlob) {
            if (_MapSizeGet && _MapSizeGet.call(_blobRegistry) >= _MAX_CAPTURED_BLOBS) {
              const oldest = _MapKeys.call(_blobRegistry).next().value;
              if (oldest !== undefined) _MapDelete.call(_blobRegistry, oldest);
            }
            _MapSet.call(_blobRegistry, url, {
              blob: obj,
              strict: Boolean(_WeakMapGet.call(_strictBlobs, obj)),
            });
          }
        } catch {}
        return url;
      },
    });
    try {
      _defineProperty2(_NativeURL2, "createObjectURL", {
        value: _GuardedCreateObjectURL,
        configurable: true,
        writable: true,
      });
    } catch {}
    if (_NativeRevokeObjectURL) {
      const _GuardedRevokeObjectURL = new Proxy(_NativeRevokeObjectURL, {
        apply(target, thisArg, argArray) {
          try {
            const url = argArray && argArray[0];
            if (typeof url === "string") _MapDelete.call(_blobRegistry, url);
          } catch {}
          return _ReflectApply2(target, thisArg, argArray);
        },
      });
      try {
        _defineProperty2(_NativeURL2, "revokeObjectURL", {
          value: _GuardedRevokeObjectURL,
          configurable: true,
          writable: true,
        });
      } catch {}
    }
    const _makeBlob = (parts) => {
      const iterable = {};
      iterable[_SymbolIterator] = function () {
        let idx = 0;
        return {
          next: () => (idx < parts.length ? { value: parts[idx++], done: false } : { value: undefined, done: true }),
        };
      };
      return new _NativeBlob(iterable, { type: "application/javascript" });
    };
    const _wrapDataUrl = (resolved, isModule) => {
      const comma = resolved.indexOf(",");
      if (comma === -1) return resolved;
      const header = resolved.slice(0, comma);
      const body = resolved.slice(comma + 1);
      let decoded = null;
      try {
        decoded = /;base64/i.test(header) ? (_atob ? _atob(body) : null) : _decodeURI(body);
      } catch {
        decoded = null;
      }
      if (decoded === null) return resolved;
      const strictPrefix = !isModule && _RegExpTest.call(_UseStrictRe, decoded) ? '"use strict";\\n' : "";
      const combined = isModule
        ? _dataWorkerPrelude + "\\n" + decoded
        : strictPrefix + _dataWorkerPrelude + "\\n;\\n" + decoded;
      return "data:application/javascript;charset=utf-8," + _encodeURI(combined);
    };
    const _wrapWorkerArgs = (args) => {
      if (!args || args.length === 0) return args;
      let resolved;
      try {
        const base = globalThis.location && globalThis.location.href;
        resolved = base ? new _NativeURL2(_String2(args[0]), base).href : new _NativeURL2(_String2(args[0])).href;
      } catch {
        return args;
      }
      const opts = args[1] && typeof args[1] === "object" ? args[1] : undefined;
      const isModule = opts && opts.type === "module";
      if (_RegExpTest.call(_DataSchemeRe, resolved)) {
        const wrappedDataUrl = _wrapDataUrl(resolved, isModule);
        return args.length > 1 ? [wrappedDataUrl, args[1]] : [wrappedDataUrl];
      }
      if (!_RegExpTest.call(_BlobSchemeRe, resolved)) {
        return args;
      }
      const captured = _MapGet.call(_blobRegistry, resolved);
      let wrappedUrl;
      if (captured && captured.blob instanceof _NativeBlob) {
        if (isModule) {
          const targetModuleUrl = _createObjectURL(_makeBlob([captured.blob]));
          wrappedUrl = _createObjectURL(_makeBlob([
            _blobWorkerPrelude,
            "\\ntry {\\nawait import(",
            _jsonStringify2(targetModuleUrl),
            ");\\n} finally {\\ntry { globalThis.URL && globalThis.URL.revokeObjectURL && globalThis.URL.revokeObjectURL(",
            _jsonStringify2(targetModuleUrl),
            "); } catch {}\\n}\\n",
          ]));
        } else {
          const strictPrefix = captured.strict ? '"use strict";\\n' : "";
          wrappedUrl = _createObjectURL(_makeBlob([strictPrefix, _blobWorkerPrelude, "\\n;\\n", captured.blob]));
        }
        return args.length > 1 ? [wrappedUrl, args[1]] : [wrappedUrl];
      }
      let inlinedText = null;
      let syncXhrAllowed = true;
      try {
        const doc = globalThis.document;
        const fp = doc && (doc.featurePolicy || doc.permissionsPolicy);
        if (fp && typeof fp.allowsFeature === "function" && fp.allowsFeature("sync-xhr") === false) {
          syncXhrAllowed = false;
        }
      } catch {}
      if (syncXhrAllowed && _xhrOpen && _xhrSend && _xhrStatusGet && _xhrTextGet) {
        try {
          const xhr = new _NativeXHR();
          _xhrOpen.call(xhr, "GET", resolved, false);
          _xhrSend.call(xhr);
          const status = _xhrStatusGet.call(xhr);
          if (status === 0 || (status >= 200 && status < 300)) {
            inlinedText = _xhrTextGet.call(xhr);
          }
        } catch {
          inlinedText = null;
        }
      }
      if (isModule) {
        const targetModuleUrl = inlinedText !== null
          ? _createObjectURL(_makeBlob([inlinedText]))
          : resolved;
        wrappedUrl = _createObjectURL(_makeBlob([
          _blobWorkerPrelude,
          "\\nawait import(",
          _jsonStringify2(targetModuleUrl),
          ");\\n",
        ]));
      } else if (inlinedText !== null) {
        const strictPrefix = _RegExpTest.call(_UseStrictRe, inlinedText) ? '"use strict";\\n' : "";
        wrappedUrl = _createObjectURL(_makeBlob([strictPrefix, _blobWorkerPrelude, "\\n;\\n", inlinedText]));
      } else {
        wrappedUrl = _createObjectURL(_makeBlob([
          _blobWorkerPrelude,
          "\\nimportScripts(",
          _jsonStringify2(resolved),
          ");\\n",
        ]));
      }
      return args.length > 1 ? [wrappedUrl, args[1]] : [wrappedUrl];
    };
    const GuardedWorker = new Proxy(_NativeWorker, {
      construct(target, argArray, newTarget) {
        const targetCtor = newTarget === GuardedWorker ? _NativeWorker : newTarget;
        return _ReflectConstruct2(target, _wrapWorkerArgs(argArray), targetCtor);
      },
    });
    try {
      _defineProperty2(globalThis, "Worker", {
        value: GuardedWorker,
        configurable: false,
        writable: false,
      });
    } catch {
      // Ignore if Worker is already non-configurable.
    }
  }
`;
}

function buildBlobWorkerPreludeSource(token: string): string {
  const innerSelfPreludeExpr = buildBlobWorkerPreludeCore(token, false);
  return buildBlobWorkerPreludeCore(token, true, innerSelfPreludeExpr);
}

function buildBlobWorkerPreludeCore(token: string, includeNestedProxy: boolean, nestedPrelude?: string): string {
  return `(() => {
  try {
    if (globalThis.URL && typeof globalThis.URL.revokeObjectURL === "function" && globalThis.location && /^blob:/i.test(globalThis.location.href)) {
      globalThis.URL.revokeObjectURL(globalThis.location.href);
    }
  } catch {}
  if (globalThis[${JSON.stringify(WORKER_GUARDED_KEY)}]) return;
  const _expectedToken = ${JSON.stringify(token)};
  let _attached = false;
  ${buildWorkerWsGuardBody()}
  _defineProperty(globalThis, ${JSON.stringify(WORKER_WS_ATTACH_KEY)}, {
    value: (givenToken, notify) => {
      if (_attached || givenToken !== _expectedToken || typeof notify !== "function") return null;
      _attached = true;
      try { delete globalThis[${JSON.stringify(WORKER_WS_ATTACH_KEY)}]; } catch {}
      return _connectHost(notify);
    },
    configurable: true,
    enumerable: false,
    writable: false,
  });
  ${
    includeNestedProxy
      ? `
  const _blobWorkerPrelude = ${JSON.stringify(nestedPrelude ?? "")};
  const _dataWorkerPrelude = ${JSON.stringify(DATA_WORKER_WS_DENY_PRELUDE)};
  ${buildWorkerProxyInstallerSnippet()}
  `
      : ""
  }
})();`;
}

function buildWorkerCdpAttachSource(token: string): string {
  return `(() => {
  const _check = globalThis.${WORKER_WS_BINDING_NAME};
  try { delete globalThis.${WORKER_WS_BINDING_NAME}; } catch {}
  if (typeof _check !== "function") return null;
  const _preloaded = globalThis[${JSON.stringify(WORKER_WS_ATTACH_KEY)}];
  if (typeof _preloaded === "function") {
    return _preloaded(${JSON.stringify(token)}, _check);
  }
  if (globalThis[${JSON.stringify(WORKER_GUARDED_KEY)}]) {
    return () => {};
  }
  ${buildWorkerWsGuardBody()}
  return _connectHost(_check);
})()`;
}

/**
 * Init script installed on agent pages and popups:
 * - Preserves dedicated `Worker` (including `blob:` and `data:` workers required by Cloudflare
 *   Managed Challenge and modern web apps) via an intrinsic-hardened `Proxy` that injects our
 *   t=0ms WebSocket policy prelude before line 1 executes.
 * - Keeps `SharedWorker` and `ServiceWorker` registration blocked on agent tabs because those
 *   workers are shared across the entire BrowserContext (including operator tabs and other clients).
 */
export async function installAgentWorkerInitScript(page: Page, token: string): Promise<void> {
  const blobPrelude = buildBlobWorkerPreludeSource(token);
  const scriptSource = `(() => {
  const _blobWorkerPrelude = ${JSON.stringify(blobPrelude)};
  const _dataWorkerPrelude = ${JSON.stringify(DATA_WORKER_WS_DENY_PRELUDE)};
  ${buildWorkerProxyInstallerSnippet()}
  try {
    Object.defineProperty(globalThis, "SharedWorker", {
      value: undefined,
      configurable: false,
      writable: false,
    });
  } catch {}
  if (typeof globalThis.ServiceWorkerContainer === "function" && globalThis.ServiceWorkerContainer.prototype) {
    try {
      Object.defineProperty(globalThis.ServiceWorkerContainer.prototype, "register", {
        value: () => Promise.reject(new DOMException("ServiceWorker registration is blocked on agent tabs", "SecurityError")),
        configurable: false,
        writable: false,
      });
    } catch {}
  }
})();`;
  await page.addInitScript({ content: scriptSource });
}

export function createWorkerBridgeToken(): string {
  return crypto.randomBytes(16).toString("hex");
}

export interface WorkerTargetGuardHandle {
  cleanup: () => Promise<void>;
}

/**
 * Attach CDP target auto-attach guards to an agent page or popup session so every dedicated
 * worker (including nested workers and workers spawned inside OOPIFs) is bound to HansOnHub's
 * live origin/SSRF policy for WebSocket and WebSocketStream connections. Dedicated worker HTTP
 * fetches are already enforced natively at the RenderFrameHost CDP `Fetch.enable` boundary.
 */
export async function attachWorkerTargetGuards(params: {
  session: CDPSession;
  ownerPage: Page;
  token: string;
  evaluateRequest: (
    requestUrl: string,
    resourceType: NetworkResourceType,
    parentUrl?: string,
  ) => { allowed: boolean; origin: string | null; reasonCode: string };
}): Promise<WorkerTargetGuardHandle> {
  const { session, ownerPage, token, evaluateRequest } = params;
  let nextCmdId = 1;
  let disposed = false;
  type ParentSend = (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  interface ChildSessionState {
    send: ParentSend;
    pending: Map<number, { resolve: (val: unknown) => void; reject: (err: Error) => void }>;
    wsResolverObjectId: string | null;
    pendingWsChecks: Array<{ id: number; url: string }>;
    children: Map<string, ChildSessionState>;
  }

  const rootChildren = new Map<string, ChildSessionState>();
  const rootSend: ParentSend = (method, cmdParams) =>
    session.send(method as Parameters<CDPSession["send"]>[0], cmdParams as never);

  const resolveWorkerWsCheck = (state: ChildSessionState, id: number, url: string): void => {
    if (disposed) return;
    if (!state.wsResolverObjectId) {
      state.pendingWsChecks.push({ id, url });
      return;
    }
    const check = evaluateRequest(url, "websocket", ownerPage.url());
    void state
      .send("Runtime.callFunctionOn", {
        objectId: state.wsResolverObjectId,
        functionDeclaration: "function(id, allowed, approvedUrl) { this(id, allowed, approvedUrl); }",
        arguments: [
          { value: id },
          { value: check.allowed },
          { value: check.allowed ? url : null },
        ],
      })
      .catch(() => {});
  };

  const createChildState = (parentSend: ParentSend, childSessionId: string): ChildSessionState => {
    const pending = new Map<number, { resolve: (val: unknown) => void; reject: (err: Error) => void }>();
    const send: ParentSend = (method, cmdParams) => {
      if (disposed) {
        return Promise.reject(new Error("Worker guard disposed"));
      }
      const id = nextCmdId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        parentSend("Target.sendMessageToTarget", {
          sessionId: childSessionId,
          message: JSON.stringify(cmdParams ? { id, method, params: cmdParams } : { id, method }),
        }).catch((err) => {
          pending.delete(id);
          reject(err instanceof Error ? err : new Error(String(err)));
        });
      });
    };
    return { send, pending, wsResolverObjectId: null, pendingWsChecks: [], children: new Map() };
  };

  const rejectAllPending = (state: ChildSessionState): void => {
    for (const entry of state.pending.values()) {
      entry.reject(new Error("Worker target detached"));
    }
    state.pending.clear();
    state.pendingWsChecks.length = 0;
    for (const nested of state.children.values()) {
      rejectAllPending(nested);
    }
    state.children.clear();
  };

  const terminateDisallowedWorker = async (
    state: ChildSessionState,
    parentSend: ParentSend,
    childSessionId: string,
  ): Promise<void> => {
    await state.send("Runtime.evaluate", { expression: "self.close()" }).catch(() => {});
    await state.send("Runtime.terminateExecution").catch(() => {});
    await parentSend("Target.detachFromTarget", { sessionId: childSessionId }).catch(() => {});
  };

  const guardAttachedTarget = async (
    parentSend: ParentSend,
    parentChildren: Map<string, ChildSessionState>,
    childSessionId: string,
    targetInfo: { targetId?: string; type?: string; url?: string } | undefined,
    waitingForDebugger: boolean | undefined,
  ): Promise<void> => {
    if (disposed) return;
    const state = createChildState(parentSend, childSessionId);
    parentChildren.set(childSessionId, state);

    const targetType = targetInfo?.type ?? "";
    if (targetType === OOPIF_TARGET_TYPE) {
      // Keep OOPIF sessions attached so dedicated workers created inside cross-origin iframes
      // on allowed companion origins are auto-attached and guarded identically.
      await state.send("Target.setAutoAttach", WORKER_AUTO_ATTACH_PARAMS).catch(() => {});
      if (waitingForDebugger) {
        await state.send("Runtime.runIfWaitingForDebugger").catch(() => {});
      }
      return;
    }

    if (targetType !== DEDICATED_WORKER_TARGET_TYPE) {
      if (waitingForDebugger) {
        await state.send("Runtime.runIfWaitingForDebugger").catch(() => {});
      }
      await parentSend("Target.detachFromTarget", { sessionId: childSessionId }).catch(() => {});
      parentChildren.delete(childSessionId);
      rejectAllPending(state);
      return;
    }

    const targetUrl = targetInfo?.url ?? "";
    if (targetUrl && /^https?:\/\//i.test(targetUrl)) {
      const scriptCheck = evaluateRequest(targetUrl, "script", ownerPage.url());
      if (!scriptCheck.allowed) {
        await terminateDisallowedWorker(state, parentSend, childSessionId);
        parentChildren.delete(childSessionId);
        rejectAllPending(state);
        return;
      }
    }

    try {
      await state.send("Runtime.enable");
      await state.send("Runtime.addBinding", { name: WORKER_WS_BINDING_NAME });
      const evalRes = (await state.send("Runtime.evaluate", {
        expression: buildWorkerCdpAttachSource(token),
        returnByValue: false,
      })) as { result?: { objectId?: string }; exceptionDetails?: unknown } | undefined;
      if (!evalRes?.result?.objectId || evalRes.exceptionDetails) {
        throw new Error("Worker WebSocket guard installation failed");
      }
      state.wsResolverObjectId = evalRes.result.objectId;
      while (state.pendingWsChecks.length > 0) {
        const item = state.pendingWsChecks.shift()!;
        resolveWorkerWsCheck(state, item.id, item.url);
      }
      await state.send("Target.setAutoAttach", WORKER_AUTO_ATTACH_PARAMS).catch(() => {});
      if (waitingForDebugger) {
        await state.send("Runtime.runIfWaitingForDebugger");
      }
    } catch {
      // Fail closed if WebSocket guard installation could not be armed.
      await terminateDisallowedWorker(state, parentSend, childSessionId);
      parentChildren.delete(childSessionId);
      rejectAllPending(state);
    }
  };

  const handleTargetMessage = (state: ChildSessionState, rawMessage: string): void => {
    if (disposed) return;
    let msg: {
      id?: number;
      result?: unknown;
      error?: { message?: string };
      method?: string;
      params?: Record<string, unknown>;
    };
    try {
      msg = JSON.parse(rawMessage) as typeof msg;
    } catch {
      return;
    }
    if (typeof msg.id === "number") {
      const entry = state.pending.get(msg.id);
      if (entry) {
        state.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || "CDP worker command failed"));
        } else {
          entry.resolve(msg.result);
        }
      }
      return;
    }
    if (msg.method === "Runtime.bindingCalled" && msg.params) {
      const { name, payload } = msg.params as { name?: string; payload?: string };
      if (name !== WORKER_WS_BINDING_NAME || typeof payload !== "string") {
        return;
      }
      let parsed: { id?: number; url?: string };
      try {
        parsed = JSON.parse(payload) as { id?: number; url?: string };
      } catch {
        return;
      }
      if (typeof parsed.id !== "number" || typeof parsed.url !== "string") {
        return;
      }
      resolveWorkerWsCheck(state, parsed.id, parsed.url);
      return;
    }
    if (msg.method === "Target.attachedToTarget" && msg.params) {
      const nested = msg.params as {
        sessionId?: string;
        targetInfo?: { targetId?: string; type?: string; url?: string };
        waitingForDebugger?: boolean;
      };
      if (nested.sessionId) {
        void guardAttachedTarget(
          state.send,
          state.children,
          nested.sessionId,
          nested.targetInfo,
          nested.waitingForDebugger,
        );
      }
      return;
    }
    if (msg.method === "Target.receivedMessageFromTarget" && msg.params) {
      const nested = msg.params as { sessionId?: string; message?: string };
      if (nested.sessionId && typeof nested.message === "string") {
        const child = state.children.get(nested.sessionId);
        if (child) {
          handleTargetMessage(child, nested.message);
        }
      }
      return;
    }
    if (msg.method === "Target.detachedFromTarget" && msg.params) {
      const nested = msg.params as { sessionId?: string };
      if (nested.sessionId) {
        const child = state.children.get(nested.sessionId);
        if (child) {
          state.children.delete(nested.sessionId);
          rejectAllPending(child);
        }
      }
    }
  };

  const onAttached = (event: unknown) => {
    const ev = event as {
      sessionId?: string;
      targetInfo?: { targetId?: string; type?: string; url?: string };
      waitingForDebugger?: boolean;
    };
    if (ev.sessionId) {
      void guardAttachedTarget(rootSend, rootChildren, ev.sessionId, ev.targetInfo, ev.waitingForDebugger);
    }
  };
  const onMessage = (event: unknown) => {
    const ev = event as { sessionId?: string; message?: string };
    if (ev.sessionId && typeof ev.message === "string") {
      const child = rootChildren.get(ev.sessionId);
      if (child) {
        handleTargetMessage(child, ev.message);
      }
    }
  };
  const onDetached = (event: unknown) => {
    const ev = event as { sessionId?: string };
    if (!ev.sessionId) return;
    const child = rootChildren.get(ev.sessionId);
    if (child) {
      rootChildren.delete(ev.sessionId);
      rejectAllPending(child);
    }
  };

  session.on("Target.attachedToTarget", onAttached);
  session.on("Target.receivedMessageFromTarget", onMessage);
  session.on("Target.detachedFromTarget", onDetached);

  // Fail closed if root auto-attach fails instead of leaving dedicated workers unguarded.
  try {
    await session.send("Target.setAutoAttach", WORKER_AUTO_ATTACH_PARAMS);
  } catch (err) {
    session.off("Target.attachedToTarget", onAttached);
    session.off("Target.receivedMessageFromTarget", onMessage);
    session.off("Target.detachedFromTarget", onDetached);
    throw err;
  }

  return {
    cleanup: async () => {
      if (disposed) return;
      disposed = true;
      session.off("Target.attachedToTarget", onAttached);
      session.off("Target.receivedMessageFromTarget", onMessage);
      session.off("Target.detachedFromTarget", onDetached);
      for (const child of rootChildren.values()) {
        rejectAllPending(child);
      }
      rootChildren.clear();
      await session
        .send("Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false })
        .catch(() => {});
    },
  };
}
