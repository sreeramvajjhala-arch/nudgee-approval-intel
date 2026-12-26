import test from "node:test";
import assert from "node:assert/strict";
import { POST as routePost } from "../app/api/analyze/route";
import { createAnalyzePostHandler } from "../lib/http";
import {
  generateWithGemini,
  MissingApiKeyError,
  NonRetryableLlmError,
} from "../lib/llm";
import { ApprovalRecordSchema, type LlmGenerator } from "../lib/schema";

test("POST /api/analyze rejects malformed JSON body with HTTP 400 without calling generator", async () => {
  let called = false;
  const handler = createAnalyzePostHandler(async () => {
    called = true;
    throw new Error("should not be called");
  });

  const res = await handler(
    new Request("http://localhost:3000/api/analyze", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad json",
    })
  );

  assert.equal(res.status, 400);
  assert.equal(called, false);
  const body = (await res.json()) as { error?: string };
  assert.equal(typeof body.error, "string");
});

test("POST /api/analyze rejects whitespace-only thread with HTTP 400 without calling generator", async () => {
  let called = false;
  const handler = createAnalyzePostHandler(async () => {
    called = true;
    throw new Error("should not be called");
  });

  const res = await handler(
    new Request("http://localhost:3000/api/analyze", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        thread: "   \n\t  ",
        versionA: "Copy A",
        versionB: "Copy B",
      }),
    })
  );

  assert.equal(res.status, 400);
  assert.equal(called, false);
});

test("generateWithGemini throws MissingApiKeyError when GEMINI_API_KEY is missing and route returns HTTP 503", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    await assert.rejects(
      () =>
        generateWithGemini({
          systemPrompt: "sys",
          userPrompt: "usr",
        }),
      (err: unknown) => err instanceof MissingApiKeyError
    );

    const res = await routePost(
      new Request("http://localhost:3000/api/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          thread: "[10:00] Client: Version B approved",
          versionA: "Copy A",
          versionB: "Copy B",
        }),
      })
    );

    assert.equal(res.status, 503);
    const body = (await res.json()) as { error?: string };
    assert.match(body.error ?? "", /GEMINI_API_KEY/);
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }
});

test("POST /api/analyze handles emoji thread and returns flat ApprovalRecord with ASCII X-Audit-Log header", async () => {
  const fakeGen: LlmGenerator = async () => ({
    text: JSON.stringify({
      verdict: "ambiguous",
      approvedVersion: null,
      confidence: 0.82,
      evidenceQuote: "looks fine 👍🔥",
      requestedChanges: [],
      versionDiffSummary: "Updated CTA in Version B.",
      riskFlags: ["ambiguous_language"],
      suggestedReply: "Could you confirm if Version B is approved to publish?",
    }),
    model: "gemini-2.5-flash",
    promptTokens: 512,
    completionTokens: 88,
    totalTokens: 600,
  });

  const handler = createAnalyzePostHandler(fakeGen);
  const res = await handler(
    new Request("http://localhost:3000/api/analyze", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        thread: "[11:15] Priya (Client): looks fine 👍🔥",
        versionA: "Shop now",
        versionB: "Shop the drop now",
      }),
    })
  );

  assert.equal(res.status, 200);
  const json = await res.json();
  const parsed = ApprovalRecordSchema.parse(json);
  assert.equal(parsed.verdict, "ambiguous");
  assert.equal(parsed.evidenceQuote, "looks fine 👍🔥");

  const header = res.headers.get("x-audit-log");
  assert.ok(header, "Expected X-Audit-Log header");
  assert.equal(/^[\x20-\x7E]+$/.test(header), true, "Header must be pure ASCII");
  const audit = JSON.parse(header) as { totalTokens: number; verdict: string };
  assert.equal(audit.totalTokens, 600);
  assert.equal(audit.verdict, "ambiguous");
});

test("generateWithGemini sends systemInstruction, temperature 0, JSON mimeType, AbortSignal, and throws NonRetryableLlmError on HTTP 404", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevModel = process.env.GEMINI_MODEL;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-dummy-key";
  delete process.env.GEMINI_MODEL;

  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;

  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: '{"verdict":"no_decision"}' }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 310,
          candidatesTokenCount: 45,
          totalTokenCount: 355,
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;

  try {
    const out = await generateWithGemini({
      systemPrompt: "System rules",
      userPrompt: "User payload",
    });

    assert.match(capturedUrl, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent/);
    assert.ok(capturedInit?.signal instanceof AbortSignal, "Expected AbortSignal timeout on fetch");
    const sentBody = JSON.parse(String(capturedInit?.body));
    assert.equal(sentBody.generationConfig.temperature, 0);
    assert.equal(sentBody.generationConfig.responseMimeType, "application/json");
    assert.equal(sentBody.systemInstruction.parts[0].text, "System rules");
    assert.equal(sentBody.contents[0].parts[0].text, "User payload");
    assert.equal(out.text, '{"verdict":"no_decision"}');
    assert.equal(out.promptTokens, 310);
    assert.equal(out.completionTokens, 45);
    assert.equal(out.totalTokens, 355);

    globalThis.fetch = (async () =>
      new Response('{"error":{"code":404,"message":"not found"}}', {
        status: 404,
      })) as typeof fetch;

    await assert.rejects(
      () =>
        generateWithGemini({
          systemPrompt: "System rules",
          userPrompt: "User payload",
        }),
      (err: unknown) => err instanceof NonRetryableLlmError
    );
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevKey;
    }
    if (prevModel === undefined) {
      delete process.env.GEMINI_MODEL;
    } else {
      process.env.GEMINI_MODEL = prevModel;
    }
  }
});
