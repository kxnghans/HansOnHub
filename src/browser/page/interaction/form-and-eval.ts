import { redactSensitiveValue } from "../../../core/redaction";
import { assertRequestNotAborted } from "../../../core/recovery";
import {
  HansonError,
  isHansonError,
  type InteractResult,
} from "../../../contracts";
import { buildSafeAgentActionLabel } from "../agent-visual-overlay";
import { resetPageToBlank } from "../auth-observation";
import {
  clampInt,
  detectSensitiveActionCategory,
  safeCanonicalOrigin,
  summarizeActionTarget,
  summarizeOpenPopups,
  type TargetHandle,
} from "../common";
import {
  classifyPlaywrightInteractionError,
  enforceInteractionPolicy,
  resolveInteractionTarget,
} from "../interaction-helpers";
import { applyPageRedactions, scanPageRedactions } from "../redaction";
import { applyCheckState } from "./dom-actions";
import { consumedApproval, recordInterruption } from "./outcome";
import { buildSecretTargetError, inspectInPageCopyOrActive } from "./secret-guards";
import {
  BLOCKED_EVALUATE_PATTERN,
  MAX_COPY_CHARS,
  MAX_EVALUATE_EXPRESSION_CHARS,
  MAX_EVALUATE_OUTPUT_CHARS,
  MAX_EVALUATE_TIMEOUT_MS,
  type PageActionContext,
} from "./types";
import { revealTargetForViewer } from "./visual-scroll";

