# Approval Intelligence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify a single-page Next.js + TypeScript + Tailwind demo app and 12-case eval harness that extracts evidence-backed, ambiguity-aware client approval records from messy WhatsApp agency threads.

**Architecture:** A pure TypeScript extraction core (`lib/schema.ts`, `lib/prompt.ts`, `lib/analyze.ts`) enforces Zod output schemas, CRLF-safe non-empty verbatim `evidenceQuote` matching, a single repair retry, a `< 0.7` confidence floor, deterministic fallbacks, and structured JSON telemetry. A ~25-line native-`fetch` Gemini Flash wrapper (`lib/llm.ts`) powers both `POST /api/analyze` (`app/api/analyze/route.ts`) and the standalone CLI eval runner (`evals/run.ts`), surfaced through a single-screen React UI (`app/page.tsx`) with 3 one-click demo presets.

**Tech Stack:** Next.js 15 (App Router), React 19, TypeScript 5, Tailwind CSS, Zod, `tsx` + built-in `node:test` (zero LLM SDK or test-framework bloat).

**Spec:** `C:/Users/dell/.gemini/antigravity/brain/ff41bbdc-5f82-4eb0-b9ff-b35707a70d87/2026-12-26-nudgee-approval-intel-design.md` (copied into `docs/superpowers/specs/2026-12-26-nudgee-approval-intel-design.md` in Task 1).

## Global Constraints

- Project root: `C:\Users\dell\.gemini\antigravity\scratch\nudgee-approval-intel`.
- Zero LLM SDK dependencies: native `fetch` against Gemini REST (`process.env.GEMINI_MODEL ?? "gemini-2.5-flash"`, `temperature: 0`, `responseMimeType: "application/json"`).
- `GEMINI_API_KEY` read strictly from `.env.local` / `process.env.GEMINI_API_KEY`; never hardcoded or committed.
- Hard code guardrails: (1) non-empty verbatim `evidenceQuote` substring of `thread` (empty `""` allowed only when `verdict === "no_decision"`), else 1 repair retry, else force `verdict = "ambiguous"`; (2) `confidence < 0.7` downgrades `approved` to `ambiguous`; (3) `verdict !== "approved"` forces `approvedVersion = null`, and `verdict === "approved"` with `approvedVersion === null` downgrades to `ambiguous`.
- `POST /api/analyze` returns the flat `ApprovalRecord` JSON body and emits single-line JSON telemetry to `console.log` + the `X-Audit-Log` HTTP header.
- Zero overlap between `FEW_SHOT_THREADS` in `lib/prompt.ts` and `evals/cases.json`; `npm run eval` targets `>= 10/12` with sequential pacing (`EVAL_DELAY_MS`, default `4500`).

## Review Focus

1. **CRLF (`\r\n`) vs. LF (`\n`) mismatch on multi-line WhatsApp quotes:** Windows/textarea pastes carry `\r\n` while Gemini outputs `\n`, causing raw `.includes()` to falsely reject real quotes — normalize `\r\n` to `\n` before matching (tested in Task 1).
2. **LLM returns out-of-range confidence (`85` instead of `0.85`) or invalid enum values:** Must fail Zod bounds (`0 <= confidence <= 1`), fire 1 repair retry, and return the safe `ambiguous` fallback rather than throwing `500` (tested in Task 1).
3. **Whitespace-only request fields (`"   \n\t "`):** Must fail `AnalyzeInputSchema` after `.trim()` and return HTTP `400` before calling Gemini (tested in Task 2).
4. **Emoji-heavy threads (`"looks fine 👍🔥"`) + HTTP header encoding:** `POST /api/analyze` must accept Unicode threads and keep `X-Audit-Log` strictly ASCII JSON so Node `Response` headers never throw `TypeError` (tested in Task 2).
5. **Regex metacharacters (`$100`, `(v2)?`) in `evidenceQuote` UI highlighting & prompt/eval leakage:** Quote highlighting must slice via `String.prototype.indexOf` rather than `RegExp` (tested in Task 4), and `FEW_SHOT_THREADS` must have zero overlap with `evals/cases.json` (tested in Task 3).

---

