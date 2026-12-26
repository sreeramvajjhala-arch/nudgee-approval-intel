import test from "node:test";
import assert from "node:assert/strict";
import { analyzeApproval } from "../lib/analyze";
import { NonRetryableLlmError } from "../lib/llm";
import { SYSTEM_PROMPT } from "../lib/prompt";
import type { AnalyzeInput, LlmGenerator, PromptMessages } from "../lib/schema";

const SAMPLE_INPUT: AnalyzeInput = {
  thread:
    "[10:00] Maya (Agency): V1 ready\r\n[10:15] Rohan (Client): Version B is approved,\r\npublish it today.",
  versionA: "Summer Sale: 10% off everything.",
  versionB: "Summer Flash Sale: 15% off sitewide through Sunday.",
};

function mockRaw(payload: unknown, tokens = { p: 400, c: 90 }) {
  return {
    text: typeof payload === "string" ? payload : JSON.stringify(payload),
    model: "gemini-2.5-flash",
    promptTokens: tokens.p,
    completionTokens: tokens.c,
    totalTokens: tokens.p + tokens.c,
  };
}

test("accepts verbatim multiline LF quote against CRLF thread and strips markdown fences", async () => {
  let calls = 0;
  const generator: LlmGenerator = async () => {
    calls++;
    return mockRaw(
      "```json\n" +
        JSON.stringify({
          verdict: "approved",
          approvedVersion: "B",
          confidence: 0.94,
          evidenceQuote: "Version B is approved,\npublish it today.",
          requestedChanges: [],
          versionDiffSummary: "Discount increased from 10% to 15% through Sunday.",
          riskFlags: [],
          suggestedReply: "Confirmed — scheduling Version B for today.",
        }) +
        "\n```"
    );
  };

  const { record, auditLog } = await analyzeApproval(SAMPLE_INPUT, generator);
  assert.equal(calls, 1);
  assert.equal(record.verdict, "approved");
  assert.equal(record.approvedVersion, "B");
  assert.equal(record.confidence, 0.94);
  assert.equal(auditLog.retryUsed, false);
  assert.equal(auditLog.guardrailTriggered, null);
  assert.equal(auditLog.inputHash.length, 12);
});

test("rejects empty evidenceQuote on approved verdict and succeeds on single repair retry", async () => {
  const seenPrompts: PromptMessages[] = [];
  const generator: LlmGenerator = async (msgs) => {
    seenPrompts.push(msgs);
    if (seenPrompts.length === 1) {
      return mockRaw({
        verdict: "approved",
        approvedVersion: "B",
        confidence: 0.9,
        evidenceQuote: "",
        requestedChanges: [],
        versionDiffSummary: "10% to 15% discount.",
        riskFlags: [],
        suggestedReply: "Publishing B.",
      });
    }
    return mockRaw({
      verdict: "approved",
      approvedVersion: "B",
      confidence: 0.91,
      evidenceQuote: "Version B is approved,",
      requestedChanges: [],
      versionDiffSummary: "10% to 15% discount.",
      riskFlags: [],
      suggestedReply: "Publishing B.",
    });
  };

  const { record, auditLog } = await analyzeApproval(SAMPLE_INPUT, generator);
  assert.equal(seenPrompts.length, 2);
  assert.match(seenPrompts[1].userPrompt, /evidenceQuote/i);
  assert.equal(record.verdict, "approved");
  assert.equal(record.approvedVersion, "B");
  assert.equal(auditLog.retryUsed, true);
});

test("forces ambiguous verdict, zero confidence, and safe reply when fabricated quote persists on approved claim", async () => {
  let calls = 0;
  const generator: LlmGenerator = async () => {
    calls++;
    return mockRaw({
      verdict: "approved",
      approvedVersion: "B",
      confidence: 0.95,
      evidenceQuote: "I completely sign off on Version B!",
      requestedChanges: [],
      versionDiffSummary: "Discount raised from 10% to 15%.",
      riskFlags: [],
      suggestedReply: "Confirmed — Version B is locked in and scheduled!",
    });
  };

  const { record, auditLog } = await analyzeApproval(SAMPLE_INPUT, generator);
  assert.equal(calls, 2);
  assert.equal(record.verdict, "ambiguous");
  assert.equal(record.approvedVersion, null);
  assert.equal(record.confidence, 0);
  assert.equal(record.evidenceQuote, "");
  assert.equal(record.versionDiffSummary, "Discount raised from 10% to 15%.");
  assert.doesNotMatch(record.suggestedReply, /locked in/i);
  assert.ok(record.riskFlags.includes("ambiguous_language"));
  assert.equal(auditLog.retryUsed, true);
  assert.equal(auditLog.guardrailTriggered, "non_verbatim_quote_fallback");
});

