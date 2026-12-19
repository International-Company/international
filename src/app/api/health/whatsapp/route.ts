import { bootstrap } from '@/core/bootstrap';
import { companyNumberDown } from '@/modules/whatsapp/teller-whatsapp.service';
import { downNumbers } from '@/modules/whatsapp/whatsapp.service';

/**
 * Whether the office's WhatsApp numbers are up, for a watcher outside WhatsApp
 * (UptimeRobot and the like) that tells the manager by e-mail, Telegram or SMS
 * when WhatsApp itself cannot. 503 once a linked number has been down ten
 * minutes; 200 otherwise.
 *
 * Public, so says only which role is down and for how long — never a number,
 * a name or why.
 */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  bootstrap();
  const company = companyNumberDown(10);
  const down = [
    ...downNumbers(10),
    ...(company === null ? [] : [{ account: 'company', minutes: company }]),
  ];
  return Response.json(
    down.length === 0 ? { whatsapp: 'ok' } : { whatsapp: 'down', numbers: down },
    { status: down.length === 0 ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