### Task 1: Project Scaffold, Schemas, Tuned Prompt & Guardrailed Analyzer Core

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `.gitignore`, `.env.example`
- Create: `docs/superpowers/specs/2026-12-26-nudgee-approval-intel-design.md`, `docs/superpowers/plans/2026-12-26-nudgee-approval-intel-plan.md`
- Create: `lib/schema.ts`
- Create: `lib/prompt.ts`
- Create: `lib/analyze.ts`
- Test: `tests/analyze.test.ts`

**Interfaces:**
- Consumes: none (root task)
- Produces:
  - `lib/schema.ts`:
    - `VERDICTS = ["approved", "changes_requested", "ambiguous", "no_decision"] as const`
    - `RISK_FLAGS = ["approval_predates_final_version", "ambiguous_language", "conflicting_messages", "approval_from_non_decision_maker"] as const`
    - `AnalyzeInputSchema` (`{ thread: string (trimmed 1..20000), versionA: string (trimmed 1..10000), versionB: string (trimmed 1..10000) }`) & `type AnalyzeInput`
    - `ApprovalRecordSchema` & `type ApprovalRecord`
    - `type AuditLogEntry = { timestamp: string; inputHash: string; model: string; latencyMs: number; promptTokens: number; completionTokens: number; totalTokens: number; retryUsed: boolean; guardrailTriggered: string | null; verdict: ApprovalRecord["verdict"]; approvedVersion: ApprovalRecord["approvedVersion"]; confidence: number }`
    - `type PromptMessages = { systemPrompt: string; userPrompt: string }`
    - `type LlmRawResult = { text: string; model: string; promptTokens: number; completionTokens: number; totalTokens: number }`
    - `type LlmGenerator = (messages: PromptMessages) => Promise<LlmRawResult>`
    - `normalizeLf(value: string): string` (`value.replace(/\r\n/g, "\n")`)
  - `lib/prompt.ts`:
    - `FEW_SHOT_THREADS: readonly string[]` (4 distinct threads: clear B approval, `"looks fine 👍"` ambiguous, conditional typo fix -> `changes_requested`, pre-final approval of A -> `approved` + `approval_predates_final_version`)
    - `SYSTEM_PROMPT: string`
    - `buildPromptMessages(input: AnalyzeInput, repairReason?: string): PromptMessages`
  - `lib/analyze.ts`:
    - `analyzeApproval(input: AnalyzeInput, generator: LlmGenerator): Promise<{ record: ApprovalRecord; auditLog: AuditLogEntry }>`

- [ ] **Step 1: Scaffold repo in `C:\Users\dell\.gemini\antigravity\scratch\nudgee-approval-intel` and copy spec + plan**

Initialize git, write `package.json` with scripts `dev` (`next dev`), `build` (`next build`), `start` (`next start`), `test` (`tsx --test tests/*.test.ts`), and `eval` (`tsx --env-file-if-exists=.env.local evals/run.ts`), install `next`, `react`, `react-dom`, `zod`, and devDependencies `typescript`, `@types/node`, `@types/react`, `@types/react-dom`, `tailwindcss`, `@tailwindcss/postcss`, `postcss`, `tsx`, and copy the approved design spec and this plan into `docs/superpowers/`.

- [ ] **Step 2: Write failing unit tests in `tests/analyze.test.ts`**

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { analyzeApproval } from "../lib/analyze";
import type { AnalyzeInput, LlmGenerator } from "../lib/schema";

const SAMPLE_INPUT: AnalyzeInput = {
  thread: "[10:00] Maya (Agency): V1 ready\r\n[10:15] Rohan (Client): Version B is approved, publish it.",
  versionA: "Headline A",
  versionB: "Headline B",
};

