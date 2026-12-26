import { z } from "zod";

export const VERDICTS = [
  "approved",
  "changes_requested",
  "ambiguous",
  "no_decision",
] as const;

export const RISK_FLAGS = [
  "approval_predates_final_version",
  "ambiguous_language",
  "conflicting_messages",
  "approval_from_non_decision_maker",
] as const;

export const AnalyzeInputSchema = z.object({
  thread: z.string().trim().min(1, "thread is required").max(20000),
  versionA: z.string().trim().min(1, "versionA is required").max(10000),
  versionB: z.string().trim().min(1, "versionB is required").max(10000),
});

export type AnalyzeInput = z.infer<typeof AnalyzeInputSchema>;

export const ApprovalRecordSchema = z.object({
  verdict: z.enum(VERDICTS),
  approvedVersion: z.enum(["A", "B"]).nullable(),
  confidence: z.number().finite().min(0).max(1),
  evidenceQuote: z.string(),
  requestedChanges: z.array(z.string()),
  versionDiffSummary: z.string().min(1),
  riskFlags: z.array(z.enum(RISK_FLAGS)),
  suggestedReply: z.string().min(1),
});

export type ApprovalRecord = z.infer<typeof ApprovalRecordSchema>;
export type Verdict = ApprovalRecord["verdict"];
export type RiskFlag = ApprovalRecord["riskFlags"][number];

export type AuditLogEntry = {
  timestamp: string;
  inputHash: string;
  model: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  retryUsed: boolean;
  guardrailTriggered: string | null;
  verdict: Verdict;
  approvedVersion: ApprovalRecord["approvedVersion"];
  confidence: number;
};

export type PromptMessages = {
  systemPrompt: string;
  userPrompt: string;
};

export type LlmRawResult = {
  text: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

export type LlmGenerator = (messages: PromptMessages) => Promise<LlmRawResult>;

export function normalizeLf(value: string): string {
  return value.replace(/\r\n/g, "\n");
}
