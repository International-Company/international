import { route } from '@/core/http/route';
import { prices } from '@/modules/inquiry/inquiry.service';

/** The office's buying and selling prices at the till, to quote a customer. */
export const GET = route({
  permissions: ['inquiry.desk'],
  handler: async () => prices(),
});
