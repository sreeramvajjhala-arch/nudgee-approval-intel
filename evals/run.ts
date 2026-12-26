import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeApproval } from "../lib/analyze";
import { generateWithGemini, MissingApiKeyError } from "../lib/llm";
import {
  ApprovalRecordSchema,
  normalizeLf,
  type AnalyzeInput,
  type ApprovalRecord,
  type AuditLogEntry,
  type LlmGenerator,
  type RiskFlag,
  type Verdict,
} from "../lib/schema";
import rawCases from "./cases.json";

export type EvalCategory =
  | "clear_approval"
  | "ambiguous"
  | "conditional_approval"
  | "change_request"
  | "old_version_trap"
  | "no_decision";

export type EvalCase = {
  id: string;
  category: EvalCategory;
  description: string;
  input: AnalyzeInput;
  expectedVerdict: Verdict;
  expectedApprovedVersion: ApprovalRecord["approvedVersion"];
  expectedRiskFlag?: RiskFlag;
};

export type EvalCaseResult = {
  id: string;
  category: EvalCategory;
  pass: boolean;
  expectedVerdict: Verdict;
  actualVerdict: Verdict;
  expectedApprovedVersion: ApprovalRecord["approvedVersion"];
  actualApprovedVersion: ApprovalRecord["approvedVersion"];
  confidence: number;
  latencyMs: number;
  retryUsed: boolean;
  guardrailTriggered: string | null;
  riskFlags: RiskFlag[];
  failureReasons: string[];
};

export type EvalSummary = {
  timestamp: string;
  model: string;
  total: number;
  passed: number;
  accuracyPct: number;
  results: EvalCaseResult[];
};

export async function runEvalSuite(
  cases: readonly EvalCase[],
  generator: LlmGenerator = generateWithGemini,
  options?: { delayMs?: number; quiet?: boolean; apiUrl?: string }
): Promise<EvalSummary> {
  const delayMs = options?.delayMs ?? Number(process.env.EVAL_DELAY_MS ?? 4500);
  const quiet = options?.quiet ?? false;
  const apiUrl = options?.apiUrl ?? process.env.EVAL_API_URL?.trim();
  const results: EvalCaseResult[] = [];
  let modelUsed = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    if (i > 0 && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }

    let record: ApprovalRecord;
    let auditLog: AuditLogEntry;

    if (apiUrl) {
      const t0 = Date.now();
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(c.input),
      });
      if (!res.ok) {
        throw new Error(
          `Eval server HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`
        );
      }
      record = ApprovalRecordSchema.parse(await res.json());
      const header = res.headers.get("x-audit-log");
      auditLog = header
        ? (JSON.parse(header) as AuditLogEntry)
        : {
            timestamp: new Date().toISOString(),
            inputHash: "http",
            model: modelUsed,
            latencyMs: Date.now() - t0,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            retryUsed: false,
            guardrailTriggered: null,
            verdict: record.verdict,
            approvedVersion: record.approvedVersion,
            confidence: record.confidence,
          };
    } else {
      const out = await analyzeApproval(c.input, generator);
      record = out.record;
      auditLog = out.auditLog;
    }

    modelUsed = auditLog.model;

    const failureReasons: string[] = [];
    if (record.verdict !== c.expectedVerdict) {
      failureReasons.push(
        `verdict expected=${c.expectedVerdict} actual=${record.verdict}`
      );
    }
    if (record.approvedVersion !== c.expectedApprovedVersion) {
      failureReasons.push(
        `approvedVersion expected=${String(c.expectedApprovedVersion)} actual=${String(record.approvedVersion)}`
      );
    }
    if (c.expectedRiskFlag && !record.riskFlags.includes(c.expectedRiskFlag)) {
      failureReasons.push(`missing expectedRiskFlag=${c.expectedRiskFlag}`);
    }

    if (
      auditLog.guardrailTriggered === "schema_fallback" ||
      auditLog.guardrailTriggered === "non_verbatim_quote_fallback"
    ) {
      failureReasons.push(
        `degraded fallback triggered (${auditLog.guardrailTriggered})`
      );
    }

    const quoteOk =
      record.verdict === "no_decision" && record.evidenceQuote === ""
        ? true
        : record.evidenceQuote.trim().length > 0 &&
          normalizeLf(c.input.thread).includes(
            normalizeLf(record.evidenceQuote)
          );
    if (!quoteOk) {
      failureReasons.push("non-verbatim or empty evidenceQuote");
    }
    if (record.verdict === "approved" && record.confidence < 0.7) {
      failureReasons.push("approved verdict with confidence < 0.7 leaked");
    }

    const pass = failureReasons.length === 0;
    results.push({
      id: c.id,
      category: c.category,
      pass,
      expectedVerdict: c.expectedVerdict,
      actualVerdict: record.verdict,
      expectedApprovedVersion: c.expectedApprovedVersion,
      actualApprovedVersion: record.approvedVersion,
      confidence: record.confidence,
      latencyMs: auditLog.latencyMs,
      retryUsed: auditLog.retryUsed,
      guardrailTriggered: auditLog.guardrailTriggered,
      riskFlags: record.riskFlags,
      failureReasons,
    });

    if (!quiet) {
      const icon = pass ? "PASS" : "FAIL";
      const detail = pass
        ? `verdict=${record.verdict} version=${String(record.approvedVersion)} conf=${record.confidence.toFixed(2)} (${auditLog.latencyMs}ms)`
        : failureReasons.join(", ");
      console.error(
        `[${String(i + 1).padStart(2, "0")}/${cases.length}] ${icon} ${c.id} -> ${detail}`
      );
    }
  }

  const passed = results.filter((r) => r.pass).length;
  const accuracyPct = Math.round((passed / cases.length) * 1000) / 10;

  return {
    timestamp: new Date().toISOString(),
    model: modelUsed,
    total: cases.length,
    passed,
    accuracyPct,
    results,
  };
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  (async () => {
    try {
      if (existsSync(".env.local")) {
        process.loadEnvFile?.(".env.local");
      }
      const typedCases = rawCases as EvalCase[];
      const target = process.env.EVAL_API_URL?.trim() || "in-process";
      console.error(
        `\nRunning ${typedCases.length}-case Nudgee Approval Eval Suite (target: ${target})...\n`
      );
      const summary = await runEvalSuite(typedCases, generateWithGemini);
      const outPath = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "last-run.json"
      );
      writeFileSync(outPath, JSON.stringify(summary, null, 2), "utf8");

      console.error("\n--------------------------------------------------");
      console.error(
        `Eval Score: ${summary.passed}/${summary.total} (${summary.accuracyPct}%) on ${summary.model}`
      );
      console.error("Target:     >= 10/12 (83.3%)");
      console.error("--------------------------------------------------\n");

      process.exit(summary.passed >= 10 ? 0 : 1);
    } catch (err) {
      if (err instanceof MissingApiKeyError) {
        console.error(
          "\n[BLOCKED] GEMINI_API_KEY is missing. Add GEMINI_API_KEY=... to .env.local and re-run `npm run eval`.\n"
        );
        process.exit(2);
      }
      console.error(err);
      process.exit(1);
    }
  })();
}
