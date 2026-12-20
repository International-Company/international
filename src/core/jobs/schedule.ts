/**
 * The default background schedule.
 *
 * Pure data, kept separate from the worker so the seeder can install it without
 * pulling in the server-only runtime. Intervals are conservative: this runs on
 * a branch server, not a cluster.
 */

export interface ScheduledTaskDefinition {
  key: string;
  nameEn: string;
  nameAr: string;
  jobName: string;
  intervalSeconds: number;
}

export const DEFAULT_SCHEDULE: ScheduledTaskDefinition[] = [
  {
    key: 'usdt-sync',
    nameEn: 'Synchronise USDT wallets',
    nameAr: 'مزامنة محافظ USDT',
    jobName: 'usdt.syncAll',
    intervalSeconds: 120,
  },
  {
    key: 'balance-check',
    nameEn: 'Check cashbox balances',
    nameAr: 'فحص أرصدة الصناديق',
    jobName: 'drawers.checkBalances',
    intervalSeconds: 900,
  },
  {
    key: 'drawers-verify',
    nameEn: 'Reconcile ledger balances',
    nameAr: 'تسوية أرصدة القيود',
    jobName: 'drawers.verify',
    intervalSeconds: 3600,
  },
  {
    key: 'audit-verify',
    nameEn: 'Verify audit chain',
    nameAr: 'التحقق من سلسلة التدقيق',
    jobName: 'audit.verify',
    intervalSeconds: 21_600,
  },
  {
    key: 'bank-daily',
    nameEn: 'Send the end-of-day report on WhatsApp',
    nameAr: 'إرسال تقرير نهاية اليوم على واتساب',
    jobName: 'bank.dailyReport',
    intervalSeconds: 300,
  },
  {
    key: 'bank-late',
    nameEn: 'Tell of late forwarded transfers',
    nameAr: 'التنبيه على الحركات الموجّهة المتأخرة',
    jobName: 'bank.lateCheck',
    intervalSeconds: 300,
  },
  {
    key: 'bank-group-watch',
    nameEn: 'Follow up slow transfers in the executing groups',
    nameAr: 'متابعة الحركات المتأخرة في مجموعات التنفيذ',
    jobName: 'bank.groupWatch',
    intervalSeconds: 60,
  },
  {
    key: 'usdt-group-report',
    nameEn: 'Send the day’s USDT receipts to their group',
    nameAr: 'إرسال إجمالي استلامات USDT اليومي إلى مجموعتها',
    jobName: 'usdt.groupReport',
    intervalSeconds: 300,
  },
  {
    key: 'ewallet-daily-statement',
    nameEn: 'Send each Jawwal Pay wallet its daily statement',
    nameAr: 'إرسال المطابقة اليومية لمحافظ جوال باي',
    jobName: 'ewallet.dailyStatement',
    intervalSeconds: 300,
  },
  {
    key: 'remittance-bot-quiet',
    nameEn: 'Post remittance requests the customer stopped answering',
    nameAr: 'نشر طلبات الحوالات التي توقف الزبون عن إكمالها',
    jobName: 'remittance.botQuiet',
    intervalSeconds: 60,
  },
  {
    key: 'automatic-backup',
    nameEn: 'Automatic backup',
    nameAr: 'نسخ احتياطي تلقائي',
    jobName: 'backup.automatic',
    intervalSeconds: 86_400,
  },
  {
    key: 'maintenance-purge',
    nameEn: 'Housekeeping',
    nameAr: 'التنظيف الدوري',
    jobName: 'maintenance.purge',
    intervalSeconds: 86_400,
  },
];
