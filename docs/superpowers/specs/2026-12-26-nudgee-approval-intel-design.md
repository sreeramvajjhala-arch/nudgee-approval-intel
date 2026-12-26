# Design Spec — Approval Intelligence for Agencies (The Nudgee Demo)

## 1. Intent & Why

Built by Sreeram as a 2-minute live demo for **The Nudgee** engineering application. Marketing agencies collect client content approvals over messy WhatsApp threads (`"looks fine 👍"`, conditional sign-offs, approving v1 right before v2 drops, non-decision-maker chimes), leading to `"I never approved that"` disputes.

This single-page app proves end-to-end LLM engineering discipline on Nudgee's exact stack and problem:
1. Schema-first structured extraction (`Zod`).
2. Ambiguity detection over blind helpfulness (`"looks fine 👍"` is **not** an approval).
3. Code-enforced guardrails (non-empty verbatim `evidenceQuote` check, `< 0.7` confidence downgrade, 1 repair retry, deterministic fallback).
4. Structured JSON request telemetry (`inputHash`, `model`, `latencyMs`, `tokens`, `retryUsed`, `guardrailTriggered`, `verdict`).
5. Reproducible 12-case eval harness (`npm run eval`, target `≥ 10/12`) with zero overlap between few-shot prompt examples and eval cases.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **One-page Next.js (App Router) + TypeScript + Tailwind app** in `C:\Users\dell\.gemini\antigravity\scratch\nudgee-approval-intel`, deployable to Vercel (free tier) and demoable in 60 seconds.
- **Single API endpoint (`POST /api/analyze`)** taking `{ thread, versionA, versionB }` and returning the exact Zod-validated `ApprovalRecord` JSON, plus structured request telemetry logged to server `stdout` and returned in an `X-Audit-Log` header so the UI can display live telemetry without altering the JSON body contract.
- **Tuned few-shot `prompt v1` (Option B):** Ship the tuned prompt directly with 4+ distinct few-shot examples covering clear approval, vague `"looks fine"`, conditional approval, and approval-predating-final-version; measure on the 12-case eval suite and iterate only if `< 10/12`, documenting real misses/guardrail catches in `README.md`.
- **12-case eval suite (`evals/cases.json` + `npm run eval`):** Hand-written realistic threads (3 clear approvals, 3 ambiguous, 2 conditional approvals, 2 change requests, 1 old-version approval trap, 1 no-decision thread) printing per-case pass/fail + total score.
- **3 one-click UI presets** aligned to the 2-minute demo script (clear approval of B, `"looks fine 👍"` ambiguity contrast, and old-version/conditional trap).

### Non-Goals
- No auth, no database, no WhatsApp Business API webhook, no multi-user state, no fine-tuning, no multi-page routing, no component-library bloat.

### Anti-Goals (Failures even if the code compiles)
- Recording `verdict: "approved"` on vague replies, conditional sign-offs, low confidence (`< 0.7`), or fabricated/paraphrased quotes.
- Hiding validation, retries, and fallbacks inside an opaque AI SDK (`ai` / LangChain) instead of clear, inspectable application code.
- Leaking eval cases into few-shot prompt examples.
- Crashing with an unhandled HTTP 500 when the LLM returns malformed JSON.

---

## 3. Constraints

- **Tech Stack:** Next.js (App Router), React, TypeScript, Tailwind CSS, `zod`, and `tsx` (devDependency for `npm run eval`). Native `fetch` for LLM HTTP calls—no LLM SDK packages.
- **Configuration & Secrets:** `GEMINI_API_KEY` loaded from `.env.local` (never hardcoded or committed; `.env.example` committed with placeholder names). Model defaults to `process.env.GEMINI_MODEL ?? "gemini-2.5-flash"`.
- **Free-Tier Rate Limits:** Gemini Flash free tier limits requests per minute (~10–15 RPM). `evals/run.ts` runs sequentially with a default delay (`EVAL_DELAY_MS`, default `4500` ms) and a single `429` retry backoff so 12 cases + occasional repair retries complete reliably on a free key.
- **Workspace Path:** `C:\Users\dell\.gemini\antigravity\scratch\nudgee-approval-intel` (design spec copied to `docs/superpowers/specs/2026-12-26-nudgee-approval-intel-design.md` upon repo initialization).

