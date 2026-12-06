import { ArrowRight, BarChart3, Clock3, Goal, Lightbulb, ShieldCheck, Sparkles, Trophy } from 'lucide-react';
import type { PredictionResponse, PoissonPrediction } from '../shared/types.ts';

type ScoreEvent = (homeGoals: number, awayGoals: number) => boolean;
type MarketRow = { key: string; label: string; poisson: number | null; ai: number | null; note?: string };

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
  return { firstHome: homeFirst, firstAway: awayFirst, secondHome: Math.max(0, poisson.lambdaHome-homeFirst), secondAway: Math.max(0, poisson.lambdaAway-awayFirst) };
}

function addHalfMarkets(rows: MarketRow[][], home: string, away: string, lambdas: ReturnType<typeof halfLambdas>) {
  if (!lambdas) {
    const unavailable = (tag: string) => rows.push([
      {key:`${tag}-o05`,label:'أكثر من 0.5 هدف',poisson:null,ai:null},
      {key:`${tag}-u05`,label:'أقل من 0.5 هدف',poisson:null,ai:null},
      {key:`${tag}-o15`,label:'أكثر من 1.5 هدف',poisson:null,ai:null},
      {key:`${tag}-u15`,label:'أقل من 1.5 هدف',poisson:null,ai:null},
      {key:`${tag}-home-score`,label:`${home} يسجل`,poisson:null,ai:null},
      {key:`${tag}-away-score`,label:`${away} يسجل`,poisson:null,ai:null},
    ]);
    unavailable('fh');
    unavailable('sh');
    return;
  }
  const half = (h:number,a:number,tag:string) => {
    const p = (test: ScoreEvent) => probability(h,a,test);
    rows.push([
      {key:`${tag}-o05`,label:'أكثر من 0.5 هدف',poisson:p((x,y)=>x+y>=1),ai:null},
      {key:`${tag}-u05`,label:'أقل من 0.5 هدف',poisson:p((x,y)=>x+y===0),ai:null},
      {key:`${tag}-o15`,label:'أكثر من 1.5 هدف',poisson:p((x,y)=>x+y>=2),ai:null},
      {key:`${tag}-u15`,label:'أقل من 1.5 هدف',poisson:p((x,y)=>x+y<=1),ai:null},
      {key:`${tag}-home-score`,label:`${home} يسجل`,poisson:p((x,y)=>x>0),ai:null},
      {key:`${tag}-away-score`,label:`${away} يسجل`,poisson:p((x,y)=>y>0),ai:null},
    ]);
  };
  half(lambdas.firstHome,lambdas.firstAway,'fh');
  half(lambdas.secondHome,lambdas.secondAway,'sh');
}

function attachAi(rows: MarketRow[][], aiPoisson: PoissonPrediction | undefined, ratios: ReturnType<typeof halfLambdas>, official: PoissonPrediction) {
  if (!aiPoisson) return;
  const aiRows = marketSet('', '', aiPoisson.lambdaHome, aiPoisson.lambdaAway);
  const keys = ['home','draw','away','o15','u15','o25','u25','o35','u35','btts','nobtts','hw-o25','hw-u25','hw-u35','aw-o25','aw-u25','aw-u35'];
  const values = new Map<string, number>();
  aiRows.flat().forEach((row,i)=>values.set(keys[i],row.poisson ?? 0));
  rows.flat().forEach(row=>{ const value=values.get(row.key); if(value!==undefined) row.ai=value; });
  if (ratios) {
    const full = Math.max(0.01,official.lambdaHome+official.lambdaAway);
    const ratio = Math.min(0.75,Math.max(0.25,(ratios.firstHome+ratios.firstAway)/full));
    const aiFirstHome=aiPoisson.lambdaHome*ratio, aiFirstAway=aiPoisson.lambdaAway*ratio;
    const aiSecondHome=aiPoisson.lambdaHome-aiFirstHome, aiSecondAway=aiPoisson.lambdaAway-aiFirstAway;
    const halfValues = (h:number,a:number) => [
      probability(h,a,(x,y)=>x+y>=1), probability(h,a,(x,y)=>x+y===0),
      probability(h,a,(x,y)=>x+y>=2), probability(h,a,(x,y)=>x+y<=1),
      probability(h,a,(x,y)=>x>0), probability(h,a,(x,y)=>y>0),
    ];
    const fh=halfValues(aiFirstHome,aiFirstAway), sh=halfValues(aiSecondHome,aiSecondAway);
    rows.flat().forEach(row=>{
      const match=row.key.match(/^(fh|sh)-(o05|u05|o15|u15|home-score|away-score)$/);
      if(match){const list=match[1]==='fh'?fh:sh;const idx=['o05','u05','o15','u15','home-score','away-score'].indexOf(match[2]);row.ai=list[idx];}
    });
  }
}

