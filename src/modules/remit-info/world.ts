/**
 * The countries of the world, each with the currency its remittances are paid
 * in, for the remittance desk's reference page.
 *
 * Plain data, safe in the browser: the manager picks a country from here, and
 * the teller searches by any of its names — Arabic, English, the currency's
 * name or code.
 */

export interface WorldCountry {
  /** ISO 3166 two-letter code, upper case. */
  code: string;
  nameAr: string;
  nameEn: string;
  /** ISO 4217 code of the currency. */
  currency: string;
  currencyAr: string;
  /** Other names it is searched by. */
  aliases?: string[];
}

const ROWS = `
PS|فلسطين|Palestine|ILS|شيكل|غزة,الضفة,palestine
IL|الداخل المحتل|Israel|ILS|شيكل|اسرائيل,الداخل,48
JO|الأردن|Jordan|JOD|دينار أردني|اردن,عمان
EG|مصر|Egypt|EGP|جنيه مصري|القاهرة
SA|السعودية|Saudi Arabia|SAR|ريال سعودي|المملكة,ksa
AE|الإمارات|United Arab Emirates|AED|درهم إماراتي|دبي,ابوظبي,uae
QA|قطر|Qatar|QAR|ريال قطري|الدوحة
KW|الكويت|Kuwait|KWD|دينار كويتي|
BH|البحرين|Bahrain|BHD|دينار بحريني|
OM|عُمان|Oman|OMR|ريال عماني|مسقط,عمان السلطنة
YE|اليمن|Yemen|YER|ريال يمني|صنعاء,عدن
IQ|العراق|Iraq|IQD|دينار عراقي|بغداد
SY|سوريا|Syria|SYP|ليرة سورية|دمشق,سورية
LB|لبنان|Lebanon|LBP|ليرة لبنانية|بيروت
TR|تركيا|Turkey|TRY|ليرة تركية|اسطنبول,turkiye
LY|ليبيا|Libya|LYD|دينار ليبي|طرابلس
TN|تونس|Tunisia|TND|دينار تونسي|
DZ|الجزائر|Algeria|DZD|دينار جزائري|
MA|المغرب|Morocco|MAD|درهم مغربي|
MR|موريتانيا|Mauritania|MRU|أوقية|
SD|السودان|Sudan|SDG|جنيه سوداني|الخرطوم
SS|جنوب السودان|South Sudan|SSP|جنيه جنوب سوداني|
SO|الصومال|Somalia|SOS|شلن صومالي|
DJ|جيبوتي|Djibouti|DJF|فرنك جيبوتي|
KM|جزر القمر|Comoros|KMF|فرنك قمري|
IR|إيران|Iran|IRR|ريال إيراني|
AF|أفغانستان|Afghanistan|AFN|أفغاني|
PK|باكستان|Pakistan|PKR|روبية باكستانية|
IN|الهند|India|INR|روبية هندية|
BD|بنغلاديش|Bangladesh|BDT|تاكا|
LK|سريلانكا|Sri Lanka|LKR|روبية سريلانكية|
NP|نيبال|Nepal|NPR|روبية نيبالية|
MV|جزر المالديف|Maldives|MVR|روفيه|
CN|الصين|China|CNY|يوان|
HK|هونغ كونغ|Hong Kong|HKD|دولار هونغ كونغ|
TW|تايوان|Taiwan|TWD|دولار تايواني|
JP|اليابان|Japan|JPY|ين|
KR|كوريا الجنوبية|South Korea|KRW|وون|كوريا
PH|الفلبين|Philippines|PHP|بيزو فلبيني|
ID|إندونيسيا|Indonesia|IDR|روبية إندونيسية|
MY|ماليزيا|Malaysia|MYR|رينغيت|
SG|سنغافورة|Singapore|SGD|دولار سنغافوري|
TH|تايلاند|Thailand|THB|بات|
VN|فيتنام|Vietnam|VND|دونغ|
KH|كمبوديا|Cambodia|KHR|رييل|
MM|ميانمار|Myanmar|MMK|كيات|بورما
KZ|كازاخستان|Kazakhstan|KZT|تينغ|
UZ|أوزبكستان|Uzbekistan|UZS|سوم أوزبكي|
KG|قيرغيزستان|Kyrgyzstan|KGS|سوم|
TJ|طاجيكستان|Tajikistan|TJS|سوموني|
TM|تركمانستان|Turkmenistan|TMT|مانات تركمانستاني|
AZ|أذربيجان|Azerbaijan|AZN|مانات|
GE|جورجيا|Georgia|GEL|لاري|
AM|أرمينيا|Armenia|AMD|درام|
CY|قبرص|Cyprus|EUR|يورو|
GR|اليونان|Greece|EUR|يورو|
DE|ألمانيا|Germany|EUR|يورو|المانيا
FR|فرنسا|France|EUR|يورو|
IT|إيطاليا|Italy|EUR|يورو|
ES|إسبانيا|Spain|EUR|يورو|اسبانيا
PT|البرتغال|Portugal|EUR|يورو|
NL|هولندا|Netherlands|EUR|يورو|
BE|بلجيكا|Belgium|EUR|يورو|
AT|النمسا|Austria|EUR|يورو|
IE|أيرلندا|Ireland|EUR|يورو|ايرلندا
FI|فنلندا|Finland|EUR|يورو|
LU|لوكسمبورغ|Luxembourg|EUR|يورو|
MT|مالطا|Malta|EUR|يورو|
SK|سلوفاكيا|Slovakia|EUR|يورو|
SI|سلوفينيا|Slovenia|EUR|يورو|
EE|إستونيا|Estonia|EUR|يورو|
LV|لاتفيا|Latvia|EUR|يورو|
LT|ليتوانيا|Lithuania|EUR|يورو|
HR|كرواتيا|Croatia|EUR|يورو|
GB|بريطانيا|United Kingdom|GBP|جنيه إسترليني|انجلترا,لندن,المملكة المتحدة,uk
CH|سويسرا|Switzerland|CHF|فرنك سويسري|
SE|السويد|Sweden|SEK|كرونة سويدية|
NO|النرويج|Norway|NOK|كرونة نرويجية|
DK|الدنمارك|Denmark|DKK|كرونة دنماركية|
IS|آيسلندا|Iceland|ISK|كرونة آيسلندية|
PL|بولندا|Poland|PLN|زلوتي|
CZ|التشيك|Czechia|CZK|كرونة تشيكية|
HU|المجر|Hungary|HUF|فورنت|هنغاريا
RO|رومانيا|Romania|RON|ليو روماني|
BG|بلغاريا|Bulgaria|BGN|ليف|
RS|صربيا|Serbia|RSD|دينار صربي|
BA|البوسنة والهرسك|Bosnia and Herzegovina|BAM|مارك بوسني|البوسنة
AL|ألبانيا|Albania|ALL|ليك|
MK|مقدونيا الشمالية|North Macedonia|MKD|دينار مقدوني|مقدونيا
ME|الجبل الأسود|Montenegro|EUR|يورو|
XK|كوسوفو|Kosovo|EUR|يورو|
MD|مولدوفا|Moldova|MDL|ليو مولدوفي|
UA|أوكرانيا|Ukraine|UAH|هريفنيا|
BY|بيلاروسيا|Belarus|BYN|روبل بيلاروسي|
RU|روسيا|Russia|RUB|روبل|موسكو
US|أمريكا|United States|USD|دولار أمريكي|امريكا,الولايات المتحدة,usa
CA|كندا|Canada|CAD|دولار كندي|
MX|المكسيك|Mexico|MXN|بيزو مكسيكي|
BR|البرازيل|Brazil|BRL|ريال برازيلي|
AR|الأرجنتين|Argentina|ARS|بيزو أرجنتيني|
CL|تشيلي|Chile|CLP|بيزو تشيلي|
CO|كولومبيا|Colombia|COP|بيزو كولومبي|
PE|بيرو|Peru|PEN|سول|
VE|فنزويلا|Venezuela|VES|بوليفار|
EC|الإكوادور|Ecuador|USD|دولار أمريكي|
BO|بوليفيا|Bolivia|BOB|بوليفيانو|
PY|باراغواي|Paraguay|PYG|غواراني|
UY|الأوروغواي|Uruguay|UYU|بيزو أوروغواي|
PA|بنما|Panama|PAB|بالبوا|
CR|كوستاريكا|Costa Rica|CRC|كولون|
GT|غواتيمالا|Guatemala|GTQ|كتزال|
HN|هندوراس|Honduras|HNL|لمبيرة|
SV|السلفادور|El Salvador|USD|دولار أمريكي|
NI|نيكاراغوا|Nicaragua|NIO|كوردوبا|
DO|الدومينيكان|Dominican Republic|DOP|بيزو دومينيكاني|
CU|كوبا|Cuba|CUP|بيزو كوبي|
JM|جامايكا|Jamaica|JMD|دولار جامايكي|
HT|هايتي|Haiti|HTG|غورد|
AU|أستراليا|Australia|AUD|دولار أسترالي|استراليا
NZ|نيوزيلندا|New Zealand|NZD|دولار نيوزيلندي|
ZA|جنوب أفريقيا|South Africa|ZAR|راند|جنوب افريقيا
NG|نيجيريا|Nigeria|NGN|نايرا|
GH|غانا|Ghana|GHS|سيدي|
KE|كينيا|Kenya|KES|شلن كيني|
ET|إثيوبيا|Ethiopia|ETB|بير|اثيوبيا,الحبشة
ER|إريتريا|Eritrea|ERN|ناكفا|اريتريا
TZ|تنزانيا|Tanzania|TZS|شلن تنزاني|
UG|أوغندا|Uganda|UGX|شلن أوغندي|اوغندا
RW|رواندا|Rwanda|RWF|فرنك رواندي|
SN|السنغال|Senegal|XOF|فرنك غرب أفريقي|
ML|مالي|Mali|XOF|فرنك غرب أفريقي|
NE|النيجر|Niger|XOF|فرنك غرب أفريقي|
TD|تشاد|Chad|XAF|فرنك وسط أفريقي|
CM|الكاميرون|Cameroon|XAF|فرنك وسط أفريقي|
CI|ساحل العاج|Ivory Coast|XOF|فرنك غرب أفريقي|كوت ديفوار
CD|الكونغو الديمقراطية|DR Congo|CDF|فرنك كونغولي|الكونغو
AO|أنغولا|Angola|AOA|كوانزا|
MZ|موزمبيق|Mozambique|MZN|متكال|
ZM|زامبيا|Zambia|ZMW|كواشا زامبي|
ZW|زيمبابوي|Zimbabwe|USD|دولار أمريكي|
MG|مدغشقر|Madagascar|MGA|أرياري|
MU|موريشيوس|Mauritius|MUR|روبية موريشيوسية|
`;

