import { route } from '@/core/http/route';
import { openNotes, SUPERVISE } from '@/modules/internal-audit/review.service';

/** The notes still open: waiting for the teller, or answered and waiting to be closed. */
export const GET = route({
  anyPermission: SUPERVISE,
  handler: async ({ actor }) => openNotes(actor),
});
