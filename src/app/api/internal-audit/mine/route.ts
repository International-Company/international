import { route } from '@/core/http/route';
import { mine, startOwn } from '@/modules/internal-audit/blind-count.service';
import { myNotes, myWaiting } from '@/modules/internal-audit/review.service';

/** What waits for this teller: a count to do now, and notes to answer. */
export const GET = route({
  handler: async ({ actor, request }) => {
    const full = new URL(request.url).searchParams.get('notes') === '1';
    const [count, waiting, notes] = await Promise.all([mine(actor), myWaiting(actor), full ? myNotes(actor) : Promise.resolve(null)]);
    return { ...count, waitingNotes: waiting, notes };
  },
});

/** The teller counts on their own, at the end of their day. */
export const POST = route({
  handler: async ({ actor }) => startOwn(actor),
});
