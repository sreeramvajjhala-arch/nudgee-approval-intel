import { createAnalyzePostHandler } from "../../../lib/http";
import { generateWithGemini } from "../../../lib/llm";

export const POST = createAnalyzePostHandler(generateWithGemini);