---

## 4. Approaches Considered

1. **Approach 1 (Selected — Native `fetch` wrapper + shared `analyzeApproval()` core):**
   - `lib/llm.ts` (~25 lines) calls Gemini REST `generateContent` (`temperature: 0`, `responseMimeType: "application/json"`) via native `fetch`. Swapping providers is a ~5-line edit.
   - `lib/analyze.ts` owns prompt assembly, Zod validation, repair retry, hard code guardrails, fallback construction, and structured JSON logging.
   - Both `app/api/analyze/route.ts` and `evals/run.ts` call `analyzeApproval()` directly—no separate dev server required to run `npm run eval`.
   - *Tradeoff:* `npm run eval` tests the core pipeline directly rather than the thin Next.js `Request`/`Response` wrapper (which is covered by its own unit/route test and `curl` verification).
2. **Approach 2 (Rejected — `@google/genai` SDK + HTTP-loopback evals):**
   - Couples the wrapper to Google SDK schema types and requires `npm run dev` running in a second terminal whenever `npm run eval` executes.
3. **Approach 3 (Rejected — Vercel AI SDK `generateObject`):**
   - Abstracts away the explicit schema validation, repair retry, and fallback logic that the Nudgee interview demo is meant to highlight.

---

## 5. Architecture, Contract & Guardrail Rules

### Input Contract (`AnalyzeInputSchema`)
```ts
{
  thread: string,   // trimmed non-empty string, max 20_000 chars
  versionA: string, // trimmed non-empty string, max 10_000 chars
  versionB: string  // trimmed non-empty string, max 10_000 chars
}
```
Invalid or empty request bodies at `POST /api/analyze` return HTTP `400` `{ error: string }` without calling the LLM. Missing `GEMINI_API_KEY` returns HTTP `503` `{ error: "Server misconfigured: GEMINI_API_KEY is not set." }`.

### Output Contract (`ApprovalRecordSchema`)
```ts
{
  verdict: "approved" | "changes_requested" | "ambiguous" | "no_decision",
  approvedVersion: "A" | "B" | null,
  confidence: number, // finite number in [0, 1]
  evidenceQuote: string,
  requestedChanges: string[],
  versionDiffSummary: string,
  riskFlags: Array<
    | "approval_predates_final_version"
    | "ambiguous_language"
    | "conflicting_messages"
    | "approval_from_non_decision_maker"
  >,
  suggestedReply: string
}
```

### Hard Guardrails Enforced in Code (`lib/analyze.ts`)
1. **Fence Strip + Schema Parse:** Strip optional ```` ```json ... ``` ```` wrappers before `JSON.parse`, then validate with `ApprovalRecordSchema.safeParse`.
2. **Non-Empty Verbatim `evidenceQuote` Check *(Builder Call)*:**
   - If `verdict !== "no_decision"`, `evidenceQuote.trim().length > 0 && rawThread.includes(evidenceQuote)` must hold (preventing the `"".includes("") === true` bypass).
   - If `verdict === "no_decision"`, `evidenceQuote === ""` or a non-empty verbatim substring of `rawThread` is accepted.
3. **Single Repair Retry:**
   - If JSON parsing, Zod schema validation, or the verbatim `evidenceQuote` check fails on attempt 1, fire **at most one** retry passing the exact failure reason back to `generateJson()`.
4. **Deterministic Fallback (when attempt 2 still fails or LLM errors):**
   - If attempt 2 passes Zod but still fails the verbatim quote check: keep `requestedChanges`, `versionDiffSummary`, and `suggestedReply`, force `verdict = "ambiguous"`, `approvedVersion = null`, `evidenceQuote = ""`, and add `"ambiguous_language"` to `riskFlags`.
   - If attempt 2 fails JSON/Zod or throws a network/model error: return a valid deterministic fallback `ApprovalRecord` (`verdict: "ambiguous"`, `approvedVersion: null`, `confidence: 0`, `evidenceQuote: ""`, `requestedChanges: []`, `versionDiffSummary: "Could not verify version diff due to model output error."`, `riskFlags: ["ambiguous_language"]`, `suggestedReply: "Just to be 100% sure before publishing—do you approve Version B as-is, or would you like any changes?"`).
