import { ArrowRight, BarChart3, Clock3, Goal, Lightbulb, ShieldCheck, Sparkles, Trophy } from 'lucide-react';
import type { PredictionResponse, PoissonPrediction } from '../shared/types.ts';
import { calculateTeamHalfMarketProbabilities, splitLambdaByHalf } from '../shared/halfMarketCalculations.ts';
import { DIXON_COLES_MIN_LOW_SCORE_SAMPLE, DIXON_COLES_MIN_SAMPLE } from '../shared/dixonColes.ts';
import { formatMarketPercent, getAiProviderLabel } from '../shared/marketDisplay.ts';

type ScoreEvent = (homeGoals: number, awayGoals: number) => boolean;
type MarketRow = { key: string; label: string; poisson: number | null; ai: number | null; enhanced?: number | null };

function pmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  let factorial = 1;
  for (let i = 2; i <= k; i += 1) factorial *= i;
  return Math.exp(-lambda) * Math.pow(lambda, k) / factorial;
}

function probability(homeLambda: number, awayLambda: number, predicate: ScoreEvent): number {
  let value = 0;
  for (let h = 0; h <= 12; h += 1) {
    for (let a = 0; a <= 12; a += 1) {
      if (predicate(h, a)) value += pmf(h, homeLambda) * pmf(a, awayLambda);
    }
  }
  return Number((Math.max(0, Math.min(1, value)) * 100).toFixed(1));
}

function marketSet(homeName: string, awayName: string, h: number, a: number): MarketRow[][] {
  const p = (test: ScoreEvent) => probability(h, a, test);
  return [
    [
      { key: 'home', label: `فوز ${homeName}`, poisson: p((x,y)=>x>y), ai: null },
      { key: 'draw', label: 'التعادل', poisson: p((x,y)=>x===y), ai: null },
      { key: 'away', label: `فوز ${awayName}`, poisson: p((x,y)=>x<y), ai: null },
    ],
    [
      { key: 'o15', label: 'أكثر من 1.5 هدف', poisson: p((x,y)=>x+y>=2), ai: null },
      { key: 'u15', label: 'أقل من 1.5 هدف', poisson: p((x,y)=>x+y<=1), ai: null },
      { key: 'o25', label: 'أكثر من 2.5 هدف', poisson: p((x,y)=>x+y>=3), ai: null },
      { key: 'u25', label: 'أقل من 2.5 هدف', poisson: p((x,y)=>x+y<=2), ai: null },
      { key: 'o35', label: 'أكثر من 3.5 هدف', poisson: p((x,y)=>x+y>=4), ai: null },
      { key: 'u35', label: 'أقل من 3.5 هدف', poisson: p((x,y)=>x+y<=3), ai: null },
    ],
    [
      { key: 'btts', label: 'الفريقان يسجلان: نعم', poisson: p((x,y)=>x>0&&y>0), ai: null },
      { key: 'nobtts', label: 'الفريقان لا يسجلان معاً', poisson: p((x,y)=>x===0||y===0), ai: null },
    ],
    [
      { key: 'hw-o25', label: `${homeName} يفوز + أكثر من 2.5`, poisson: p((x,y)=>x>y&&x+y>=3), ai: null },
      { key: 'hw-u25', label: `${homeName} يفوز + أقل من 2.5`, poisson: p((x,y)=>x>y&&x+y<=2), ai: null },
      { key: 'hw-u35', label: `${homeName} يفوز + أقل من 3.5`, poisson: p((x,y)=>x>y&&x+y<=3), ai: null },
      { key: 'aw-o25', label: `${awayName} يفوز + أكثر من 2.5`, poisson: p((x,y)=>x<y&&x+y>=3), ai: null },
      { key: 'aw-u25', label: `${awayName} يفوز + أقل من 2.5`, poisson: p((x,y)=>x<y&&x+y<=2), ai: null },
      { key: 'aw-u35', label: `${awayName} يفوز + أقل من 3.5`, poisson: p((x,y)=>x<y&&x+y<=3), ai: null },
    ],
  ];
}