const fold = (text: string) =>
  text
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();

/** Text as the search compares it: no diacritics, one alef, no leading «ال». */
export function foldSearch(text: string): string {
  return fold(text)
    .split(' ')
    .map((word) => (word.length > 3 && word.startsWith('ال') ? word.slice(2) : word))
    .join(' ');
}

export const WORLD: WorldCountry[] = ROWS.trim()
  .split('\n')
  .map((line) => {
    const [code, nameAr, nameEn, currency, currencyAr, aliases] = line.split('|');
    return {
      code: code!,
      nameAr: nameAr!,
      nameEn: nameEn!,
      currency: currency!,
      currencyAr: currencyAr!,
      aliases: aliases ? aliases.split(',').filter(Boolean) : [],
    };
  });

const BY_CODE = new Map(WORLD.map((row) => [row.code, row]));

export const worldCountry = (code: string): WorldCountry | null => BY_CODE.get(code.toUpperCase()) ?? null;

type Searchable = { code: string; nameAr: string; nameEn?: string; currency: string; currencyAr?: string; aliases?: string[] };

/** A name as the search holds it: folded, with and without its «ال». */
const forms = (name: string) => {
  const folded = fold(name);
  const bare = foldSearch(name);
  return folded === bare ? [folded] : [folded, bare];
};