// Cover:
// 1. Valid high-confidence approval with CRLF thread & LF quote -> approved ("B"), retryUsed=false
// 2. Empty evidenceQuote ("") on "approved" -> rejected on attempt 1, retried once
// 3. Fabricated quote on both attempts (valid Zod schema) -> forced to verdict="ambiguous", approvedVersion=null, guardrailTriggered="non_verbatim_quote_fallback", preserves versionDiffSummary
// 4. Out-of-range confidence (85) + malformed JSON on retry -> deterministic fallback record (verdict="ambiguous", confidence=0), never throws
// 5. Confidence < 0.7 on "approved" (0.62) -> downgraded to "ambiguous", approvedVersion=null, riskFlags includes "ambiguous_language"
// 6. verdict="changes_requested" with approvedVersion="B" -> normalized to approvedVersion=null
// 7. verdict="no_decision" with evidenceQuote="" -> accepted without retry
```

- [ ] **Step 3: Run `npm test` to verify it fails**

Run: `npm test`
Expected: FAIL (`Cannot find module '../lib/analyze'`)

- [ ] **Step 4: Implement `lib/schema.ts`, `lib/prompt.ts`, and `lib/analyze.ts`**

In `lib/analyze.ts`, strip optional ```` ```(?:json)? ... ``` ```` fences before `JSON.parse`, validate with `ApprovalRecordSchema.safeParse`, verify `evidenceQuote` against `normalizeLf(input.thread)` (`quote.trim().length > 0 && normalizeLf(input.thread).includes(normalizeLf(quote))`, allowing `""` only when `verdict === "no_decision"`), retry once via `buildPromptMessages(input, failureReason)` on any parse/schema/quote error, fall back deterministically if attempt 2 fails, apply the `< 0.7` confidence floor and `approvedVersion` invariants, compute 12-char SHA-256 `inputHash` with `node:crypto`, and `console.log(JSON.stringify(auditLog))`.

- [ ] **Step 5: Run `npm test` to verify all 7 guardrail tests pass**

Run: `npm test`
Expected: PASS (7/7 passing)

- [ ] **Step 6: Commit Task 1**

```bash
git add .
git commit -m "feat: add schema, few-shot prompt, and guardrailed approval analyzer"
```

---

### Task 2: Gemini REST Wrapper & `POST /api/analyze` Route

**Files:**
- Create: `lib/llm.ts`
- Create: `app/api/analyze/route.ts`
- Test: `tests/route.test.ts`

**Interfaces:**
- Consumes: `AnalyzeInputSchema`, `PromptMessages`, `LlmRawResult`, `LlmGenerator` from `lib/schema.ts`; `analyzeApproval` from `lib/analyze.ts`
- Produces:
  - `lib/llm.ts`:
    - `MissingApiKeyError` (extends `Error`)
    - `generateWithGemini(messages: PromptMessages): Promise<LlmRawResult>`
  - `app/api/analyze/route.ts`:
    - `createAnalyzePostHandler(generator?: LlmGenerator): (req: Request) => Promise<Response>`
    - `POST: (req: Request) => Promise<Response>` (`createAnalyzePostHandler(generateWithGemini)`)

- [ ] **Step 1: Write failing route & wrapper tests in `tests/route.test.ts`**

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { createAnalyzePostHandler } from "../app/api/analyze/route";
import { generateWithGemini, MissingApiKeyError } from "../lib/llm";

// Cover:
// 1. Malformed JSON request body -> HTTP 400 { error }
// 2. Whitespace-only thread ("   \n\t ") -> HTTP 400 { error }, generator not called
// 3. Missing GEMINI_API_KEY when calling generateWithGemini -> throws MissingApiKeyError, route returns HTTP 503 { error }
// 4. Emoji-heavy WhatsApp thread ("looks fine 👍🔥") -> HTTP 200 flat ApprovalRecord JSON + valid ASCII JSON in X-Audit-Log header
```

- [ ] **Step 2: Run `npm test` to verify `tests/route.test.ts` fails**

Run: `npm test`
Expected: FAIL (`Cannot find module '../app/api/analyze/route'`)

- [ ] **Step 3: Implement `lib/llm.ts` and `app/api/analyze/route.ts`**

In `lib/llm.ts`, read `process.env.GEMINI_API_KEY` (throw `MissingApiKeyError` if unset/blank) and `process.env.GEMINI_MODEL || "gemini-2.5-flash"`, `POST` to `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}` with `systemInstruction`, `contents`, and `generationConfig: { temperature: 0, responseMimeType: "application/json" }`, and extract `candidates[0].content.parts[0].text` + `usageMetadata` token counts. In `app/api/analyze/route.ts`, expose `createAnalyzePostHandler` and `export const POST = createAnalyzePostHandler(generateWithGemini)`.

- [ ] **Step 4: Run `npm test` to verify route & wrapper tests pass**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Commit Task 2**

