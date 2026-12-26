# Approval Intelligence for Agencies

[![Eval Suite](https://img.shields.io/badge/evals-12%2F12%20(100%25)-brightgreen)](#4-automated-eval-results)
[![Guardrails](https://img.shields.io/badge/mode-fail--closed-blue)](#3-architecture--code-enforced-guardrails)
[![Stack](https://img.shields.io/badge/stack-Next.js%2015%20%7C%20TS%20%7C%20Zod-black)](#3-architecture--code-enforced-guardrails)
[![License](https://img.shields.io/badge/license-MIT-lightgrey)](#license)

> **Schema-first approval extraction for agency WhatsApp threads** — built as an end-to-end LLM wedge feature for **The Nudgee** engineering application. Demonstrates deterministic guardrails, fail-closed fallbacks, structured request telemetry, zero-leakage eval integrity, and a 12-case live evaluation suite.

- **Live Demo:** https://nudgee-approval-intel.vercel.app
- **Engineering PR (Architecture, Guardrails & Eval Log):** https://github.com/sreeramvajjhala-arch/nudgee-approval-intel/pull/1

---

## Table of Contents

- [1. Problem Statement](#1-problem-statement)
- [2. Quickstart](#2-quickstart)
- [3. Architecture & Guardrails](#3-architecture--guardrails)
- [4. Automated Eval Results](#4-automated-eval-results)
- [5. Failure Modes & Hardening](#5-failure-modes--hardening)
- [6. Roadmap (Next at Nudgee)](#6-roadmap-next-at-nudgee)
- [7. Repository Layout](#7-repository-layout)

---

## 1. Problem Statement

Marketing agencies routinely collect client sign-offs in WhatsApp threads where intent and version context are ambiguous:

- `"looks fine 👍"` after multiple drafts are in flight
- `"Version B is approved, just swap Saturday to Sunday"` (conditional approval is not unconditional sign-off)
- `"Version A is approved"` sent at `11:12`, before the agency posts `Version B` at `11:40`

A naive LLM wrapper that maps `"looks fine 👍"` to `approved` creates higher risk than no automation at all. This service ingests a WhatsApp thread alongside `Version A` and `Version B`, extracts a Zod-validated `ApprovalRecord`, and **fails closed to `ambiguous`** whenever quote grounding, version specificity, confidence thresholds, or model output cannot be verified in code.

---

## 2. Quickstart

```bash
cp .env.example .env.local
# Set GEMINI_API_KEY in .env.local

npm install
npm test          # 18 deterministic unit & eval-integrity tests (< 1s)
npm run eval      # Live 12-case Gemini eval suite (target >= 10/12)
npm run dev       # Start local app at http://localhost:3000
```

---

## 3. Architecture & Guardrails

- **Stack:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Zod.
- **Provider Adapter (`lib/llm.ts`):** ~35-line native `fetch` client targeting the Gemini REST API (`gemini-3.5-flash-lite`, `temperature: 0`, `responseMimeType: "application/json"`, single HTTP `429` backoff). Swapping providers requires a localized change in one module.
- **API Surface (`POST /api/analyze`):** Returns a Zod-validated `ApprovalRecord` JSON payload and emits single-line JSON audit telemetry to `stdout` and the `X-Audit-Log` response header.

### Code-Enforced Invariants (`lib/analyze.ts`)

Prompt instructions are treated as hints, never guarantees:

1. **Non-Empty Verbatim Grounding:** `evidenceQuote` must match a non-empty substring of `thread` (CRLF/LF normalized). Empty strings (`""`) are allowed only for `no_decision`, blocking the `thread.includes("") === true` bypass.
2. **Bounded Repair Retry:** Malformed JSON, Zod schema violations (e.g., `confidence: 85` instead of `0.85`), or non-verbatim quotes trigger **at most one** repair retry seeded with the exact validation error.
3. **Fail-Closed Fallbacks:**
   - **Non-verbatim retry:** Preserves `versionDiffSummary`, `requestedChanges`, and `suggestedReply`, while forcing `verdict = "ambiguous"`, `approvedVersion = null`, `evidenceQuote = ""`, and `guardrailTriggered = "non_verbatim_quote_fallback"`.
   - **Transport / schema failure:** Returns a deterministic `ambiguous` record (`confidence = 0`, `guardrailTriggered = "schema_fallback"`) instead of throwing a `500` or fabricating approval.
4. **Confidence Floor (`< 0.7`):** Any `approved` verdict below `0.7` confidence is downgraded to `ambiguous` (`guardrailTriggered = "low_confidence_downgrade"`).
5. **Version State Coupling:** Non-`approved` verdicts always clear `approvedVersion` to `null`; `approved` verdicts missing `approvedVersion` downgrade to `ambiguous`.
6. **Dataset Integrity (`tests/evals-integrity.test.ts`):** Enforces zero thread or 40-character substring overlap between `FEW_SHOT_THREADS` (`lib/prompt.ts`) and `evals/cases.json`.

---

## 4. Automated Eval Results

Executed via `npm run eval` against `gemini-3.5-flash-lite` (`temperature: 0`, sequential free-tier pacing).

| # | Case ID | Category | Expected (`verdict` / `ver`) | Actual (`verdict` / `ver`) | Conf | Latency | Status |
|---|---------|----------|------------------------------|----------------------------|------|---------|--------|
| 01 | `case-01-clear-approval-b-skincare` | Clear approval | `approved` / `B` | `approved` / `B` | 0.98 | 4,348 ms | PASS |
| 02 | `case-02-clear-approval-b-fintech` | Clear approval | `approved` / `B` | `approved` / `B` | 0.98 | 4,676 ms | PASS |
| 03 | `case-03-clear-approval-a-hotel` | Clear approval (prefers A) | `approved` / `A` | `approved` / `A` | 0.98 | 4,221 ms | PASS |
| 04 | `case-04-ambiguous-looks-good-thumbs-up` | Ambiguous (`"looks good 👍"`) | `ambiguous` / `null` | `ambiguous` / `null` | 0.88 | 4,589 ms | PASS |
| 05 | `case-05-ambiguous-bare-ok` | Ambiguous (`"ok"`) | `ambiguous` / `null` | `ambiguous` / `null` | 0.88 | 1,255 ms | PASS |
| 06 | `case-06-ambiguous-emoji-only` | Ambiguous (`"🔥🔥🙌"`) | `ambiguous` / `null` | `ambiguous` / `null` | 0.88 | 4,364 ms | PASS |
| 07 | `case-07-conditional-time-swap` | Conditional approval | `changes_requested` / `null` | `changes_requested` / `null` | 0.95 | 3,692 ms | PASS |
| 08 | `case-08-conditional-compliance-removal` | Conditional approval | `changes_requested` / `null` | `changes_requested` / `null` | 0.98 | 13,065 ms | PASS |
| 09 | `case-09-changes-requested-luxury-invite` | Direct change request | `changes_requested` / `null` | `changes_requested` / `null` | 0.95 | 5,475 ms | PASS |
| 10 | `case-10-changes-requested-b2b-angle` | Direct change request | `changes_requested` / `null` | `changes_requested` / `null` | 0.95 | 1,739 ms | PASS |
| 11 | `case-11-old-version-trap-dental` | Old-version trap (`+flag`) | `approved` / `A` (`approval_predates_final_version`) | `approved` / `A` (`approval_predates_final_version`) | 0.94 | 3,734 ms | PASS |
| 12 | `case-12-no-decision-pending-call` | No decision | `no_decision` / `null` | `no_decision` / `null` | 0.95 | 4,704 ms | PASS |

**Summary:** **12/12 (100%)** — `0` retries required, `0` false approvals (target: `>= 10/12`).

---

## 5. Failure Modes & Hardening

1. **Model Deprecation & Fail-Closed Fallback (`0/12` → `12/12`):**
   - Initial runs targeting `gemini-2.5-flash` hit `HTTP 404` for a new API key. `lib/analyze.ts` executed one retry, triggered `schema_fallback`, forced `ambiguous` (`confidence: 0`), and emitted structured telemetry (`{"promptTokens":0,"retryUsed":true,"guardrailTriggered":"schema_fallback"}`) with zero false approvals.
   - Endpoint benchmarks showed `gemini-flash-latest` returning `HTTP 503` and `gemini-3.5-flash` averaging `22.4s`, while `gemini-3.5-flash-lite` averaged `1.47s`. Updating the default model in `lib/llm.ts` resolved the eval suite to `12/12`.
2. **Empty-Substring Quote Bypass:**
   - Added `quote.trim().length > 0` for non-`no_decision` verdicts so `thread.includes("")` cannot satisfy grounding; covered by `tests/analyze.test.ts`.
3. **Next.js 15 Route Module Typegen:**
   - Extracted the dependency-injected handler factory from `app/api/analyze/route.ts` into `lib/http.ts` so `route.ts` exports only `POST` while keeping route unit tests isolated.

---

## 6. Roadmap (Next at Nudgee)

- **Quoted-Reply Asset Binding:** Resolve WhatsApp `context.id` reply chains to asset version hashes before LLM extraction so reactions like `"👍"` bind deterministically to a specific file.
- **Voice-Note Confidence Propagation:** Feed minimum word-level ASR confidence from `.ogg` approvals directly into the `< 0.7` downgrade rule.
- **Stakeholder Role Registry:** Match sender phone numbers against client-scoped approver lists in code to enforce `approval_from_non_decision_maker` deterministically.

---

## 7. Repository Layout

```text
app/api/analyze/route.ts   # Thin POST entrypoint emitting X-Audit-Log
lib/analyze.ts             # Extraction orchestrator, retries, and hard guardrails
lib/http.ts                # Dependency-injected HTTP handler factory
lib/llm.ts                 # Native fetch Gemini REST adapter
lib/prompt.ts              # System prompt & isolated few-shot examples
evals/cases.json           # 12-case adversarial approval benchmark
tests/analyze.test.ts      # Unit tests for guardrails, fallbacks, and routing
tests/evals-integrity.test.ts # Prompt/eval leakage assertions
```

## License

MIT