/**
 * What was typed, read both ways: as written, and with a leading «ال» taken off
 * — so «ال» and «الا» on their way to «الإمارات» already find it.
 */
function wantedForms(query: string): string[] {
  const folded = fold(query);
  if (!folded) return [];
  const bare = folded.replace(/^ال/, '');
  // One letter left is no search: «الا» would find every name with an alef.
  return bare.length >= 2 && bare !== folded ? [folded, bare] : [folded];
}

/** Whether a country matches what was typed, by any of its names or its currency. */
export function matchesSearch(query: string, row: Searchable): boolean {
  return searchRank(query, row) > 0;
}

export const REGIONS = ['ARAB', 'EUROPE', 'ASIA', 'AFRICA', 'AMERICAS'] as const;
export type Region = (typeof REGIONS)[number];

export const REGION_NAMES: Record<Region, string> = {
  ARAB: 'الدول العربية',
  EUROPE: 'أوروبا',
  ASIA: 'آسيا',
  AFRICA: 'أفريقيا',
  AMERICAS: 'الأمريكتان وأستراليا',
};

const REGION_CODES: Record<Region, string> = {
  ARAB: 'PS IL JO EG SA AE QA KW BH OM YE IQ SY LB LY TN DZ MA MR SD SO DJ KM',
  EUROPE:
    'TR CY GR DE FR IT ES PT NL BE AT IE FI LU MT SK SI EE LV LT HR GB CH SE NO DK IS PL CZ HU RO BG RS BA AL MK ME XK MD UA BY RU GE AM AZ',
  ASIA: 'IR AF PK IN BD LK NP MV CN HK TW JP KR PH ID MY SG TH VN KH MM KZ UZ KG TJ TM',
  AFRICA: 'SS ZA NG GH KE ET ER TZ UG RW SN ML NE TD CM CI CD AO MZ ZM ZW MG MU',
  AMERICAS: 'US CA MX BR AR CL CO PE VE EC BO PY UY PA CR GT HN SV NI DO CU JM HT AU NZ',
};

