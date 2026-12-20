import { env } from '../config/env';
import { getEventEntity } from './event.service';

const enc = encodeURIComponent;

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Ready-made share links for the major social platforms plus the plain URL for copy/paste. */
export async function shareLinks(eventId: string) {
  const e = await getEventEntity(eventId);
  const url = `${env.appUrl}/share/events/${e.id}`;
  const text = `${e.title} — ${e.startsAt.toDateString()} at ${e.venue}. Get your tickets on Eventful!`;
  return {
    eventId: e.id,
    url,
    text,
    links: {
      twitter: `https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}`,
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`,
      linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}`,
      whatsapp: `https://wa.me/?text=${enc(`${text} ${url}`)}`,
      telegram: `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}`,
      reddit: `https://www.reddit.com/submit?url=${enc(url)}&title=${enc(e.title)}`,
      email: `mailto:?subject=${enc(e.title)}&body=${enc(`${text}\n${url}`)}`,
    },
  };
}

/**
 * Public landing page with Open Graph / Twitter Card tags, so a pasted link
 * renders a rich preview card on social platforms.
 */
export async function sharePageHtml(eventId: string) {
  const e = await getEventEntity(eventId);
  const title = escapeHtml(e.title);
  const desc = escapeHtml(e.description.slice(0, 200));
  const url = `${env.appUrl}/share/events/${e.id}`;
  const price = e.priceKobo === 0 ? 'Free' : `₦${(e.priceKobo / 100).toLocaleString('en-NG')}`;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Eventful</title>
<meta name="description" content="${desc}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:url" content="${escapeHtml(url)}">
${e.imageUrl ? `<meta property="og:image" content="${escapeHtml(e.imageUrl)}">` : ''}
<meta name="twitter:card" content="${e.imageUrl ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${desc}">
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:3rem auto;padding:0 1rem;color:#222}h1{margin-bottom:.25rem}.meta{color:#666}</style>
</head><body>
<h1>${title}</h1>
<p class="meta">${escapeHtml(e.startsAt.toUTCString())} · ${escapeHtml(e.venue)} · ${price}</p>
<p>${escapeHtml(e.description)}</p>
<p><small>${Math.max(0, e.capacity - e.ticketsSold)} tickets left. Log in to Eventful to get yours.</small></p>
</body></html>`;
}
