"use client";

import { useState } from "react";
import { PRESET_SCENARIOS, splitThreadByQuote } from "../lib/presets";
import type { ApprovalRecord, AuditLogEntry, Verdict } from "../lib/schema";

const VERDICT_META: Record<
  Verdict,
  { label: string; badgeClass: string; borderClass: string }
> = {
  approved: {
    label: "APPROVED",
    badgeClass:
      "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40",
    borderClass: "border-emerald-500/40",
  },
  changes_requested: {
    label: "CHANGES REQUESTED",
    badgeClass: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40",
    borderClass: "border-amber-500/40",
  },
  ambiguous: {
    label: "AMBIGUOUS — DO NOT SHIP",
    badgeClass: "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/40",
    borderClass: "border-rose-500/40",
  },
  no_decision: {
    label: "NO DECISION YET",
    badgeClass: "bg-slate-500/20 text-slate-300 ring-1 ring-slate-400/30",
    borderClass: "border-slate-700",
  },
};

export default function HomePage() {
  const initial = PRESET_SCENARIOS[0];
  const [activePresetId, setActivePresetId] = useState<string>(initial.id);
  const [thread, setThread] = useState<string>(initial.input.thread);
  const [versionA, setVersionA] = useState<string>(initial.input.versionA);
  const [versionB, setVersionB] = useState<string>(initial.input.versionB);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [record, setRecord] = useState<ApprovalRecord | null>(null);
  const [auditLog, setAuditLog] = useState<AuditLogEntry | null>(null);
  const [copied, setCopied] = useState(false);

  function selectPreset(id: string) {
    const preset = PRESET_SCENARIOS.find((p) => p.id === id);
    if (!preset) return;
    setActivePresetId(preset.id);
    setThread(preset.input.thread);
    setVersionA(preset.input.versionA);
    setVersionB(preset.input.versionB);
    setRecord(null);
    setAuditLog(null);
    setError(null);
    setCopied(false);
  }

  async function handleAnalyze(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setCopied(false);

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ thread, versionA, versionB }),
      });

      const headerLog = res.headers.get("x-audit-log");
      if (headerLog) {
        try {
          setAuditLog(JSON.parse(headerLog) as AuditLogEntry);
        } catch {
          setAuditLog(null);
        }
      }

      const data = await res.json();
      if (!res.ok) {
        setRecord(null);
        setError(data?.error || `Request failed (HTTP ${res.status})`);
        return;
      }

      setRecord(data as ApprovalRecord);
    } catch (err) {
      setRecord(null);
      setError(
        err instanceof Error ? err.message : "Network error calling /api/analyze"
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyReply() {
    if (!record?.suggestedReply) return;
    await navigator.clipboard.writeText(record.suggestedReply);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  const highlighted =
    record && record.evidenceQuote
      ? splitThreadByQuote(thread, record.evidenceQuote)
      : null;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <header className="mb-5 flex flex-col gap-3 border-b border-slate-800 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full bg-indigo-500/10 px-2.5 py-0.5 text-xs font-medium text-indigo-300 ring-1 ring-indigo-500/30">
            Nudgee Wedge Demo • Schema + Guardrails + Evals
          </div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-white">
            Approval Intelligence for Agencies
          </h1>
          <p className="text-sm text-slate-400">
            Turn messy WhatsApp threads + two copy drafts into an evidence-backed
            approval record. &ldquo;Looks fine 👍&rdquo; is not an approval.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {PRESET_SCENARIOS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => selectPreset(preset.id)}
                title={preset.subtitle}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-left text-xs font-medium transition ${
                  active
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "bg-slate-900 text-slate-300 ring-1 ring-slate-800 hover:bg-slate-800"
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-12">
        <form onSubmit={handleAnalyze} className="space-y-4 lg:col-span-6">
          <div>
            <label
              htmlFor="whatsapp-thread"
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400"
            >
              WhatsApp Thread
            </label>
            <textarea
              id="whatsapp-thread"
              rows={7}
              value={thread}
              onChange={(e) => {
                setThread(e.target.value);
                setActivePresetId("");
              }}
              placeholder="[10:15] Agency: Here is v2..."
              className="w-full rounded-xl border border-slate-800 bg-slate-900/80 p-3 font-mono text-xs leading-relaxed text-slate-100 placeholder-slate-600 focus:border-indigo-500 focus:outline-none"
              required
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="version-a"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400"
              >
                Version A (Earlier)
              </label>
              <textarea
                id="version-a"
                rows={5}
                value={versionA}
                onChange={(e) => {
                  setVersionA(e.target.value);
                  setActivePresetId("");
                }}
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 p-3 text-xs leading-relaxed text-slate-100 focus:border-indigo-500 focus:outline-none"
                required
              />
            </div>

            <div>
              <label
                htmlFor="version-b"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400"
              >
                Version B (Later)
              </label>
              <textarea
                id="version-b"
                rows={5}
                value={versionB}
                onChange={(e) => {
                  setVersionB(e.target.value);
                  setActivePresetId("");
                }}
                className="w-full rounded-xl border border-slate-800 bg-slate-900/80 p-3 text-xs leading-relaxed text-slate-100 focus:border-indigo-500 focus:outline-none"
                required
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full cursor-pointer rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Analyzing Thread & Verifying Quote..." : "Analyze Approval"}
          </button>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-3 text-xs text-rose-200"
            >
              {error}
            </div>
          )}
        </form>

        <section className="lg:col-span-6">
          {!record ? (
            <div className="flex h-full min-h-[340px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 p-6 text-center">
              <p className="text-sm font-medium text-slate-300">
                Ready to extract structured approval record
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500">
                Pick a preset above or paste a client WhatsApp thread, then click{" "}
                <span className="text-slate-300">Analyze Approval</span>.
              </p>
            </div>
          ) : (
            <div
              className={`space-y-4 rounded-2xl border bg-slate-900/60 p-5 ${
                VERDICT_META[record.verdict].borderClass
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold tracking-wide ${
                      VERDICT_META[record.verdict].badgeClass
                    }`}
                  >
                    {VERDICT_META[record.verdict].label}
                  </span>
                  <span className="rounded-full bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200">
                    Approved Version:{" "}
                    <strong>{record.approvedVersion ?? "None"}</strong>
                  </span>
                </div>
                <span className="font-mono text-xs text-slate-400">
                  Confidence: {Math.round(record.confidence * 100)}%
                </span>
              </div>

              {record.riskFlags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {record.riskFlags.map((flag) => (
                    <span
                      key={flag}
                      className="rounded-md bg-rose-500/10 px-2 py-0.5 font-mono text-[11px] text-rose-300 ring-1 ring-rose-500/30"
                    >
                      ⚠ {flag}
                    </span>
                  ))}
                </div>
              )}

              <div>
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Verbatim Evidence in Thread
                </h2>
                {highlighted ? (
                  <pre className="mt-1.5 max-h-36 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950/80 p-3 font-mono text-xs leading-relaxed text-slate-400">
                    {highlighted.before}
                    <mark className="rounded bg-amber-400/25 px-1 py-0.5 font-semibold text-amber-200 ring-1 ring-amber-400/40">
                      {highlighted.match}
                    </mark>
                    {highlighted.after}
                  </pre>
                ) : (
                  <p className="mt-1 text-xs italic text-slate-500">
                    No verbatim decision quote (no decision / fallback applied).
                  </p>
                )}
              </div>

              <div>
                <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Version Diff (A → B)
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-200">
                  {record.versionDiffSummary}
                </p>
              </div>

              {record.requestedChanges.length > 0 && (
                <div>
                  <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Requested Changes
                  </h2>
                  <ul className="mt-1 list-inside list-disc space-y-1 text-xs text-amber-200">
                    {record.requestedChanges.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Suggested Confirmation Reply
                  </h2>
                  <button
                    type="button"
                    onClick={handleCopyReply}
                    className="cursor-pointer rounded-md bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                  >
                    {copied ? "Copied ✓" : "Copy Reply"}
                  </button>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-indigo-200">
                  {record.suggestedReply}
                </p>
              </div>

              {auditLog && (
                <div className="border-t border-slate-800 pt-3">
                  <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Structured Request Log (X-Audit-Log)
                  </h2>
                  <pre className="mt-1 overflow-x-auto rounded-lg bg-slate-950 p-2.5 font-mono text-[11px] text-slate-400">
                    {JSON.stringify(auditLog)}
                  </pre>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
