import { route } from '@/core/http/route';
import { tellers } from '@/modules/internal-audit/blind-count.service';
import { SUPERVISE } from '@/modules/internal-audit/review.service';

/** The tellers a surprise count may be asked of. */
export const GET = route({
  anyPermission: SUPERVISE,
  handler: async ({ actor }) => tellers(actor),
});
