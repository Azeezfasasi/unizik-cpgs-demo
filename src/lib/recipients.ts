import { z } from 'zod';
import { fail } from './errors';

/** At most this many addresses per send, so the form cannot be used for bulk mail. */
const MAX_RECIPIENTS = 10;

/**
 * Email addresses from free text: separated by commas, semicolons, spaces or new lines.
 * Lower-cased and de-duplicated; any invalid address stops the action and is named.
 */
export function parseRecipients(...texts: (string | undefined)[]) {
  const list = [...new Set(texts.join(' ').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
  const bad = list.filter((e) => !z.email().safeParse(e).success);
  if (bad.length) fail(`Not a valid email address: ${bad.join(', ')}`);
  if (list.length > MAX_RECIPIENTS) fail(`Send to at most ${MAX_RECIPIENTS} addresses at a time`);
  return list;
}
