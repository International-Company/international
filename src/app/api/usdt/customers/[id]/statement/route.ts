import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import { pagePdf } from '@/modules/reports/page-pdf.service';
import * as settings from '@/modules/settings/settings.service';
import { DAY_KEY, usdtStatement } from '@/modules/usdt/customer-profile.service';
import { isCustomerGroup } from '@/modules/customers/customer-groups.service';
import { OFFICE_OWNER } from '@/modules/whatsapp/accounts';
import { answer } from '@/modules/whatsapp/teller-whatsapp.service';
import * as audit from '@/modules/audit/audit.service';

const paramsSchema = z.object({ id: z.string().min(1).max(40) });
const days = { from: z.string().regex(DAY_KEY), to: z.string().regex(DAY_KEY) };
const querySchema = z.object(days);
const bodySchema = z.object({ ...days, chatId: z.string().min(1).max(40) });

const PERMISSIONS = ['usdt.counter.use', 'usdt.withdrawal.use'];

/** The statement made into a file on the server, as the asker sees it. */
async function statementFile(request: Request, id: string, from: string, to: string) {
  // Checked before the browser is opened: a wrong day or customer is said plainly, not as a failed file.
  const statement = await usdtStatement(id, from, to);
  const company = (await settings.getString('company.name.ar').catch(() => '')).trim();
  const pdf = await pagePdf({
    path: `/print/usdt-statement/${encodeURIComponent(id)}?from=${from}&to=${to}&file=1`,
    cookie: request.headers.get('cookie') ?? '',
    footer: [company, 'كشف حساب USDT'].filter(Boolean).join(' — '),
  });
  const name = `كشف-USDT-${statement.customer.code}-${from}${from === to ? '' : `_${to}`}.pdf`;
  return { pdf, name, statement };
}

/** A customer's USDT statement for the days chosen, as a PDF to download. */
export const GET = route<unknown, z.infer<typeof querySchema>, z.infer<typeof paramsSchema>>({
  anyPermission: PERMISSIONS,
  paramsSchema,
  querySchema,
  handler: async ({ request, params, query }) => {
    const { pdf, name } = await statementFile(request, params.id, query.from, query.to);
    return new Response(new Uint8Array(pdf), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="usdt-statement.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  },
});

/** The same statement sent to one of the customer's own groups, from the company number. */
export const POST = route<z.infer<typeof bodySchema>, unknown, z.infer<typeof paramsSchema>>({
  anyPermission: PERMISSIONS,
  paramsSchema,
  bodySchema,
  handler: async ({ request, params, body, actor, session }) => {
    // Only a group linked to this very customer: never one named for another.
    if (!(await isCustomerGroup(params.id, body.chatId))) {
      throw errors.precondition('That group is not this customer’s', 'errors.groupNotCustomers');
    }
    const { pdf, name, statement } = await statementFile(request, params.id, body.from, body.to);
    const by = { id: actor.id, name: session.user.fullNameAr || actor.name };
    const caption = `📄 كشف حساب USDT\nمن ${body.from} إلى ${body.to}`;
    await answer(OFFICE_OWNER, body.chatId, caption, undefined, undefined, by, {
      file: { name, data: pdf.toString('base64') },
    });
    await audit.record({
      action: 'SHARE',
      module: 'usdt',
      entityType: 'Customer',
      entityId: params.id,
      summaryEn: `Sent ${statement.customer.code} their USDT statement ${body.from} to ${body.to} in their group`,
      summaryAr: `إرسال كشف حساب USDT للزبون ${statement.customer.code} من ${body.from} إلى ${body.to} إلى مجموعته`,
      actor,
    });
    return { sent: true, lines: statement.lines.length };
  },
});