/** Atomic multi-field `fill_form` primitive: validates every field & policy BEFORE mutating any field. */
export async function executeFillFormInteraction(ctx: PageActionContext): Promise<InteractResult> {
  const { params, targetPage, pageUrl, pageOrigin, timeoutMs, canRead, emitVisual } = ctx;
  const { tab, policy, store, action, dashboardBaseUrl, beforeDispatch } = params;
  const { clientId, profileId } = tab;

  const fields = action.fields;
  if (!fields || fields.length === 0) {
    throw new HansonError("VALIDATION_ERROR", 'Action "fill_form" requires a non-empty fields array');
  }
  if (fields.length > 30) {
    throw new HansonError("VALIDATION_ERROR", 'Action "fill_form" supports at most 30 fields per call');
  }

  type ResolvedFormField = {
    handle: TargetHandle;
    shouldDispose: boolean;
    targetUrl: string;
    targetOrigin: string;
    op: "fill" | "select" | "check" | "uncheck";
    value: string;
    label: string;
  };
  const resolvedFields: ResolvedFormField[] = [];
  try {
    for (const field of fields) {
      const sel = (field.ref ?? field.selector ?? "").trim();
      if (!sel) {
        throw new HansonError(
          "VALIDATION_ERROR",
          'Each entry in "fill_form" requires either "ref" or "selector"',
        );
      }
      const resolved = await resolveInteractionTarget(targetPage, sel, "fill", timeoutMs, canRead);
      const targetOrigin = safeCanonicalOrigin(resolved.targetUrl);
      if (!targetOrigin || !policy.evaluateNavigation(clientId, profileId, resolved.targetUrl).allowed) {
        if (!sel.startsWith("@e")) await resolved.handle.dispose().catch(() => {});
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Form field frame is not allowed by policy", {
          origin: targetOrigin,
          actionType: "fill_form",
        });
      }
      const secCheck = await inspectInPageCopyOrActive(
        targetPage,
        "check_active",
        MAX_COPY_CHARS,
        resolved.handle,
      );
      if (secCheck.blockedSecret) {
        if (!sel.startsWith("@e")) await resolved.handle.dispose().catch(() => {});
        throw buildSecretTargetError(secCheck.isPaymentFrame, targetOrigin, "fill_form");
      }
      resolvedFields.push({
        handle: resolved.handle,
        shouldDispose: !sel.startsWith("@e"),
        targetUrl: resolved.targetUrl,
        targetOrigin,
        op: field.type ?? "fill",
        value: field.value ?? "",
        label: `${sel} ${secCheck.label}`.trim(),
      });
    }

    const combinedLabels = resolvedFields.map((f) => f.label).join(" ");
    const sensitiveCategory = detectSensitiveActionCategory("fill_form", combinedLabels);
    // Verify effective write policy on EVERY field's frame/origin BEFORE mutating any field or consuming approvals.
    const distinctOrigins = new Map<string, string>();
    for (const item of resolvedFields) {
      if (!distinctOrigins.has(item.targetOrigin)) {
        distinctOrigins.set(item.targetOrigin, item.targetUrl);
      }
    }
    const primaryUrl = distinctOrigins.size === 1 ? resolvedFields[0]!.targetUrl : pageUrl;
    const primaryOrigin = distinctOrigins.size === 1 ? resolvedFields[0]!.targetOrigin : pageOrigin;
    for (const [fieldOrigin, fieldUrl] of distinctOrigins.entries()) {
      if (fieldOrigin === primaryOrigin) continue;
      const fieldDecision = policy.evaluateInteraction({
        clientId,
        profileId,
        currentUrl: fieldUrl,
        actionType: "fill_form",
        targetHash: policy.hashActionTarget("fill_form", action.selector),
        actionCategory: sensitiveCategory,
      });
      if (!fieldDecision.allowed) {
        throw new HansonError(
          fieldDecision.requiresApproval
            ? "FORBIDDEN"
            : fieldDecision.reasonCode.toUpperCase().includes("ORIGIN") || fieldDecision.reasonCode === "SSRF_BLOCKED"
              ? "ORIGIN_NOT_ALLOWED"
              : "FORBIDDEN",
          fieldDecision.requiresApproval
            ? "Multi-origin fill_form contains a frame that requires separate approval; fill fields on that origin individually."
            : "Form field frame is not allowed for write interaction by policy",
          {
            origin: fieldDecision.origin ?? fieldOrigin,
            actionType: "fill_form",
            reasonCode: fieldDecision.reasonCode,
          },
        );
      }
    }

    await beforeDispatch?.(targetPage);
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: primaryUrl,
      currentOrigin: primaryOrigin,
      action: { ...action, redact: true },
      dashboardBaseUrl,
      actionCategory: sensitiveCategory,
    });

    const isWatched = params.isWatched?.() === true;
    const firstHandle = resolvedFields[0]!.handle;
    await revealTargetForViewer(firstHandle, timeoutMs, isWatched);
    const firstBox =
      typeof firstHandle.boundingBox === "function"
        ? await firstHandle.boundingBox().catch(() => null)
        : null;
    await emitVisual({
      type: "fill_form",
      label: buildSafeAgentActionLabel({ type: "fill_form", fieldCount: resolvedFields.length }),
      ...(firstBox
        ? {
            x: Math.round(firstBox.x + firstBox.width / 2),
            y: Math.round(firstBox.y + firstBox.height / 2),
            box: firstBox,
          }
        : {}),
    });

    const startedAt = performance.now();
    const formTargetSummary = summarizeActionTarget(action);
    const dispatch = store?.recovery?.begin(profileId, clientId, primaryOrigin, {
      ask: consumedApproval(reasonCode),
      tabId: tab.tabId,
      action: "fill_form",
      targetSummary: formTargetSummary,
    });
    const complete = () => {
      if (dispatch) store?.recovery?.finish(profileId, dispatch);
    };
    let mutatedCount = 0;
    const smoothPerField = isWatched && resolvedFields.length <= 6;
    const runBatch = async () => {
      for (let i = 0; i < resolvedFields.length; i += 1) {
        const item = resolvedFields[i]!;
        assertRequestNotAborted("fill_form");
        if (isWatched && i > 0) {
          await revealTargetForViewer(item.handle, timeoutMs, smoothPerField);
          const itemBox =
            typeof item.handle.boundingBox === "function"
              ? await item.handle.boundingBox().catch(() => null)
              : null;
          if (itemBox) {
            await emitVisual({
              type: item.op,
              label: buildSafeAgentActionLabel({ type: "fill_form", fieldCount: resolvedFields.length }),
              x: Math.round(itemBox.x + itemBox.width / 2),
              y: Math.round(itemBox.y + itemBox.height / 2),
              skipArrivalWait: true,
            });
          }
        }
        switch (item.op) {
          case "fill":
            await item.handle.fill(item.value, { timeout: timeoutMs });
            break;
          case "select":
            await item.handle.selectOption(item.value, { timeout: timeoutMs });
            break;
          case "check":
            await applyCheckState(item.handle, true, timeoutMs);
            break;
          case "uncheck":
            await applyCheckState(item.handle, false, timeoutMs);
            break;
        }
        mutatedCount += 1;
      }
    };
    try {
      await (tab.humanActivity ? tab.humanActivity.runAsAgent(runBatch) : runBatch());
      complete();
    } catch (err) {
      if (
        mutatedCount > 0 ||
        targetPage.isClosed() ||
        /disconnected|target closed|browser has been closed|timeout/i.test(String(err))
      ) {
        const interruption = recordInterruption(
          store,
          tab,
          dispatch,
          primaryOrigin,
          "fill_form",
          reasonCode,
          targetPage.isClosed()
            ? "target_closed"
            : /aborted/i.test(String(err))
              ? "request_aborted"
              : /disconnected/i.test(String(err))
                ? "disconnected"
                : "post_dispatch_timeout",
          startedAt,
        );
        throw new HansonError(
          "UNKNOWN_OUTCOME",
          mutatedCount > 0
            ? `Form fill failed after mutating ${mutatedCount} of ${resolvedFields.length} fields. Inspect the live page before retrying.`
            : "Form fill was interrupted before confirmation. Inspect the live page before retrying.",
          {
            operationId: dispatch ?? null,
            origin: primaryOrigin,
            action: "fill_form",
            targetSummary: formTargetSummary,
            mutatedFields: mutatedCount,
            totalFields: resolvedFields.length,
            ...interruption,
          },
        );
      }
      complete();
      throw classifyPlaywrightInteractionError(err, primaryOrigin, "fill_form");
    }

    const finalUrl = targetPage.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
      await resetPageToBlank(targetPage);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Form fill navigated to a disallowed origin", {
        origin: finalOrigin,
      });
    }
    const openPopups = await summarizeOpenPopups(tab);
    return {
      executed: true,
      status: "executed",
      ...(action.approvalId ? { approvalId: action.approvalId } : {}),
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      filledFields: resolvedFields.length,
      message: `Filled ${resolvedFields.length} form ${resolvedFields.length === 1 ? "field" : "fields"}`,
      ...(openPopups.length > 0 ? { openPopups } : {}),
    };
  } finally {
    for (const item of resolvedFields) {
      if (item.shouldDispose) {
        await item.handle.dispose().catch(() => {});
      }
    }
  }
}