const groups = [
  { title:'نتيجة المباراة', icon:Trophy },
  { title:'مجموع الأهداف', icon:Goal },
  { title:'تسجيل الفريقين', icon:ShieldCheck },
  { title:'فوز الفريق مع مجموع الأهداف', icon:BarChart3 },
  { title:'أسواق الشوط الأول', icon:Clock3 },
  { title:'أسواق الشوط الثاني', icon:Clock3 },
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
  const homeName=data.home.team.nameAr, awayName=data.away.team.nameAr;
  const rows=marketSet(homeName,awayName,data.poisson.lambdaHome,data.poisson.lambdaAway);
  // Reuse the exact original Poisson percentages for markets already exposed by the engine.
  // The new matrix calculation is reserved for additional combined markets.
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
  const half=halfLambdas(data,data.poisson);
  addHalfMarkets(rows,homeName,awayName,half);
  attachAi(rows,data.aiAnalysis?.aiPoisson,half,data.poisson);
  const aiAvailable=Boolean(data.aiAnalysis?.aiPoisson);
  return <div className="space-y-4" dir="rtl">
    <button onClick={onBack} className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-[#111827] px-4 py-2.5 text-sm text-slate-200"><ArrowRight className="h-4 w-4"/>العودة إلى تحليل المباراة</button>
    <header className="rounded-2xl border border-slate-700 bg-gradient-to-br from-[#17243a] to-[#0c1321] p-5">
      <div className="flex items-center justify-between gap-3"><div><p className="text-xs text-slate-400">{data.league.nameAr}</p><h1 className="mt-1 text-xl font-extrabold text-white">🎯 أسواق الرهان</h1><p className="mt-1 text-sm text-slate-300">{homeName} <span className="text-slate-500">ضد</span> {awayName}</p></div><Sparkles className="h-8 w-8 text-emerald-400"/></div>
      <div className="mt-4 flex flex-wrap gap-3 text-[11px]"><span className="rounded-full bg-sky-400/10 px-3 py-1.5 text-sky-300">Poisson: حساب رياضي مجاني</span><span className={`rounded-full px-3 py-1.5 ${aiAvailable?'bg-emerald-400/10 text-emerald-300':'bg-slate-700/60 text-slate-400'}`}>{aiAvailable?'AI: تحليل محفوظ مع المباراة':'AI: غير متاح لهذا التحليل'}</span></div>
    </header>
    {!half && <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-200">أسواق الشوطين ظاهرة، لكن نسبها غير متاحة لأن بيانات الأهداف حسب الأشواط غير مكتملة. لم نخمن أي نسبة.</div>}
    {groups.map((group,index)=>{const Icon=group.icon;const marketRows=rows[index];return <section key={group.title} className="space-y-3 rounded-2xl border border-slate-800 bg-[#0d1422] p-4"><h2 className="flex items-center gap-2 text-sm font-bold text-white"><Icon className="h-4 w-4 text-emerald-400"/>{group.title}</h2><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{marketRows?.map(row=><MarketCard key={row.key} row={row}/>)}</div></section>})}
    <footer className="flex items-start gap-3 rounded-2xl border border-sky-700/50 bg-sky-950/20 p-4 text-xs leading-relaxed text-slate-300"><Lightbulb className="h-5 w-5 shrink-0 text-amber-300"/><p>نسب Poisson محسوبة من توزيع الأهداف، ونسب AI مشتقة من توقعاته المحفوظة ضمن نفس تحليل المباراة. هذه احتمالات نموذجية وليست ضماناً للنتيجة أو أسعار مراهنات.</p></footer>
  </div>;
}