```bash
git add lib/llm.ts app/api/analyze/route.ts tests/route.test.ts
git commit -m "feat: add Gemini REST wrapper and POST /api/analyze route"
```

---

### Task 3: 12-Case Eval Suite, Integrity Tests & Live Calibration

**Files:**
- Create: `evals/cases.json`
- Create: `evals/run.ts`
- Test: `tests/evals-integrity.test.ts`

**Interfaces:**
- Consumes: `AnalyzeInputSchema`, `ApprovalRecord`, `normalizeLf` from `lib/schema.ts`; `FEW_SHOT_THREADS` from `lib/prompt.ts`; `analyzeApproval` from `lib/analyze.ts`; `generateWithGemini` from `lib/llm.ts`
- Produces:
  - `evals/cases.json`: array of 12 `EvalCase` objects:
    `{ id: string; category: "clear_approval" | "ambiguous" | "conditional_approval" | "change_request" | "old_version_trap" | "no_decision"; description: string; input: AnalyzeInput; expectedVerdict: ApprovalRecord["verdict"]; expectedApprovedVersion: ApprovalRecord["approvedVersion"]; expectedRiskFlag?: ApprovalRecord["riskFlags"][number] }`
  - `evals/run.ts`: CLI entry point executed by `npm run eval`

- [ ] **Step 1: Write failing dataset-integrity test in `tests/evals-integrity.test.ts`**

```ts
import test from "node:test";
import assert from "node:assert/strict";
import cases from "../evals/cases.json";
import { FEW_SHOT_THREADS } from "../lib/prompt";
import { AnalyzeInputSchema, normalizeLf } from "../lib/schema";

// Assert:
// 1. Exactly 12 cases (or >= 12) matching spec distribution:
//    3 clear_approval, 3 ambiguous, 2 conditional_approval (expected changes_requested + null),
//    2 change_request (expected changes_requested + null), 1 old_version_trap (expected approved + "A" + approval_predates_final_version),
//    1 no_decision (expected no_decision + null).
// 2. Every case.input passes AnalyzeInputSchema.
// 3. Zero normalized thread overlap or 40-char substring overlap between cases and FEW_SHOT_THREADS.
```

- [ ] **Step 2: Run `npm test` to verify `tests/evals-integrity.test.ts` fails**

Run: `npm test`
Expected: FAIL (`Cannot find module '../evals/cases.json'`)

- [ ] **Step 3: Author `evals/cases.json` and `evals/run.ts`**

Write 12 realistic agency-client WhatsApp threads across diverse client verticals (D2C skincare, SaaS launch, restaurant promo, fintech webinar, fitness reel, etc.) with `[HH:MM] Name (Role):` timestamps. In `evals/run.ts`, iterate sequentially with `Number(process.env.EVAL_DELAY_MS ?? 4500)` ms delay between calls, retry once after 15s if Gemini returns HTTP `429`, verify `record.verdict === c.expectedVerdict`, `record.approvedVersion === c.expectedApprovedVersion`, optional `expectedRiskFlag`, plus hard invariants (quote is verbatim substring & `<0.7` never approved), print a summary table + `Score: X/12`, write latest summary JSON to `evals/last-run.json` (gitignored or tracked for README accuracy), and exit `0` if `passed >= 10`, `1` otherwise.

- [ ] **Step 4: Run `npm test` to verify dataset integrity**

Run: `npm test`
Expected: PASS

- [ ] **Step 5: Run live `npm run eval` (once `.env.local` has `GEMINI_API_KEY`) and calibrate if `< 10/12`**

Run: `npm run eval`
Expected: `Score: >= 10/12` and exit code `0` (if `GEMINI_API_KEY` is not yet in `.env.local`, pause and prompt the user to place it in `.env.local`, then re-run and record exact numbers).

- [ ] **Step 6: Commit Task 3**

```bash
git add evals/cases.json evals/run.ts tests/evals-integrity.test.ts
git commit -m "feat: add 12-case eval harness and dataset leakage checks"
```

---

### Task 4: Single-Page Demo UI, 3 Presets & Safe Quote Highlighter

**Files:**
- Create: `lib/presets.ts`
- Create: `app/globals.css`
- Create: `app/layout.tsx`
- Create: `app/page.tsx`
- Test: `tests/presets.test.ts`

