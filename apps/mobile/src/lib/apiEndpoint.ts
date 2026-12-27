/**
 * Endpoint differences between "OpenAI-compatible" providers. Pure.
 */

/** A base URL that already names its API version (`…/v1`, Gemini's
 * `…/v1beta/openai`) must not get another `/v1`. */
const VERSIONED_BASE = /\/v\d+(?:alpha|beta)?(?:\/openai)?$/;

export function apiUrl(baseUrl: string, path: "chat/completions" | "models"): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  return VERSIONED_BASE.test(base) ? `${base}/${path}` : `${base}/v1/${path}`;
}

export function isAnthropicUrl(url: string): boolean {
  return /^https?:\/\/api\.anthropic\.com(?:[:/]|$)/i.test(url.trim());
}

/** The model catalog request. Anthropic's is its native endpoint, which takes
 * `x-api-key` rather than a Bearer token and pages at 20 by default. */
export function modelsRequest(
  baseUrl: string,
  apiKey: string,
): { url: string; headers: Record<string, string> } {
  const url = apiUrl(baseUrl, "models");
  const key = apiKey.trim();
  if (isAnthropicUrl(url)) {
    return {
      url: `${url}?limit=1000`,
      headers: { "anthropic-version": "2023-06-01", ...(key ? { "x-api-key": key } : {}) },
    };
  }
  return { url, headers: key ? { Authorization: `Bearer ${key}` } : {} };
}

/** Claude 4.7+ answers 400 to `temperature: 0`, so it is left out there. */
export function deterministicParams(url: string): { temperature?: 0 } {
  return isAnthropicUrl(url) ? {} : { temperature: 0 };
}