function halfLambdas(data: PredictionResponse, poisson: PoissonPrediction) {
  const home = data.home.halfTimeStats;
  const away = data.away.halfTimeStats;
  if (!home?.available || !away?.available) return null;

  const homeSplit = splitLambdaByHalf(
    poisson.lambdaHome,
    home.avg1HGoalsFor!,
    away.avg1HGoalsAgainst!
  );
  const awaySplit = splitLambdaByHalf(
    poisson.lambdaAway,
    away.avg1HGoalsFor!,
    home.avg1HGoalsAgainst!
  );
  if (!homeSplit || !awaySplit) return null;

  return {
    firstHome: homeSplit.first,
    firstAway: awaySplit.first,
    secondHome: homeSplit.second,
    secondAway: awaySplit.second,
  };
}

function addHalfMarkets(rows: MarketRow[][], home: string, away: string, lambdas: ReturnType<typeof halfLambdas>) {
  const unavailable = (tag: string) => rows.push([
    { key: `${tag}-o05`, label: 'أكثر من 0.5 هدف', poisson: null, ai: null },
    { key: `${tag}-u05`, label: 'أقل من 0.5 هدف', poisson: null, ai: null },
    { key: `${tag}-o15`, label: 'أكثر من 1.5 هدف', poisson: null, ai: null },
    { key: `${tag}-u15`, label: 'أقل من 1.5 هدف', poisson: null, ai: null },
    { key: `${tag}-either-score`, label: 'أي فريق يسجل في الشوط', poisson: null, ai: null },
    ...(tag === 'fh' ? [
      { key: 'fh-home-score', label: `${home} يسجل في الشوط الأول`, poisson: null, ai: null },
      { key: 'fh-away-score', label: `${away} يسجل في الشوط الأول`, poisson: null, ai: null },
    ] : []),
  ]);
  if (!lambdas) {
    unavailable('fh');
    unavailable('sh');
    return;
  }
  const half = (h: number, a: number, tag: string) => {
    const p = (test: ScoreEvent) => probability(h, a, test);
    rows.push([
      { key: `${tag}-o05`, label: 'أكثر من 0.5 هدف', poisson: p((x,y)=>x+y>=1), ai: null },
      { key: `${tag}-u05`, label: 'أقل من 0.5 هدف', poisson: p((x,y)=>x+y===0), ai: null },
      { key: `${tag}-o15`, label: 'أكثر من 1.5 هدف', poisson: p((x,y)=>x+y>=2), ai: null },
      { key: `${tag}-u15`, label: 'أقل من 1.5 هدف', poisson: p((x,y)=>x+y<=1), ai: null },
      { key: `${tag}-either-score`, label: 'أي فريق يسجل في الشوط', poisson: p((x,y)=>x+y>0), ai: null },
      ...(tag === 'fh' ? [
        { key: 'fh-home-score', label: `${home} يسجل في الشوط الأول`, poisson: p((x,y)=>x>0), ai: null },
        { key: 'fh-away-score', label: `${away} يسجل في الشوط الأول`, poisson: p((x,y)=>y>0), ai: null },
      ] : []),
    ]);
  };
  half(lambdas.firstHome, lambdas.firstAway, 'fh');
  half(lambdas.secondHome, lambdas.secondAway, 'sh');
}

