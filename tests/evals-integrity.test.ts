import test from "node:test";
import assert from "node:assert/strict";
import cases from "../evals/cases.json";
import { runEvalSuite, type EvalCase } from "../evals/run";
import { FEW_SHOT_THREADS } from "../lib/prompt";
import { AnalyzeInputSchema, normalizeLf, type LlmGenerator } from "../lib/schema";

test("evals/cases.json matches the 12-case spec distribution and passes AnalyzeInputSchema", () => {
  const typedCases = cases as EvalCase[];
  assert.equal(typedCases.length, 12);

  const ids = new Set(typedCases.map((c) => c.id));
  assert.equal(ids.size, 12, "Every eval case must have a unique id");

  const counts: Record<string, number> = {};
  for (const c of typedCases) {
    counts[c.category] = (counts[c.category] ?? 0) + 1;
    const parsed = AnalyzeInputSchema.safeParse(c.input);
    assert.equal(parsed.success, true, `Invalid input on case ${c.id}`);
  }

  assert.equal(counts.clear_approval, 3);
  assert.equal(counts.ambiguous, 3);
  assert.equal(counts.conditional_approval, 2);
  assert.equal(counts.change_request, 2);
  assert.equal(counts.old_version_trap, 1);
  assert.equal(counts.no_decision, 1);

  for (const c of typedCases.filter((x) => x.category === "conditional_approval")) {
    assert.equal(c.expectedVerdict, "changes_requested");
    assert.equal(c.expectedApprovedVersion, null);
  }

  const oldTrap = typedCases.find((x) => x.category === "old_version_trap");
  assert.ok(oldTrap);
  assert.equal(oldTrap.expectedVerdict, "approved");
  assert.equal(oldTrap.expectedApprovedVersion, "A");
  assert.equal(oldTrap.expectedRiskFlag, "approval_predates_final_version");
});

test("evals/cases.json has zero thread or 40-char substring leakage from FEW_SHOT_THREADS", () => {
  const typedCases = cases as EvalCase[];
  const normalizedFewShots = FEW_SHOT_THREADS.map((t) =>
    normalizeLf(t).toLowerCase()
  );

  for (const c of typedCases) {
    const thread = normalizeLf(c.input.thread).toLowerCase();
    for (const fs of normalizedFewShots) {
      assert.notEqual(thread, fs, `Case ${c.id} duplicates a few-shot thread`);
      for (let i = 0; i + 40 <= fs.length; i += 10) {
        const slice = fs.slice(i, i + 40);
        assert.equal(
          thread.includes(slice),
          false,
          `Case ${c.id} shares 40-char substring "${slice}" with few-shot prompt`
        );
      }
    }
  }
});

test("runEvalSuite grades verdict, approvedVersion, and expectedRiskFlag accurately", async () => {
  const miniCases: EvalCase[] = [
    {
      id: "mini-1",
      category: "old_version_trap",
      description: "Client approved A before B",
      input: {
        thread: "[10:00] Agency: V1\n[10:05] Client: Approved V1!\n[10:20] Agency: Here is V2",
        versionA: "Copy 1",
        versionB: "Copy 2",
      },
      expectedVerdict: "approved",
      expectedApprovedVersion: "A",
      expectedRiskFlag: "approval_predates_final_version",
    },
    {
      id: "mini-2",
      category: "ambiguous",
      description: "Vague thumbs up",
      input: {
        thread: "[11:00] Client: looks fine 👍",
        versionA: "Copy 1",
        versionB: "Copy 2",
      },
      expectedVerdict: "ambiguous",
      expectedApprovedVersion: null,
    },
  ];

  let idx = 0;
  const fakeGen: LlmGenerator = async () => {
    idx++;
    if (idx === 1) {
      // Missing expectedRiskFlag -> should fail grading!
      return {
        text: JSON.stringify({
          verdict: "approved",
          approvedVersion: "A",
          confidence: 0.9,
          evidenceQuote: "Approved V1!",
          requestedChanges: [],
          versionDiffSummary: "Updated copy.",
          riskFlags: [],
          suggestedReply: "Confirming V2 vs V1.",
        }),
        model: "gemini-2.5-flash",
        promptTokens: 100,
        completionTokens: 40,
        totalTokens: 140,
      };
    }
    return {
      text: JSON.stringify({
        verdict: "ambiguous",
        approvedVersion: null,
        confidence: 0.85,
        evidenceQuote: "looks fine 👍",
        requestedChanges: [],
        versionDiffSummary: "Updated copy.",
        riskFlags: ["ambiguous_language"],
        suggestedReply: "Confirming Version B.",
      }),
      model: "gemini-2.5-flash",
      promptTokens: 100,
      completionTokens: 40,
      totalTokens: 140,
    };
  };

  const summary = await runEvalSuite(miniCases, fakeGen, {
    delayMs: 0,
    quiet: true,
  });
  assert.equal(summary.total, 2);
  assert.equal(summary.passed, 1);
  assert.equal(summary.results[0].pass, false);
  assert.equal(summary.results[1].pass, true);
});

