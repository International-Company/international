/**
 * The single source of truth for authorisation.
 *
 * Permissions are declared here once and consumed by the seeder, the admin
 * screens, the API guards and the navigation filter. Adding a capability to the
 * system means adding one entry to this catalogue — nothing else needs editing.
 *
 * Naming: `<module>.<resource>.<action>`.
 * Isomorphic on purpose: the client needs it to hide unavailable actions, the
 * server needs it to actually enforce them.
 */

export interface PermissionDefinition {
  key: string;
  module: ModuleKey;
  action: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  /** Sensitive permissions are never granted implicitly and are always audited. */
  isSensitive?: boolean;
}

export const MODULES = [
  'exchange',
  'usdt',
  'customers',
  'notifications',
  'users',
  'audit',
  'settings',
] as const;

export type ModuleKey = (typeof MODULES)[number];

export const MODULE_LABELS: Record<ModuleKey, { en: string; ar: string }> = {
  exchange: { en: 'Exchange', ar: 'الصرافة' },
  usdt: { en: 'USDT Monitoring', ar: 'مراقبة USDT' },
  customers: { en: 'Customers', ar: 'العملاء' },
  notifications: { en: 'Notifications', ar: 'الإشعارات' },
  users: { en: 'Users & Permissions', ar: 'المستخدمون والصلاحيات' },
  audit: { en: 'Audit Logs', ar: 'سجل التدقيق' },
  settings: { en: 'Settings', ar: 'الإعدادات' },
};

function def(
  key: string,
  module: ModuleKey,
  action: string,
  nameEn: string,
  nameAr: string,
  descriptionEn: string,
  descriptionAr: string,
  isSensitive = false,
): PermissionDefinition {
  return { key, module, action, nameEn, nameAr, descriptionEn, descriptionAr, isSensitive };
}

