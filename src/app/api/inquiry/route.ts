import { z } from 'zod';
import { route } from '@/core/http/route';
import { search } from '@/modules/inquiry/inquiry.service';

const querySchema = z.object({ q: z.string().max(80).default('') });

/** Customers, deals and notices by what was typed: their states, never their sums. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: ['inquiry.desk'],
  querySchema,
  rateLimit: { key: 'inquiry-search', limit: 120, windowSeconds: 60 },
  handler: async ({ query }) => search(query.q),
});
