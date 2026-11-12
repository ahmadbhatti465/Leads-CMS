import "server-only";
import type { AiProvider } from "@leadflow/db";

export const PROVIDERS: Record<AiProvider, { label: string; keyPrefix: string; docsUrl: string; keysUrl: string }> = {
  OPENAI: {
    label: "OpenAI",
    keyPrefix: "sk-",
    docsUrl: "https://platform.openai.com/docs/models",
    keysUrl: "https://platform.openai.com/api-keys",
  },
  GEMINI: {
    label: "Google Gemini",
    keyPrefix: "AI",
    docsUrl: "https://ai.google.dev/gemini-api/docs/models",
    keysUrl: "https://aistudio.google.com/apikey",
  },
  ANTHROPIC: {
    label: "Anthropic Claude",
    keyPrefix: "sk-ant-",
    docsUrl: "https://docs.anthropic.com/en/docs/about-claude/models",
    keysUrl: "https://console.anthropic.com/settings/keys",
  },
  OPENCODE: {
    label: "OpenCode Zen",
    keyPrefix: "sk-",
    docsUrl: "https://opencode.ai/docs/zen/",
    keysUrl: "https://opencode.ai/auth",
  },
};

/** OpenCode Zen's OpenAI-compatible gateway; the agents service uses the same base URL. */
export const OPENCODE_BASE_URL = "https://opencode.ai/inference/openai/v1";

export type TestResult = { ok: boolean; message: string; models: string[] };

/** Turns provider HTTP errors into messages a non-developer can act on. */
export function explainProviderError(provider: AiProvider, status: number, body: string): string {
  const name = PROVIDERS[provider].label;
  const lower = body.toLowerCase();
  if (status === 401 || lower.includes("invalid api key") || lower.includes("api_key_invalid"))
    return `Your ${name} key is invalid. Check that you copied the whole key.`;
  if (status === 403) return `Your ${name} key doesn't have permission for this (403).`;
  if (status === 402 || lower.includes("insufficient_quota") || lower.includes("credit balance"))
    return `Your ${name} account is out of credit. Add billing/credits on the provider's site.`;
  if (status === 429) return `${name} rate limit hit, or the account is out of credit. Wait a minute or check billing.`;
  if (status >= 500) return `${name} is having problems right now (${status}). Try again shortly.`;
  return `${name} returned an error (${status}).`;
}

/**
 * Validates a key by listing models (a free call on every provider) and returns
 * the chat-capable model ids, so the user can pick current names instead of guessing.
 */
export async function testProviderKey(provider: AiProvider, apiKey: string): Promise<TestResult> {
  const signal = AbortSignal.timeout(15_000);
  let res: Response;
  try {
    if (provider === "OPENAI") {
      res = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${apiKey}` }, signal });
    } else if (provider === "GEMINI") {
      res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
        headers: { "x-goog-api-key": apiKey },
        signal,
      });
    } else if (provider === "OPENCODE") {
      // Listing works without a key but returns 401 for a bad one, so this still validates it.
      res = await fetch(`${OPENCODE_BASE_URL}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal });
    } else {
      res = await fetch("https://api.anthropic.com/v1/models?limit=100", {
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        signal,
      });
    }
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    return {
      ok: false,
      message: timedOut ? "Connection timed out after 15s." : `Couldn't reach ${PROVIDERS[provider].label}. Check your internet connection.`,
      models: [],
    };
  }

  const text = await res.text();
  if (!res.ok) return { ok: false, message: explainProviderError(provider, res.status, text), models: [] };

  let models: string[] = [];
  try {
    const json = JSON.parse(text);
    if (provider === "GEMINI") {
      models = (json.models ?? [])
        .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m: { name: string }) => m.name.replace(/^models\//, ""));
    } else {
      models = (json.data ?? []).map((m: { id: string }) => m.id);
      if (provider === "OPENAI") {
        // Keep text-generation models; drop embeddings, audio, image, moderation, etc.
        models = models.filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/(audio|realtime|tts|transcribe|image|search|embedding)/.test(id));
      } else if (provider === "OPENCODE") {
        models = (json.data ?? []).filter((m: { type?: string }) => !m.type || m.type === "chat").map((m: { id: string }) => m.id);
      }
    }
  } catch {
    // Listing parsed badly but the key worked — still a success.
  }
  models.sort().reverse();
  return { ok: true, message: `Connected. ${models.length} models available.`, models };
}
