import { z } from 'zod';
import { route } from '@/core/http/route';
import { errors } from '@/core/errors/app-error';
import * as settings from '@/modules/settings/settings.service';
import { REVERSE_WORDS_SETTING } from '@/modules/bank/reverse-group.service';
import { WORD_KINDS, wordRefusal, type ReverseWords } from '@/modules/bank/reverse-words';

const list = z.array(z.string().trim().min(1).max(40)).max(60);
const bodySchema = z.object({ IN: list, OUT: list, DONE: list, ASK_LEFT: list, CANCEL: list });

/** The words the bot understands in the reverse-movements group, each checked as it would be when added by hand. */
export const PUT = route<z.infer<typeof bodySchema>>({
  permissions: ['settings.manage'],
  bodySchema,
  handler: async ({ body, actor }) => {
    const kept: ReverseWords = { IN: [], OUT: [], DONE: [], ASK_LEFT: [], CANCEL: [] };
    for (const kind of WORD_KINDS) {
      for (const word of body[kind]) {
        const refusal = wordRefusal(kind, word, kept);
        if (refusal) throw errors.validation([{ path: kind, message: `«${word}»: ${refusal}` }]);
        kept[kind].push(word);
      }
    }
    await settings.set(REVERSE_WORDS_SETTING, kept, actor);
    return kept;
  },
});
