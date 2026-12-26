import type { LlmRawResult, PromptMessages } from "./schema";

export class MissingApiKeyError extends Error {
  constructor() {
    super("GEMINI_API_KEY is not set in environment (.env.local).");
    this.name = "MissingApiKeyError";
  }
}

type GeminiResponsePayload = {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
};

// Swapping LLM providers (e.g. OpenAI / Anthropic) only requires changing this ~25-line adapter.
export async function generateWithGemini({
  systemPrompt,
  userPrompt,
}: PromptMessages): Promise<LlmRawResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new MissingApiKeyError();
  }

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const init: RequestInit = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
      },
    }),
  };

  let res = await fetch(url, init);
  if (res.status === 429) {
    const backoffMs = Number(process.env.GEMINI_429_BACKOFF_MS ?? 12000);
    await new Promise((r) => setTimeout(r, backoffMs));
    res = await fetch(url, init);
  }

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`Gemini HTTP ${res.status}: ${detail}`);
  }

  const data = (await res.json()) as GeminiResponsePayload;
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== "string" || text.length === 0) {
    throw new Error("Gemini returned empty candidate text.");
  }

  const promptTokens = data.usageMetadata?.promptTokenCount ?? 0;
  const completionTokens = data.usageMetadata?.candidatesTokenCount ?? 0;
  const totalTokens =
    data.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens;

  return { text, model, promptTokens, completionTokens, totalTokens };
}
