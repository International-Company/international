/**
 * Declarative settings catalogue.
 *
 * Each entry defines its type, default, category and bilingual labels, so the
 * settings screen is generated from this list rather than hand-built — adding a
 * setting means adding one entry here.
 */

export type SettingType = 'string' | 'number' | 'boolean' | 'money' | 'json' | 'select';

export interface SettingDefinition {
  key: string;
  category: SettingCategory;
  type: SettingType;
  defaultValue: unknown;
  labelEn: string;
  labelAr: string;
  descriptionEn: string;
  descriptionAr: string;
  options?: { value: string; labelEn: string; labelAr: string }[];
  /** Requires `settings.manage`; sensitive ones are additionally audited. */
  isSensitive?: boolean;
  /** Set from a panel of its own rather than shown as a field of the form. */
  hidden?: boolean;
  min?: number;
  max?: number;
  /** A string of several lines — a message — written in a box rather than a line. */
  multiline?: boolean;
}

export const SETTING_CATEGORIES = ['company', 'operations', 'machine', 'usdt', 'whatsapp', 'security', 'notifications', 'backup'] as const;

export type SettingCategory = (typeof SETTING_CATEGORIES)[number];

export const SETTING_CATEGORY_LABELS: Record<SettingCategory, { en: string; ar: string }> = {
  company: { en: 'Company', ar: 'بيانات الشركة' },
  operations: { en: 'Operations', ar: 'التشغيل' },
  machine: { en: 'Exchange Machine', ar: 'ماكينة التصريف' },
  security: { en: 'Security', ar: 'الأمان' },
  usdt: { en: 'USDT Monitoring', ar: 'مراقبة USDT' },
  whatsapp: { en: 'WhatsApp', ar: 'واتساب' },
  notifications: { en: 'Notifications', ar: 'الإشعارات' },
  backup: { en: 'Backup', ar: 'النسخ الاحتياطي' },
};

