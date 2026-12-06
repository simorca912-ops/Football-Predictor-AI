import { FileText, Flame, Home, Settings, Star, Target, Timer, Trophy } from 'lucide-react';

export type BottomNavTab = 'home' | 'leagues' | 'betting-slip' | 'quota20' | 'htft' | 'over25' | 'favorites' | 'settings';

interface BottomNavProps {
  activeTab: BottomNavTab;
  favoritesCount: number;
  onSelectTab: (tab: BottomNavTab) => void;
}

export function BottomNav({ activeTab, favoritesCount, onSelectTab }: BottomNavProps) {
  const items: Array<{
    id: BottomNavTab;
    label: string;
    icon: typeof Home;
  }> = [
    { id: 'home', label: 'الرئيسية', icon: Home },
    { id: 'leagues', label: 'الدوريات', icon: Trophy },
    { id: 'betting-slip', label: 'ورقة الرهانات', icon: FileText },
    { id: 'quota20', label: 'كوطا 20', icon: Target },
    { id: 'htft', label: 'الشوط/النهاية', icon: Timer },
    { id: 'over25', label: '+2.5 أهداف', icon: Flame },
    { id: 'favorites', label: 'المفضلة', icon: Star },
    { id: 'settings', label: 'الإعدادات', icon: Settings },
  ];

  return (
    <nav
      aria-label="التنقل السفلي"
      className="fixed bottom-0 left-0 right-0 z-40 bg-[#090D16]/95 backdrop-blur-md border-t border-slate-800/90"
    >
      <div className="max-w-4xl mx-auto h-14 px-1 sm:px-2 grid grid-cols-8 items-center">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors whitespace-nowrap cursor-pointer ${
                isActive ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <div className="relative flex items-center justify-center">
                <Icon className="w-5 h-5" aria-hidden="true" />
                {item.id === 'favorites' && favoritesCount > 0 && (
                  <span className="absolute -top-1 -left-3 text-[10px] font-bold font-num text-emerald-400">
                    {favoritesCount}
                  </span>
                )}
              </div>
              <span
                className={`text-[10px] sm:text-[11px] leading-none truncate max-w-full px-0.5 ${
                  isActive ? 'font-bold' : 'font-medium'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
