import { createHash } from "node:crypto";
import { buildPromptMessages } from "./prompt";
import {
  ApprovalRecordSchema,
  normalizeLf,
  type AnalyzeInput,
  type ApprovalRecord,
  type AuditLogEntry,
  type LlmGenerator,
  type RiskFlag,
} from "./schema";

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function isVerbatimQuote(
  thread: string,
  quote: string,
  verdict: ApprovalRecord["verdict"]
): boolean {
  if (verdict === "no_decision" && quote === "") {
    return true;
  }
  if (quote.trim().length === 0) {
    return false;
  }
  return normalizeLf(thread).includes(normalizeLf(quote));
}

function addRiskFlag(flags: RiskFlag[], flag: RiskFlag): RiskFlag[] {
  return flags.includes(flag) ? flags : [...flags, flag];
}

function buildDeterministicFallback(): ApprovalRecord {
  return {
    verdict: "ambiguous",
    approvedVersion: null,
    confidence: 0,
    evidenceQuote: "",
    requestedChanges: [],
    versionDiffSummary:
      "Could not verify version diff due to malformed model output.",
    riskFlags: ["ambiguous_language"],
    suggestedReply:
      "Before we publish, could you please reply to confirm whether Version A or Version B is approved as-is, or list any changes needed?",
  };
}

function enforcePostParseInvariants(record: ApprovalRecord): {
  record: ApprovalRecord;
  triggered: string | null;
} {
  let next: ApprovalRecord = {
    ...record,
    riskFlags: Array.from(new Set(record.riskFlags)),
  };
  let triggered: string | null = null;

  if (next.verdict === "approved" && next.confidence < 0.7) {
    next = {
      ...next,
      verdict: "ambiguous",
      approvedVersion: null,
      riskFlags: addRiskFlag(next.riskFlags, "ambiguous_language"),
    };
    triggered = "low_confidence_downgrade";
  }

  if (next.verdict === "approved" && next.approvedVersion === null) {
    next = {
      ...next,
      verdict: "ambiguous",
      riskFlags: addRiskFlag(next.riskFlags, "ambiguous_language"),
    };
    triggered = triggered ?? "missing_approved_version_downgrade";
  }

  if (next.verdict !== "approved" && next.approvedVersion !== null) {
    next = {
      ...next,
      approvedVersion: null,
    };
    triggered = triggered ?? "cleared_non_approved_version";
  }

  return { record: next, triggered };
}

type AttemptOutcome =
  | { ok: true; record: ApprovalRecord }
  | {
      ok: false;
      reason: string;
      parsedRecord?: ApprovalRecord;
      nonRetryable?: boolean;
    };

function evaluateRawText(rawText: string, thread: string): AttemptOutcome {
  let jsonValue: unknown;
  try {
    jsonValue = JSON.parse(stripJsonFences(rawText));
  } catch (err) {
    return {
      ok: false,
      reason: `Invalid JSON syntax (${err instanceof Error ? err.message : "parse error"})`,
    };
  }

  const parsed = ApprovalRecordSchema.safeParse(jsonValue);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
      .join("; ");
    return { ok: false, reason: `Schema validation failed (${issues})` };
  }

  if (!isVerbatimQuote(thread, parsed.data.evidenceQuote, parsed.data.verdict)) {
    return {
      ok: false,
      reason:
        "evidenceQuote must be a non-empty exact verbatim substring present in thread",
      parsedRecord: parsed.data,
    };
  }

  return { ok: true, record: parsed.data };
}

export async function analyzeApproval(
  input: AnalyzeInput,
  generator: LlmGenerator
): Promise<{ record: ApprovalRecord; auditLog: AuditLogEntry }> {
  const startedAt = Date.now();
  const inputHash = createHash("sha256")
    .update(`${input.thread}\0${input.versionA}\0${input.versionB}`)
    .digest("hex")
    .slice(0, 12);

  let model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let retryUsed = false;
  let guardrailTriggered: string | null = null;

  const runCall = async (repairReason?: string): Promise<AttemptOutcome> => {
    try {
      const raw = await generator(buildPromptMessages(input, repairReason));
      model = raw.model || model;
      promptTokens += raw.promptTokens;
      completionTokens += raw.completionTokens;
      totalTokens += raw.totalTokens;
      return evaluateRawText(raw.text, input.thread);
    } catch (err) {
      if (err instanceof Error && err.name === "MissingApiKeyError") {
        throw err;
      }
      const nonRetryable =
        err instanceof Error && err.name === "NonRetryableLlmError";
      return {
        ok: false,
        reason: `LLM call error (${err instanceof Error ? err.message : "unknown"})`,
        nonRetryable,
      };
    }
  };

  let attempt = await runCall();
  if (!attempt.ok && !attempt.nonRetryable) {
    retryUsed = true;
    attempt = await runCall(attempt.reason);
  }

  let finalRecord: ApprovalRecord;
  if (attempt.ok) {
    const checked = enforcePostParseInvariants(attempt.record);
    finalRecord = checked.record;
    guardrailTriggered = checked.triggered;
  } else if (attempt.parsedRecord) {
    const fallback = buildDeterministicFallback();
    finalRecord = {
      ...attempt.parsedRecord,
      verdict: "ambiguous",
      approvedVersion: null,
      confidence: 0,
      evidenceQuote: "",
      suggestedReply:
        attempt.parsedRecord.verdict === "approved"
          ? fallback.suggestedReply
          : attempt.parsedRecord.suggestedReply,
      riskFlags: addRiskFlag(
        Array.from(new Set(attempt.parsedRecord.riskFlags)),
        "ambiguous_language"
      ),
    };
    guardrailTriggered = "non_verbatim_quote_fallback";
  } else {
    finalRecord = buildDeterministicFallback();
    guardrailTriggered = "schema_fallback";
  }

  const auditLog: AuditLogEntry = {
    timestamp: new Date().toISOString(),
    inputHash,
    model,
    latencyMs: Date.now() - startedAt,
    promptTokens,
    completionTokens,
    totalTokens,
    retryUsed,
    guardrailTriggered,
    verdict: finalRecord.verdict,
    approvedVersion: finalRecord.approvedVersion,
    confidence: finalRecord.confidence,
  };

  console.log(JSON.stringify(auditLog));
  return { record: finalRecord, auditLog };
}
