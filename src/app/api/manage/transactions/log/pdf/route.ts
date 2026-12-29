import { route } from '@/core/http/route';
import { pagePdf } from '@/modules/reports/page-pdf.service';
import * as settings from '@/modules/settings/settings.service';

/** The filters the print page reads, passed on as they came. Anything else is dropped. */
const PASSED = ['tab', 'status', 'currency', 'search', 'from', 'to', 'tellerId', 'notices', 'period', 'first', 'last'];

/**
 * The movements log as a PDF file to keep: the print page, opened on the server
 * as the person asking and printed to a file there, sent back as a download.
 */
export const GET = route({
  permissions: ['exchange.transaction.viewAll'],
  handler: async ({ request }) => {
    const asked = new URL(request.url).searchParams;
    const query = new URLSearchParams();
    for (const key of PASSED) {
      const value = asked.get(key);
      if (value) query.set(key, value.slice(0, 120));
    }
    query.set('file', '1');

    const company = await settings.getString('company.name.ar').catch(() => '');
    const pdf = await pagePdf({
      path: `/print/deals?${query.toString()}`,
      cookie: request.headers.get('cookie') ?? '',
      footer: [company, 'سجل حركات التلرات'].filter(Boolean).join(' — '),
      // The table is wider than a page held upright: turned, every column fits at its own size.
      landscape: true,
    });

    // Named by what it holds: the day or the week, and whether the notices are in it.
    const first = asked.get('first');
    const last = asked.get('last');
    const days = first && last && first !== last ? `${first}_${last}` : first || new Date().toISOString().slice(0, 10);
    const kind = asked.get('period') === 'week' ? 'أسبوعي' : asked.get('period') === 'day' ? 'يومي' : '';
    const name = ['سجل-الحركات', kind, days, asked.get('notices') === '1' ? 'مع-الإشعارات' : ''].filter(Boolean).join('-') + '.pdf';

    return new Response(new Uint8Array(pdf), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="movements.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  },
});
