import { send, type DownloadResult } from '../../shared/messages';
import type { DmMessage } from '../../shared/slide';
import type { DownloadJob } from '../../shared/types';
import { myUserId } from '../core/api';
import { bridge } from '../core/bridge';
import { inRootFolder } from '../core/download';
import { sanitizeSegment } from '../core/filename';
import { extFromUrl } from '../core/media';
import { h } from '../ui/dom';
import { openModal } from '../ui/modal';
import { toast } from '../ui/toast';
import { describeContent } from './dm-archive';

/** The chat id in /direct/t/<id>/, or undefined outside a chat. */
export const chatKey = (path = location.pathname) => /^\/direct\/t\/([^/]+)/.exec(path)?.[1];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The chat as a standalone web page. `media(m, i)` is where the message's i-th attachment is: a file
 * saved next to the page, or Instagram's link (which expires).
 */
export function chatHtml(title: string, messages: DmMessage[], me: string, media: (m: DmMessage, i: number) => string): string {
  const rows = messages.map((m) => {
    const mine = m.senderId === me;
    const from = mine ? 'You' : m.username ? `@${m.username}` : m.name || 'Someone';
    const when = new Date(m.ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const files = m.media
      .map((_, i) => {
        const src = esc(media(m, i));
        return /\.(mp4|mov|webm)(\?|$)/i.test(src) ? `<video controls src="${src}"></video>` : `<a href="${src}"><img src="${src}" alt="" loading="lazy"></a>`;
      })
      .join('');
    return `<div class="m${mine ? ' me' : ''}"><div class="h"><b>${esc(from)}</b> <time datetime="${new Date(m.ts).toISOString()}">${esc(when)}</time></div><p>${esc(describeContent(m))}</p>${files}</div>`;
  });
  const css =
    'body{font:15px/1.45 system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px;color:#111}.m{margin:10px 0;padding:8px 12px;border-radius:12px;background:#eee;max-width:80%}.me{margin-left:auto;background:#d8e6ff}.h{font-size:12px;color:#555}p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}img,video{max-width:100%;max-height:360px;border-radius:8px;display:block;margin-top:6px}';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body><h1>${esc(title)}</h1><p>${messages.length} messages, saved ${esc(new Date().toLocaleString())}.</p>${rows.join('')}</body></html>`;
}

/** Panel that saves the open chat, as far as Instagram loaded it, to Glassgram/DMs/<chat>/. */
export async function openChatExport() {
  const key = chatKey();
  if (!key) return toast('Open a chat first', 'error');
  const m = openModal('Export this chat', { width: 440 });
  const chat = await bridge<{ title: string; messages: DmMessage[] } | null>('getThread', { key }).catch(() => null);
  if (!chat?.messages.length) {
    m.body.append(h('p', { class: 'ige-muted ige-empty' }, "Couldn't find this chat's messages in Instagram's page data. Wait for the chat to load, then try again."));
    return;
  }
  const { title, messages } = chat;
  const files = messages.reduce((n, x) => n + x.media.length, 0);
  const fmt = (ts: number) => new Date(ts).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const withMedia = h('input', { type: 'checkbox', checked: files > 0, disabled: !files });
  const status = h('p', { class: 'ige-muted', 'aria-live': 'polite' });
  m.body.append(
    h('p', {}, `${messages.length} messages loaded, ${fmt(messages[0].ts)} to ${fmt(messages[messages.length - 1].ts)}.`),
    h('p', { class: 'ige-muted' }, 'Only what Instagram has loaded in the chat is saved. To include older messages, scroll up in the chat first, then open this again.'),
    h('label', { class: 'ige-check' }, withMedia, h('span', {}, `Save the photos and videos too (${files})`)),
    status,
  );
  const save = h('button', { class: 'ige-btn ige-btn--primary', type: 'button' }, 'Save');
  m.footer.append(h('button', { class: 'ige-btn ige-btn--ghost', type: 'button', onClick: () => m.close() }, 'Close'), save);

  save.addEventListener('click', async () => {
    save.disabled = true;
    const name = sanitizeSegment(`${title || key}_${new Date().toISOString().slice(0, 10)}`);
    const folder = `DMs/${sanitizeSegment(title || key)}`;
    const jobs: DownloadJob[] = [];
    const local = new Map<string, string>();
    if (withMedia.checked) {
      for (const msg of messages) {
        msg.media.forEach((url, i) => {
          const file = `${name}_media/${msg.ts}_${msg.id.slice(-6)}_${i + 1}.${extFromUrl(url, 'jpg')}`;
          local.set(`${msg.id}:${i}`, file);
          jobs.push({ url, filename: inRootFolder(`${folder}/${file}`) });
        });
      }
    }
    const html = chatHtml(title || 'Chat', messages, myUserId() ?? '', (msg, i) => local.get(`${msg.id}:${i}`) ?? msg.media[i]);
    // A data URL so the background saves it through chrome.downloads, which makes the folders.
    jobs.unshift({ url: `data:text/html;charset=utf-8,${encodeURIComponent(html)}`, filename: inRootFolder(`${folder}/${name}.html`) });
    const res = await send<DownloadResult>({ type: 'download', jobs }).catch(() => null);
    save.disabled = false;
    status.textContent = res?.ok ? `Saved to Downloads/…/${folder}/${name}.html${jobs.length > 1 ? ` with ${jobs.length - 1} files` : ''}.` : `Saving failed${res?.error ? `: ${res.error}` : ''}.`;
    if (res?.ok) toast('Chat saved', 'success');
  });
}