**Interfaces:**
- Consumes: `ApprovalRecord`, `AuditLogEntry`, `AnalyzeInput`, `normalizeLf` from `lib/schema.ts`
- Produces:
  - `lib/presets.ts`:
    - `type PresetScenario = { id: string; label: string; subtitle: string; input: AnalyzeInput }`
    - `PRESET_SCENARIOS: readonly [PresetScenario, PresetScenario, PresetScenario]` (1: Clear Approval of Version B; 2: `"looks fine 👍"` Ambiguity Trap; 3: Pre-Final Approval / Conditional Trap)
    - `splitThreadByQuote(thread: string, quote: string): { before: string; match: string; after: string } | null`
  - `app/page.tsx`: Client page posting `{ thread, versionA, versionB }` to `/api/analyze`, parsing both the `ApprovalRecord` JSON body and `X-Audit-Log` header, and rendering verdict badge, confidence, highlighted quote in thread, version diff summary, requested changes, risk flag chips, copyable suggested reply, and telemetry log strip.

- [ ] **Step 1: Write failing preset & regex-safe quote-highlighting test in `tests/presets.test.ts`**

```ts
import test from "node:test";
import assert from "node:assert/strict";
import { PRESET_SCENARIOS, splitThreadByQuote } from "../lib/presets";
import { AnalyzeInputSchema } from "../lib/schema";

// Cover:
// 1. All 3 presets pass AnalyzeInputSchema and have distinct IDs.
// 2. splitThreadByQuote safely highlights quotes containing regex metacharacters like "$100 (v2)? [ship+now]" without throwing or mis-matching.
// 3. splitThreadByQuote matches across CRLF thread and LF quote, returning null when quote is empty or absent.
```

- [ ] **Step 2: Run `npm test` to verify `tests/presets.test.ts` fails**

Run: `npm test`
Expected: FAIL (`Cannot find module '../lib/presets'`)

- [ ] **Step 3: Implement `lib/presets.ts`, `app/globals.css`, `app/layout.tsx`, and `app/page.tsx`**

Use `String.prototype.indexOf` on `normalizeLf(thread)` in `splitThreadByQuote` (never `new RegExp`). Build `app/page.tsx` so all 3 presets, inputs, `Analyze Approval` CTA, color-coded verdict card (`approved` emerald, `changes_requested` amber, `ambiguous` rose/orange, `no_decision` slate), inline highlighted evidence quote, risk chips, copy-to-clipboard suggested reply button, and live `X-Audit-Log` JSON strip fit cleanly above/near the fold for a 60-second screen recording.

- [ ] **Step 4: Run `npm test` and `npm run build` to verify types and production bundle**

Run: `npm test; npm run build`
Expected: All unit tests PASS and Next.js production build succeeds with zero TypeScript errors.

- [ ] **Step 5: Commit Task 4**

```bash
git add lib/presets.ts app/ tests/presets.test.ts
git commit -m "feat: add single-page approval demo UI with presets and live telemetry"
```

---

### Task 5: README with Real Eval Results & Deployment Verification

**Files:**
- Create: `README.md`

**Interfaces:**
- Consumes: Live output from `npm run eval`, architecture & guardrails from Tasks 1–4
- Produces: Complete `README.md` aligned to §9 Definition of Done

- [ ] **Step 1: Write `README.md` with real eval score table, guardrail architecture, failure story, and Nudgee roadmap**

Include: (1) The agency WhatsApp problem & live demo URL placeholder, (2) 60-second local setup (`cp .env.example .env.local`, `npm install`, `npm run dev`, `npm run eval`), (3) Contract & code-enforced guardrails (`evidenceQuote` verbatim check, `< 0.7` floor, 1 repair retry + deterministic fallback, `X-Audit-Log` telemetry), (4) Real 12-case eval table + what failed / what the guardrails caught, (5) What I'd build next at Nudgee (voice-note transcription confidence propagation, sender-role registry for `approval_from_non_decision_maker`, WhatsApp quoted-message `context.id` binding).

- [ ] **Step 2: Run full verification suite (`npm test` + `npm run build`)**

Run: `npm test; npm run build`
Expected: PASS on all unit tests and clean Next.js production build.

- [ ] **Step 3: Commit `README.md`**

```bash
git add README.md
git commit -m "docs: add README with architecture, eval results, and failure analysis"
```
