import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { photoReviewLabels } from '#lib/utils/photo-review.ts';
import { locale } from 'svelte-i18n';
import { get } from 'svelte/store';
import type { PageLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url);
  await getFormatter();
  const random = url.searchParams.get('mode') === 'random';
  const labels = photoReviewLabels(get(locale));
  return { random, meta: { title: random ? labels.random : labels.review } };
}) satisfies PageLoad;