function attachAi(rows: MarketRow[][], aiPoisson: PoissonPrediction | undefined, ratios: ReturnType<typeof halfLambdas>, official: PoissonPrediction) {
  if (!aiPoisson) return;
  const aiRows = marketSet('', '', aiPoisson.lambdaHome, aiPoisson.lambdaAway);
  const keys = ['home','draw','away','o15','u15','o25','u25','o35','u35','btts','nobtts','hw-o25','hw-u25','hw-u35','aw-o25','aw-u25','aw-u35'];
  const values = new Map<string, number>();
  aiRows.flat().forEach((row, i) => values.set(keys[i], row.poisson ?? 0));
  rows.flat().forEach((row) => {
    const value = values.get(row.key);
    if (value !== undefined) row.ai = value;
  });
  if (ratios) {
    const full = Math.max(0.01, official.lambdaHome + official.lambdaAway);
    const ratio = Math.min(0.75, Math.max(0.25, (ratios.firstHome + ratios.firstAway) / full));
    const aiFirstHome = aiPoisson.lambdaHome * ratio;
    const aiFirstAway = aiPoisson.lambdaAway * ratio;
    const aiSecondHome = aiPoisson.lambdaHome - aiFirstHome;
    const aiSecondAway = aiPoisson.lambdaAway - aiFirstAway;
    const halfValues = (h: number, a: number) => [
      probability(h,a,(x,y)=>x+y>=1), probability(h,a,(x,y)=>x+y===0),
      probability(h,a,(x,y)=>x+y>=2), probability(h,a,(x,y)=>x+y<=1),
      probability(h,a,(x,y)=>x+y>0), probability(h,a,(x,y)=>x>0), probability(h,a,(x,y)=>y>0),
    ];
    const fh = halfValues(aiFirstHome, aiFirstAway);
    const sh = halfValues(aiSecondHome, aiSecondAway);
    rows.flat().forEach((row) => {
      const match = row.key.match(/^(fh|sh)-(o05|u05|o15|u15|either-score|home-score|away-score)$/);
      if (match) {
        const list = match[1] === 'fh' ? fh : sh;
        const idx = ['o05','u05','o15','u15','either-score','home-score','away-score'].indexOf(match[2]);
        if (idx >= 0 && list[idx] !== undefined) row.ai = list[idx];
      }
    });
  }
}

function requestedTeamMarkets(
  home: string,
  away: string,
  halves: ReturnType<typeof halfLambdas>,
  official: PoissonPrediction,
  aiPoisson?: PoissonPrediction
): MarketRow[] {
  if (!halves) {
    return [
      { key: 'home-both-halves-yes', label: `${home} يسجل في كلا الشوطين: نعم`, poisson: null, ai: null },
      { key: 'home-both-halves-no', label: `${home} يسجل في كلا الشوطين: لا`, poisson: null, ai: null },
      { key: 'away-both-halves-yes', label: `${away} يسجل في كلا الشوطين: نعم`, poisson: null, ai: null },
      { key: 'away-both-halves-no', label: `${away} يسجل في كلا الشوطين: لا`, poisson: null, ai: null },
      { key: 'home-win-either-half-yes', label: `${home} يفوز في أحد الشوطين: نعم`, poisson: null, ai: null },
      { key: 'home-win-either-half-no', label: `${home} يفوز في أحد الشوطين: لا`, poisson: null, ai: null },
      { key: 'away-win-either-half-yes', label: `${away} يفوز في أحد الشوطين: نعم`, poisson: null, ai: null },
      { key: 'away-win-either-half-no', label: `${away} يفوز في أحد الشوطين: لا`, poisson: null, ai: null },
      { key: 'home-second-score-yes', label: `${home} يسجل في الشوط الثاني: نعم`, poisson: null, ai: null },
      { key: 'home-second-score-no', label: `${home} يسجل في الشوط الثاني: لا`, poisson: null, ai: null },
      { key: 'away-second-score-yes', label: `${away} يسجل في الشوط الثاني: نعم`, poisson: null, ai: null },
      { key: 'away-second-score-no', label: `${away} يسجل في الشوط الثاني: لا`, poisson: null, ai: null },
    ];
  }

  const poissonValues = calculateTeamHalfMarketProbabilities(
    halves.firstHome,
    halves.firstAway,
    halves.secondHome,
    halves.secondAway
  );

  let aiValues: number[] | null = null;
  if (aiPoisson) {
    const homeRatio = halves.firstHome / Math.max(0.01, official.lambdaHome);
    const awayRatio = halves.firstAway / Math.max(0.01, official.lambdaAway);
    const aiFirstHome = aiPoisson.lambdaHome * homeRatio;
    const aiFirstAway = aiPoisson.lambdaAway * awayRatio;
    const aiSecondHome = Math.max(0, aiPoisson.lambdaHome - aiFirstHome);
    const aiSecondAway = Math.max(0, aiPoisson.lambdaAway - aiFirstAway);
    const aiValuesForHalves = calculateTeamHalfMarketProbabilities(
      aiFirstHome,
      aiFirstAway,
      aiSecondHome,
      aiSecondAway
    );
    aiValues = aiValuesForHalves;
  }

  const labels = [
    [`${home} يسجل في كلا الشوطين: نعم`, `${home} يسجل في كلا الشوطين: لا`],
    [`${away} يسجل في كلا الشوطين: نعم`, `${away} يسجل في كلا الشوطين: لا`],
    [`${home} يفوز في أحد الشوطين: نعم`, `${home} يفوز في أحد الشوطين: لا`],
    [`${away} يفوز في أحد الشوطين: نعم`, `${away} يفوز في أحد الشوطين: لا`],
    [`${home} يسجل في الشوط الثاني: نعم`, `${home} يسجل في الشوط الثاني: لا`],
    [`${away} يسجل في الشوط الثاني: نعم`, `${away} يسجل في الشوط الثاني: لا`],
  ];
  const keys = [
    ['home-both-halves-yes','home-both-halves-no'],
    ['away-both-halves-yes','away-both-halves-no'],
    ['home-win-either-half-yes','home-win-either-half-no'],
    ['away-win-either-half-yes','away-win-either-half-no'],
    ['home-second-score-yes','home-second-score-no'],
    ['away-second-score-yes','away-second-score-no'],
  ];
  return labels.flatMap((pair, groupIndex) => pair.map((label, optionIndex) => {
    const index = groupIndex * 2 + optionIndex;
    return { key: keys[groupIndex][optionIndex], label, poisson: poissonValues[index], ai: aiValues?.[index] ?? null };
  }));
}

