import { BrainCircuit, CircleHelp, ShieldCheck, Target } from 'lucide-react';

export function MarketIntelligencePage() {
  return (
    <section dir="rtl" className="space-y-5">
      <div className="rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-cyan-950/35 via-[#111827] to-[#111827] p-5 sm:p-7">
        <div className="flex items-start gap-3">
          <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/10 p-3 text-cyan-300">
            <BrainCircuit className="h-7 w-7" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold tracking-wide text-cyan-300">محرك مستقل</p>
            <h1 className="mt-1 text-xl sm:text-2xl font-extrabold text-white">ذكاء الأسواق</h1>
            <p className="mt-2 max-w-2xl text-sm leading-7 text-slate-300">
              Simo Kora Intelligence يختار أفضل سوق مؤهل لكل مباراة، أو يمتنع عن الاختيار عندما لا تتوفر أدلة كافية.
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <Target className="h-5 w-5 text-cyan-300" aria-hidden="true" />
          <h2 className="mt-3 text-sm font-bold text-slate-100">اختيار سوق واحد</h2>
          <p className="mt-1 text-xs leading-6 text-slate-400">يعرض أفضل اختيار مؤهل للمباراة، دون فرض سوق ثابت على جميع المباريات.</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <ShieldCheck className="h-5 w-5 text-emerald-300" aria-hidden="true" />
          <h2 className="mt-3 text-sm font-bold text-slate-100">استقلال تام</h2>
          <p className="mt-1 text-xs leading-6 text-slate-400">بيانات ونتائج هذا المحرك منفصلة عن Poisson الأصلي، ولا يغيّر توقعاته أو كوبوناته.</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-4">
          <CircleHelp className="h-5 w-5 text-amber-300" aria-hidden="true" />
          <h2 className="mt-3 text-sm font-bold text-slate-100">الامتناع عند الشك</h2>
          <p className="mt-1 text-xs leading-6 text-slate-400">إذا لم يجتز السوق شروط التأهيل، لن يعرضه كتوصية.</p>
        </div>
      </div>

      <div className="rounded-2xl border border-dashed border-slate-700 bg-[#0d1421] p-6 sm:p-8 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-800 text-slate-300">
          <BrainCircuit className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-bold text-white">المحرك قيد الربط المستقل</h2>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-7 text-slate-400">
          هذا التبويب واجهة مستقلة فقط في هذه المرحلة. لم يتم بعد ربطه بمصدر المباريات أو تشغيل توقعات مباشرة، لذلك لن نعرض مباريات أو احتمالات تجريبية على أنها توقعات حقيقية.
        </p>
        <p className="mt-4 inline-flex items-center rounded-full border border-amber-500/20 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200">
          غير مفعّل للتوقعات المباشرة
        </p>
      </div>
    </section>
  );
}