const REGION_OF = new Map<string, Region>(
  REGIONS.flatMap((region) => REGION_CODES[region].split(' ').map((code) => [code, region] as [string, Region])),
);

export const regionOf = (code: string): Region => REGION_OF.get(code.toUpperCase()) ?? 'ASIA';

/**
 * How well a country answers what was typed: 0 for no match; higher for the
 * name itself starting with it, then a word of a name, then anywhere — so «ال»
 * puts no country ahead of another, and «مص» finds Egypt before anything else.
 */
export function searchRank(query: string, row: Searchable): number {
  const wanted = wantedForms(query);
  if (wanted.length === 0) return 1;
  const primary = [row.nameAr, row.nameEn ?? ''].filter(Boolean).flatMap(forms);
  const secondary = [row.code, row.currency, row.currencyAr ?? '', ...(row.aliases ?? [])].filter(Boolean).flatMap(forms);
  const any = (names: string[], test: (name: string, want: string) => boolean) =>
    names.some((name) => wanted.some((want) => test(name, want)));
  if (any(primary, (name, want) => name === want)) return 100;
  if (any(secondary, (name, want) => name === want)) return 90;
  if (any(primary, (name, want) => name.startsWith(want))) return 80;
  if (any(primary, (name, want) => name.split(' ').some((word) => word.startsWith(want)))) return 70;
  if (any(secondary, (name, want) => name.startsWith(want))) return 60;
  // Inside a name, only what was typed as typed: a bare fragment matches too much.
  const typed = wanted[0]!;
  if (typed.length >= 2 && primary.some((name) => name.includes(typed))) return 40;
  if (typed.length >= 2 && secondary.some((name) => name.includes(typed))) return 20;
  return 0;
}
