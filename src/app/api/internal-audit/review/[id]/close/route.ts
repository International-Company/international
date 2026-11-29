import { route } from '@/core/http/route';
import { close, SUPERVISE } from '@/modules/internal-audit/review.service';

/** The supervisor closes a note once the answer satisfies them. */
export const POST = route<unknown, unknown, { id: string }>({
  anyPermission: SUPERVISE,
  handler: async ({ params, actor }) => close(params.id, actor),
});