const groups = [
  { title: 'نتيجة المباراة', icon: Trophy },
  { title: 'مجموع الأهداف', icon: Goal },
  { title: 'تسجيل الفريقين', icon: ShieldCheck },
  { title: 'فوز الفريق مع مجموع الأهداف', icon: BarChart3 },
  { title: 'أسواق الشوط الأول', icon: Clock3 },
  { title: 'أسواق الشوط الثاني', icon: Clock3 },
  { title: 'أسواق التسجيل والفوز حسب الفريق', icon: Sparkles },
];

function MarketCard({ row }: { row: MarketRow }) {
  return <article className="rounded-xl border border-slate-700/80 bg-[#111b2c] p-3 min-w-0">
    <p className="text-xs sm:text-sm text-slate-200 leading-relaxed min-h-9">{row.label}</p>
    <div className="mt-2 grid grid-cols-3 gap-1.5 items-end">
      <div className="min-w-0"><span className="block text-[9px] text-slate-400">Poisson</span><strong className="block whitespace-nowrap font-num tabular-nums text-sm sm:text-lg leading-tight tracking-tight text-sky-400">{formatMarketPercent(row.poisson)}</strong></div>
      <div className="min-w-0"><span className="block text-[9px] text-amber-300">تصحيح</span><strong className="block whitespace-nowrap font-num tabular-nums text-sm sm:text-lg leading-tight tracking-tight text-amber-300">{formatMarketPercent(row.enhanced)}</strong></div>
      {row.ai !== null ? <div className="min-w-0 text-left"><span className="block text-[9px] text-emerald-300">AI*</span><strong className="block whitespace-nowrap font-num tabular-nums text-sm sm:text-lg leading-tight tracking-tight text-emerald-400">{formatMarketPercent(row.ai)}</strong></div> : <div />}
    </div>
  </article>;
}

