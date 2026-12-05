import { z } from 'zod';
import { route } from '@/core/http/route';
import { readAddressPhoto } from '@/modules/usdt/address-reader';

const bodySchema = z.object({
  /** The address photo as the sale screen keeps it: a JPEG, base64. */
  photo: z.string().min(100).max(8_000_000),
});

/** The address on a customer's screenshot, read and checked, for the sale's address field. */
export const POST = route<z.infer<typeof bodySchema>>({
  permissions: ['usdt.withdrawal.use', 'exchange.transaction.create'],
  bodySchema,
  handler: async ({ body }) => readAddressPhoto(body.photo),
});
