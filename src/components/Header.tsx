import type { BottomNavTab } from './BottomNav.tsx';

interface HeaderProps {
  activeTab: BottomNavTab;
  isSubView: boolean;
  onSelectTab: (tab: BottomNavTab) => void;
  onOpenDailyTop4: () => void;
}

export function Header({
  activeTab,
  isSubView,
  onSelectTab,
  onOpenDailyTop4,
}: HeaderProps) {
  const navItems: Array<{ id: BottomNavTab; label: string }> = [
    { id: 'home', label: 'الرئيسية' },
    { id: 'leagues', label: 'الدوريات' },
    { id: 'betting-slip', label: 'ورقة الرهانات' },
    { id: 'quota20', label: 'كوطا 20' },
    { id: 'htft', label: 'الشوط/النهاية' },
    { id: 'favorites', label: 'المفضلة' },
    { id: 'settings', label: 'الإعدادات' },
  ];

  return (
    <header className="border-b border-slate-800/80 bg-[#090D16]/95 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-12 sm:h-14 flex items-center justify-between gap-4 sm:gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('home');
          }}
          className="text-sm sm:text-base font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0"
        >
          🔥⚽سيمو كورة©🔥⚽
        </a>

        <nav
          aria-label="التنقل الرئيسي"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400"
        >
          {navItems.map((item) => {
            const isActive = !isSubView && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`transition-colors whitespace-nowrap shrink-0 min-h-[44px] px-1 cursor-pointer ${
                  isActive ? 'text-emerald-400 font-bold' : 'hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenDailyTop4}
            className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            مباريات اليوم
          </button>
        </div>
      </div>
    </header>
  );
}
