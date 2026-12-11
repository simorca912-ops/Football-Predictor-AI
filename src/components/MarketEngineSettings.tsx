import { useMemo, useState } from 'react';
import {
  DEFAULT_MARKET_ENGINE_SELECTIONS,
  ENGINE_IDS,
  MARKET_ENGINE_KEYS,
  MARKET_ENGINE_LABELS,
  MARKET_ENGINE_REGISTRY,
  type MarketEngineId,
  type MarketEngineKey,
  type MarketEngineSelections,
} from '../shared/marketEngineRouting.ts';

const STORAGE_KEY = 'simou-kora-market-engine-preferences-v1';

function loadSelections(): MarketEngineSelections {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MARKET_ENGINE_SELECTIONS };
    const saved = JSON.parse(raw) as Partial<MarketEngineSelections>;
    return Object.fromEntries(
      MARKET_ENGINE_KEYS.map((market) => [
        market,
        ENGINE_IDS.includes(saved[market] as MarketEngineId)
          ? saved[market]
          : 'original-poisson',
      ]),
    ) as MarketEngineSelections;
  } catch {
    return { ...DEFAULT_MARKET_ENGINE_SELECTIONS };
  }
}

const MARKET_HINTS: Record<MarketEngineKey, string> = {
  homeWin: 'احتمال فوز الفريق المستضيف.',
  awayWin: 'احتمال فوز الفريق الزائر.',
  btts: 'احتمال تسجيل الفريقين لهدف واحد على الأقل.',
  over25: 'احتمال تسجيل 3 أهداف أو أكثر.',
  under25: 'احتمال تسجيل هدفين أو أقل. مكمل رياضي لسوق أكثر من 2.5.',
  exactScoreTop5: 'ترتيب أفضل خمس نتائج دقيقة محتملة.',
};

export function MarketEngineSettings() {
  const [activeMarket, setActiveMarket] = useState<MarketEngineKey>('homeWin');
  const [selections, setSelections] = useState<MarketEngineSelections>(loadSelections);
  const activeEngine = useMemo(
    () => MARKET_ENGINE_REGISTRY[selections[activeMarket]],
    [activeMarket, selections],
  );

  const updateSelection = (engineId: MarketEngineId) => {
    const next = { ...selections, [activeMarket]: engineId };
    setSelections(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Keep the preference in memory when browser storage is unavailable.
    }
  };

  return (
    <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
      <div className="space-y-1">
        <h2 className="text-sm font-bold text-emerald-400">تخصيص محرك كل سوق</h2>
        <p className="text-xs text-slate-400">
          اختر المحرك البحثي المفضل لكل سوق. الاختيارات تُحفظ على هذا الجهاز، لكنها لا تغيّر التوقعات الحية قبل اجتياز الاختبار المستقبلي والموافقة على التفعيل.
        </p>
      </div>

      <div role="tablist" aria-label="أسواق التوقع" className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {MARKET_ENGINE_KEYS.map((market) => (
          <button
            key={market}
            type="button"
            role="tab"
            aria-selected={activeMarket === market}
            onClick={() => setActiveMarket(market)}
            className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold transition-colors cursor-pointer ${
              activeMarket === market
                ? 'bg-emerald-400 text-slate-950 border-emerald-300'
                : 'bg-[#090D16] text-slate-300 border-slate-700 hover:border-emerald-500/50'
            }`}
          >
            {MARKET_ENGINE_LABELS[market]}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-700 bg-[#090D16] p-3 sm:p-4 space-y-3">
        <div className="space-y-1">
          <p className="text-xs text-slate-400">السوق المختار</p>
          <p className="font-bold text-slate-100">{MARKET_ENGINE_LABELS[activeMarket]}</p>
          <p className="text-xs text-slate-400">{MARKET_HINTS[activeMarket]}</p>
        </div>

        <label className="block space-y-2">
          <span className="text-xs font-semibold text-slate-300">المحرك المفضل لهذا السوق</span>
          <select
            value={selections[activeMarket]}
            onChange={(event) => updateSelection(event.target.value as MarketEngineId)}
            className="w-full min-h-[44px] rounded-xl border border-slate-700 bg-[#111827] px-3 text-sm text-slate-100 outline-none focus:border-emerald-400"
          >
            {ENGINE_IDS.map((engineId) => {
              const engine = MARKET_ENGINE_REGISTRY[engineId];
              return (
                <option key={engineId} value={engineId}>
                  {engine.label}{engineId === 'original-poisson' ? ' (افتراضي)' : ' (بحثي)'}
                </option>
              );
            })}
          </select>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="rounded-lg border border-emerald-700/50 bg-emerald-950/20 p-3">
            <p className="text-[11px] text-emerald-300">المحرك الفعلي في التطبيق الآن</p>
            <p className="mt-1 text-sm font-bold text-emerald-200">Poisson الأصلي</p>
            <p className="mt-1 text-[11px] text-emerald-200/70">يبقى هو الافتراضي والمستعمل في التوقعات الحية.</p>
          </div>
          <div className="rounded-lg border border-slate-700 bg-[#111827] p-3">
            <p className="text-[11px] text-slate-400">الاختيار البحثي المحفوظ</p>
            <p className="mt-1 text-sm font-bold text-slate-100">{activeEngine.label}</p>
            <p className="mt-1 text-[11px] text-slate-400">{activeEngine.note}</p>
          </div>
        </div>
        <p role="status" className="text-[11px] text-amber-200/90">
          حماية مفعّلة: لا يمكن لأي محرك بحثي أن يستبدل Poisson في الإنتاج حالياً.
        </p>
      </div>
    </section>
  );
}
