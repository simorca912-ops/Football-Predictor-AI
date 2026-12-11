/**
 * Market-level engine routing contract.
 *
 * This is an isolated structure layer only. It does not alter prediction
 * generation or the production Poisson implementation. Every market defaults
 * to the immutable original Poisson reference. Research candidates remain
 * non-routable until their one-time reserved evaluation and prospective
 * confirmation are complete.
 */

export const MARKET_ENGINE_KEYS = [
  'homeWin',
  'awayWin',
  'btts',
  'over25',
  'under25',
  'exactScoreTop5',
] as const;

export type MarketEngineKey = (typeof MARKET_ENGINE_KEYS)[number];

export const MARKET_ENGINE_LABELS: Record<MarketEngineKey, string> = {
  homeWin: 'فوز المحلي',
  awayWin: 'فوز الزائر',
  btts: 'كلا الفريقين يسجل',
  over25: 'أكثر من 2.5',
  under25: 'أقل من 2.5',
  exactScoreTop5: 'أفضل 5 نتائج دقيقة',
};

export const ENGINE_IDS = [
  'original-poisson',
  'engine-c-nb-r6',
  'scoreline-b',
  'scoreline-c',
  'fitted-nb',
  'com-poisson',
] as const;

export type MarketEngineId = (typeof ENGINE_IDS)[number];

export interface EngineDefinition {
  id: MarketEngineId;
  label: string;
  version: string;
  status: 'production-reference' | 'research-frozen';
  productionRoutable: boolean;
  note: string;
}

export const MARKET_ENGINE_REGISTRY: Record<MarketEngineId, EngineDefinition> = {
  'original-poisson': {
    id: 'original-poisson',
    label: 'Poisson الأصلي',
    version: 'production-reference',
    status: 'production-reference',
    productionRoutable: true,
    note: 'المرجع الثابت. لا تتغير معادلاته أو احتمالاته.',
  },
  'engine-c-nb-r6': {
    id: 'engine-c-nb-r6',
    label: 'Engine C (NB r=6)',
    version: 'r=6',
    status: 'research-frozen',
    productionRoutable: false,
    note: 'نسخة بحثية مجمدة، تنتظر اختبار مجموعة 500 والتأكيد المستقبلي.',
  },
  'scoreline-b': {
    id: 'scoreline-b',
    label: 'Scoreline B',
    version: 'ridge=0.5',
    status: 'research-frozen',
    productionRoutable: false,
    note: 'نسخة بحثية مجمدة، تنتظر اختبار مجموعة 500 والتأكيد المستقبلي.',
  },
  'scoreline-c': {
    id: 'scoreline-c',
    label: 'Scoreline C',
    version: 'ridge=0.5 + 1-1 indicator',
    status: 'research-frozen',
    productionRoutable: false,
    note: 'نسخة بحثية مجمدة، تنتظر اختبار مجموعة 500 والتأكيد المستقبلي.',
  },
  'fitted-nb': {
    id: 'fitted-nb',
    label: 'Fitted NB',
    version: 'phiHome=0.005; phiAway=0.045',
    status: 'research-frozen',
    productionRoutable: false,
    note: 'نسخة بحثية مجمدة، تنتظر اختبار مجموعة 500 والتأكيد المستقبلي.',
  },
  'com-poisson': {
    id: 'com-poisson',
    label: 'COM-Poisson',
    version: 'nuHome=1.00; nuAway=0.90',
    status: 'research-frozen',
    productionRoutable: false,
    note: 'نسخة بحثية مجمدة، تنتظر اختبار مجموعة 500 والتأكيد المستقبلي.',
  },
};

export type MarketEngineSelections = Record<MarketEngineKey, MarketEngineId>;

export const DEFAULT_MARKET_ENGINE_SELECTIONS: MarketEngineSelections = {
  homeWin: 'original-poisson',
  awayWin: 'original-poisson',
  btts: 'original-poisson',
  over25: 'original-poisson',
  under25: 'original-poisson',
  exactScoreTop5: 'original-poisson',
};

/**
 * Keep requested preferences separate from the live route. This lets the UI
 * remember a future choice without accidentally activating an unvalidated
 * challenger in production.
 */
export function resolveProductionEngine(
  market: MarketEngineKey,
  selections: Partial<MarketEngineSelections> | null | undefined,
): MarketEngineId {
  const requested = selections?.[market] ?? 'original-poisson';
  const candidate = MARKET_ENGINE_REGISTRY[requested];
  return candidate?.productionRoutable ? requested : 'original-poisson';
}