5. **Confidence Floor (`< 0.7`):**
   - If `verdict === "approved" && confidence < 0.7`, downgrade `verdict` to `"ambiguous"`, set `approvedVersion = null`, and ensure `"ambiguous_language"` is present in `riskFlags`.
6. **`approvedVersion` Invariant *(Builder Call)*:**
   - If `verdict !== "approved"`, force `approvedVersion = null` (so conditional/change-requested/ambiguous threads never report an approved version).
   - If `verdict === "approved" && approvedVersion === null`, downgrade `verdict` to `"ambiguous"` and add `"ambiguous_language"` to `riskFlags`.

### Structured Request Logging
Every call emits one JSON line to `console.log` and attaches it to `X-Audit-Log` on HTTP responses:
```json
{
  "timestamp": "2026-12-26T05:15:00.000Z",
  "inputHash": "a1b2c3d4e5f6",
  "model": "gemini-2.5-flash",
  "latencyMs": 842,
  "promptTokens": 1120,
  "completionTokens": 164,
  "totalTokens": 1284,
  "retryUsed": false,
  "guardrailTriggered": null,
  "verdict": "ambiguous",
  "approvedVersion": null,
  "confidence": 0.45
}
```

### Prompt Design (`lib/prompt.ts`)
- System role: *"You are an approval-record extractor for a marketing agency. Your job is accuracy, not helpfulness. When in doubt, say ambiguous."*
- Explicit rules for all 4 verdicts, all 4 `riskFlags`, plain-language `versionDiffSummary` (`A -> B`), and exact character-for-character `evidenceQuote` copying.
- 4 few-shot examples (distinct from `evals/cases.json`):
  1. Clear final approval of Version B -> `approved`, `approvedVersion: "B"`, high confidence.
  2. Vague `"looks fine 👍"` without version specificity -> `ambiguous`, `approvedVersion: null`, `["ambiguous_language"]`.
  3. Conditional `"approved, just fix the typo in line 2"` -> `changes_requested` (conditional approval is NOT approval), `approvedVersion: null`.
  4. Client approves Version A at 10:05 before agency shares Version B at 10:20 -> `approved`, `approvedVersion: "A"`, `["approval_predates_final_version"]`.
- `temperature: 0`, JSON-only output.

### Eval Harness (`evals/cases.json` + `evals/run.ts`)
- 12 cases matching §6 breakdown:
  - 3 clear approvals
  - 3 ambiguous (`"ok"`, `"looks fine 👍"`, emoji-only)
  - 2 conditional approvals (expected `changes_requested`, `approvedVersion: null`)
  - 2 direct change requests (expected `changes_requested`, `approvedVersion: null`)
  - 1 approval-of-old-version trap (expected `approved`, `approvedVersion: "A"`, plus `approval_predates_final_version` in `riskFlags`)
  - 1 no-decision thread (expected `no_decision`, `approvedVersion: null`)
- `npm run eval` runs `node --env-file-if-exists=.env.local ./node_modules/tsx/dist/cli.mjs evals/run.ts` (or `tsx --env-file-if-exists=.env.local evals/run.ts`), prints a pass/fail table with expected vs. actual `verdict` + `approvedVersion` + latency, asserts hard invariants on every output, prints final `X/12` accuracy, and exits non-zero if `< 10/12`.

---

## 6. Left to the Builder

- Clean single-screen Tailwind layout: 3 one-click preset buttons at the top, 3 input textareas (`WhatsApp Thread`, `Version A`, `Version B`) + `Analyze Approval` button, and a structured result panel (color-coded verdict badge, approved-version pill, confidence %, highlighted `evidenceQuote` in context, `versionDiffSummary`, `requestedChanges` list, `riskFlags` chips, `suggestedReply` with one-click Copy button, and the live JSON audit-log strip).
- Unit tests (`vitest` or Node built-in `node:test` — prefer built-in `node:test` via `tsx --test` for zero extra test-runner dependencies) verifying the hard code guardrails (malformed JSON retry -> fallback, non-verbatim quote rejection, empty-quote prevention, `< 0.7` confidence downgrade) deterministically with mocked `generateJson()`.
- Concrete copy for the 4 few-shot examples, 3 UI presets, and 12 eval cases (ensuring realistic agency WhatsApp formatting with `[HH:MM] Name:` timestamps and zero prompt/eval overlap).
