import type { Metadata } from "next";
import { prisma, AGENT_NAMES, DEFAULT_MODELS, type AiProvider } from "@leadflow/db";
import { PROVIDERS } from "@/lib/ai-providers";
import { getSettings, requireUserId } from "@/lib/session";
import { maskSecret } from "@/lib/utils";
import { AiSettings, type ProviderView } from "./ai-settings";

export const metadata: Metadata = { title: "AI providers" };

export default async function AiSettingsPage() {
  const userId = await requireUserId();
  const [settings, keys] = await Promise.all([
    getSettings(userId),
    // Never select the ciphertext here — only display metadata leaves the server.
    prisma.apiKey.findMany({
      where: { userId },
      select: { provider: true, last4: true, lastTestOk: true, lastTestMsg: true, lastTestedAt: true },
    }),
  ]);

  const providers: ProviderView[] = (Object.keys(PROVIDERS) as AiProvider[]).map((p) => {
    const k = keys.find((x) => x.provider === p);
    return {
      provider: p,
      label: PROVIDERS[p].label,
      keysUrl: PROVIDERS[p].keysUrl,
      docsUrl: PROVIDERS[p].docsUrl,
      masked: k ? maskSecret(PROVIDERS[p].keyPrefix, k.last4) : null,
      lastTestOk: k?.lastTestOk ?? null,
      lastTestMsg: k?.lastTestMsg ?? null,
      lastTestedAt: k?.lastTestedAt?.toISOString() ?? null,
    };
  });

  const savedModels = (settings.defaultModels ?? {}) as Partial<Record<AiProvider, string>>;
  const overrides = (settings.agentOverrides ?? {}) as Record<string, { provider?: AiProvider | ""; model?: string }>;

  return (
    <AiSettings
      providers={providers}
      prefs={{
        defaultProvider: settings.defaultProvider,
        defaultModels: {
          OPENAI: savedModels.OPENAI || DEFAULT_MODELS.OPENAI,
          GEMINI: savedModels.GEMINI || DEFAULT_MODELS.GEMINI,
          ANTHROPIC: savedModels.ANTHROPIC || DEFAULT_MODELS.ANTHROPIC,
          OPENCODE: savedModels.OPENCODE || DEFAULT_MODELS.OPENCODE,
        },
        agentOverrides: Object.fromEntries(
          AGENT_NAMES.map((a) => [a, { provider: overrides[a]?.provider ?? "", model: overrides[a]?.model ?? "" }]),
        ),
        monthlyBudgetUsd: settings.monthlyBudgetUsd ? Number(settings.monthlyBudgetUsd) : "",
        budgetHardStop: settings.budgetHardStop,
      }}
    />
  );
}
