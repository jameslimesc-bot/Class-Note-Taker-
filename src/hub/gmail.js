// Gmail for Ask Claude: search and read mail, read-only, with the app's Google sign-in.
import { getSettings, setSettings } from '../settings.js';
import { connect, hasScope, gmailApi, GMAIL_SCOPE } from '../drive.js';

export const gmailOn = () => !!getSettings().gmail && !!getSettings().googleClientId?.trim();

function explain(e) {
  const m = e?.message || String(e);
  if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(m))
    return 'Turn on the Gmail API in your Google Cloud project (APIs & Services → Library → Gmail API → Enable), wait a minute, then connect again.';
  if (/access_denied|admin_policy|org_internal|blocked/i.test(m))
    return "Google refused. School accounts often block apps their IT hasn't approved: forward your school mail to a personal Gmail and use that account instead.";
  if (/invalid_scope|scope/i.test(m)) return 'Add the gmail.readonly scope on your OAuth consent screen (Data access), then connect again.';
  return m;
}

/** Ask Google for read-only Gmail access and check that it works. Resolves with the address. */
export async function connectGmail() {
  if (!getSettings().googleClientId?.trim()) throw new Error('Set up Google sign-in first: Settings → Google Drive → OAuth Client ID (README → "Google Drive setup").');
  setSettings({ gmail: true });
  try {
    if (!hasScope(GMAIL_SCOPE)) await connect({});
    if (!hasScope(GMAIL_SCOPE)) throw new Error("Gmail access wasn't granted. Tick the Gmail box when Google asks.");
    const p = await gmailApi('profile');
    return p.emailAddress || '';
  } catch (e) {
    setSettings({ gmail: false });
    throw new Error(explain(e));
  }
}
export const disconnectGmail = () => setSettings({ gmail: false });

const header = (m, name) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';
const unescape = (s) => (s || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const link = (threadId) => `https://mail.google.com/mail/#all/${threadId}`;

/** Messages matching a Gmail search ("from:prof newer_than:7d"), newest first. */
export async function searchMail(q, max = 10) {
  const n = Math.max(1, Math.min(25, Number(max) || 10));
  const r = await gmailApi(`messages?${new URLSearchParams({ q: q || 'in:inbox', maxResults: String(n) })}`);
  const ids = r.messages || [];
  const metas = await Promise.all(ids.map((m) => gmailApi(`messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`)));
  return metas.map((m) => ({
    id: m.id,
    threadId: m.threadId,
    from: header(m, 'From'),
    to: header(m, 'To'),
    subject: header(m, 'Subject') || '(no subject)',
    date: new Date(Number(m.internalDate) || header(m, 'Date')),
    snippet: unescape(m.snippet),
    unread: (m.labelIds || []).includes('UNREAD'),
    url: link(m.threadId),
  }));
}

function decode(data) {
  const b = atob((data || '').replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
}
const htmlText = (h) =>
  unescape(
    h
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
      .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** One message: headers, plain-text body and attachment names. */
export async function readMail(id) {
  const m = await gmailApi(`messages/${encodeURIComponent(id)}?format=full`);
  const plain = [];
  const html = [];
  const files = [];
  const walk = (p) => {
    if (!p) return;
    if (p.filename) files.push(p.filename);
    else if (p.mimeType === 'text/plain' && p.body?.data) plain.push(decode(p.body.data));
    else if (p.mimeType === 'text/html' && p.body?.data) html.push(decode(p.body.data));
    (p.parts || []).forEach(walk);
  };
  walk(m.payload);
  const body = (plain.length ? plain.join('\n\n') : htmlText(html.join('\n\n'))).replace(/\r/g, '').trim();
  return {
    id: m.id,
    threadId: m.threadId,
    from: header(m, 'From'),
    to: header(m, 'To'),
    cc: header(m, 'Cc'),
    subject: header(m, 'Subject') || '(no subject)',
    date: new Date(Number(m.internalDate) || header(m, 'Date')),
    body,
    files,
    url: link(m.threadId),
  };
}
