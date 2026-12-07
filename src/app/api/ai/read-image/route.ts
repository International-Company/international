import { z } from 'zod';
import { route } from '@/core/http/route';
import { readImage } from '@/modules/ai/image-reader';

const bodySchema = z.object({
  /** The photo, or the part of it a box was drawn around: a JPEG, base64. */
  photo: z.string().min(100).max(8_000_000),
  area: z.boolean().optional(),
});

/** Any photo in the system, read on request into fields to copy. */
export const POST = route<z.infer<typeof bodySchema>>({
  bodySchema,
  rateLimit: { key: 'ai-read-image', limit: 40, windowSeconds: 300 },
  handler: async ({ body }) => readImage(body.photo, body.area ?? false),
});
