import type { CompetitionCategory, LeagueInfo } from './types.ts';

export const CATEGORY_LABELS_AR: Record<CompetitionCategory, string> = {
  all: 'جميع المباريات',
  domestic_league: 'الدوريات',
  domestic_cup: 'الكؤوس المحلية',
  continental: 'المسابقات القارية',
  national_team: 'المنتخبات',
  friendly: 'المباريات الودية',
};

export const SUPPORTED_LEAGUES: LeagueInfo[] = [
  { slug: 'eng.1', nameAr: 'الدوري الإنجليزي الممتاز', nameEn: 'English Premier League', countryAr: 'إنجلترا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'esp.1', nameAr: 'الدوري الإسباني (لا ليغا)', nameEn: 'Spanish LALIGA', countryAr: 'إسبانيا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'ita.1', nameAr: 'الدوري الإيطالي (سيري آ)', nameEn: 'Italian Serie A', countryAr: 'إيطاليا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'ger.1', nameAr: 'الدوري الألماني (بوندسليغا)', nameEn: 'German Bundesliga', countryAr: 'ألمانيا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'fra.1', nameAr: 'الدوري الفرنسي (ليغ 1)', nameEn: 'French Ligue 1', countryAr: 'فرنسا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'eng.2', nameAr: 'دوري البطولة الإنجليزية (Championship)', nameEn: 'English Championship', countryAr: 'إنجلترا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'bel.1', nameAr: 'الدوري البلجيكي الممتاز', nameEn: 'Belgian Pro League', countryAr: 'بلجيكا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'sco.1', nameAr: 'الدوري الإسكتلندي الممتاز', nameEn: 'Scottish Premiership', countryAr: 'إسكتلندا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'gre.1', nameAr: 'الدوري اليوناني الممتاز', nameEn: 'Greek Super League', countryAr: 'اليونان', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'uefa.champions', nameAr: 'دوري أبطال أوروبا', nameEn: 'UEFA Champions League', countryAr: 'أوروبا', category: 'continental', categoryLabelAr: 'المسابقات القارية' },
  { slug: 'ksa.1', nameAr: 'دوري روشن السعودي', nameEn: 'Saudi Pro League', countryAr: 'السعودية', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'ned.1', nameAr: 'الدوري الهولندي الممتاز', nameEn: 'Dutch Eredivisie', countryAr: 'هولندا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'por.1', nameAr: 'الدوري البرتغالي الممتاز', nameEn: 'Portuguese Primeira Liga', countryAr: 'البرتغال', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
  { slug: 'tur.1', nameAr: 'الدوري التركي الممتاز', nameEn: 'Turkish Super Lig', countryAr: 'تركيا', category: 'domestic_league', categoryLabelAr: 'الدوريات' },
];

export function classifyCompetition(
  slug: string,
  nameEn = ''
): Exclude<CompetitionCategory, 'all'> {
  const s = slug.toLowerCase();
  const n = nameEn.toLowerCase();

  if (s.includes('friendly') || /\bfriendl(y|ies)\b/i.test(n) || s.startsWith('club.friendly')) {
    return 'friendly';
  }
  if (
    s.startsWith('fifa.') ||
    /\b(world cup|nations league|qualifying|concacaf\.(?:gold|nations|womens)|caf\.nations|afc\.asian|uefa\.euro|copa\.america|olympic|under-\d+|u17|u20|u21)\b/i.test(
      `${s} ${n}`
    )
  ) {
    return 'national_team';
  }
  if (
    /^(uefa|afc|caf|concacaf|conmebol)\./i.test(s) ||
    /\b(champions league|europa league|conference league|libertadores|sudamericana|confederation cup|super cup|club world cup)\b/i.test(
      n
    )
  ) {
    return 'continental';
  }
  if (
    /\b(cup|copa|pokal|coupe|coppa|beker|taca|taça|trophy|shield|carabao|fa_cup|efl)\b/i.test(
      `${s} ${n}`
    ) ||
    s.includes('.cup') ||
    s.includes('_cup') ||
    s.includes('copa_del_rey') ||
    s.includes('dfb_pokal') ||
    s.includes('coppa_italia') ||
    s.includes('eng.fa') ||
    s.includes('eng.league_cup')
  ) {
    return 'domestic_cup';
  }
  return 'domestic_league';
}

const KNOWN_COMPETITION_AR: Record<string, { nameAr: string; countryAr: string }> = {
  'esp.copa_del_rey': { nameAr: 'كأس ملك إسبانيا (Copa del Rey)', countryAr: 'إسبانيا' },
  'eng.fa': { nameAr: 'كأس الاتحاد الإنجليزي (FA Cup)', countryAr: 'إنجلترا' },
  'eng.league_cup': { nameAr: 'كأس الرابطة الإنجليزية (EFL Cup)', countryAr: 'إنجلترا' },
  'ger.dfb_pokal': { nameAr: 'كأس ألمانيا (DFB-Pokal)', countryAr: 'ألمانيا' },
  'ita.coppa_italia': { nameAr: 'كأس إيطاليا (Coppa Italia)', countryAr: 'إيطاليا' },
  'fra.coupe_de_france': { nameAr: 'كأس فرنسا', countryAr: 'فرنسا' },
  'ned.cup': { nameAr: 'كأس هولندا (KNVB Beker)', countryAr: 'هولندا' },
  'uefa.europa': { nameAr: 'الدوري الأوروبي (Europa League)', countryAr: 'أوروبا' },
  'uefa.europa.conf': { nameAr: 'دوري المؤتمر الأوروبي', countryAr: 'أوروبا' },
  'afc.champions': { nameAr: 'دوري أبطال آسيا للنخبة', countryAr: 'آسيا' },
  'caf.champions': { nameAr: 'دوري أبطال أفريقيا', countryAr: 'أفريقيا' },
  'caf.confed': { nameAr: 'كأس الكونفيدرالية الأفريقية', countryAr: 'أفريقيا' },
  'eng.2': { nameAr: 'دوري البطولة الإنجليزية (Championship)', countryAr: 'إنجلترا' },
  'bel.1': { nameAr: 'الدوري البلجيكي الممتاز', countryAr: 'بلجيكا' },
  'gre.1': { nameAr: 'الدوري اليوناني الممتاز', countryAr: 'اليونان' },
  'eng.3': { nameAr: 'الدوري الإنجليزي الدرجة الأولى (League One)', countryAr: 'إنجلترا' },
  'eng.4': { nameAr: 'الدوري الإنجليزي الدرجة الثانية (League Two)', countryAr: 'إنجلترا' },
  'esp.2': { nameAr: 'الدوري الإسباني الدرجة الثانية', countryAr: 'إسبانيا' },
  'ger.2': { nameAr: 'الدوري الألماني الدرجة الثانية', countryAr: 'ألمانيا' },
  'ita.2': { nameAr: 'الدوري الإيطالي الدرجة الثانية', countryAr: 'إيطاليا' },
  'fra.2': { nameAr: 'الدوري الفرنسي الدرجة الثانية', countryAr: 'فرنسا' },
  'sco.1': { nameAr: 'الدوري الإسكتلندي الممتاز', countryAr: 'إسكتلندا' },
  'sco.2': { nameAr: 'الدوري الإسكتلندي الدرجة الأولى', countryAr: 'إسكتلندا' },
};

const SLUG_COUNTRY_MAP: Record<string, string> = {
  eng: 'إنجلترا',
  esp: 'إسبانيا',
  ita: 'إيطاليا',
  ger: 'ألمانيا',
  fra: 'فرنسا',
  ned: 'هولندا',
  por: 'البرتغال',
  tur: 'تركيا',
  ksa: 'السعودية',
  sco: 'إسكتلندا',
  bel: 'بلجيكا',
  bra: 'البرازيل',
  arg: 'الأرجنتين',
  usa: 'الولايات المتحدة',
  mex: 'المكسيك',
  col: 'كولومبيا',
  bol: 'بوليفيا',
  ind: 'الهند',
  egy: 'مصر',
  mar: 'المغرب',
  uae: 'الإمارات',
  qat: 'قطر',
  jpn: 'اليابان',
  aus: 'أستراليا',
  uefa: 'أوروبا',
  afc: 'آسيا',
  caf: 'أفريقيا',
  concacaf: 'أمريكا الشمالية',
  conmebol: 'أمريكا الجنوبية',
  fifa: 'دولي',
};

export function buildCompetitionMeta(slug: string, nameEn?: string): LeagueInfo {
  const knownStatic = SUPPORTED_LEAGUES.find((l) => l.slug === slug);
  const category = classifyCompetition(slug, nameEn || knownStatic?.nameEn || '');
  const categoryLabelAr = CATEGORY_LABELS_AR[category];

  if (knownStatic) {
    return { ...knownStatic, category, categoryLabelAr };
  }
  const knownAr = KNOWN_COMPETITION_AR[slug];
  const prefix = slug.split('.')[0]?.toLowerCase() ?? '';
  const countryAr = knownAr?.countryAr ?? SLUG_COUNTRY_MAP[prefix] ?? 'دولي / مسابقة';
  const resolvedNameEn = nameEn?.trim() || slug;
  const nameAr = knownAr?.nameAr ?? resolvedNameEn;

  return {
    slug,
    nameAr,
    nameEn: resolvedNameEn,
    countryAr,
    category,
    categoryLabelAr,
  };
}

const TEAM_ARABIC_MAP: Record<string, string> = {
  'Arsenal': 'أرسنال',
  'Aston Villa': 'أستون فيلا',
  'AFC Bournemouth': 'بورنموث',
  'Brentford': 'برينتفورد',
  'Brighton & Hove Albion': 'برايتون',
  'Burnley': 'بيرنلي',
  'Chelsea': 'تشيلسي',
  'Crystal Palace': 'كريستال بالاس',
  'Everton': 'إيفرتون',
  'Fulham': 'فولهام',
  'Ipswich Town': 'إيبسويتش تاون',
  'Leeds United': 'ليدز يونايتد',
  'Leicester City': 'ليستر سيتي',
  'Liverpool': 'ليفربول',
  'Manchester City': 'مانشستر سيتي',
  'Manchester United': 'مانشستر يونايتد',
  'Newcastle United': 'نيوكاسل يونايتد',
  'Nottingham Forest': 'نوتنغهام فورست',
  'Southampton': 'ساوثهامبتون',
  'Sunderland': 'سندرلاند',
  'Tottenham Hotspur': 'توتنهام هوتسبير',
  'West Ham United': 'وست هام يونايتد',
  'Wolverhampton Wanderers': 'وولفرهامبتون',
  'Real Madrid': 'ريال مدريد',
  'Barcelona': 'برشلونة',
  'Atlético Madrid': 'أتلتيكو مدريد',
  'Atletico Madrid': 'أتلتيكو مدريد',
  'Athletic Club': 'أتلتيك بلباو',
  'Real Sociedad': 'ريال سوسيداد',
  'Real Betis': 'ريال بيتيس',
  'Villarreal': 'فياريال',
  'Sevilla': 'إشبيلية',
  'Valencia': 'فالنسيا',
  'Girona': 'جيرونا',
  'Celta Vigo': 'سيلتا فيغو',
  'Osasuna': 'أوساسونا',
  'Mallorca': 'مايوركا',
  'Getafe': 'خيتافي',
  'Rayo Vallecano': 'رايو فاييكانو',
  'Espanyol': 'إسبانيول',
  'Alavés': 'ألافيس',
  'Inter': 'إنتر ميلان',
  'Internazionale': 'إنتر ميلان',
  'AC Milan': 'ميلان',
  'Juventus': 'يوفنتوس',
  'Napoli': 'نابولي',
  'AS Roma': 'روما',
  'Roma': 'روما',
  'Lazio': 'لاتسيو',
  'Atalanta': 'أتالانتا',
  'Fiorentina': 'فيورنتينا',
  'Bologna': 'بولونيا',
  'Torino': 'تورينو',
  'Udinese': 'أودينيزي',
  'Genoa': 'جنوى',
  'Como': 'كومو',
  'Parma': 'بارما',
  'Bayern Munich': 'بايرن ميونخ',
  'Bayer Leverkusen': 'باير ليفركوزن',
  'Borussia Dortmund': 'بوروسيا دورتموند',
  'RB Leipzig': 'لايبزيغ',
  'VfB Stuttgart': 'شتوتغارت',
  'Eintracht Frankfurt': 'آينتراخت فرانكفورت',
  'SC Freiburg': 'فرايبورغ',
  'VfL Wolfsburg': 'فولفسبورغ',
  'Borussia Mönchengladbach': 'بوروسيا مونشنغلادباخ',
  'Werder Bremen': 'فيردر بريمن',
  'Paris Saint-Germain': 'باريس سان جيرمان',
  'Marseille': 'أولمبيك مرسيليا',
  'Monaco': 'موناكو',
  'AS Monaco': 'موناكو',
  'Lille': 'ليل',
  'Lyon': 'ليون',
  'Olympique Lyonnais': 'ليون',
  'Nice': 'نيس',
  'Lens': 'لانس',
  'Rennes': 'رين',
  'Al Hilal': 'الهلال',
  'Al Nassr': 'النصر',
  'Al Ittihad': 'الاتحاد',
  'Al Ahli': 'الأهلي السعودي',
  'Al-Ahli': 'الأهلي السعودي',
  'Al Shabab': 'الشباب',
  'Al Ettifaq': 'الاتفاق',
  'Al Qadsiah': 'القادسية',
  'Al Taawoun': 'التعاون',
  'Al Fateh': 'الفتح',
  'Al Fayha': 'الفيحاء',
  'Al Raed': 'الرائد',
  'Al Riyadh': 'الرياض',
  'Damac': 'ضمك',
  'Al Khaleej': 'الخليج',
  'Al Okhdood': 'الأخدود',
  'Al Orobah': 'العروبة',
  'Al Kholood': 'الخلود',
  'Al Wehda': 'الوحدة',
  'Ajax': 'أياكس أمستردام',
  'PSV Eindhoven': 'آيندهوفن',
  'Feyenoord': 'فينورد',
  'AZ Alkmaar': 'ألكمار',
  'FC Twente': 'تفينتي',
  'Benfica': 'بنفيكا',
  'FC Porto': 'بورتو',
  'Sporting CP': 'سبورتينغ لشبونة',
  'Braga': 'سبورتينغ براغا',
  'Galatasaray': 'غلطة سراي',
  'Fenerbahçe': 'فنربخشة',
  'Fenerbahce': 'فنربخشة',
  'Besiktas': 'بشكتاش',
  'Trabzonspor': 'طرابزون سبور',
  'Celtic': 'سيلتك',
  'Rangers': 'رينجرز',
  'Club Brugge': 'كلوب بروج',
  'Shakhtar Donetsk': 'شاختار دونيتسك',
  'Salzburg': 'ريد بول سالزبورغ',
};

export function translateTeamName(nameEn: string): string {
  const trimmed = nameEn.trim();
  if (TEAM_ARABIC_MAP[trimmed]) {
    return TEAM_ARABIC_MAP[trimmed];
  }
  for (const [key, val] of Object.entries(TEAM_ARABIC_MAP)) {
    if (trimmed.toLowerCase() === key.toLowerCase()) {
      return val;
    }
  }
  return trimmed;
}
