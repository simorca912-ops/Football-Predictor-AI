import { ArrowRight, BarChart3, Clock3, Goal, Lightbulb, ShieldCheck, Sparkles, Trophy } from 'lucide-react';
import type { PredictionResponse, PoissonPrediction } from '../shared/types.ts';

type ScoreEvent = (homeGoals: number, awayGoals: number) => boolean;
type MarketRow = { key: string; label: string; poisson: number | null; ai: number | null };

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
  const firstHome = home?.available && away?.available && Number.isFinite(home.avg1HGoalsFor) && Number.isFinite(away.avg1HGoalsAgainst)
    ? (home.avg1HGoalsFor! + away.avg1HGoalsAgainst!) / 2 : null;
  const firstAway = home?.available && away?.available && Number.isFinite(away.avg1HGoalsFor) && Number.isFinite(home.avg1HGoalsAgainst)
    ? (away.avg1HGoalsFor! + home.avg1HGoalsAgainst!) / 2 : null;
  if (firstHome === null || firstAway === null) return null;
  const fhTotal = firstHome + firstAway;
  const fullTotal = Math.max(0.01, poisson.lambdaHome + poisson.lambdaAway);
  const ratio = Math.min(0.75, Math.max(0.25, fhTotal / fullTotal));
  const homeFirst = Math.min(poisson.lambdaHome, poisson.lambdaHome * ratio);
  const awayFirst = Math.min(poisson.lambdaAway, poisson.lambdaAway * ratio);
  return {
    firstHome: homeFirst,
    firstAway: awayFirst,
    secondHome: Math.max(0, poisson.lambdaHome - homeFirst),
    secondAway: Math.max(0, poisson.lambdaAway - awayFirst),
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

  const scoreChance = (lambda: number) => Number(((1 - Math.exp(-lambda)) * 100).toFixed(1));
  const complement = (value: number) => Number((100 - value).toFixed(1));
  const winHomeFirst = probability(halves.firstHome, halves.firstAway, (x,y)=>x>y);
  const winHomeSecond = probability(halves.secondHome, halves.secondAway, (x,y)=>x>y);
  const winAwayFirst = probability(halves.firstHome, halves.firstAway, (x,y)=>x<y);
  const winAwaySecond = probability(halves.secondHome, halves.secondAway, (x,y)=>x<y);
  const homeWinEither = complement(Number((((1-winHomeFirst/100)*(1-winHomeSecond/100))*100).toFixed(1)));
  const awayWinEither = complement(Number((((1-winAwayFirst/100)*(1-winAwaySecond/100))*100).toFixed(1)));
  const homeBoth = Number((scoreChance(halves.firstHome) * scoreChance(halves.secondHome) / 100).toFixed(1));
  const awayBoth = Number((scoreChance(halves.firstAway) * scoreChance(halves.secondAway) / 100).toFixed(1));
  const poissonValues = [
    homeBoth, complement(homeBoth), awayBoth, complement(awayBoth),
    homeWinEither, complement(homeWinEither), awayWinEither, complement(awayWinEither),
    scoreChance(halves.secondHome), complement(scoreChance(halves.secondHome)),
    scoreChance(halves.secondAway), complement(scoreChance(halves.secondAway)),
  ];

  let aiValues: number[] | null = null;
  if (aiPoisson) {
    const ratio = Math.min(0.75, Math.max(0.25, (halves.firstHome + halves.firstAway) / Math.max(0.01, official.lambdaHome + official.lambdaAway)));
    const aiFirstHome = aiPoisson.lambdaHome * ratio;
    const aiFirstAway = aiPoisson.lambdaAway * ratio;
    const aiSecondHome = aiPoisson.lambdaHome - aiFirstHome;
    const aiSecondAway = aiPoisson.lambdaAway - aiFirstAway;
    const aiWinHomeFirst = probability(aiFirstHome, aiFirstAway, (x,y)=>x>y);
    const aiWinHomeSecond = probability(aiSecondHome, aiSecondAway, (x,y)=>x>y);
    const aiWinAwayFirst = probability(aiFirstHome, aiFirstAway, (x,y)=>x<y);
    const aiWinAwaySecond = probability(aiSecondHome, aiSecondAway, (x,y)=>x<y);
    const aiHomeEither = complement(Number((((1-aiWinHomeFirst/100)*(1-aiWinHomeSecond/100))*100).toFixed(1)));
    const aiAwayEither = complement(Number((((1-aiWinAwayFirst/100)*(1-aiWinAwaySecond/100))*100).toFixed(1)));
    const aiHomeBoth = Number((scoreChance(aiFirstHome) * scoreChance(aiSecondHome) / 100).toFixed(1));
    const aiAwayBoth = Number((scoreChance(aiFirstAway) * scoreChance(aiSecondAway) / 100).toFixed(1));
    aiValues = [
      aiHomeBoth, complement(aiHomeBoth), aiAwayBoth, complement(aiAwayBoth),
      aiHomeEither, complement(aiHomeEither), aiAwayEither, complement(aiAwayEither),
      scoreChance(aiSecondHome), complement(scoreChance(aiSecondHome)),
      scoreChance(aiSecondAway), complement(scoreChance(aiSecondAway)),
    ];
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
    <div className="mt-2 flex items-end justify-between gap-2">
      <div><span className="block text-[10px] text-slate-400">Poisson</span><strong className="font-num text-xl text-sky-400">{row.poisson === null ? 'غير متاح' : `${row.poisson}%`}</strong></div>
      {row.ai !== null && <div className="text-left"><span className="block text-[10px] text-emerald-300">AI</span><strong className="font-num text-lg text-emerald-400">{row.ai}%</strong></div>}
    </div>
  </article>;
}

export function BettingMarketsPage({ data, onBack }: { data: PredictionResponse; onBack: () => void }) {
  const homeName = data.home.team.nameAr;
  const awayName = data.away.team.nameAr;
  const rows = marketSet(homeName, awayName, data.poisson.lambdaHome, data.poisson.lambdaAway);
  const base = data.poisson.unifiedMarkets;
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
  return <div className="space-y-4" dir="rtl">
    <button onClick={onBack} className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-[#111827] px-4 py-2.5 text-sm text-slate-200"><ArrowRight className="h-4 w-4"/>العودة إلى تحليل المباراة</button>
    <header className="rounded-2xl border border-slate-700 bg-gradient-to-br from-[#17243a] to-[#0c1321] p-5">
      <div className="flex items-center justify-between gap-3"><div><p className="text-xs text-slate-400">{data.league.nameAr}</p><h1 className="mt-1 text-xl font-extrabold text-white">🎯 أسواق الرهان</h1><p className="mt-1 text-sm text-slate-300">{homeName} <span className="text-slate-500">ضد</span> {awayName}</p></div><Sparkles className="h-8 w-8 text-emerald-400"/></div>
      <div className="mt-4 flex flex-wrap gap-3 text-[11px]"><span className="rounded-full bg-sky-400/10 px-3 py-1.5 text-sky-300">Poisson: حساب رياضي مجاني</span><span className={`rounded-full px-3 py-1.5 ${aiAvailable?'bg-emerald-400/10 text-emerald-300':'bg-slate-700/60 text-slate-400'}`}>{aiAvailable?'AI: تحليل محفوظ مع المباراة':'AI: غير متاح لهذا التحليل'}</span></div>
    </header>
    {!halves && <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-200">أسواق الشوطين ظاهرة، لكن نسبها غير متاحة لأن بيانات الأهداف حسب الأشواط غير مكتملة. لم نخمن أي نسبة.</div>}
    {groups.map((group,index)=>{const Icon=group.icon;const marketRows=rows[index];return <section key={group.title} className="space-y-3 rounded-2xl border border-slate-800 bg-[#0d1422] p-4"><h2 className="flex items-center gap-2 text-sm font-bold text-white"><Icon className="h-4 w-4 text-emerald-400"/>{group.title}</h2><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{marketRows?.map(row=><MarketCard key={row.key} row={row}/>)}</div></section>})}
    <footer className="flex items-start gap-3 rounded-2xl border border-sky-700/50 bg-sky-950/20 p-4 text-xs leading-relaxed text-slate-300"><Lightbulb className="h-5 w-5 shrink-0 text-amber-300"/><p>نسب Poisson محسوبة من توزيع الأهداف، ونسب AI مشتقة من توقعاته المحفوظة ضمن نفس تحليل المباراة. احتمالات الفوز في أحد الشوطين محسوبة كاحتمال الفوز في الشوط الأول أو الثاني على الأقل، مع افتراض استقلال توزيع هدفي الشوطين. هذه احتمالات نموذجية وليست ضماناً للنتيجة أو أسعار مراهنات.</p></footer>
  </div>;
}