export const PERMISSIONS: PermissionDefinition[] = [
  // --- Seeing the margin ----------------------------------------------------
  def('exchange.margin.view', 'exchange', 'view', 'See the margin', 'عرض هامش الربح',
    'See the spread earned on a quote and on the day', 'عرض الفارق المحقق على التسعيرة وعلى اليوم'),

  // --- Exchange: transactions ---------------------------------------------
  def('exchange.transaction.view', 'exchange', 'view', 'View transactions', 'عرض العمليات',
    'View transactions created by the user', 'عرض العمليات التي أنشأها المستخدم'),
  def('exchange.transaction.viewAll', 'exchange', 'view', 'View all transactions', 'عرض جميع العمليات',
    'View transactions of every employee and branch', 'عرض عمليات جميع الموظفين والفروع'),
  def('exchange.transaction.create', 'exchange', 'create', 'Create transaction', 'إنشاء عملية',
    'Record a new financial transaction', 'تسجيل عملية مالية جديدة'),
  def('exchange.transaction.reverse', 'exchange', 'reverse', 'Reverse transaction', 'عكس عملية',
    'Create a reversing entry for a posted transaction', 'إنشاء قيد عكسي لعملية مرحّلة', true),
  def('exchange.transaction.reverseOwn', 'exchange', 'reverse', 'Delete own exchanges', 'مسح عمليات التصريف الخاصة به',
    'Undo an exchange he recorded himself in the open day, as long as no transfer in it has been sent',
    'مسح عملية تصريف سجّلها بنفسه في اليوم المفتوح، ما لم يكن تحويلها قد أُرسل'),
  def('exchange.transaction.edit', 'exchange', 'update', 'Edit and correct transactions', 'تعديل وتصحيح العمليات',
    'Edit the details of a posting, and correct an amount by reversing and reposting it',
    'تعديل بيانات العملية، وتصحيح مبلغها بعكسها وإعادة تسجيلها', true),
  def('exchange.transaction.editOwn', 'exchange', 'update', 'Edit own transactions’ details', 'تعديل بيانات عملياته',
    'Change the name, number, wallet or account of a deal he recorded himself; never an amount',
    'تغيير الاسم أو الرقم أو المحفظة أو الحساب في عملية سجّلها بنفسه؛ لا المبالغ'),
  def('exchange.remittance.use', 'exchange', 'use', 'Send and receive remittances', 'إرسال واستلام الحوالات',
    'Record remittances sent and received through the correspondent',
    'تسجيل الحوالات الصادرة والواردة عبر المراسل'),
  def('exchange.transfer.confirm', 'exchange', 'confirm', 'Confirm bank transfers', 'تأكيد التحويلات البنكية',
    'Mark a promised bank transfer as actually sent', 'تأكيد أن الحوالة البنكية الموعودة قد أُرسلت فعلاً', true),
  def('exchange.receipt.print', 'exchange', 'print', 'Print receipts', 'طباعة الإيصالات',
    'Print and reprint transaction receipts', 'طباعة وإعادة طباعة إيصالات العمليات'),
  def('exchange.machine.use', 'exchange', 'use', 'Use the exchange machine', 'استخدام ماكينة التصريف',
    'Quote and record counter exchanges between cash currencies',
    'تسعير وتسجيل عمليات التصريف النقدي عند الشباك'),

  // --- Exchange: rates -----------------------------------------------------
  def('exchange.rate.view', 'exchange', 'view', 'View rates', 'عرض الأسعار',
    'View current exchange rates and history', 'عرض أسعار الصرف الحالية والسجل'),
  def('exchange.rate.manage', 'exchange', 'manage', 'Manage rates', 'إدارة الأسعار',
    'Create and supersede exchange rates', 'إنشاء وتحديث أسعار الصرف', true),

  // --- The drawers ---------------------------------------------------------
  def('exchange.drawer.view', 'exchange', 'view', 'View drawers', 'عرض الصناديق',
    'See what the branch holds in each currency', 'عرض ما يحتفظ به الفرع من كل عملة'),
  def('exchange.drawer.manage', 'exchange', 'manage', 'Fund drawers', 'تمويل الصناديق',
    'Put money into a drawer or take it out', 'إيداع المال في صندوق أو سحبه منه', true),

  def('exchange.transfer.use', 'exchange', 'use', 'Move money between drawers', 'التحويل بين الصناديق',
    'Record a transfer between the branch’s own balances', 'تسجيل تحويل بين أرصدة المكتب'),

  // --- The counter day --------------------------------------------
  def('exchange.day.view', 'exchange', 'view', 'View business day', 'عرض يوم العمل',
    'See whether the counter is open', 'معرفة ما إذا كان الشباك مفتوحاً'),
  def('exchange.day.open', 'exchange', 'open', 'Open business day', 'فتح يوم العمل',
    'Open the counter so the teller can record', 'فتح الشباك ليتمكن التلر من التسجيل'),
  def('exchange.day.close', 'exchange', 'close', 'Close business day', 'إغلاق يوم العمل',
    'Close the counter for the day', 'إغلاق الشباك لنهاية اليوم', true),
  def('exchange.day.reopen', 'exchange', 'reopen', 'Reopen business day', 'إعادة فتح يوم العمل',
    'Reopen a closed day for correction', 'إعادة فتح يوم مغلق للتصحيح', true),

  // --- The treasury and the tellers ----------------------------------------
  def('treasury.handover.manage', 'exchange', 'manage', 'Hand over to tellers', 'تسليم التلرات',
    'Declare a float for a teller, count what they return, and cancel a handover',
    'تسليم رصيد للتلر، وعدّ ما يرجعه، وإلغاء تسليم', true),
  def('ewallet.use', 'exchange', 'use', 'Own e-wallet', 'محفظتي (جوال باي)',
    'Send the transfers handed to one’s own e-wallet, and count it at the end of the day',
    'تنفيذ الحوالات المسندة لمحفظته الإلكترونية، وجردها نهاية اليوم'),
  def('treasury.handover.receive', 'exchange', 'use', 'Receive and return a float', 'استلام الرصيد وترحيله',
    'Count and confirm a float handed over, and declare what is being returned',
    'عدّ الرصيد المسلَّم وتأكيده، وإعلان ما يُرحَّل'),

  // --- Breaking a price, for one deal ---------------------------------------
  def('exchange.priceException.request', 'exchange', 'use', 'Ask to break a price', 'طلب كسر السعر',
    'Ask the manager to shade the board for one deal, and use the approval once it is given',
    'طلب سعر خارج اللوحة لصفقة واحدة، واستعمال الموافقة بعد صدورها'),
  def('exchange.priceException.approve', 'exchange', 'approve', 'Approve a broken price', 'الموافقة على كسر السعر',
    'Grant or refuse a price outside the board, with the wholesale cost shown',
    'منح أو رفض سعر خارج اللوحة، والتكلفة معروضة', true),

  // --- The ledger ----------------------------------------------------------
  def('ledger.view', 'exchange', 'view', 'View the ledger', 'عرض دفتر الأستاذ',
    "See the branch's position, what it is worth and what the day produced",
    'عرض مركز الفرع وقيمته ونتيجة اليوم', true),
  def('ledger.cutoff.manage', 'exchange', 'manage', 'Approve cut-off rates', 'اعتماد أسعار القص',
    'Set the rates the position is valued at, and which the result is measured against',
    'تحديد الأسعار التي يُقيَّم بها المركز، والتي تُقاس عليها نتيجة اليوم', true),

  // --- USDT ----------------------------------------------------------------
  def('usdt.wallet.view', 'usdt', 'view', 'View wallets', 'عرض المحافظ',
    'View monitored wallet addresses and balances', 'عرض عناوين المحافظ المراقبة وأرصدتها'),
  def('usdt.wallet.manage', 'usdt', 'manage', 'Manage wallets', 'إدارة المحافظ',
    'Add, edit and deactivate monitored wallets', 'إضافة وتعديل وتعطيل المحافظ المراقبة', true),
  def('usdt.wallet.sync', 'usdt', 'sync', 'Synchronise wallets', 'مزامنة المحافظ',
    'Trigger an on-demand blockchain synchronisation', 'تشغيل مزامنة فورية مع الشبكة'),
  def('usdt.transaction.view', 'usdt', 'view', 'View chain transactions', 'عرض عمليات الشبكة',
    'View incoming and outgoing on-chain transfers', 'عرض التحويلات الواردة والصادرة على الشبكة'),
  def('usdt.transaction.reconcile', 'usdt', 'reconcile', 'Reconcile transfers', 'تسوية التحويلات',
    'Mark on-chain transfers as reconciled', 'تعليم التحويلات الشبكية كمسواة', true),

  // --- USDT counter --------------------------------------------------------
  def('usdt.counter.use', 'usdt', 'use', 'Use the USDT counter', 'استخدام شاشة استلام USDT',
    'Show a receiving address, quote a customer and settle the transfer',
    'عرض عنوان الاستقبال وتسعير العميل وتسوية التحويل'),
  def('usdt.arrivals.alert', 'usdt', 'view', 'USDT arrival alerts', 'تنبيهات وصول USDT',
    'The pop-up and sound on every page when USDT lands, and the bell notice of each transfer. Given to each person on their own: the teller role does not carry it',
    'النافذة المنبثقة والصوت في كل الصفحات عند وصول USDT، وإشعار الجرس لكل تحويل. تُعطى لكل شخص على حدة: دور التلر لا يحملها'),
  def('usdt.withdrawal.use', 'usdt', 'use', 'Sell USDT', 'بيع USDT',
    "Take payment and send USDT to a customer's wallet",
    'استلام الدفعة وإرسال USDT إلى محفظة العميل'),
  def('usdt.withdrawal.approve', 'usdt', 'approve', 'Approve USDT sends', 'الموافقة على سحب USDT',
    'Release a recorded USDT sale for sending. The coins cannot leave the wallet without it',
    'الإفراج عن عملية بيع USDT لإرسالها. لا تخرج العملة من المحفظة بدونها', true),
  def('usdt.counter.manage', 'usdt', 'manage', 'Manage counter addresses', 'إدارة عناوين الشباك',
    'Choose which monitored addresses tellers may show customers',
    'تحديد العناوين المراقبة التي يجوز للتلر عرضها على العملاء', true),

  // --- Customers -----------------------------------------------------------
  def('customers.view', 'customers', 'view', 'View customers', 'عرض العملاء',
    'Search and view customer records', 'البحث في سجلات العملاء وعرضها'),
  def('customers.create', 'customers', 'create', 'Create customer', 'إضافة عميل',
    'Register a new customer', 'تسجيل عميل جديد'),
  def('customers.update', 'customers', 'update', 'Edit customer', 'تعديل عميل',
    'Update customer details', 'تحديث بيانات العميل'),
  def('customers.block', 'customers', 'block', 'Block customer', 'حظر عميل',
    'Block or unblock a customer', 'حظر العميل أو رفع الحظر عنه', true),

  // --- Notifications -------------------------------------------------------
  def('notifications.view', 'notifications', 'view', 'View notifications', 'عرض الإشعارات',
    'View the notification centre', 'الوصول إلى مركز الإشعارات'),

  // --- Users & permissions -------------------------------------------------
  def('users.view', 'users', 'view', 'View users', 'عرض المستخدمين',
    'View user accounts', 'عرض حسابات المستخدمين'),
  def('users.create', 'users', 'create', 'Create user', 'إنشاء مستخدم',
    'Create a new user account', 'إنشاء حساب مستخدم جديد', true),
  def('users.update', 'users', 'update', 'Edit user', 'تعديل مستخدم',
    'Edit user details and status', 'تعديل بيانات المستخدم وحالته', true),
  def('users.delete', 'users', 'delete', 'Disable user', 'تعطيل مستخدم',
    'Disable a user account', 'تعطيل حساب مستخدم', true),
  def('users.resetPassword', 'users', 'update', 'Reset password', 'إعادة تعيين كلمة المرور',
    "Reset another user's password", 'إعادة تعيين كلمة مرور مستخدم آخر', true),
  def('users.sessions.manage', 'users', 'manage', 'Manage sessions', 'إدارة الجلسات',
    'View and revoke active sessions', 'عرض الجلسات النشطة وإنهاؤها', true),
  def('staff.note.write', 'users', 'manage', 'Write to staff', 'كتابة ملاحظة لموظف',
    'File a note, a commendation or a warning that the person reads under their own name',
    'كتابة ملاحظة أو إشادة أو تنبيه يقرأه الموظف باسمه', true),
  def('users.roles.assign', 'users', 'manage', 'Assign roles', 'إسناد الأدوار',
    'Assign roles and permission overrides to users', 'إسناد الأدوار والصلاحيات للمستخدمين', true),

  // --- Audit ---------------------------------------------------------------
  def('audit.view', 'audit', 'view', 'View audit log', 'عرض سجل التدقيق',
    'Read the immutable audit trail', 'قراءة سجل التدقيق غير القابل للتعديل'),
  def('audit.verify', 'audit', 'verify', 'Verify audit chain', 'التحقق من سلسلة التدقيق',
    'Run integrity verification on the audit chain', 'تشغيل التحقق من سلامة سلسلة التدقيق'),

  def('customers.whatsapp', 'customers', 'manage', 'Customer WhatsApp', 'محادثات العملاء على واتساب',
    'Read what customers write to the private number and answer them from the system',
    'قراءة ما يكتبه العملاء للرقم الخاص والرد عليهم من النظام'),
  def('customers.whatsapp.monitor', 'customers', 'view', 'Watch customer WhatsApp', 'مراقبة محادثات واتساب العملاء',
    'Read, without answering, the conversations on each employee’s own number and on the private number',
    'قراءة محادثات رقم كل موظف والرقم الخاص، دون الرد', true),

  // --- Settings ------------------------------------------------------------
  def('inquiry.desk', 'customers', 'view', 'Inquiry desk', 'مكتب الاستعلامات',
    'Answer customers: prices, the state of a remittance or transfer, customer files — no amounts, no money',
    'الرد على العملاء: الأسعار وحالة الحوالة أو التحويل وملفات العملاء — بلا مبالغ ولا حركات'),
  def('inquiry.whatsappRemittance', 'customers', 'manage', 'Take remittances from WhatsApp', 'أخذ الحوالات من واتساب',
    'For the inquiries desk: take a remittance from a customer’s conversation and send it to its agent — the money is still recorded at the counter',
    'لموظف الاستعلامات: أخذ الحوالة من محادثة الزبون وإرسالها للوكيل ومتابعة رده — وتسجيل المال يبقى عند التلر'),
  def('inquiry.bankLog', 'customers', 'view', 'Bank log', 'سجل البنك',
    'For the inquiries desk: the transfers the bank desk carried out, with their amounts and receipts — read only',
    'لموظف الاستعلامات: التحويلات المنفّذة في البنك مع مبالغها وإيصالاتها — للقراءة فقط'),
  def('settings.view', 'settings', 'view', 'View settings', 'عرض الإعدادات',
    'View system configuration', 'عرض إعدادات النظام'),
  def('settings.manage', 'settings', 'manage', 'Manage settings', 'إدارة الإعدادات',
    'Change system configuration', 'تعديل إعدادات النظام', true),

  // --- System services -----------------------------------------------------
];

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);
export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export const PERMISSIONS_BY_KEY = new Map(PERMISSIONS.map((p) => [p.key, p]));