/**
 * Governed, bounded, secret-redacted JS `evaluate` primitive (respects Read & Write policy,
 * strips secret/password fields, uses CDP Runtime.evaluate with real timeout when available).
 */
export async function executeEvaluateInteraction(ctx: PageActionContext): Promise<InteractResult> {
  const { params, targetPage, pageUrl, pageOrigin, emitVisual } = ctx;
  const { tab, policy, store, action, dashboardBaseUrl, beforeDispatch } = params;
  const { clientId, profileId } = tab;

  const rawExpression = (action.expression ?? action.value ?? "").trim();
  if (!rawExpression) {
    throw new HansonError("VALIDATION_ERROR", 'Action "evaluate" requires a non-empty expression');
  }
  if (rawExpression.length > MAX_EVALUATE_EXPRESSION_CHARS) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Evaluation expression exceeds maximum length (${MAX_EVALUATE_EXPRESSION_CHARS} chars)`,
    );
  }
  if (BLOCKED_EVALUATE_PATTERN.test(rawExpression)) {
    throw new HansonError(
      "FORBIDDEN",
      "Direct access to cookies, web storage, credentials, clipboard, or marked secret fields is blocked in evaluate.",
      { origin: pageOrigin, actionType: "evaluate", reasonCode: "EVALUATE_SENSITIVE_ACCESS_BLOCKED" },
    );
  }

  // Fail closed if the page or any same-origin frame currently holds non-empty password,
  // secret-tagged, or payment-card inputs so an evaluated script can never read and encode/clear them.
  const hasLivePopulatedSecretField = async (): Promise<boolean> => {
    const checkFrames =
      typeof targetPage.frames === "function" ? targetPage.frames() : [targetPage.mainFrame()];
    for (const frame of checkFrames) {
      if (frame.isDetached?.()) continue;
      const fOrigin = safeCanonicalOrigin(typeof frame.url === "function" ? frame.url() : "");
      if (fOrigin !== pageOrigin) continue;
      const populated = await frame
        .evaluate(() => {
          const secretEls = document.querySelectorAll(
            'input[type="password"], [data-hansonhub-secret-field="1"], [autocomplete*="cc-number" i], [autocomplete*="cc-csc" i], [autocomplete*="cc-exp" i], [autocomplete*="current-password" i], [autocomplete*="new-password" i]',
          );
          for (const el of Array.from(secretEls)) {
            if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
              if ((el.value ?? "").length > 0) return true;
            } else if (el instanceof HTMLElement && el.isContentEditable) {
              if ((el.textContent ?? "").trim().length > 0) return true;
            }
          }
          return false;
        })
        .catch(() => true);
      if (populated) return true;
    }
    return false;
  };
  if (await hasLivePopulatedSecretField()) {
    throw new HansonError(
      "FORBIDDEN",
      "Page evaluation is blocked while a secret, password, or card field contains data.",
      { origin: pageOrigin, actionType: "evaluate", reasonCode: "SECRET_FIELD_TARGET_BLOCKED" },
    );
  }

  await beforeDispatch?.(targetPage);
  const { reasonCode } = enforceInteractionPolicy({
    policy,
    store,
    clientId,
    profileId,
    currentUrl: pageUrl,
    currentOrigin: pageOrigin,
    action,
    dashboardBaseUrl,
  });

  await emitVisual({
    type: "evaluate",
    label: buildSafeAgentActionLabel({ type: "evaluate" }),
  });

  const evalTimeoutMs = clampInt(action.timeoutMs, 100, MAX_EVALUATE_TIMEOUT_MS, 3_000);
  const runEval = async (): Promise<{ serialized: string; secrets: string[] }> => {
    const wrappedSource = `(async () => {
        const __collectSecrets = () => {
          const vals = [];
          for (const el of Array.from(document.querySelectorAll('input[type="password"], [data-hansonhub-secret-field="1"], [autocomplete*="cc-" i]'))) {
            if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value && el.value.length >= 3) {
              vals.push(el.value);
            } else if (el instanceof HTMLElement && el.isContentEditable) {
              const t = (el.textContent || "").trim();
              if (t.length >= 3) vals.push(t);
            }
          }
          return vals;
        };
        const __preSecrets = __collectSecrets();
        const __serialize = (val) => {
          if (val === undefined) return "undefined";
          if (typeof val === "string") return val;
          try {
            const seen = new WeakSet();
            return JSON.stringify(val, (_k, v) => {
              if (typeof v === "bigint") return v.toString();
              if (typeof v === "object" && v !== null) {
                if (seen.has(v)) return "[Circular]";
                seen.add(v);
              }
              return v;
            });
          } catch {
            return String(val);
          }
        };
        const __raw = await (async () => {
          const __candidate = (${rawExpression});
          return typeof __candidate === "function" ? await __candidate() : __candidate;
        })();
        return { serialized: __serialize(__raw), secrets: Array.from(new Set([...__preSecrets, ...__collectSecrets()])) };
      })()`;

    const ctxObj = typeof targetPage.context === "function" ? targetPage.context() : null;
    if (ctxObj && typeof ctxObj.newCDPSession === "function") {
      const cdp = await ctxObj.newCDPSession(targetPage);
      try {
        const res = (await cdp.send("Runtime.evaluate", {
          expression: wrappedSource,
          returnByValue: true,
          awaitPromise: true,
          timeout: evalTimeoutMs,
        })) as {
          result?: { value?: { serialized?: string; secrets?: string[] } };
          exceptionDetails?: { text?: string; exception?: { description?: string } };
        };
        if (res.exceptionDetails) {
          const detail =
            res.exceptionDetails.exception?.description ||
            res.exceptionDetails.text ||
            "JavaScript evaluation threw an exception";
          throw new HansonError(
            "VALIDATION_ERROR",
            `Page evaluation failed: ${redactSensitiveValue(detail.slice(0, 200))}`,
            { origin: pageOrigin, actionType: "evaluate", reasonCode: "EVALUATE_EXCEPTION" },
          );
        }
        const value = res.result?.value;
        return {
          serialized: typeof value?.serialized === "string" ? value.serialized : "undefined",
          secrets: Array.isArray(value?.secrets)
            ? value.secrets.filter((s): s is string => typeof s === "string")
            : [],
        };
      } finally {
        await cdp.detach().catch(() => {});
      }
    }

    // Mock-safe fallback when page.context().newCDPSession is unavailable (e.g. unit test mocks).
    const evaluated = await targetPage.evaluate(
      async (expr: string) => {
        const secrets: string[] = [];
        for (const el of Array.from(
          document.querySelectorAll('input[type="password"], [data-hansonhub-secret-field="1"]'),
        )) {
          if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value.length >= 3) {
            secrets.push(el.value);
          }
        }
        const fn = new Function(`return (${expr});`) as () => unknown;
        const candidate = fn();
        const out = typeof candidate === "function" ? await (candidate as () => unknown)() : await candidate;
        const serialized =
          out === undefined
            ? "undefined"
            : typeof out === "string"
              ? out
              : JSON.stringify(out);
        return { serialized: serialized ?? "undefined", secrets };
      },
      rawExpression,
    );
    return evaluated;
  };

  const startedAt = performance.now();
  const evalTargetSummary = summarizeActionTarget(action);
  const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
    ask: consumedApproval(reasonCode),
    tabId: tab.tabId,
    action: "evaluate",
    targetSummary: evalTargetSummary,
  });
  const complete = () => {
    if (dispatch) store?.recovery?.finish(profileId, dispatch);
  };

  let evalOutput: { serialized: string; secrets: string[] };
  try {
    assertRequestNotAborted("evaluate");
    evalOutput = await (tab.humanActivity ? tab.humanActivity.runAsAgent(runEval) : runEval());
    complete();
  } catch (err) {
    if (isHansonError(err) && err.code === "VALIDATION_ERROR") {
      complete();
      throw err;
    }
    if (
      targetPage.isClosed() ||
      /disconnected|target closed|browser has been closed|timeout|execution context|aborted/i.test(String(err)) ||
      (isHansonError(err) && (err.code === "REQUEST_ABORTED" || err.code === "UNKNOWN_OUTCOME"))
    ) {
      const interruption = recordInterruption(
        store,
        tab,
        dispatch,
        pageOrigin,
        "evaluate",
        reasonCode,
        targetPage.isClosed()
          ? "target_closed"
          : /aborted/i.test(String(err))
            ? "request_aborted"
            : /disconnected/i.test(String(err))
              ? "disconnected"
              : "post_dispatch_timeout",
        startedAt,
      );
      throw new HansonError(
        "UNKNOWN_OUTCOME",
        "Page evaluation was interrupted before completion. Inspect the live page before retrying.",
        {
          operationId: dispatch ?? null,
          origin: pageOrigin,
          action: "evaluate",
          targetSummary: evalTargetSummary,
          ...interruption,
        },
      );
    }
    complete();
    throw classifyPlaywrightInteractionError(err, pageOrigin, "evaluate");
  }

  const finalUrl = targetPage.url();
  const finalOrigin = safeCanonicalOrigin(finalUrl);
  if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
    await resetPageToBlank(targetPage);
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during evaluate", {
      origin: finalOrigin,
    });
  }

  const pageScan = await scanPageRedactions(targetPage).catch(() => null);
  if (!pageScan) {
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "Could not verify secret redaction for evaluate output",
      { origin: finalOrigin, actionType: "evaluate", reasonCode: "REDACTION_SCAN_FAILED" },
    );
  }
  let cleanResult = evalOutput.serialized;
  for (const secret of evalOutput.secrets) {
    if (secret && cleanResult.includes(secret)) {
      cleanResult = cleanResult.split(secret).join("[REDACTED]");
    }
  }
  cleanResult = applyPageRedactions(cleanResult, pageScan);
  cleanResult = redactSensitiveValue(cleanResult);
  const evaluateTruncated = cleanResult.length > MAX_EVALUATE_OUTPUT_CHARS;
  if (evaluateTruncated) {
    cleanResult = cleanResult.slice(0, MAX_EVALUATE_OUTPUT_CHARS);
  }

  return {
    executed: true,
    status: "executed",
    ...(action.approvalId ? { approvalId: action.approvalId } : {}),
    url: finalUrl,
    origin: finalOrigin,
    reasonCode,
    message: evaluateTruncated
      ? `Evaluation completed (output truncated to ${MAX_EVALUATE_OUTPUT_CHARS} chars)`
      : "Evaluation completed",
    evaluateResult: cleanResult,
    evaluateTruncated,
  };
}