export function BettingMarketsPage({ data, onBack }: { data: PredictionResponse; onBack: () => void }) {
  const homeName = data.home.team.nameAr;
  const awayName = data.away.team.nameAr;
  const rows = marketSet(homeName, awayName, data.poisson.lambdaHome, data.poisson.lambdaAway);
  const base = data.poisson.unifiedMarkets;
  const enhanced = data.enhancedMarketModel?.available ? data.enhancedMarketModel.markets : null;
  if (enhanced) {
    const enhancedValues: Record<string, number> = {
      home: enhanced.home, draw: enhanced.draw, away: enhanced.away,
      o15: enhanced.o15, u15: enhanced.u15, o25: enhanced.o25, u25: enhanced.u25,
      o35: enhanced.o35, u35: enhanced.u35, btts: enhanced.btts, nobtts: enhanced.noBtts,
      'hw-o25': enhanced.hwO25, 'hw-u25': enhanced.hwU25, 'hw-u35': enhanced.hwU35,
      'aw-o25': enhanced.awO25, 'aw-u25': enhanced.awU25, 'aw-u35': enhanced.awU35,
    };
    rows.flat().forEach((row) => { row.enhanced = enhancedValues[row.key] ?? null; });
  }
  rows[0][0].poisson = data.poisson.homeWinProb;
  rows[0][1].poisson = data.poisson.drawProb;
  rows[0][2].poisson = data.poisson.awayWinProb;
  rows[1][0].poisson = base?.over15Prob ?? rows[1][0].poisson;
  rows[1][1].poisson = base?.under15Prob ?? rows[1][1].poisson;
  rows[1][2].poisson = data.poisson.over25Prob;
  rows[1][3].poisson = base?.under25Prob ?? (100 - data.poisson.over25Prob);
  rows[1][4].poisson = base ? 100 - base.under35Prob : rows[1][4].poisson;
  rows[1][5].poisson = base?.under35Prob ?? rows[1][5].poisson;
  rows[2][0].poisson = data.poisson.bttsYesProb;
  rows[2][1].poisson = data.poisson.bttsNoProb;

  const halves = halfLambdas(data, data.poisson);
  addHalfMarkets(rows, homeName, awayName, halves);
  attachAi(rows, data.aiAnalysis?.aiPoisson, halves, data.poisson);
  rows.push(requestedTeamMarkets(homeName, awayName, halves, data.poisson, data.aiAnalysis?.aiPoisson));

  const aiAvailable = Boolean(data.aiAnalysis?.aiPoisson);
  const aiProvider = data.aiAnalysis?.provider ?? data.aiStatus?.provider ?? (aiAvailable ? 'gemini' : 'poisson');
  const aiProviderLabel = getAiProviderLabel(aiProvider);
  const aiModelName = data.aiAnalysis?.modelName ?? data.aiStatus?.modelName ?? null;
  const aiFallbackReason = data.aiAnalysis?.fallbackReason ?? data.aiStatus?.fallbackReason ?? null;
  const dixonModel = data.enhancedMarketModel;
  const dixonEligibilityNote = !dixonModel
    ? null
    : dixonModel.available
      ? 'العينة مستوفية للشروط والتصحيح متاح.'
      : dixonModel.sampleSize < DIXON_COLES_MIN_SAMPLE
        ? 'عدد المباريات المكتملة ما زال أقل من الحد المطلوب.'
        : dixonModel.lowScoreSampleSize < DIXON_COLES_MIN_LOW_SCORE_SAMPLE
          ? 'عدد النتائج المنخفضة ما زال أقل من الحد المطلوب.'
          : 'الأعداد كافية، لكن المعايرة لم تنتج تصحيحاً صالحاً لهذه المباراة.';
  return <div className="space-y-4" dir="rtl">
    <button onClick={onBack} className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-[#111827] px-4 py-2.5 text-sm text-slate-200"><ArrowRight className="h-4 w-4"/>العودة إلى تحليل المباراة</button>
    <header className="rounded-2xl border border-slate-700 bg-gradient-to-br from-[#17243a] to-[#0c1321] p-5">
      <div className="flex items-center justify-between gap-3"><div><p className="text-xs text-slate-400">{data.league.nameAr}</p><h1 className="mt-1 text-xl font-extrabold text-white">🎯 أسواق الرهان</h1><p className="mt-1 text-sm text-slate-300">{homeName} <span className="text-slate-500">ضد</span> {awayName}</p></div><Sparkles className="h-8 w-8 text-emerald-400"/></div>
      <div className="mt-4 flex flex-wrap gap-3 text-[11px]"><span className="rounded-full bg-sky-400/10 px-3 py-1.5 text-sky-300">Poisson: الحساب الأصلي</span><span className={`rounded-full px-3 py-1.5 ${enhanced?'bg-amber-400/10 text-amber-200':'bg-slate-700/60 text-slate-400'}`}>{enhanced?'Dixon-Coles: معايرة تاريخية متاحة':'Dixon-Coles: عينة تاريخية غير كافية'}</span><span className={`rounded-full px-3 py-1.5 ${aiAvailable?'bg-emerald-400/10 text-emerald-300':'bg-slate-700/60 text-slate-400'}`}>{aiAvailable?`AI: ${aiProviderLabel}`:'AI: غير متاح، Poisson فقط'}</span></div>
      {aiAvailable && aiModelName && <p className="mt-3 text-xs text-slate-300">النموذج المستخدم: <span dir="ltr" className="font-num">{aiModelName}</span></p>}
      {aiFallbackReason && <p className="mt-2 text-xs leading-relaxed text-amber-200">سبب التحويل إلى المحرك المستخدم: {aiFallbackReason}</p>}
      {dixonModel && <div className="mt-3 rounded-xl border border-slate-700/70 bg-slate-950/30 p-3 text-xs leading-relaxed text-slate-300"><p className="font-semibold text-slate-100">عينة Dixon-Coles التاريخية</p><p className="mt-1">المباريات المكتملة: <span className="font-num">{dixonModel.sampleSize}/{DIXON_COLES_MIN_SAMPLE}</span> · النتائج المنخفضة: <span className="font-num">{dixonModel.lowScoreSampleSize}/{DIXON_COLES_MIN_LOW_SCORE_SAMPLE}</span></p><p className="mt-1">{dixonEligibilityNote}</p></div>}
      {data.enhancedMarketModel && <p className="mt-3 text-xs leading-relaxed text-slate-300">{data.enhancedMarketModel.note}</p>}
    </header>
    {!halves && <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-200">أسواق الشوطين ظاهرة، لكن نسبها غير متاحة لأن بيانات الأهداف حسب الأشواط غير مكتملة. لم نخمن أي نسبة.</div>}
    {groups.map((group,index)=>{const Icon=group.icon;const marketRows=rows[index];return <section key={group.title} className="space-y-3 rounded-2xl border border-slate-800 bg-[#0d1422] p-4"><h2 className="flex items-center gap-2 text-sm font-bold text-white"><Icon className="h-4 w-4 text-emerald-400"/>{group.title}</h2><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{marketRows?.map(row=><MarketCard key={row.key} row={row}/>)}</div></section>})}
    <footer className="flex items-start gap-3 rounded-2xl border border-sky-700/50 bg-sky-950/20 p-4 text-xs leading-relaxed text-slate-300"><Lightbulb className="h-5 w-5 shrink-0 text-amber-300"/><p>Poisson هو المرجع الرياضي الأصلي ونسبه لا تتغير. «محسّن» هو توزيع Dixon-Coles مستقل ولا يظهر إلا عند استيفاء شروط العينة. اسم المحرك المعروض يحدد من أنجز المراجعة النصية فعلياً. علامة AI* لا تعني احتمالاً مستقلاً: النسب المعروضة بجانبها مشتقة من Lambda المرجعية نفسها التي يستعملها Poisson، ولا يطلب عرضها اتصالاً جديداً. هذه احتمالات نموذجية وليست ضماناً للنتيجة.</p></footer>
  </div>;
}