export function permissionsForModule(module: ModuleKey): PermissionDefinition[] {
  return PERMISSIONS.filter((p) => p.module === module);
}

// ---------------------------------------------------------------------------
// Built-in roles
// ---------------------------------------------------------------------------

export interface RoleDefinition {
  key: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  /** Lower is more senior. Users may only manage roles with a higher number. */
  level: number;
  /** `'*'` grants everything, including permissions added in future releases. */
  permissions: string[] | '*';
}

/**
 * Two roles run the counter: a manager who supervises, and a teller who
 * operates. A third, the inquiries desk, answers customers and touches no money.
 *
 * A teller records and posts their own work; the manager sees all of it, holds
 * the actions that undo it, and controls rates, the daily close and the system
 * itself. Control is after the fact rather than in the way of it, which is what
 * a counter needs. Adding intermediate roles would blur that line without adding
 * capability, since the manager already holds everything.
 *
 * The permission catalogue remains complete, so a bespoke role can still be
 * created through Administration → Roles without touching this file.
 */
export const SYSTEM_ROLES: RoleDefinition[] = [
  {
    key: 'ADMIN',
    nameEn: 'Manager',
    nameAr: 'المدير',
    descriptionEn:
      'Supervises the teller and controls the system: reviews and reverses transactions, publishes rates, closes the day, and manages users, settings and backups',
    descriptionAr:
      'يشرف على عمل التلر ويتحكم بالنظام: يراجع العمليات ويعكسها وينشر الأسعار وينفذ الإغلاق اليومي ويدير المستخدمين والإعدادات والنسخ الاحتياطي',
    level: 0,
    permissions: '*',
  },
  {
    key: 'TELLER',
    nameEn: 'Teller',
    nameAr: 'التلر',
    descriptionEn:
      'Works the counter tools and nothing else: takes and sells USDT, exchanges cash, sends and pays out remittances, prints receipts, and can delete an exchange of his own from the open day. Cannot reverse another teller’s posting, move a rate or fund a drawer.',
    descriptionAr:
      'يعمل على أدوات الشباك لا غير: يستلم USDT ويبيعه، ويصرّف النقد، ويرسل الحوالات ويسلّمها، ويطبع الإيصالات، ويمسح عملية تصريف سجّلها بنفسه في اليوم المفتوح. لا يعكس عمليات غيره ولا يحرّك سعراً ولا يموّل صندوقاً.',
    level: 50,
    permissions: [
      // The two tools, and only what they cannot work without.
      //
      // Notably absent: viewing rates, drawers or the day. The machine prices
      // and checks the drawer on the server, inside the permission the teller
      // already holds — so granting those would buy the tools nothing and cost
      // something real, because the navigation is filtered by the same
      // permissions: manager entries would appear in a sidebar that is supposed
      // to hold the teller's own tools and nothing else.
      'exchange.machine.use',
      'exchange.priceException.request',
      'exchange.remittance.use',
      'treasury.handover.receive',
      'usdt.counter.use',
      'usdt.withdrawal.use',
      'exchange.transaction.view',
      'exchange.transaction.create',
      // His own exchange, while the day is open and nothing in it was sent:
      // a wrong entry caught at the counter is undone there, not by a call.
      'exchange.transaction.reverseOwn',
      // Answering customers who wrote to the private number.
      'customers.whatsapp',
      // A name or number typed wrong is put right by whoever typed it; never an amount.
      'exchange.transaction.editOwn',
      'exchange.receipt.print',
      // Attaching a customer, which both tools can require above an amount.
      'customers.view',
      'customers.create',
      'customers.update',
    ],
  },
  {
    key: 'INQUIRY',
    nameEn: 'Inquiries',
    nameAr: 'الاستعلامات',
    descriptionEn:
      'Answers customers and handles no money: prices and the remittance calculator, whether a remittance or transfer was recorded and sent (never its amount), customer files, and the customers’ WhatsApp. Records nothing and prints nothing.',
    descriptionAr:
      'يجيب العملاء ولا يلمس المال: الأسعار وحاسبة الحوالات، وهل سُجّلت الحوالة أو أُرسل التحويل (دون مبالغ)، وملفات العملاء، والرد على واتساب العملاء. لا يسجّل حركة ولا يطبع إيصالاً.',
    level: 60,
    permissions: ['inquiry.desk', 'customers.whatsapp', 'customers.view', 'customers.create', 'customers.update'],
  },
];

/** Expands `'*'` to the full catalogue. */
export function resolveRolePermissions(role: RoleDefinition): string[] {
  return role.permissions === '*' ? [...PERMISSION_KEYS] : role.permissions;
}
