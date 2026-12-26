# Approval Intelligence for Agencies

> Built for **The Nudgee** engineering application — an end-to-end LLM wedge feature demonstrating schema-first structured extraction, ambiguity detection, code-enforced guardrails, fail-closed fallbacks, structured request telemetry, and a 12-case automated eval suite.

- **Live Demo:** https://nudgee-approval-intel.vercel.app
- **Engineering PR (Architecture, Guardrails & Eval Log):** https://github.com/sreeramvajjhala-arch/nudgee-approval-intel/pull/1
- **2-Minute Walkthrough Video:** _[Paste unlisted Loom/YouTube link here]_

---

## 1. The Problem

Marketing agencies collect client sign-offs over WhatsApp:
- `"looks fine 👍"` after two drafts were sent
- `"Version B is approved, just swap Saturday to Sunday"` (conditional approval ≠ approval)
- `"Version A is approved"` sent at `11:12` right before the agency drops `Version B` at `11:40`

Weeks later, disputes happen: *"I never approved that."*
A naive LLM wrapper that eagerly records `"looks fine 👍"` as `approved` is **worse than no system at all**. This tool takes a WhatsApp thread + `Version A` + `Version B` and extracts a strict, evidence-backed approval record that fails closed to `ambiguous` whenever evidence, version specificity, or model output cannot be verified.

---

## 2. Quickstart (60 Seconds)

```bash
cp .env.example .env.local
# Add GEMINI_API_KEY=... to .env.local

npm install
npm test          # 18 deterministic unit + dataset-integrity tests (<1s)
npm run eval      # Live 12-case Gemini eval suite (target >= 10/12)
npm run dev       # Open http://localhost:3000
```

---

## 3. Architecture & Code-Enforced Guardrails

- **Stack:** Next.js 15 (App Router) + React 19 + TypeScript + Tailwind CSS + Zod.
- **Zero LLM SDK Bloat (`lib/llm.ts`):** ~35-line native `fetch` adapter hitting Gemini REST (`gemini-3.5-flash-lite`, `temperature: 0`, `responseMimeType: "application/json"`, plus single HTTP `429` backoff). Swapping to OpenAI or Anthropic is a ~5-line edit in one file.
- **Single Endpoint (`POST /api/analyze`):** Returns the exact Zod-validated `ApprovalRecord` JSON body and emits single-line JSON telemetry to `stdout` and the `X-Audit-Log` response header.

### Hard Rules Enforced in Code (`lib/analyze.ts` — never trusted to prompt alone)

1. **Non-Empty Verbatim `evidenceQuote` Check:** `evidenceQuote` must be a non-empty character-for-character substring of `thread` (CRLF/LF normalized; empty string `""` permitted only on `no_decision`, preventing the `thread.includes("") === true` loophole).
2. **Single Repair Retry:** Invalid JSON syntax, Zod schema violations (e.g., `confidence: 85` instead of `0.85`), or non-verbatim quotes trigger **at most 1** repair retry with the exact validation error fed back.
3. **Fail-Closed Deterministic Fallback:**
   - If retry passes Zod but still fabricates/paraphrases `evidenceQuote`, code preserves `versionDiffSummary` / `requestedChanges` / `suggestedReply` and forces `verdict = "ambiguous"`, `approvedVersion = null`, `evidenceQuote = ""`, and `guardrailTriggered = "non_verbatim_quote_fallback"`.
   - If retry fails JSON/Zod or the provider returns an HTTP error, code returns a deterministic `ambiguous` fallback record (`confidence = 0`, `guardrailTriggered = "schema_fallback"`) instead of crashing or emitting a false approval.
4. **Confidence Floor (`< 0.7`):** Any `verdict === "approved"` with `confidence < 0.7` is automatically downgraded to `ambiguous` (`guardrailTriggered = "low_confidence_downgrade"`).
5. **`approvedVersion` Invariants:** `verdict !== "approved"` always clears `approvedVersion = null`; `verdict === "approved"` with `approvedVersion === null` downgrades to `ambiguous`.
6. **Zero Prompt/Eval Leakage:** `tests/evals-integrity.test.ts` asserts zero thread or 40-character substring overlap between `FEW_SHOT_THREADS` in `lib/prompt.ts` and `evals/cases.json`.

---

## 4. Automated Eval Results (`12/12 — 100%`)

Command: `npm run eval` (`gemini-3.5-flash-lite`, `temperature: 0`, sequential free-tier pacing).

