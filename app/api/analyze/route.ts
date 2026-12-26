import { analyzeApproval } from "../../../lib/analyze";
import { generateWithGemini, MissingApiKeyError } from "../../../lib/llm";
import { AnalyzeInputSchema, type LlmGenerator } from "../../../lib/schema";

export function createAnalyzePostHandler(
  generator: LlmGenerator = generateWithGemini
) {
  return async function POST(req: Request): Promise<Response> {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return Response.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const parsed = AnalyzeInputSchema.safeParse(rawBody);
    if (!parsed.success) {
      const message = parsed.error.issues
        .map((i) => `${i.path.join(".") || "body"}: ${i.message}`)
        .join("; ");
      return Response.json({ error: message }, { status: 400 });
    }

    try {
      const { record, auditLog } = await analyzeApproval(
        parsed.data,
        generator
      );
      const asciiAuditHeader = JSON.stringify(auditLog).replace(
        /[^\x20-\x7E]/g,
        "?"
      );
      return Response.json(record, {
        status: 200,
        headers: { "X-Audit-Log": asciiAuditHeader },
      });
    } catch (err) {
      if (
        err instanceof MissingApiKeyError ||
        (err instanceof Error && err.name === "MissingApiKeyError")
      ) {
        return Response.json(
          {
            error:
              "Server misconfigured: GEMINI_API_KEY is missing in .env.local.",
          },
          { status: 503 }
        );
      }
      return Response.json(
        { error: "Unexpected error analyzing approval thread." },
        { status: 500 }
      );
    }
  };
}

export const POST = createAnalyzePostHandler(generateWithGemini);
