/**
 * Pure rules for the optional AI features switch (Settings → AI features).
 * No IO, so settings.ts and settingsTransfer.ts can both use it.
 */
import type { LlmProvider } from "./llmProviders";

/** Only an explicit `false` turns AI off; every loaded Settings carries a boolean. */
export function isAiOn(settings: { aiEnabled?: boolean }): boolean {
  return settings.aiEnabled !== false;
}

/** Whether any provider is set up well enough to have served a request. Decides
 * the switch for installs that predate it: they keep AI, new installs start off. */
export function hasUsableProvider(providers: readonly LlmProvider[]): boolean {
  return providers.some((p) => {
    const model = p.model.trim() || p.visionModel.trim();
    // Relais has a built-in loopback URL, OmniRoute a built-in model.
    if (p.id === "relais") return model !== "";
    if (p.id === "omniroute") return p.baseUrl.trim() !== "";
    return p.baseUrl.trim() !== "" && model !== "";
  });
}