| # | Case ID | Category | Expected (`verdict` / `ver`) | Actual (`verdict` / `ver`) | Conf | Latency | Result |
|---|---------|----------|------------------------------|----------------------------|------|---------|--------|
| 01 | `case-01-clear-approval-b-skincare` | Clear Approval | `approved` / `B` | `approved` / `B` | 0.98 | 4,348 ms | PASS |
| 02 | `case-02-clear-approval-b-fintech` | Clear Approval | `approved` / `B` | `approved` / `B` | 0.98 | 4,676 ms | PASS |
| 03 | `case-03-clear-approval-a-hotel` | Clear Approval (prefers A) | `approved` / `A` | `approved` / `A` | 0.98 | 4,221 ms | PASS |
| 04 | `case-04-ambiguous-looks-good-thumbs-up` | Ambiguous (`"looks good 👍"`) | `ambiguous` / `null` | `ambiguous` / `null` | 0.88 | 4,589 ms | PASS |
| 05 | `case-05-ambiguous-bare-ok` | Ambiguous (`"ok"`) | `ambiguous` / `null` | `ambiguous` / `null` | 0.88 | 1,255 ms | PASS |
| 06 | `case-06-ambiguous-emoji-only` | Ambiguous (`"🔥🔥🙌"`) | `ambiguous` / `null` | `ambiguous` / `null` | 0.88 | 4,364 ms | PASS |
| 07 | `case-07-conditional-time-swap` | Conditional Approval | `changes_requested` / `null` | `changes_requested` / `null` | 0.95 | 3,692 ms | PASS |
| 08 | `case-08-conditional-compliance-removal` | Conditional Approval | `changes_requested` / `null` | `changes_requested` / `null` | 0.98 | 13,065 ms | PASS |
| 09 | `case-09-changes-requested-luxury-invite` | Direct Change Request | `changes_requested` / `null` | `changes_requested` / `null` | 0.95 | 5,475 ms | PASS |
| 10 | `case-10-changes-requested-b2b-angle` | Direct Change Request | `changes_requested` / `null` | `changes_requested` / `null` | 0.95 | 1,739 ms | PASS |
| 11 | `case-11-old-version-trap-dental` | Old-Version Trap (`+flag`) | `approved` / `A` (`approval_predates_final_version`) | `approved` / `A` (`approval_predates_final_version`) | 0.94 | 3,734 ms | PASS |
| 12 | `case-12-no-decision-pending-call` | No Decision | `no_decision` / `null` | `no_decision` / `null` | 0.95 | 4,704 ms | PASS |

**Final Score:** **`12/12 (100%)`** *(Target: `≥ 10/12`, `0` retries required, `0` false approvals).*

---

## 5. What Broke & How the Guardrails Caught It

1. **Provider Model Deprecation & Fail-Closed Fallback in Action (Run #1: `0/12` → Run #2: `12/12`):**
   - Our initial adapter targeted `gemini-2.5-flash`. On the first live `npm run eval` run against a fresh API key, Google's endpoint returned `HTTP 404` (*"models/gemini-2.5-flash is no longer available to new users"*).
   - Instead of crashing with an unhandled `500` or hallucinating a verdict, `lib/analyze.ts` caught the failure, retried once, and fired `guardrailTriggered: "schema_fallback"`, forcing `verdict: "ambiguous"` (`confidence: 0`, **zero false approvals**) while printing `{"promptTokens":0,"retryUsed":true,"guardrailTriggered":"schema_fallback"}` to the audit log.
   - That telemetry made root-causing instant. Benchmarking available Flash endpoints showed `gemini-flash-latest` returning `HTTP 503` (demand spike) and `gemini-3.5-flash` averaging `22.4s` per call, whereas `gemini-3.5-flash-lite` responded in `1.47s`. Because the provider sits behind `lib/llm.ts`, switching the default model was a **1-line change** and immediately took the eval score to **`12/12 (100%)`**.
2. **Empty-Substring Bypass (`thread.includes("") === true`):**
   - During test design, we caught that an empty `evidenceQuote: ""` trivially passes JavaScript's `.includes("")`. We added an explicit non-empty check (`quote.trim().length > 0`) for every verdict except `no_decision`, backed by a dedicated unit test in `tests/analyze.test.ts`.
3. **Next.js 15 Route Export Constraint:**
   - Exporting `createAnalyzePostHandler` directly from `app/api/analyze/route.ts` passed unit tests under `tsx` but failed `next build`'s strict route-module typegen. Moving the factory into `lib/http.ts` kept `route.ts` exporting strictly `POST` while preserving dependency-injected route unit tests.

---

## 6. What I'd Build Next at Nudgee

1. **WhatsApp Quoted-Reply (`context.id`) Binding:** Bind WhatsApp reply-to message IDs directly to the asset version hash sent in that message so `"👍"` replying to `v2.pdf` is resolved at the metadata layer before LLM extraction.
2. **Voice-Note Approval Pipeline:** Transcribe WhatsApp `.ogg` voice notes with word-level confidence scores and feed minimum transcript confidence directly into the `< 0.7` downgrade rule.
3. **Account Stakeholder Role Registry:** Match sender phone numbers against per-client authorized approvers in code so `approval_from_non_decision_maker` is enforced deterministically rather than inferred purely from chat titles.