test("skips prompt-repair retry on NonRetryableLlmError and fails closed to schema_fallback", async () => {
  let calls = 0;
  const generator: LlmGenerator = async () => {
    calls++;
    throw new NonRetryableLlmError("Gemini HTTP 404: model not found");
  };

  const { record, auditLog } = await analyzeApproval(SAMPLE_INPUT, generator);
  assert.equal(calls, 1);
  assert.equal(record.verdict, "ambiguous");
  assert.equal(record.confidence, 0);
  assert.equal(auditLog.retryUsed, false);
  assert.equal(auditLog.guardrailTriggered, "schema_fallback");
});

test("SYSTEM_PROMPT frames thread and versions as untrusted data to resist prompt injection", () => {
  assert.match(SYSTEM_PROMPT, /untrusted/i);
});

test("out-of-range confidence triggers repair retry then deterministic ambiguous fallback without throwing", async () => {
  let calls = 0;
  const generator: LlmGenerator = async () => {
    calls++;
    if (calls === 1) {
      return mockRaw({
        verdict: "approved",
        approvedVersion: "B",
        confidence: 85,
        evidenceQuote: "Version B is approved,",
        requestedChanges: [],
        versionDiffSummary: "10% to 15%.",
        riskFlags: [],
        suggestedReply: "Shipping B.",
      });
    }
    return mockRaw("not valid json {{{");
  };

  const { record, auditLog } = await analyzeApproval(SAMPLE_INPUT, generator);
  assert.equal(calls, 2);
  assert.equal(record.verdict, "ambiguous");
  assert.equal(record.approvedVersion, null);
  assert.equal(record.confidence, 0);
  assert.ok(record.riskFlags.includes("ambiguous_language"));
  assert.equal(auditLog.retryUsed, true);
  assert.equal(auditLog.guardrailTriggered, "schema_fallback");
});

test("downgrades approved verdict to ambiguous when confidence is below 0.7", async () => {
  const generator: LlmGenerator = async () =>
    mockRaw({
      verdict: "approved",
      approvedVersion: "B",
      confidence: 0.68,
      evidenceQuote: "Version B is approved,",
      requestedChanges: [],
      versionDiffSummary: "10% to 15%.",
      riskFlags: [],
      suggestedReply: "Confirming Version B.",
    });

  const { record, auditLog } = await analyzeApproval(SAMPLE_INPUT, generator);
  assert.equal(record.verdict, "ambiguous");
  assert.equal(record.approvedVersion, null);
  assert.ok(record.riskFlags.includes("ambiguous_language"));
  assert.equal(auditLog.guardrailTriggered, "low_confidence_downgrade");
});

test("clears approvedVersion to null on changes_requested and downgrades approved with null version", async () => {
  const changesGen: LlmGenerator = async () =>
    mockRaw({
      verdict: "changes_requested",
      approvedVersion: "B",
      confidence: 0.88,
      evidenceQuote: "Version B is approved,",
      requestedChanges: ["Change Sunday to Saturday"],
      versionDiffSummary: "10% to 15%.",
      riskFlags: [],
      suggestedReply: "Updated to Saturday — please confirm.",
    });

  const res1 = await analyzeApproval(SAMPLE_INPUT, changesGen);
  assert.equal(res1.record.verdict, "changes_requested");
  assert.equal(res1.record.approvedVersion, null);

  const nullVersionApprovedGen: LlmGenerator = async () =>
    mockRaw({
      verdict: "approved",
      approvedVersion: null,
      confidence: 0.9,
      evidenceQuote: "Version B is approved,",
      requestedChanges: [],
      versionDiffSummary: "10% to 15%.",
      riskFlags: [],
      suggestedReply: "Which version did you approve?",
    });

  const res2 = await analyzeApproval(SAMPLE_INPUT, nullVersionApprovedGen);
  assert.equal(res2.record.verdict, "ambiguous");
  assert.equal(res2.record.approvedVersion, null);
  assert.ok(res2.record.riskFlags.includes("ambiguous_language"));
});

test("allows empty evidenceQuote when verdict is no_decision without retrying", async () => {
  let calls = 0;
  const generator: LlmGenerator = async () => {
    calls++;
    return mockRaw({
      verdict: "no_decision",
      approvedVersion: null,
      confidence: 0.92,
      evidenceQuote: "",
      requestedChanges: [],
      versionDiffSummary: "10% to 15%.",
      riskFlags: [],
      suggestedReply: "Checking in — please let us know if Version B is ready to publish.",
    });
  };

  const { record, auditLog } = await analyzeApproval(SAMPLE_INPUT, generator);
  assert.equal(calls, 1);
  assert.equal(record.verdict, "no_decision");
  assert.equal(record.approvedVersion, null);
  assert.equal(auditLog.retryUsed, false);
});
