import type { AiProvider } from './types.ts';

export type AiProviderSource = AiProvider | 'poisson' | null | undefined;

export function getAiProviderLabel(provider: AiProviderSource): string {
  switch (provider) {
    case 'gemini':
      return 'Gemini';
    case 'groq':
      return 'Groq';
    case 'cloudflare':
      return 'Cloudflare Workers AI';
    case 'openrouter':
      return 'OpenRouter';
    case 'poisson':
      return 'Poisson فقط';
    default:
      return 'غير محدد';
  }
}

export function formatMarketPercent(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value.toFixed(1)}%`;
}
