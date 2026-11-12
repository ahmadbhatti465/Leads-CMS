import "server-only";
import { prisma, DEFAULT_MODELS, type AgentName, type AiProvider } from "@leadflow/db";
import { decryptSecret } from "@/lib/crypto";
import { loadSettings } from "@/lib/settings";
import { assertWithinBudget } from "./usage";

export type ProviderPayload = { provider: AiProvider; model: string; api_key: string };

const ORDER: AiProvider[] = ["ANTHROPIC", "OPENAI", "GEMINI", "OPENCODE"];

/**
 * Ordered provider list for one agent: the per-agent override (or default) first, then every
 * other provider with a saved key as automatic fallback. Keys are decrypted here, server-side only.
 */
export async function resolveProviders(userId: string, agent: AgentName): Promise<ProviderPayload[]> {
  // Every AI call gets its keys here, so this is the one place the budget hard stop is enforced.
  await assertWithinBudget(userId);
  const [settings, keys] = await Promise.all([
    loadSettings(userId),
    prisma.apiKey.findMany({ where: { userId }, select: { provider: true, ciphertext: true, lastTestOk: true } }),
  ]);
  const models = { ...DEFAULT_MODELS, ...((settings.defaultModels ?? {}) as Partial<Record<AiProvider, string>>) };
  const override = ((settings.agentOverrides ?? {}) as Record<string, { provider?: AiProvider | ""; model?: string }>)[agent];

  const preferred: AiProvider = override?.provider || settings.defaultProvider;
  const preferredModel = (override?.provider && override.model) || models[preferred] || DEFAULT_MODELS[preferred];

  // Keys whose last test failed go last, so a known-bad key doesn't slow every call down.
  const ordered = [preferred, ...ORDER.filter((p) => p !== preferred)].sort((a, b) => {
    const bad = (p: AiProvider) => (keys.find((k) => k.provider === p)?.lastTestOk === false ? 1 : 0);
    return a === preferred ? -1 : b === preferred ? 1 : bad(a) - bad(b);
  });

  const out: ProviderPayload[] = [];
  for (const provider of ordered) {
    const key = keys.find((k) => k.provider === provider);
    if (!key) continue;
    try {
      out.push({
        provider,
        model: provider === preferred ? preferredModel : models[provider] || DEFAULT_MODELS[provider],
        api_key: decryptSecret(key.ciphertext),
      });
    } catch {
      // Undecryptable (ENCRYPTION_KEY changed) — skip; the AI settings page tells the user to re-enter it.
    }
  }
  return out;
}
