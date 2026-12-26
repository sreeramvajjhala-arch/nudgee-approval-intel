import test from "node:test";
import assert from "node:assert/strict";
import { PRESET_SCENARIOS, splitThreadByQuote } from "../lib/presets";
import { AnalyzeInputSchema } from "../lib/schema";

test("PRESET_SCENARIOS defines 3 distinct valid one-click demo scenarios", () => {
  assert.equal(PRESET_SCENARIOS.length, 3);
  const ids = new Set(PRESET_SCENARIOS.map((p) => p.id));
  assert.equal(ids.size, 3);

  for (const preset of PRESET_SCENARIOS) {
    const parsed = AnalyzeInputSchema.safeParse(preset.input);
    assert.equal(parsed.success, true, `Preset ${preset.id} failed schema`);
  }
});

test("splitThreadByQuote safely slices quotes containing regex metacharacters ($100, (v2)?, [ship+now])", () => {
  const thread =
    "[09:00] Agency: Final check\n[09:12] Client: Approved $100 (v2)? [ship+now]!\n[09:13] Agency: Noted.";
  const quote = "Approved $100 (v2)? [ship+now]!";

  const split = splitThreadByQuote(thread, quote);
  assert.ok(split);
  assert.equal(split.before, "[09:00] Agency: Final check\n[09:12] Client: ");
  assert.equal(split.match, quote);
  assert.equal(split.after, "\n[09:13] Agency: Noted.");
});

test("splitThreadByQuote normalizes CRLF threads against LF quotes and returns null on empty or missing quotes", () => {
  const crlfThread =
    "[10:00] Maya: Draft ready\r\n[10:05] Client: Line 1\r\nLine 2 approved\r\n[10:06] Maya: Thanks";
  const lfQuote = "Line 1\nLine 2 approved";

  const split = splitThreadByQuote(crlfThread, lfQuote);
  assert.ok(split);
  assert.equal(split.match, "Line 1\nLine 2 approved");
  assert.equal(split.before, "[10:00] Maya: Draft ready\n[10:05] Client: ");
  assert.equal(split.after, "\n[10:06] Maya: Thanks");

  assert.equal(splitThreadByQuote(crlfThread, ""), null);
  assert.equal(splitThreadByQuote(crlfThread, "   "), null);
  assert.equal(splitThreadByQuote(crlfThread, "not in thread"), null);
});
