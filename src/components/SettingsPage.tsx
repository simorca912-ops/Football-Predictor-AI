import { Award, ChevronLeft, History, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import type { UserPreferences } from '../shared/favoritesAndPrefs.ts';

interface SettingsPageProps {
  preferences: UserPreferences;
  onUpdatePreferences: (next: UserPreferences) => void;
  favoritesCount: number;
  onClearFavorites: () => void;
  onOpenDailyTop4: () => void;
  onOpenBacktest: () => void;
}

export function SettingsPage({
  preferences,
  onUpdatePreferences,
  favoritesCount,
  onClearFavorites,
  onOpenDailyTop4,
  onOpenBacktest,
}: SettingsPageProps) {
  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-1">
        <h1 className="text-xl sm:text-2xl font-bold text-slate-50">الإعدادات والأدوات</h1>
        <p className="text-xs sm:text-sm text-slate-400">
          تخصيص عرض المباريات والتحليل والوصول إلى أدوات التقييم المحفوظة.
        </p>
      </section>

      {/* Display Preferences */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-4">
        <h2 className="text-sm font-bold text-emerald-400">تفضيلات العرض</h2>

        <div className="divide-y divide-slate-800/80">
          {/* Default Date Mode */}
          <div className="py-3.5 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-100">التاريخ الافتراضي في الرئيسية</p>
              <p className="text-xs text-slate-400">
                اختر قائمة المباريات التي تظهر عند فتح التطبيق.
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-xl self-start sm:self-center">
              <button
                type="button"
                onClick={() =>
                  onUpdatePreferences({ ...preferences, defaultDateMode: 'today' })
                }
                className={`min-h-[36px] px-3.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  preferences.defaultDateMode === 'today'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdatePreferences({ ...preferences, defaultDateMode: 'tomorrow' })
                }
                className={`min-h-[36px] px-3.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  preferences.defaultDateMode === 'tomorrow'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                غداً
              </button>
            </div>
          </div>

          {/* Show English Names */}
          <div className="py-3.5 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-100">عرض الأسماء الإنجليزية أسفل العربية</p>
              <p className="text-xs text-slate-400">
                إظهار الاسم الإنجليزي الرسمي للفريق والبطولة عند اختلافه عن الاسم العربي.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              dir="ltr"
              aria-checked={preferences.showEnglishNames}
              onClick={() =>
                onUpdatePreferences({
                  ...preferences,
                  showEnglishNames: !preferences.showEnglishNames,
                })
              }
              className={`w-12 h-7 rounded-full transition-colors p-1 shrink-0 cursor-pointer ${
                preferences.showEnglishNames ? 'bg-emerald-400' : 'bg-slate-700'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-slate-950 transition-transform ${
                  preferences.showEnglishNames ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Deep Engine Audit Toggle */}
          <div className="py-3.5 last:pb-0 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-100">إتاحة التقرير الهندسي الكامل</p>
              <p className="text-xs text-slate-400">
                إضافة زر ثانوي في صفحة التحليل لعرض جميع جداول المحرك الداخلية ومصادر الفحص.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              dir="ltr"
              aria-checked={preferences.showDeepAuditLink}
              onClick={() =>
                onUpdatePreferences({
                  ...preferences,
                  showDeepAuditLink: !preferences.showDeepAuditLink,
                })
              }
              className={`w-12 h-7 rounded-full transition-colors p-1 shrink-0 cursor-pointer ${
                preferences.showDeepAuditLink ? 'bg-emerald-400' : 'bg-slate-700'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-slate-950 transition-transform ${
                  preferences.showDeepAuditLink ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* Preserved Platform Tools */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-3">
        <h2 className="text-sm font-bold text-emerald-400">أدوات التحليل المتاحة</h2>

        <div className="divide-y divide-slate-800/80">
          <button
            type="button"
            onClick={onOpenDailyTop4}
            className="w-full py-3.5 first:pt-1 flex items-center justify-between gap-3 text-right hover:bg-slate-900/40 rounded-xl px-2 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <Award className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-sm font-bold text-slate-100">أفضل 4 مباريات اليوم (Daily Top 4)</p>
                <p className="text-xs text-slate-400">
                  فحص مباريات اليوم وترشيح أقوى 4 مباريات حسب جودة البيانات وتماسك بواسون.
                </p>
              </div>
            </div>
            <ChevronLeft className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenBacktest}
            className="w-full py-3.5 last:pb-1 flex items-center justify-between gap-3 text-right hover:bg-slate-900/40 rounded-xl px-2 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <History className="w-5 h-5 text-sky-400 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-sm font-bold text-slate-100">سجل اختبار الدقة (Backtest)</p>
                <p className="text-xs text-slate-400">
                  متابعة التوقعات المحفوظة ومقارنتها بالنتائج الحقيقية بعد نهاية المباريات.
                </p>
              </div>
            </div>
            <ChevronLeft className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Storage & Reset */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-3">
        <h2 className="text-sm font-bold text-slate-200">البيانات المحلية</h2>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={favoritesCount === 0}
            onClick={onClearFavorites}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#090D16] hover:bg-red-950/30 border border-slate-800 hover:border-red-500/40 disabled:opacity-40 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <Trash2 className="w-4 h-4 text-red-400" aria-hidden="true" />
            <span>مسح المفضلة ({favoritesCount})</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdatePreferences({
                defaultDateMode: 'today',
                showEnglishNames: true,
                showDeepAuditLink: false,
              })
            }
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#090D16] hover:bg-slate-800 border border-slate-800 text-xs font-semibold text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4 text-slate-400" aria-hidden="true" />
            <span>استعادة الإعدادات الافتراضية</span>
          </button>
        </div>
      </section>

      {/* Methodology Note */}
      <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-2 text-xs text-slate-400 leading-relaxed">
        <p className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <span>منهجية العمل والشفافية</span>
        </p>
        <p>
          يعتمد المحرك على البيانات الرياضية الفعلية (نتائج آخر 5 مباريات، الأهداف، قوة الهجوم والدفاع، مستوى الخصوم، الإصابات والإيقافات المؤكدة، وضغط المباريات) ضمن مصفوفة بواسون موحدة ومستقلة تماماً عن كوط شركات المراهنات.
        </p>
        <p>
          الاحتمالات المعروضة تقديرات إحصائية تساعد على تقييم الأسواق بوضوح، ولا توجد نتائج مضمونة في كرة القدم.
        </p>
      </section>
    </div>
  );
}
