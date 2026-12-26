import { normalizeLf, type AnalyzeInput } from "./schema";

export type PresetScenario = {
  id: string;
  label: string;
  subtitle: string;
  input: AnalyzeInput;
};

export const PRESET_SCENARIOS: readonly [
  PresetScenario,
  PresetScenario,
  PresetScenario,
] = [
  {
    id: "clear-approval-b",
    label: "1. Clear Approval (v2)",
    subtitle: "Unambiguous sign-off on Version B",
    input: {
      thread:
        "[10:12] Maya (Agency): Morning! Here is Version A for Thursday's RevOps benchmark launch post.\n[10:34] Maya (Agency): Also sharing Version B — we moved the 3.2x pipeline velocity stat into line 1.\n[10:51] Claire (VP Marketing, Client): Version B is approved as final. Please schedule it for Thursday 9 AM.",
      versionA:
        "Our 2026 RevOps Benchmark Report is here. See how 400+ revenue teams cut deal slippage this quarter — download free.",
      versionB:
        "Teams with automated handoffs see 3.2x faster pipeline velocity. Read the 2026 RevOps Benchmark Report (400+ teams surveyed) — link in comments.",
    },
  },
  {
    id: "looks-fine-ambiguous",
    label: '2. "looks fine 👍" Trap',
    subtitle: "Vague reply caught as ambiguous",
    input: {
      thread:
        "[15:05] Arjun (Agency): Pasting Version A and Version B for tonight's weekend flash-sale Instagram caption.\n[15:06] Arjun (Agency): Let us know which one is good to publish at 7 PM!\n[15:42] Rohan (Founder, Client): looks fine 👍",
      versionA:
        "Weekend Archive Sale starts at 7 PM. Enjoy 20% off signature linen shirts through Sunday midnight.",
      versionB:
        "48 Hours Only: Flat 30% off signature linen + free express shipping on orders over ₹2,999. Starts tonight at 7 PM.",
    },
  },
  {
    id: "approved-before-v2",
    label: "3. Approved Before Final v2",
    subtitle: "Client approved A before agency sent B",
    input: {
      thread:
        "[14:10] Neha (Agency): Hi Sameer, sharing Version A for the CFO roundtable invite.\n[14:19] Sameer (Client): Version A is approved — go ahead and send the invites.\n[14:44] Neha (Agency): Quick update — changed the venue line to Taj Lands End and updated RSVP cutoff in Version B, pasting below.",
      versionA:
        "Private CFO Dinner: AI Controls in FinTech. Join 18 finance leaders on May 14 at Soho House Mumbai. Reply to request a seat.",
      versionB:
        "Private CFO Dinner: AI Controls in FinTech. Join 18 finance leaders on May 14 at Taj Lands End Mumbai (RSVP closes May 10).",
    },
  },
];

export function splitThreadByQuote(
  thread: string,
  quote: string
): { before: string; match: string; after: string } | null {
  if (quote.trim().length === 0) {
    return null;
  }
  const normalizedThread = normalizeLf(thread);
  const normalizedQuote = normalizeLf(quote);
  const idx = normalizedThread.indexOf(normalizedQuote);
  if (idx === -1) {
    return null;
  }
  return {
    before: normalizedThread.slice(0, idx),
    match: normalizedThread.slice(idx, idx + normalizedQuote.length),
    after: normalizedThread.slice(idx + normalizedQuote.length),
  };
}
