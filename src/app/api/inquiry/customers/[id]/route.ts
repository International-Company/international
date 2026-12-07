import { z } from 'zod';
import { route } from '@/core/http/route';
import { customerCard } from '@/modules/inquiry/inquiry.service';

const paramsSchema = z.object({ id: z.string().min(1) });

/** A customer's file for the inquiries desk: who they are and how their dealings stand. */
export const GET = route<unknown, unknown, z.infer<typeof paramsSchema>>({
  permissions: ['inquiry.desk', 'customers.view'],
  paramsSchema,
  handler: async ({ params }) => customerCard(params.id),
});
