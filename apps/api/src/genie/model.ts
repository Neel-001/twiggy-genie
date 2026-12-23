import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

export function loadGenieModel(
  env: NodeJS.ProcessEnv,
): LanguageModel | undefined {
  const key = (env.GOOGLE_GENERATIVE_AI_API_KEY ?? env.GEMINI_API_KEY)?.trim();
  if (!key) return undefined;
  return createGoogleGenerativeAI({ apiKey: key })(
    env.GENIE_MODEL ?? "gemini-3.5-flash-lite",
  );
}
