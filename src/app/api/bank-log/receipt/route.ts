import { z } from 'zod';
import { route } from '@/core/http/route';
import { BANK_LOG } from '@/core/security/inquiry';
import { bankLogReceipt } from '@/modules/bank/bank-log.service';

const querySchema = z.object({
  kind: z.enum(['deal', 'request', 'tiktok']),
  id: z.string().min(1).max(40),
  file: z.string().min(1).max(40),
});

/** A receipt of a transfer in the log. */
export const GET = route<unknown, z.infer<typeof querySchema>>({
  permissions: [BANK_LOG],
  querySchema,
  handler: async ({ query }) => {
    const file = await bankLogReceipt(query.kind, query.id, query.file);
    return new Response(new Uint8Array(file.data), {
      headers: {
        'content-type': file.mimeType,
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff',
      },
    });
  },
});