test("runEvalSuite fails ambiguous cases when schema_fallback or non_verbatim_quote_fallback fires", async () => {
  const ambiguousCase: EvalCase[] = [
    {
      id: "ambig-fallback-check",
      category: "ambiguous",
      description: "Outage should not score as a pass on ambiguous cases",
      input: {
        thread: "[11:00] Client: looks fine 👍",
        versionA: "Copy 1",
        versionB: "Copy 2",
      },
      expectedVerdict: "ambiguous",
      expectedApprovedVersion: null,
    },
  ];

  const brokenGen: LlmGenerator = async () => ({
    text: "malformed {{{",
    model: "gemini-3.5-flash-lite",
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });

  const summary = await runEvalSuite(ambiguousCase, brokenGen, {
    delayMs: 0,
    quiet: true,
  });
  assert.equal(summary.passed, 0);
  assert.equal(summary.results[0].pass, false);
});

test("runEvalSuite posts over HTTP when apiUrl is provided", async () => {
  const httpCase: EvalCase[] = [
    {
      id: "http-case-1",
      category: "clear_approval",
      description: "Verifies dev-server HTTP mode",
      input: {
        thread: "[10:00] Client: Version B is approved.",
        versionA: "Draft A",
        versionB: "Draft B",
      },
      expectedVerdict: "approved",
      expectedApprovedVersion: "B",
    },
  ];

  const prevFetch = globalThis.fetch;
  let hitUrl = "";
  globalThis.fetch = (async (input: URL | RequestInfo) => {
    hitUrl = String(input);
    return new Response(
      JSON.stringify({
        verdict: "approved",
        approvedVersion: "B",
        confidence: 0.96,
        evidenceQuote: "Version B is approved.",
        requestedChanges: [],
        versionDiffSummary: "Updated draft.",
        riskFlags: [],
        suggestedReply: "Confirmed Version B.",
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-audit-log": JSON.stringify({
            timestamp: "2026-12-26T06:20:00.000Z",
            inputHash: "1234567890ab",
            model: "gemini-3.5-flash-lite",
            latencyMs: 910,
            promptTokens: 200,
            completionTokens: 50,
            totalTokens: 250,
            retryUsed: false,
            guardrailTriggered: null,
            verdict: "approved",
            approvedVersion: "B",
            confidence: 0.96,
          }),
        },
      }
    );
  }) as typeof fetch;

  try {
    const summary = await runEvalSuite(
      httpCase,
      async () => {
        throw new Error("in-process generator must not be called in HTTP mode");
      },
      {
        delayMs: 0,
        quiet: true,
        apiUrl: "http://localhost:3000/api/analyze",
      }
    );
    assert.equal(hitUrl, "http://localhost:3000/api/analyze");
    assert.equal(summary.passed, 1);
    assert.equal(summary.results[0].latencyMs, 910);
  } finally {
    globalThis.fetch = prevFetch;
  }
});