export const SETTINGS: SettingDefinition[] = [
  // --- Company -------------------------------------------------------------
  {
    key: 'company.name.en', category: 'company', type: 'string',
    defaultValue: 'International Financial Services & Jewellery Co.',
    labelEn: 'Company name (English)', labelAr: 'اسم الشركة (إنجليزي)',
    descriptionEn: 'Printed on receipts and reports', descriptionAr: 'يُطبع على الإيصالات والتقارير',
  },
  {
    key: 'company.name.ar', category: 'company', type: 'string',
    defaultValue: 'شركة انترنشونال للخدمات المالية والمجوهرات',
    labelEn: 'Company name (Arabic)', labelAr: 'اسم الشركة (عربي)',
    descriptionEn: 'Printed on receipts and reports', descriptionAr: 'يُطبع على الإيصالات والتقارير',
  },
  {
    key: 'company.licenseNumber', category: 'company', type: 'string', defaultValue: '',
    labelEn: 'License number', labelAr: 'رقم الترخيص',
    descriptionEn: 'Regulatory licence number shown on receipts', descriptionAr: 'رقم الترخيص الرسمي على الإيصالات',
  },
  {
    key: 'company.phone', category: 'company', type: 'string', defaultValue: '',
    labelEn: 'Phone', labelAr: 'الهاتف',
    descriptionEn: 'Contact number on receipts', descriptionAr: 'رقم التواصل على الإيصالات',
  },
  {
    key: 'company.address', category: 'company', type: 'string', defaultValue: '',
    labelEn: 'Address', labelAr: 'العنوان',
    descriptionEn: 'Head office address', descriptionAr: 'عنوان المركز الرئيسي',
  },

  // --- Operations ----------------------------------------------------------
  {
    // On by the office's decision: nobody opens the day by hand. The first act
    // that needs a day opens it, and a day closed for review reopens itself
    // when somebody records into it — both written to the audit log.
    key: 'day.automatic', category: 'operations', type: 'boolean', defaultValue: true,
    labelEn: 'Automatic business day',
    labelAr: 'يوم العمل التلقائي',
    descriptionEn:
      'When on, the first operation of the day opens the business day, and recording into a closed day reopens it. Every automatic open or reopen is in the audit log. Off: the manager opens and reopens days by hand.',
    descriptionAr:
      'عند التفعيل، أول عملية في اليوم تفتح يوم العمل تلقائياً، والتسجيل في يوم مغلق يعيد فتحه. كل فتح أو إعادة فتح تلقائي يُسجَّل في سجل التدقيق. عند الإيقاف: المدير يفتح الأيام ويعيد فتحها بنفسه.',
  },
  {
    key: 'operations.receiptCopies', category: 'operations', type: 'number', defaultValue: 2, min: 1, max: 5,
    labelEn: 'Receipt copies', labelAr: 'عدد نسخ الإيصال',
    descriptionEn: 'Copies printed per transaction', descriptionAr: 'عدد النسخ المطبوعة لكل عملية',
  },
  {
    // What a customer paid by bank or wallet transfer is told about when the
    // money arrives. Printed only on those receipts; empty prints nothing.
    key: 'operations.bankReceiptNote', category: 'operations', type: 'string',
    defaultValue: 'ملاحظة: سيتم التسليم خلال يوم عمل',
    labelEn: 'Note on transfer receipts', labelAr: 'ملاحظة إيصالات التحويل',
    descriptionEn:
      'Printed on every receipt paid out by bank or wallet transfer, such as when the money will arrive. Leave empty to print nothing.',
    descriptionAr:
      'تُطبع على كل إيصال يُصرف بتحويل بنكي أو إلى محفظة، مثل موعد وصول المبلغ. اتركها فارغة لعدم طباعة شيء.',
  },
  {
    // The paper the receipt comes out on. A counter's thermal printer takes a
    // narrow roll with no margins, and a page laid out for A4 prints on it as a
    // column of tiny grey text — so the receipt is drawn for the roll it is on.
    key: 'operations.receiptPaper', category: 'operations', type: 'select', defaultValue: 'POS80',
    labelEn: 'Receipt paper', labelAr: 'ورق الإيصال',
    descriptionEn:
      'The printer receipts go to. A thermal (POS) roll gets a narrow, margin-free receipt in solid black, one copy per cut.',
    descriptionAr:
      'الطابعة التي تخرج منها الإيصالات. لطابعة الفواتير الحرارية (POS) يُطبع إيصال بعرض الرول وبلا هوامش وبخط أسود واضح، كل نسخة في قطعة.',
    options: [
      { value: 'POS80', labelEn: 'Thermal roll 80 mm', labelAr: 'طابعة فواتير — رول 80 ملم' },
      { value: 'POS58', labelEn: 'Thermal roll 58 mm', labelAr: 'طابعة فواتير — رول 58 ملم' },
      { value: 'A4', labelEn: 'A4 / regular printer', labelAr: 'ورق A4 — طابعة عادية' },
    ],
  },

  {
    // The tellers' supervisor: at the end of the day the tellers hand their
    // drawers to them rather than to the treasury, and they hand the lot on.
    key: 'treasury.supervisorId', category: 'operations', type: 'select', defaultValue: '',
    labelEn: 'Tellers\' supervisor', labelAr: 'مشرف التلر',
    descriptionEn:
      'At the end of the day each teller hands their closing drawer to this person, who counts it into their own drawer and hands everything to the treasury in one handover. Nobody: tellers hand back to the treasury as before.',
    descriptionAr:
      'في نهاية اليوم يرحّل كل تلر صندوقه الختامي إلى هذا الشخص، فيعدّه ويدخل صندوقه، ثم يرحّل المشرف المجموع للخزينة بتسليم واحد. «لا أحد»: يسلّم التلرات للخزينة كما كان.',
    options: [],
  },

  {
    // The menus the tellers' supervisor hid from the tellers: chosen on its own page.
    key: 'nav.hiddenForTellers', category: 'operations', type: 'json', defaultValue: [],
    labelEn: 'Menus hidden from the tellers', labelAr: 'القوائم المخفية عن التلرات',
    descriptionEn: 'Chosen on the Tellers\' menus page.', descriptionAr: 'تُختار من صفحة «قوائم التلرات».',
    hidden: true,
  },
  {
    // What each person may do in the customers' WhatsApp: chosen on its own page.
    key: 'inbox.access', category: 'operations', type: 'json', defaultValue: {},
    labelEn: 'Customer WhatsApp rights', labelAr: 'صلاحيات واتساب العملاء',
    descriptionEn: 'Chosen on the WhatsApp rights page.', descriptionAr: 'تُختار من صفحة «صلاحيات واتساب».',
    hidden: true,
  },
  {
    // The groups the bank desk follows: chosen on the «بنك» page itself.
    key: 'bank.watchedGroups', category: 'operations', type: 'json', defaultValue: [],
    labelEn: 'Groups the bank desk follows', labelAr: 'القروبات التي يتابعها البنك',
    descriptionEn: 'Chosen on the Bank page.', descriptionAr: 'تُختار من صفحة «بنك».',
    hidden: true,
  },
  {
    // The groups that carry the transfers out: chosen on the «بنك» page, offered first when passing one on.
    // How the bot answers once a transfer is sent: words, receipts, marks, parts, and the question it asks.
    key: 'bank.sentReply', category: 'operations', type: 'json', defaultValue: {},
    labelEn: 'How the bot answers a sent transfer', labelAr: 'رد البوت عند تنفيذ التحويل',
    descriptionEn: 'Set on the Bank page.', descriptionAr: 'يُضبط من صفحة «بنك».',
    hidden: true,
  },
  {
    // What the watcher of each executing group does: when to ask, when to tell, whether to answer refusals there.
    key: 'bank.groupWatch', category: 'operations', type: 'json', defaultValue: {},
    labelEn: 'Watcher of the executing groups', labelAr: 'مراقب مجموعات التنفيذ',
    descriptionEn: 'Set on the Bank page.', descriptionAr: 'يُضبط من صفحة «بنك».',
    hidden: true,
  },
  {
    key: 'bank.executorGroups', category: 'operations', type: 'json', defaultValue: [],
    labelEn: 'Groups that carry out bank transfers', labelAr: 'مجموعات التنفيذ البنكي',
    descriptionEn: 'Chosen on the Bank page.', descriptionAr: 'تُختار من صفحة «بنك».',
    hidden: true,
  },
  {
    key: 'bank.groupRetentionDays', category: 'operations', type: 'number', defaultValue: 14,
    min: 1, max: 90,
    labelEn: 'Days the bank desk keeps group messages',
    labelAr: 'مدة حفظ رسائل القروبات في «بنك» (أيام)',
    descriptionEn:
      'Messages of the followed groups older than this are cleared, with their photos. A transfer receipt kept on a deal stays with the deal.',
    descriptionAr:
      'تُحذف رسائل القروبات المتابَعة الأقدم من هذه المدة مع صورها. إيصال التحويل المحفوظ على حركة يبقى معها.',
  },

  {
    key: 'audit.rateDeviationPct', category: 'operations', type: 'number', defaultValue: 1, min: 0, max: 50,
    labelEn: 'Review a deal priced this far from the board (%)',
    labelAr: 'مراجعة العملية إذا ابتعد سعرها عن النشرة بأكثر من (٪)',
    descriptionEn: 'A deal struck further from the board than this, with no approved price exception, is raised in the daily review. 0 turns it off.',
    descriptionAr: 'العملية التي يبتعد سعرها عن سعر النشرة بأكثر من هذه النسبة، دون استثناء سعري معتمد، تظهر في المراجعة اليومية للمشرف. صفر يوقفها.',
  },
  {
    key: 'audit.splitCount', category: 'operations', type: 'number', defaultValue: 3, min: 2, max: 20,
    labelEn: 'Deals by one customer in a day that count as split',
    labelAr: 'عدد عمليات العميل الواحد في اليوم لاعتبارها تجزئة',
    descriptionEn: 'One customer with this many deals or more in a day: all of them are raised in the daily review.',
    descriptionAr: 'إذا قام العميل نفسه بهذا العدد من العمليات أو أكثر في يوم واحد، تظهر كلها في المراجعة اليومية.',
  },
  {
    key: 'audit.samplePercent', category: 'operations', type: 'number', defaultValue: 5, min: 0, max: 100,
    labelEn: 'Random share of deals sampled for review (%)',
    labelAr: 'نسبة العيّنة العشوائية للمراجعة (٪)',
    descriptionEn: 'Besides the deals the rules raise, this share of the rest is picked at random, so that any deal may be looked at.',
    descriptionAr: 'إلى جانب العمليات المشبوهة، تُختار هذه النسبة من باقي العمليات عشوائياً للمراجعة، فيعرف كل تلر أن أي عملية قد تُراجع.',
  },
  {
    key: 'audit.patternCount', category: 'operations', type: 'number', defaultValue: 3, min: 1, max: 50,
    labelEn: 'Times before a repeat is a pattern on the integrity record',
    labelAr: 'عدد التكرار ليُعتبر نمطاً في سجل النزاهة',
    descriptionEn: 'Shortages, deletions after cash or review notes this many times in the period mark the teller for follow-up.',
    descriptionAr: 'إذا تكرر العجز أو الحذف بعد الاستلام أو ملاحظات المراجعة هذا العدد من المرات في المدة، يُعلَّم التلر للمتابعة.',
  },
  {
    key: 'reports.dailyEnabled', category: 'operations', type: 'boolean', defaultValue: true,
    labelEn: 'Send the end-of-day report on WhatsApp',
    labelAr: 'إرسال تقرير نهاية اليوم على واتساب',
    descriptionEn: 'Each evening the day’s sent and late transfers, and each forwarding group’s totals, go to the alert numbers.',
    descriptionAr: 'كل مساء تُرسل الحركات المنفذة والمتأخرة ومجموع كل مجموعة توجيه إلى أرقام تنبيهات البوت.',
  },
  {
    key: 'reports.dailyHour', category: 'operations', type: 'number', defaultValue: 21, min: 0, max: 23,
    labelEn: 'Hour of the end-of-day report (Palestine time)',
    labelAr: 'ساعة إرسال تقرير نهاية اليوم (بتوقيت فلسطين)',
    descriptionEn: 'From 0 to 23. 21 is 9 in the evening.',
    descriptionAr: 'من 0 إلى 23. الرقم 21 يعني التاسعة مساءً.',
  },
  {
    key: 'bank.lateAlertMinutes', category: 'operations', type: 'number', defaultValue: 40, min: 0, max: 1440,
    labelEn: 'Minutes before a forwarded transfer is late',
    labelAr: 'الدقائق قبل التنبيه على حركة موجّهة متأخرة',
    descriptionEn: 'A transfer passed on to a group and still not sent after this long is told to the manager and the bank desk. Nothing is said in the group. 0 turns it off.',
    descriptionAr: 'الحركة الموجّهة لمجموعة ولم يصل إشعارها بعد هذه المدة يُنبَّه عليها المدير وموظف بنك. لا يُكتب شيء في المجموعة. صفر يوقف التنبيه.',
  },
  {
    key: 'alerts.managerNumbers', category: 'operations', type: 'string', defaultValue: '',
    labelEn: 'WhatsApp numbers for the bot’s alerts', labelAr: 'أرقام واتساب لتنبيهات البوت',
    descriptionEn:
      'Separated by commas, with the country code, e.g. 972599000000. A receipt used twice, a receipt to another account or for more than asked, and an account receiving too much in a day are sent here at once.',
    descriptionAr:
      'تُفصل بفواصل، مع رمز الدولة، مثل 972599000000. يُرسل إليها فوراً: الإشعار المكرر، والإشعار لرقم آخر أو بمبلغ أكبر من المطلوب، والحساب الذي استقبل أكثر من الحد في اليوم.',
  },

  {
    // Whoever sends the office's transfers from its bank accounts. Named here
    // rather than given a role: the «بنك» menu is theirs and the manager's alone.
    key: 'bank.executorId', category: 'operations', type: 'select', defaultValue: '',
    labelEn: 'Bank desk', labelAr: 'موظف التنفيذ البنكي',
    descriptionEn:
      'The one person who sees the «Bank» menu and sends the transfers deals promised from the office\'s accounts. The manager sees it too.',
    descriptionAr:
      'الشخص الوحيد الذي تظهر له قائمة «بنك» وينفّذ منها التحويلات البنكية للحركات. المدير يراها أيضاً.',
    // Filled with the staff when the page is drawn.
    options: [],
  },

  {
    // The office's WhatsApp, for the receipt's QR. Set, the QR opens a chat with
    // it, the receipt's number already typed; empty, the QR says the deal as text.
    key: 'operations.receiptWhatsapp', category: 'operations', type: 'string', defaultValue: '',
    labelEn: 'WhatsApp number on receipts', labelAr: 'رقم واتساب في إيصال الفاتورة',
    descriptionEn:
      'Scanning the receipt QR opens a WhatsApp chat with this number, the receipt number already written. In international form, e.g. 970599123456. Leave empty to keep the deal as text in the QR.',
    descriptionAr:
      'عند مسح رمز QR في الإيصال تُفتح محادثة واتساب مع هذا الرقم ورقم الإيصال مكتوب مسبقاً. يُكتب بالصيغة الدولية مثل 970599123456. اتركه فارغاً ليبقى الرمز نصاً ببيانات العملية.',
  },

  // --- Exchange machine ----------------------------------------------------
  {
    // On by the office's decision: a drawer that runs short goes negative
    // rather than stopping the counter, and the balance shows it. Never for a
    // crypto drawer — a wallet cannot send coins it does not hold, so allowing
    // it would only move the refusal from this screen to the chain.
    key: 'drawers.allowOverdraw', category: 'machine', type: 'boolean', defaultValue: true,
    labelEn: 'Pay out despite a short balance',
    labelAr: 'الصرف رغم نقص الرصيد',
    descriptionEn:
      'When on, a cash or bank drawer that does not hold enough is allowed to go negative instead of refusing the payout. Crypto drawers are never allowed below zero.',
    descriptionAr:
      'عند التفعيل، يُسمح للصندوق النقدي أو البنكي بأن يصبح سالباً بدل رفض الصرف عند نقص الرصيد. صناديق العملات الرقمية لا تنزل تحت الصفر أبداً.',
  },
  {
    key: 'machine.enabled', category: 'machine', type: 'boolean', defaultValue: true,
    labelEn: 'Exchange machine', labelAr: 'ماكينة التصريف',
    descriptionEn: 'Give tellers the fast counter screen for cash exchange',
    descriptionAr: 'إتاحة شاشة التصريف السريع للتلر عند الشباك',
  },
  {
    key: 'machine.pairs', category: 'machine', type: 'string', defaultValue: 'ILS/USD,USD/ILS,ILS/JOD,JOD/ILS,USD/JOD,JOD/USD',
    labelEn: 'Pairs offered',
    labelAr: 'الأزواج المتاحة',
    descriptionEn:
      'Comma-separated, in the order the machine shows them. Remove a pair to take it off the counter. Leaving this empty offers all six rather than none.',
    descriptionAr:
      'مفصولة بفواصل، بالترتيب الذي تعرضه الماكينة. احذف زوجاً لسحبه من الشباك. تركه فارغاً يتيح الستة جميعاً لا العكس.',
  },
  {
    key: 'machine.quickAmounts', category: 'machine', type: 'string', defaultValue: '100,500,1000',
    labelEn: 'Quick amounts', labelAr: 'المبالغ السريعة',
    descriptionEn: 'Comma-separated shortcut buttons on the keypad, up to six',
    descriptionAr: 'أزرار اختصار على لوحة المفاتيح مفصولة بفواصل، حتى ستة',
  },
  {
    key: 'machine.transferChannels', category: 'machine', type: 'string',
    defaultValue: 'بنك فلسطين,بال باي,جوال',
    labelEn: 'Transfer destinations', labelAr: 'جهات التحويل',
    descriptionEn:
      'Comma-separated. Where a bank payout can be sent — the teller picks one, and the choice is on the record. Removing a name stops it being offered without touching transfers already sent through it.',
    descriptionAr:
      'مفصولة بفواصل. الجهات التي يجوز إرسال التسليم البنكي إليها — يختار التلر واحدة وتُثبَّت على العملية. حذف اسم يمنع عرضه دون أن يمسّ حوالات أُرسلت عبره.',
  },
  {
    // The TikTok accounts withdrawals are made on: kept on the TikTok screen by the tellers' supervisor.
    key: 'tiktok.accounts', category: 'machine', type: 'json', defaultValue: [],
    labelEn: 'TikTok accounts', labelAr: 'أرقام حسابات تيك توك',
    descriptionEn: 'Kept on the TikTok screen.', descriptionAr: 'تُدار من شاشة تيك توك.',
    hidden: true,
  },
  {
    key: 'tiktok.usdRate', category: 'machine', type: 'money', defaultValue: '0',
    labelEn: 'TikTok dollar price', labelAr: 'سعر دولار تيكتوك',
    descriptionEn:
      'Shekels per dollar, filled in on the TikTok screen. The teller may change it for the withdrawal in front of them.',
    descriptionAr:
      'كم شيكل لكل دولار، ويظهر تلقائياً في شاشة تيكتوك. يمكن للتلر تغييره للعملية التي أمامه.',
  },
  {
    key: 'transfers.commissionRates', category: 'machine', type: 'string', defaultValue: '',
    labelEn: 'Commission per account', labelAr: 'عمولة كل حساب',
    descriptionEn:
      'Comma-separated name:percent pairs, such as "Akasha:0.5". What each account keeps for moving money, applied automatically when a transfer names it. Set once here rather than typed on every transfer, so the month’s cost of moving money can be totalled honestly.',
    descriptionAr:
      'أزواج الاسم:النسبة مفصولة بفواصل، مثل «عكاشة:0.5». ما يحتفظ به كل حساب مقابل تحريك المال، يُحسب تلقائياً حين يُسمّى الحساب في التحويل. يُضبط مرة هنا لا في كل حركة، حتى يمكن جمع كلفة نقل المال في الشهر بصدق.',
  },
  {
    key: 'transfers.approvalAbove', category: 'machine', type: 'string', defaultValue: '',
    labelEn: 'Transfer needing approval above', labelAr: 'سقف التحويل بلا موافقة',
    descriptionEn:
      'A delegated employee moving more than this waits for the manager. Empty means no ceiling. Never applies to the manager, who has nobody above him to ask.',
    descriptionAr:
      'الموظف المفوّض الذي ينقل أكثر من هذا ينتظر موافقة المدير. والفراغ يعني بلا سقف. لا يسري على المدير، إذ لا أحد فوقه ليسأله.',
  },
  {
    key: 'transfers.standingDays', category: 'machine', type: 'number', defaultValue: '2',
    labelEn: 'Days before a transfer is chased', labelAr: 'أيام قبل التنبيه على تحويل واقف',
    descriptionEn:
      'How long money may sit in transit before the screen marks it as standing. Money that left one balance and never reached the next is the failure this whole feature exists to prevent, so it is not left to memory.',
    descriptionAr:
      'كم يبقى المال في الطريق قبل أن تعلّمه الشاشة كواقف. المال الذي خرج من رصيد ولم يصل إلى التالي هو الخلل الذي بُنيت هذه الميزة لمنعه، فلا يُترك للذاكرة.',
  },
  {
    key: 'remittance.destinations', category: 'machine', type: 'string', defaultValue: '',
    labelEn: 'Remittance destinations', labelAr: 'وجهات الحوالات',
    descriptionEn:
      "Comma-separated, from the correspondent's price list. The teller picks one and it is recorded on the transfer. Removing a name stops it being offered and leaves transfers already sent to it as they were recorded.",
    descriptionAr:
      'مفصولة بفواصل، من تسعيرة المراسل. يختار التلر واحدة وتُثبَّت على الحوالة. حذف اسم يمنع عرضه ويترك الحوالات المرسلة إليه كما سُجّلت.',
  },
  {
    key: 'remittance.noticeNetworks', category: 'machine', type: 'string',
    defaultValue: 'WESTERN,MONEYGRAM,PAYPAL,RIA,USDT,BANK,OTHER',
    labelEn: 'Remittance methods in the customer inbox', labelAr: 'طرق الحوالات في واتساب العملاء',
    descriptionEn:
      'Comma-separated, offered on a remittance taken from a chat, in or out. WESTERN, MONEYGRAM, PAYPAL, RIA, USDT, BANK and OTHER are shown in the screen\'s language; any other name — an agent, a country — is shown as written.',
    descriptionAr:
      'مفصولة بفواصل، تظهر على الحوالة المأخوذة من المحادثة، واردة أو صادرة. WESTERN وMONEYGRAM وPAYPAL وRIA وUSDT وBANK وOTHER تظهر بلغة الشاشة، وأي اسم آخر — وكيل أو دولة — يظهر كما كُتب.',
  },
  {
    key: 'exchange.priceException.minutes', category: 'machine', type: 'number', defaultValue: 10,
    labelEn: 'A broken price lives for', labelAr: 'مدة صلاحية كسر السعر',
    descriptionEn:
      'Minutes an approved price stays usable. It is meant to cover the customer still standing at the counter — long enough to finish the deal, short enough that an unused approval cannot become a discount tomorrow.',
    descriptionAr:
      'عدد الدقائق التي يبقى فيها السعر المُوافق عليه صالحاً. المقصود هو الزبون الواقف الآن — مدة تكفي لإتمام الصفقة ولا تكفي لتتحول موافقة غير مستعملة إلى خصم جاهز غداً.',
  },
  {
    // Every special price waits for the manager, whatever the two settings below
    // allow. Off, they decide again what the teller may apply on his own.
    key: 'exchange.priceException.askManager', category: 'machine', type: 'boolean',
    defaultValue: true,
    labelEn: 'Every special price needs the manager',
    labelAr: 'كل سعر مميز يحتاج موافقة المدير',
    descriptionEn:
      'When on, a special price a teller enters is sent to the manager and cannot be used until it is approved; the two settings below are not applied. When off, those two decide what a teller may apply himself.',
    descriptionAr:
      'عند التفعيل، أي سعر مميز يكتبه التلر يُرسل طلباً للمدير ولا يُستعمل قبل موافقته، ولا يُعمل بالإعدادين التاليين. عند الإيقاف، يحدد الإعدادان التاليان ما يطبّقه التلر بنفسه.',
  },
  {
    // The teller's own room to give a regular a better price, without waiting
    // for the manager. Inside it the price applies at once; beyond it, or below
    // the office's cost, it goes to the manager as before. Every one is still a
    // one-off, stamped on its deal and counted in the teller's evaluation.
    key: 'exchange.priceException.selfGrantPercent', category: 'machine', type: 'number',
    defaultValue: 1, min: 0, max: 10,
    labelEn: 'Special price a teller may give himself (%)',
    labelAr: 'السعر المميز الذي يطبّقه التلر بنفسه (%)',
    descriptionEn:
      'How far from the board, in percent, a teller may move the price for a customer without asking. Within it the price applies at once — never below the office’s cost — and the manager is told; beyond it the manager approves as before. Zero sends every special price to the manager.',
    descriptionAr:
      'كم يستطيع التلر أن يبتعد عن سعر اللوحة، بالنسبة المئوية، لعميل مميز دون طلب موافقة. ضمن هذا الحد يُطبَّق السعر فوراً — ولا يكون أبداً تحت تكلفة المكتب — ويُبلَّغ المدير؛ وما يتجاوزه يوافق عليه المدير كما الآن. الصفر يرسل كل سعر مميز للمدير.',
  },
  {
    // The office's choice to trust the counter with every special price. On, a
    // teller applies whatever price he types, at once; the manager is told of
    // each, with a warning when it is at or past cost. Off, the percentage above
    // decides what needs the manager.
    key: 'exchange.priceException.tellerSetsPrice', category: 'machine', type: 'boolean',
    defaultValue: true,
    labelEn: 'Teller sets any special price himself',
    labelAr: 'التلر يطبّق أي سعر مميز بنفسه',
    descriptionEn:
      'When on, any special price a teller enters applies at once, with no limit and no approval; the manager is notified of each one, with a warning if it is at or below the office’s cost. When off, only prices within the percentage above apply at once and the rest go to the manager.',
    descriptionAr:
      'عند التفعيل، أي سعر مميز يكتبه التلر يُطبَّق فوراً بلا حد وبلا موافقة، ويُبلَّغ المدير بكل سعر، مع تنبيه إن كان عند تكلفة المكتب أو تحتها. عند الإيقاف، تُطبَّق فوراً فقط الأسعار ضمن النسبة أعلاه، والباقي يذهب للمدير.',
  },
  {
    key: 'exchange.priceException.anyAmount', category: 'machine', type: 'boolean',
    defaultValue: true,
    labelEn: 'Special price for any amount',
    labelAr: 'السعر المميز لأي مبلغ',
    descriptionEn:
      'When on, a special price applies to whatever amount the deal is recorded with, not only up to the amount typed when it was asked for. When off, it covers that amount and no more.',
    descriptionAr:
      'عند التفعيل، يُطبَّق السعر المميز على أي مبلغ تُسجَّل به العملية، لا فقط حتى المبلغ المكتوب عند طلبه. عند الإيقاف، يغطي ذلك المبلغ فقط.',
  },
  {
    key: 'market.enabled', category: 'machine', type: 'boolean', defaultValue: true,
    labelEn: 'Market strip', labelAr: 'شريط السوق',
    descriptionEn:
      'Show the market ticker across the top of every screen. It is never used to price anything — the branch quotes the board its manager publishes.',
    descriptionAr:
      'عرض شريط السوق أعلى كل شاشة. لا يُسعَّر به شيء إطلاقاً — المكتب يسعّر بلوحته المنشورة.',
  },
  {
    key: 'market.liveSource', category: 'machine', type: 'boolean', defaultValue: true,
    labelEn: 'Live market prices', labelAr: 'أسعار البورصة اللحظية',
    descriptionEn:
      'Ask the live market for each pair, falling back to the free daily reference for anything it does not answer. Turn this off to use the reference alone.',
    descriptionAr:
      'سؤال السوق اللحظي عن كل زوج، والرجوع إلى المرجع اليومي المجاني لما لا يجيب عنه. أوقفه للاكتفاء بالمرجع.',
  },
  {
    key: 'market.pairs', category: 'machine', type: 'string',
    defaultValue: 'USD/ILS,EUR/USD,GBP/USD,USD/JOD,USD/TRY,USD/EGP,XAU/USD',
    labelEn: 'Ticker pairs', labelAr: 'أزواج الشريط',
    descriptionEn:
      'Comma-separated, in the order they scroll. Any pair the sources can price works — XAU is gold the ounce, USDT the coin. A pair nothing can price is simply left out.',
    descriptionAr:
      'مفصولة بفواصل، بالترتيب الذي تمرّ به. أي زوج تستطيع المصادر تسعيره يعمل — XAU هو الذهب للأونصة، وUSDT العملة. والزوج الذي لا يُسعَّر يُترك.',
  },
  {
    key: 'market.refreshMinutes', category: 'machine', type: 'number', defaultValue: 10,
    labelEn: 'Market refresh', labelAr: 'تحديث السوق',
    descriptionEn:
      'Minutes between calls to the rate source. One call serves every screen in the office, so this is not per device.',
    descriptionAr:
      'الدقائق بين كل استعلام والذي يليه. الاستعلام الواحد يخدم كل شاشات المكتب، فهذا ليس لكل جهاز.',
  },
  {
    key: 'machine.maxAmount', category: 'machine', type: 'money', defaultValue: '0',
    labelEn: 'Counter limit', labelAr: 'حد الشباك',
    descriptionEn:
      'Largest amount a teller may exchange on the machine, measured on what the customer hands over. Above it the manager records the transaction. Zero removes the limit.',
    descriptionAr:
      'أكبر مبلغ يستطيع التلر تصريفه على الماكينة، محسوباً على ما يدفعه العميل. فوقه يسجل المدير العملية بنفسه. القيمة صفر تلغي الحد.',
  },
  {
    key: 'machine.requireCustomerAbove', category: 'machine', type: 'money', defaultValue: '0',
    labelEn: 'Require a customer above', labelAr: 'اشتراط عميل فوق',
    descriptionEn:
      'At or above this amount the exchange must be attached to a registered customer. Zero never requires one.',
    descriptionAr:
      'عند هذا المبلغ أو فوقه يجب ربط العملية بعميل مسجّل. القيمة صفر تلغي الاشتراط.',
  },

  // --- Security ------------------------------------------------------------
  {
    key: 'security.sessionIdleMinutes', category: 'security', type: 'number', defaultValue: 60, min: 5, max: 480,
    labelEn: 'Idle timeout (minutes)', labelAr: 'مهلة الخمول (دقائق)',
    descriptionEn: 'Sign out an inactive session after this long', descriptionAr: 'إنهاء الجلسة غير النشطة بعد هذه المدة',
    isSensitive: true,
  },
  {
    key: 'security.passwordMaxAgeDays', category: 'security', type: 'number', defaultValue: 90, min: 0, max: 365,
    labelEn: 'Password expiry (days)', labelAr: 'انتهاء كلمة المرور (أيام)',
    descriptionEn: 'Force a password change after this many days — 0 disables expiry',
    descriptionAr: 'إجبار تغيير كلمة المرور بعد هذه المدة — القيمة 0 تعطّل الانتهاء',
    isSensitive: true,
  },
  {
    key: 'security.requireTwoFactorForAdmins', category: 'security', type: 'boolean', defaultValue: false,
    labelEn: 'Require 2FA for administrators', labelAr: 'اشتراط التحقق بخطوتين للمدراء',
    descriptionEn: 'Administrators must enrol a second factor', descriptionAr: 'يجب على المدراء تفعيل التحقق بخطوتين',
    isSensitive: true,
  },

  // --- USDT ----------------------------------------------------------------
  {
    key: 'usdt.syncIntervalSeconds', category: 'usdt', type: 'number', defaultValue: 120, min: 30, max: 3600,
    labelEn: 'Sync interval (seconds)', labelAr: 'فترة المزامنة (ثواني)',
    descriptionEn: 'How often monitored wallets are polled', descriptionAr: 'معدل تحديث المحافظ المراقبة',
  },
  {
    key: 'usdt.minConfirmations', category: 'usdt', type: 'number', defaultValue: 19, min: 1, max: 100,
    labelEn: 'Minimum confirmations', labelAr: 'الحد الأدنى للتأكيدات',
    descriptionEn: 'Confirmations required before a transfer counts as final',
    descriptionAr: 'عدد التأكيدات المطلوبة قبل اعتبار التحويل نهائياً',
  },
  {
    key: 'usdt.provider', category: 'usdt', type: 'select', defaultValue: 'MANUAL',
    labelEn: 'Blockchain provider', labelAr: 'مزود بيانات الشبكة',
    descriptionEn: 'MANUAL records transfers entered by staff; the others poll a public API',
    descriptionAr: 'الوضع اليدوي يسجل التحويلات المدخلة من الموظفين؛ الباقي يستعلم من واجهة عامة',
    options: [
      { value: 'MANUAL', labelEn: 'Manual entry', labelAr: 'إدخال يدوي' },
      { value: 'TRON', labelEn: 'TRON (TronGrid)', labelAr: 'ترون (TronGrid)' },
      { value: 'ETHEREUM', labelEn: 'Ethereum (Etherscan)', labelAr: 'إيثيريوم (Etherscan)' },
      { value: 'BSC', labelEn: 'BNB Smart Chain (BEP-20)', labelAr: 'شبكة BNB (BEP-20)' },
    ],
  },
  {
    key: 'usdt.counterEnabled', category: 'usdt', type: 'boolean', defaultValue: true,
    labelEn: 'USDT counter', labelAr: 'شاشة استلام USDT',
    descriptionEn: 'Let tellers open counter requests and show a receiving address',
    descriptionAr: 'السماح للتلر بفتح طلبات استلام وعرض عنوان الاستقبال',
  },
  {
    key: 'usdt.customerReceipt', category: 'usdt', type: 'boolean', defaultValue: true,
    labelEn: 'Send a USDT receipt to the customer', labelAr: 'إرسال إيصال USDT للعميل',
    descriptionEn:
      'When USDT is taken in from a customer on file, send them a receipt on WhatsApp from the private number: what arrived, what they get and how, and when. Never the price or the reference. The teller can leave one out on the receiving screen.',
    descriptionAr:
      'عند استلام USDT من عميل له ملف، يُرسل له إيصال على واتساب من الرقم الخاص: ما وصل، وما يستحقه وكيف يُدفع، والتاريخ. بدون السعر أو رقم المعاملة. يستطيع التلر إلغاءه لمعاملة بعينها من شاشة الاستلام.',
  },
  {
    key: 'usdt.groupReceiptDefault', category: 'usdt', type: 'boolean', defaultValue: false,
    labelEn: "Send to the customer's group by default", labelAr: 'الإرسال إلى مجموعة الزبون مفعّل تلقائياً',
    descriptionEn:
      "When USDT is taken in from a customer with a linked group, the option to send the receipt and the received notice to their group starts ticked. The teller can untick it for one deal. Off, the option is still there to tick by hand.",
    descriptionAr:
      'عند استلام USDT من زبون له مجموعة مربوطة، يكون خيار إرسال الإيصال وإشعار الاستلام إلى مجموعته مفعّلاً من البداية، ويستطيع التلر إلغاءه لمعاملة بعينها. عند الإيقاف يبقى الخيار موجوداً ويفعّله التلر بيده.',
  },
  {
    key: 'usdt.trackingLinks', category: 'usdt', type: 'boolean', defaultValue: false,
    labelEn: 'Tracking links for customers', labelAr: 'روابط متابعة الحركات للزبائن',
    descriptionEn:
      "A USDT deal gets a private link the customer opens to see where it stands: received, waiting for the transfer to their account, sent. Nothing else of the office is shown on it — no name, no phone, no balance. The link goes under the receipt sent to the customer's group, and can be copied from the deal's page. Off, every link stops working.",
    descriptionAr:
      'لكل حركة USDT رابط خاص يفتحه الزبون ليرى حالتها: تم الاستلام، بانتظار التحويل إلى حسابه، تم التحويل. لا يظهر فيه شيء آخر: لا اسم ولا رقم هاتف ولا رصيد. يُضاف الرابط تحت الإيصال المرسل إلى مجموعة الزبون، ويمكن نسخه من صفحة الحركة. عند الإيقاف تتوقف كل الروابط عن العمل.',
  },
  {
    // Another coin on the Binance account is priced at the world's price; the
    // teller may take off a margin of their own, up to this.
    key: 'usdt.coinMarginMax', category: 'usdt', type: 'number', defaultValue: 5, min: 0, max: 50,
    labelEn: 'Largest teller margin on other coins (%)', labelAr: 'أقصى هامش للتلر على العملات الأخرى (%)',
    descriptionEn:
      'A coin other than USDT on the Binance account is priced at the world market price. The teller may lower it by a margin of their own, up to this percentage; never above the market. 0 allows no margin.',
    descriptionAr:
      'العملة غير USDT على حساب Binance تُسعَّر بالسعر العالمي. يستطيع التلر خفضه بهامش منه حتى هذه النسبة، ولا يرفعه فوق السعر العالمي أبداً. 0 يمنع الهامش.',
  },
  {
    // The customer's USDT receipt, in the office's own words. {coins} is what
    // arrived, {total} what they get; both are written left to right.
    key: 'usdt.receiptCaption', category: 'usdt', type: 'string', multiline: true,
    defaultValue: '✅ تم استلام {coins} بنجاح\nالمبلغ المستحق لك: {total}\nشكراً لتعاملك معنا 🤝',
    labelEn: 'USDT receipt message', labelAr: 'نص رسالة إيصال USDT',
    descriptionEn:
      'Sent under the receipt image. {coins} is what arrived and {total} what the customer gets; {customer} is their name. Empty sends the image alone.',
    descriptionAr:
      'يُرسل تحت صورة الإيصال. {coins} ما وصل، و{total} ما يستحقه العميل، و{customer} اسمه. اتركه فارغاً لإرسال الصورة وحدها.',
  },
  {
    key: 'usdt.receiptTitle', category: 'usdt', type: 'string', defaultValue: 'تم استلام المبلغ بنجاح',
    labelEn: 'Heading on the USDT receipt image', labelAr: 'العنوان على صورة إيصال USDT',
    descriptionEn: 'The green line at the top of the receipt image.',
    descriptionAr: 'السطر الأخضر أعلى صورة الإيصال.',
  },
  {
    key: 'usdt.receiptFooter', category: 'usdt', type: 'string', defaultValue: 'شكراً لتعاملك معنا',
    labelEn: 'Foot of the USDT receipt image', labelAr: 'السطر الأخير على صورة إيصال USDT',
    descriptionEn: 'The line at the foot of the receipt image; the office name follows it. Empty leaves the office name alone.',
    descriptionAr: 'السطر في أسفل صورة الإيصال، ويتبعه اسم المكتب. اتركه فارغاً ليبقى اسم المكتب وحده.',
  },
  {
    key: 'usdt.autoSendEnabled', category: 'usdt', type: 'boolean', defaultValue: false,
    labelEn: 'The program sends the coins itself', labelAr: 'البرنامج يرسل العملة بنفسه',
    descriptionEn:
      'After a manager releases a sale, put the transfer on the chain automatically instead of somebody opening a wallet. It needs a hot wallet key in the server environment; without one this does nothing.',
    descriptionAr:
      'بعد إفراج المدير، يضع التحويل على السلسلة تلقائياً بدل أن يفتح أحدهم محفظته. يحتاج مفتاح محفظة ساخنة في بيئة الخادم، وبدونه لا يفعل شيئاً.',
  },
  {
    key: 'usdt.autoSendMaxPerTransfer', category: 'usdt', type: 'money', defaultValue: '500',
    labelEn: 'Most the program sends at once', labelAr: 'أكبر ما يرسله البرنامج دفعة واحدة',
    descriptionEn:
      'Above this the sale waits for somebody to send it by hand. Zero removes the ceiling, which is not advised while a key sits on the server.',
    descriptionAr:
      'ما فوقه ينتظر من يرسله بيده. والصفر يلغي السقف، وهو غير محبّذ ومفتاحٌ على الخادم.',
  },
  {
    key: 'usdt.autoSendMaxPerDay', category: 'usdt', type: 'money', defaultValue: '2000',
    labelEn: 'Most the program sends in a day', labelAr: 'أكبر ما يرسله البرنامج في يوم',
    descriptionEn:
      'Counted across every automatic send since midnight. It is what a stolen key is worth in a day, so keep it near what the counter actually needs.',
    descriptionAr:
      'يُحسب على كل ما أُرسل آلياً منذ منتصف الليل. وهو ما يساويه مفتاحٌ مسروق في يوم، فاجعله قريباً مما يحتاجه الشباك فعلاً.',
  },
  {
    key: 'usdt.withdrawalRequiresApproval', category: 'usdt', type: 'boolean', defaultValue: true,
    labelEn: 'A manager releases every USDT send', labelAr: 'المدير يُفرج عن كل سحب USDT',
    descriptionEn:
      'The customer pays and the coins are reserved as usual, but nobody may put the transfer on the chain until a manager approves it. A decline reverses the sale.',
    descriptionAr:
      'يدفع العميل وتُحجز العملة كالعادة، لكن لا يضع أحد التحويل على السلسلة حتى يوافق المدير. والرفض يعكس العملية.',
  },
  {
    key: 'usdt.withdrawalEnabled', category: 'usdt', type: 'boolean', defaultValue: true,
    labelEn: 'USDT withdrawals', labelAr: 'سحب USDT',
    descriptionEn: 'Let tellers sell USDT and send it to a customer wallet',
    descriptionAr: 'السماح للتلر ببيع USDT وإرساله إلى محفظة العميل',
  },
  {
    key: 'usdt.withdrawalMaxAmount', category: 'usdt', type: 'money', defaultValue: '0',
    labelEn: 'Withdrawal limit', labelAr: 'حد السحب',
    descriptionEn:
      'Largest amount of USDT a teller may send in one withdrawal. Zero removes the limit.',
    descriptionAr:
      'أكبر مبلغ USDT يستطيع التلر إرساله في عملية سحب واحدة. القيمة صفر تلغي الحد.',
  },
  {
    key: 'usdt.counterRequestMinutes', category: 'usdt', type: 'number', defaultValue: 30, min: 5, max: 240,
    labelEn: 'Request validity (minutes)', labelAr: 'صلاحية الطلب (دقائق)',
    descriptionEn:
      'How long a quoted request stays open. The rate is held for this long, so a long window is a position the branch is carrying.',
    descriptionAr:
      'المدة التي يبقى فيها الطلب مفتوحاً. السعر مثبَّت طوال هذه المدة، فالمدة الطويلة مخاطرة سعرية يتحملها الفرع.',
  },
  {
    key: 'usdt.counterMaxAmount', category: 'usdt', type: 'money', defaultValue: '0',
    labelEn: 'Maximum per request', labelAr: 'الحد الأعلى للطلب',
    descriptionEn: 'Largest USDT amount a teller may quote at the counter. Zero removes the limit.',
    descriptionAr: 'أكبر مبلغ USDT يستطيع التلر تسعيره عند الشباك. القيمة صفر تلغي الحد.',
  },
  {
    key: 'usdt.payoutEditLimit', category: 'usdt', type: 'number', defaultValue: 5, min: 0, max: 100,
    labelEn: 'Limit on changing a USDT payout (%)', labelAr: 'حد تعديل مبلغ وسعر استلام اليواس (%)',
    descriptionEn:
      'How far a teller may change what a USDT receipt pays from the computed figure, or its shekel price from the board, so a typing slip is refused rather than paid. Zero removes the limit.',
    descriptionAr:
      'أقصى فرق يستطيع التلر به تعديل المبلغ المحسوب عند استلام اليواس، أو سعر الشيكل عن اللوحة، حتى يُرفض خطأ الكتابة بدل دفعه. القيمة صفر تلغي الحد.',
  },
  {
    key: 'usdt.usdPercentCash', category: 'usdt', type: 'number', defaultValue: 0, min: 0, max: 99,
    labelEn: 'USDT for cash dollars: percentage', labelAr: 'نسبة استلام اليواس مقابل دولار نقدي',
    descriptionEn:
      'Filled in when USDT is paid out in cash dollars; the teller may change it for the deal. 1 means 1000 USDT pays 990 dollars. Zero fills in nothing, so the teller must type one.',
    descriptionAr:
      'تظهر جاهزة عند دفع اليواس بالدولار النقدي، ويستطيع التلر تعديلها للعملية. القيمة 1 تعني أن 1000 يواس تساوي 990 دولاراً. القيمة صفر تبقي الخانة فارغة ليكتبها التلر.',
  },
  {
    key: 'usdt.usdPercentBroker', category: 'usdt', type: 'number', defaultValue: 0, min: 0, max: 99,
    labelEn: 'USDT for bank dollars: percentage', labelAr: 'نسبة استلام اليواس مقابل دولار بنكي',
    descriptionEn:
      'The same, when the dollars are paid by bank transfer. Zero fills in nothing, so the teller must type one.',
    descriptionAr:
      'مثلها عند دفع الدولار بتحويل بنكي. القيمة صفر تبقي الخانة فارغة ليكتبها التلر.',
  },
  {
    key: 'usdt.counterUniqueAmount', category: 'usdt', type: 'boolean', defaultValue: true,
    labelEn: 'Reserve a distinct amount', labelAr: 'حجز مبلغ مميّز',
    descriptionEn:
      'Ask each customer for an amount no other open request is waiting for, so two people sending the same figure are never confused. Switching this off means the teller must identify every transfer by hash.',
    descriptionAr:
      'مطالبة كل عميل بمبلغ لا ينتظره طلب آخر مفتوح، حتى لا يختلط شخصان أرسلا نفس الرقم. إيقافه يعني أن على التلر تمييز كل تحويل ببصمته.',
    isSensitive: true,
  },

  // --- WhatsApp ------------------------------------------------------------
  {
    key: 'whatsapp.enabled', category: 'whatsapp', type: 'boolean', defaultValue: false,
    labelEn: 'Send every deal to the WhatsApp group',
    labelAr: 'إرسال كل عملية إلى مجموعة الواتساب',
    descriptionEn:
      'When on, each deal is written to the group chosen above the moment it is recorded, and each deletion too. Needs the number linked and a group chosen.',
    descriptionAr:
      'عند تفعيله تُرسل كل عملية إلى المجموعة المختارة أعلاه فور تسجيلها، وكذلك كل حذف. يحتاج ربط الرقم واختيار المجموعة.',
  },
  {
    key: 'whatsapp.remittanceDeliveryNotices', category: 'whatsapp', type: 'boolean', defaultValue: false,
    labelEn: 'Keep delivery notices from the remittance groups',
    labelAr: 'جلب إشعارات التسليم من مجموعات الحوالات',
    descriptionEn:
      'When on, a photo sent in reply to a remittance’s message in its group is kept on the remittance as its delivery notice, and shows on its page and in the movements log’s file. Nothing is written in the group.',
    descriptionAr:
      'عند تفعيله، كل صورة تُرسل رداً على رسالة الحوالة في مجموعتها تُحفظ مع الحوالة كإشعار تسليم، وتظهر في صفحتها وفي ملف السجل المفصّل. لا يُكتب شيء في المجموعة.',
  },
  {
    key: 'whatsapp.cancelMark', category: 'whatsapp', type: 'boolean', defaultValue: true,
    labelEn: '❌ on a cancelled deal’s message',
    labelAr: '❌ على رسالة العملية الملغاة',
    descriptionEn:
      'When a deal is cancelled, the bot reacts ❌ on the message it went out as, and on its copy in the transfers group. Only for deals sent after this was added.',
    descriptionAr:
      'عند إلغاء عملية يضع البوت ❌ على رسالتها في المجموعة، وعلى نسختها في مجموعة التحويلات. فقط للعمليات المرسلة بعد إضافة هذه الميزة.',
  },
  {
    key: 'whatsapp.cancelMessage', category: 'whatsapp', type: 'boolean', defaultValue: true,
    labelEn: 'Cancellation message',
    labelAr: 'رسالة الإلغاء',
    descriptionEn:
      'When a deal is cancelled, the bot also writes a message saying so, with who cancelled it and why. Off, the ❌ alone marks it.',
    descriptionAr:
      'عند إلغاء عملية يرسل البوت أيضاً رسالة بالإلغاء، فيها من ألغاها والسبب. عند إيقافه تكفي ❌ وحدها.',
  },
  {
    key: 'whatsapp.dealDetailed', category: 'whatsapp', type: 'boolean', defaultValue: true,
    labelEn: 'Exchange and USDT receipts: the deal in full',
    labelAr: 'الصرافة واستلام USDT: الحركة بتفاصيلها',
    descriptionEn:
      'The group exchange and USDT receipts are announced in gets each deal with its kind, number, wallet, name, amount, rate, date and time, each labelled. Off, the four plain lines. The bank-transfers group always gets the plain lines.',
    descriptionAr:
      'تصل حركة الصرافة واستلام USDT إلى مجموعتها بتفاصيلها: نوع الحركة، الرقم، المحفظة، الاسم، المبلغ، سعر الصرف، التاريخ والوقت. عند إيقافه تصل بالأسطر الأربعة. مجموعة التحويلات البنكية تبقى دائماً بدون تفاصيل.',
  },
  {
    key: 'customers.transferReceipt', category: 'whatsapp', type: 'boolean', defaultValue: true,
    labelEn: 'Send the bank receipt to the customer', labelAr: 'إرسال إشعار البنك للعميل',
    descriptionEn:
      'When a bank receipt is attached to a deal whose customer has a conversation with the private number, send it to them there with «تم التحويل بنجاح ✔» and where it went. Each receipt once.',
    descriptionAr:
      'عند إرفاق إشعار بنك بحركة لعميل له محادثة مع الرقم الخاص، يُرسل له الإشعار هناك مع «تم التحويل بنجاح ✔» والجهة التي حُوّل إليها. كل إشعار مرة واحدة.',
  },
  {
    key: 'remittance.agentAi', category: 'whatsapp', type: 'boolean', defaultValue: true,
    labelEn: 'Read agents’ answers with AI', labelAr: 'قراءة ردود الوكلاء بالذكاء الاصطناعي',
    descriptionEn: 'An agent’s answer in a group where a remittance waits is read — confirmed, refused, asking for something, or a different sum — and shown beside the remittance. It decides nothing by itself.',
    descriptionAr: 'رد الوكيل في مجموعة تنتظر فيها حوالة يُقرأ — مؤكدة، مرفوضة، يطلب معلومة، أو مبلغ مختلف — ويظهر بجانب الحوالة. لا يقرّر شيئاً وحده.',
  },
  {
    key: 'remittance.autoConfirm', category: 'whatsapp', type: 'boolean', defaultValue: true,
    labelEn: 'Confirm a remittance from the agent’s answer', labelAr: 'تأكيد الحوالة تلقائياً من رد الوكيل',
    descriptionEn:
      'When the agent answers a notice sent for checking with a plain yes — «تم», «واصل», ✅ — quoting its photo (or as the only notice waiting in that group), it is confirmed by itself and marked automatic. It can be reopened.',
    descriptionAr:
      'عندما يرد الوكيل على إشعار أُرسل للتشييك بكلمة موافقة واضحة — «تم»، «واصل»، ✅ — مقتبساً صورته (أو كان الإشعار الوحيد المنتظر في تلك المجموعة)، يتأكد وحده ويُعلَّم «تلقائي». ويمكن إعادة فتحه.',
  },
  {
    // The office's accounts customers pay into, as the inbox's «معلومات» button sends them.
    key: 'inbox.officeAccounts', category: 'whatsapp', type: 'json', defaultValue: [],
    labelEn: 'Office accounts for customers', labelAr: 'حسابات المكتب للعملاء',
    descriptionEn: 'Set from the «معلومات» button in the customers inbox.', descriptionAr: 'تُضبط من زر «معلومات» في واتساب العملاء.',
    hidden: true,
  },
  {
    // Each Jawwal Pay wallet's group, and the time its daily statement is sent there.
    key: 'ewallet.groups', category: 'whatsapp', type: 'json', defaultValue: {},
    labelEn: 'Jawwal Pay wallets’ groups', labelAr: 'مجموعات محافظ جوال باي',
    descriptionEn: 'Set on the Jawwal Pay wallets page.', descriptionAr: 'يُضبط من صفحة «محافظ جوال باي».',
    hidden: true,
  },
  {
    // The private number's bot taking remittance notices in: the requests group, the sending number, what it says.
    key: 'remittance.botIntake', category: 'whatsapp', type: 'json', defaultValue: {},
    labelEn: 'Remittance notices taken in by the bot', labelAr: 'استقبال الحوالات عبر البوت',
    descriptionEn: 'Set on the remittance board.', descriptionAr: 'يُضبط من «لوحة الحوالات».',
    hidden: true,
  },
  {
    // The numbers that take a customer's remittance notice in by themselves, and what the customer is told.
    key: 'remittance.autoIntake', category: 'whatsapp', type: 'json', defaultValue: {},
    labelEn: 'Remittance notices taken in by themselves', labelAr: 'الاستقبال التلقائي للحوالات',
    descriptionEn: 'Set on the remittance routes page.', descriptionAr: 'يُضبط من صفحة «توجيه الحوالات».',
    hidden: true,
  },
  {
    key: 'whatsapp.editMessages', category: 'whatsapp', type: 'boolean', defaultValue: true,
    labelEn: 'Edited deal: correct its message',
    labelAr: 'تعديل الحركة يعدّل رسالتها',
    descriptionEn:
      'When a deal’s name, number, wallet or account is edited, the bot edits its message in the group, and its copy in the transfers group. After 15 minutes WhatsApp no longer allows it, so the corrected message goes as a reply marked «✏️ تصحيح». Only for deals sent after this was added.',
    descriptionAr:
      'عند تعديل اسم الحركة أو رقمها أو محفظتها أو حسابها، يعدّل البوت رسالتها في المجموعة ونسختها في مجموعة التحويلات. بعد 15 دقيقة لا يسمح واتساب بالتعديل، فيرسل البوت الرسالة المصحّحة رداً على القديمة بعنوان «✏️ تصحيح».',
  },
  {
    key: 'whatsapp.autoTransferStatus', category: 'whatsapp', type: 'boolean', defaultValue: true,
    labelEn: 'Answer «where is my transfer?» by itself', labelAr: 'الرد تلقائياً على «وين حوالتي؟»',
    descriptionEn: 'A customer asking after their transfer on a teller’s number is answered at once with where it stands, and the bank’s receipt when it went. Only when they have a transfer of the last three days; once in fifteen minutes a conversation.',
    descriptionAr: 'العميل الذي يسأل عن حوالته على رقم التلر يُرد عليه فوراً بحالتها، مع إشعار البنك إن نُفّذت. فقط إذا كانت له حوالة في آخر ثلاثة أيام، ومرة كل 15 دقيقة للمحادثة.',
  },
  {
    // Messages to many groups with one press, from the tellers' supervisor's screen.
    key: 'broadcast.enabled', category: 'whatsapp', type: 'boolean', defaultValue: false,
    labelEn: 'Messages to groups from the supervisor', labelAr: 'رسائل المجموعات من المشرف',
    descriptionEn: 'The tellers’ supervisor and the manager can send the office’s prices or a notice to many WhatsApp groups with one press, one group after another with a gap between them.',
    descriptionAr: 'يستطيع مشرف التلر والمدير إرسال نشرة الأسعار أو إعلان إلى مجموعات واتساب كثيرة بضغطة واحدة، مجموعة بعد أخرى بفاصل بينها.',
  },
  {
    key: 'broadcast.gapSeconds', category: 'whatsapp', type: 'number', defaultValue: 8, min: 4, max: 60,
    labelEn: 'Seconds between two groups', labelAr: 'الثواني بين مجموعة وأخرى',
    descriptionEn: 'How long to wait before the next group, with a few seconds more or less each time. Sending to many groups at once is what gets a number banned.',
    descriptionAr: 'كم ينتظر قبل المجموعة التالية، مع ثوانٍ زائدة أو ناقصة كل مرة. الإرسال لمجموعات كثيرة دفعة واحدة هو ما يسبب حظر الرقم.',
  },
  {
    key: 'broadcast.maxGroups', category: 'whatsapp', type: 'number', defaultValue: 80, min: 1, max: 300,
    labelEn: 'Most groups in one message', labelAr: 'أقصى عدد مجموعات في الإرسال الواحد',
    descriptionEn: 'A message to more groups than this is refused.',
    descriptionAr: 'الإرسال إلى مجموعات أكثر من هذا العدد يُرفض.',
  },
  {
    // The bot answering a price question in a group: only under the office's message or naming the number.
    key: 'broadcast.priceReplies', category: 'whatsapp', type: 'boolean', defaultValue: false,
    labelEn: 'The bot answers price questions in groups', labelAr: 'رد البوت على أسئلة الأسعار في المجموعات',
    descriptionEn: 'Someone in a group who replies to the office’s price message, or mentions the office’s number, and asks a price («how much is the dollar?») is answered at once with today’s price, from the prices on the system only. Anything else is left for the staff.',
    descriptionAr: 'من يرد في مجموعة على رسالة الأسعار من المكتب، أو يذكر رقم المكتب، ويسأل عن سعر («كم الدولار؟») يُرد عليه فوراً بسعر اليوم، من أسعار النظام فقط. غير ذلك يبقى للموظفين.',
  },
  {
    key: 'broadcast.priceRepliesPerHour', category: 'whatsapp', type: 'number', defaultValue: 6, min: 1, max: 30,
    labelEn: 'Price answers an hour in one group', labelAr: 'عدد ردود الأسعار في الساعة للمجموعة الواحدة',
    descriptionEn: 'Past this the bot stays quiet in that group until the hour is over.',
    descriptionAr: 'بعد هذا العدد يسكت البوت في تلك المجموعة حتى تنقضي الساعة.',
  },
  {
    key: 'whatsapp.reportCode', category: 'whatsapp', type: 'string', defaultValue: '#جرد',
    labelEn: 'Report code', labelAr: 'رمز طلب الجرد',
    descriptionEn:
      'Written in the group followed by a teller’s name — «#جرد أحمد» — the bot answers with that teller’s cash and deals today. Only from the numbers below.',
    descriptionAr:
      'يُكتب في المجموعة ثم اسم التلر — مثل «#جرد أحمد» — فيرد البوت بصندوق التلر وعملياته اليوم. فقط من الأرقام أدناه.',
  },
  {
    key: 'whatsapp.reportNumbers', category: 'whatsapp', type: 'string', defaultValue: '',
    labelEn: 'Numbers allowed to ask', labelAr: 'الأرقام المسموح لها طلب الجرد',
    descriptionEn:
      'Separated by commas, e.g. 0597000000, 0599000000. Empty means nobody; anyone else typing the code is ignored.',
    descriptionAr:
      'تُفصل بفواصل، مثل 0597000000, 0599000000. فارغ يعني لا أحد، وأي رقم آخر يكتب الرمز يتجاهله البوت.',
  },
  {
    key: 'whatsapp.groupId', category: 'whatsapp', type: 'string', defaultValue: '', hidden: true,
    labelEn: 'WhatsApp group', labelAr: 'مجموعة الواتساب',
    descriptionEn: 'Chosen from the list of the linked number’s groups', descriptionAr: 'تُختار من مجموعات الرقم المرتبط',
  },
  {
    key: 'whatsapp.groupName', category: 'whatsapp', type: 'string', defaultValue: '', hidden: true,
    labelEn: 'WhatsApp group name', labelAr: 'اسم مجموعة الواتساب',
    descriptionEn: 'Kept for display', descriptionAr: 'للعرض فقط',
  },
  {
    key: 'whatsapp.welcomeMessage', category: 'whatsapp', type: 'string', defaultValue: '', hidden: true,
    labelEn: 'WhatsApp welcome message', labelAr: 'الرسالة الترحيبية في الواتساب',
    descriptionEn: 'Written on the WhatsApp panel', descriptionAr: 'تُكتب من لوحة الواتساب',
  },
  {
    key: 'whatsapp.welcomedGroups', category: 'whatsapp', type: 'string', defaultValue: '', hidden: true,
    labelEn: 'WhatsApp groups already welcomed', labelAr: 'مجموعات الواتساب التي وصلها الترحيب',
    descriptionEn: 'Kept so that a group is welcomed once', descriptionAr: 'لتصل الرسالة إلى كل مجموعة مرة واحدة',
  },
  {
    key: 'whatsapp.groupRoutes', category: 'whatsapp', type: 'string', defaultValue: '', hidden: true,
    labelEn: 'WhatsApp groups by kind of deal', labelAr: 'مجموعات الواتساب حسب نوع العملية',
    descriptionEn: 'Chosen on the WhatsApp panel', descriptionAr: 'تُختار من لوحة الواتساب',
  },
  {
    // What the bot understands in the reverse-movements group: a list of words for each meaning.
    key: 'bank.reverseWords', category: 'whatsapp', type: 'json', defaultValue: {}, hidden: true,
    labelEn: 'Words understood in the reverse-movements group', labelAr: 'ما يفهمه البوت في مجموعة الحركات العكسية',
    descriptionEn: 'Set on the reverse-movements page', descriptionAr: 'يُضبط من صفحة «الحركات العكسية»',
  },
  {
    // The end-of-day total of USDT receipts, told to their group: off until the manager switches it on.
    key: 'usdt.groupReport', category: 'whatsapp', type: 'json', defaultValue: {}, hidden: true,
    labelEn: 'USDT receipts group: the daily total', labelAr: 'مجموعة استلام اليواس: الإجمالي اليومي',
    descriptionEn: 'Set on the USDT receipts group page', descriptionAr: 'يُضبط من صفحة «مجموعة استلام اليواس»',
  },
  {
    key: 'usdt.groupReportState', category: 'whatsapp', type: 'json', defaultValue: {}, hidden: true,
    labelEn: 'USDT receipts group: the last day sent', labelAr: 'مجموعة استلام اليواس: آخر يوم أُرسل',
    descriptionEn: 'Kept by the system', descriptionAr: 'يحفظه النظام',
  },
  {
    key: 'whatsapp.forwardRules', category: 'whatsapp', type: 'string', defaultValue: '[]', hidden: true,
    labelEn: 'Messages passed from group to group', labelAr: 'نقل الرسائل من مجموعة إلى أخرى',
    descriptionEn: 'Set on the WhatsApp panel', descriptionAr: 'تُضبط من لوحة الواتساب',
  },
  {
    key: 'whatsapp.tiktokRecipients', category: 'whatsapp', type: 'string', defaultValue: '[]', hidden: true,
    labelEn: 'Who TikTok withdrawals are sent to, each with a group', labelAr: 'مستلمو سحوبات التيك توك ومجموعاتهم',
    descriptionEn: 'Set on the WhatsApp panel', descriptionAr: 'تُضبط من لوحة الواتساب',
  },

  {
    // Off until the manager has linked the number and chosen who hears of requests.
    key: 'whatsapp.privateBotEnabled', category: 'whatsapp', type: 'boolean', defaultValue: false,
    labelEn: 'Answer customers on the private number', labelAr: 'الرد على العملاء في الرقم الخاص',
    descriptionEn:
      'Whoever writes to the private number is answered automatically with the published prices. Needs the number linked and a group chosen for customer requests.',
    descriptionAr:
      'يرد البوت تلقائياً على كل من يراسل الرقم الخاص بالأسعار المنشورة. يحتاج ربط الرقم واختيار مجموعة طلبات العملاء.',
  },
  {
    key: 'whatsapp.privateBotDailyLimit', category: 'whatsapp', type: 'number', defaultValue: 300, min: 0, max: 5000,
    labelEn: 'Private number: answers a day', labelAr: 'الرقم الخاص: عدد الردود في اليوم',
    descriptionEn:
      'Each answer has a small cost. Past this many in a day, customers are told a member of staff will contact them.',
    descriptionAr:
      'لكل رد تكلفة صغيرة. بعد هذا العدد في اليوم يُبلَّغ العميل أن موظفاً سيتواصل معه.',
  },

  {
    // Writing first to strangers is what gets a linked number banned.
    key: 'whatsapp.inboxNewChatsPerDay', category: 'whatsapp', type: 'number', defaultValue: 20, min: 0, max: 200,
    labelEn: 'Customer WhatsApp: new conversations a day', labelAr: 'واتساب العملاء: محادثات جديدة في اليوم',
    descriptionEn:
      'How many numbers staff may write to first in a day, counting those that have not answered yet. WhatsApp bans a number that writes first to many people.',
    descriptionAr:
      'كم رقماً يمكن للموظفين مراسلته أولاً خلال يوم، من الأرقام التي لم ترد بعد. واتساب يحظر الرقم الذي يراسل أشخاصاً كثيرين أولاً.',
  },
  {
    // The list counts how long each customer has waited; past this it turns red.
    key: 'inbox.waitAlertMinutes', category: 'whatsapp', type: 'number', defaultValue: 10, min: 1, max: 240,
    labelEn: 'Customer WhatsApp: minutes before a wait turns red', labelAr: 'واتساب العملاء: دقائق الانتظار قبل التنبيه بالأحمر',
    descriptionEn:
      'Beside each conversation whose customer has not been answered, the list shows how long they have waited. Past this many minutes it turns red.',
    descriptionAr:
      'بجانب كل محادثة لم يُرد على الزبون فيها تظهر مدة انتظاره. بعد هذا العدد من الدقائق يتحوّل العدّاد إلى الأحمر.',
  },

  {
    key: 'whatsapp.privateBotProfile', category: 'whatsapp', type: 'string', defaultValue: '', hidden: true,
    labelEn: 'Private number: what it has been told', labelAr: 'الرقم الخاص: معلومات البوت',
    descriptionEn: 'Written on the private number panel', descriptionAr: 'تُكتب من لوحة بوت الرقم الخاص',
  },

  // --- Notifications -------------------------------------------------------
  {
    key: 'notifications.retentionDays', category: 'notifications', type: 'number', defaultValue: 90, min: 7, max: 730,
    labelEn: 'Retention (days)', labelAr: 'مدة الاحتفاظ (أيام)',
    descriptionEn: 'Delete read notifications after this long', descriptionAr: 'حذف الإشعارات المقروءة بعد هذه المدة',
  },
  {
    key: 'notifications.notifyOnLargeTransaction', category: 'notifications', type: 'boolean', defaultValue: true,
    labelEn: 'Alert on large transactions', labelAr: 'تنبيه عند العمليات الكبيرة',
    descriptionEn: 'Notify the manager when a posted transaction reaches the amount below',
    descriptionAr: 'تنبيه المدير عند بلوغ العملية المرحّلة المبلغ أدناه',
  },
  {
    key: 'notifications.largeTransactionThreshold', category: 'notifications', type: 'money', defaultValue: '0',
    labelEn: 'Large transaction amount',
    labelAr: 'مبلغ العملية الكبيرة',
    descriptionEn:
      'A posted transaction at or above this amount raises an alert. Zero alerts on every transaction, which quickly becomes noise nobody reads.',
    descriptionAr:
      'كل عملية مرحّلة تبلغ هذا المبلغ أو تتجاوزه تُصدر تنبيهاً. القيمة صفر تنبّه على كل عملية، وهو ما يتحول سريعاً إلى ضجيج لا يقرأه أحد.',
  },

  // --- Backup --------------------------------------------------------------
  {
    key: 'backup.automatic', category: 'backup', type: 'boolean', defaultValue: true,
    labelEn: 'Automatic backups', labelAr: 'النسخ الاحتياطي التلقائي',
    descriptionEn: 'Run a scheduled backup without operator action', descriptionAr: 'تشغيل نسخ احتياطي مجدول دون تدخل',
  },
  {
    key: 'backup.intervalHours', category: 'backup', type: 'number', defaultValue: 24, min: 1, max: 168,
    labelEn: 'Backup interval (hours)', labelAr: 'فترة النسخ الاحتياطي (ساعات)',
    descriptionEn: 'How often an automatic backup runs', descriptionAr: 'معدل تشغيل النسخ الاحتياطي التلقائي',
  },
  {
    key: 'backup.retentionCount', category: 'backup', type: 'number', defaultValue: 30, min: 3, max: 365,
    labelEn: 'Backups to keep', labelAr: 'عدد النسخ المحفوظة',
    descriptionEn: 'Older backups beyond this count are deleted', descriptionAr: 'تُحذف النسخ الأقدم بعد هذا العدد',
  },
];

export const SETTINGS_BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));

export function settingsForCategory(category: SettingCategory): SettingDefinition[] {
  return SETTINGS.filter((s) => s.category === category);
}
