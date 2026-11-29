// 🔔 "TMS needs you" alert emails as a styled page (Daniel 2026-11-29: "can you make the emails look
// nicer?"). The bot (bot/alerts.js) sends plain text; this turns that text into HTML when the email
// goes out (api/_lib/gmailThread.js sendAlertToSelf), so the bot itself needs no restart:
//   As of Sun 1:36 PM, your TMS computer reports:
//   [!] title          <- [!] = needs you now (red), [ ] = heads-up (amber)
//       detail         <- four spaces
//   footer lines
// Same colors as the settlement statement (src/lib/settlement.js). A phone number in a problem gets
// a big Call back button; every email has an Open the TMS button.

export const SITE_URL = 'https://landstar-tms-reading-cffe.vercel.app';

const C = {
  page: '#05070f', card: '#0b1224', line: '#1b2745', text: '#e6ecff', dim: '#8b98c2',
  cyan: '#22d3ee', red: '#f87171', amber: '#fbbf24', green: '#34d399', font: "'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
};

const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

// "+14845756486" / "(484) 575-6486" -> { digits: '4845756486', pretty: '(484) 575-6486' }
export function phoneIn(text) {
  const found = String(text || '').match(/(?:\+?1[\s.-]?)?\(?(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})\b/);
  if (!found) return null;
  return { digits: `${found[1]}${found[2]}${found[3]}`, pretty: `(${found[1]}) ${found[2]}-${found[3]}` };
}

export function parseAlertText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const intro = lines[0] && !/^\[[! ]\]/.test(lines[0]) ? lines[0] : '';
  const problems = [];
  const footer = [];
  for (const line of lines.slice(intro ? 1 : 0)) {
    const head = line.match(/^\[(!| )\]\s+(.*)$/);
    if (head) { problems.push({ bad: head[1] === '!', title: head[2].trim(), detail: '' }); continue; }
    if (/^\s{2,}\S/.test(line) && problems.length) {
      const last = problems[problems.length - 1];
      last.detail = `${last.detail} ${line.trim()}`.trim();
      continue;
    }
    if (line.trim()) footer.push(line.trim());
  }
  return { intro, problems, footer };
}

const button = (href, label, color) => `<a href="${escapeHtml(href)}" style="display:inline-block;background:${color};color:#05070f;font:700 15px ${C.font};text-decoration:none;padding:12px 18px;border-radius:10px;margin:8px 8px 0 0;">${label}</a>`;

function problemCard(problem, siteUrl) {
  const color = problem.bad ? C.red : C.amber;
  const tag = problem.bad ? 'Needs you' : 'Heads-up';
  // "In the TMS: 📞 Calls -> ..." becomes its own line, so the next step stands out.
  const [what, step] = problem.detail.split(/\s*In the TMS:\s*/);
  const phone = phoneIn(`${problem.title} ${problem.detail}`);
  return `<tr><td style="padding:8px 0;">
    <div style="background:${C.card};border:1px solid ${C.line};border-left:5px solid ${color};border-radius:12px;padding:16px 16px 14px;">
      <div style="font:700 11px ${C.font};letter-spacing:1.5px;text-transform:uppercase;color:${color};">${tag}</div>
      <div style="font:700 18px/1.35 ${C.font};color:${C.text};margin-top:6px;">${escapeHtml(problem.title)}</div>
      ${what ? `<div style="font:15px/1.55 ${C.font};color:${C.dim};margin-top:8px;">${escapeHtml(what)}</div>` : ''}
      ${step ? `<div style="font:600 14px/1.5 ${C.font};color:${C.cyan};margin-top:10px;">Next: ${escapeHtml(step)}</div>` : ''}
      <div>${phone ? button(`tel:+1${phone.digits}`, `📞 Call back ${phone.pretty}`, C.green) : ''}${button(siteUrl, 'Open the TMS', C.cyan)}</div>
    </div>
  </td></tr>`;
}

export function buildAlertHtml(text, { siteUrl = SITE_URL } = {}) {
  const { intro, problems, footer } = parseAlertText(text);
  if (!problems.length) return '';
  const count = problems.length === 1 ? '1 thing needs a look' : `${problems.length} things need a look`;
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><meta charset="utf-8"></head><body style="margin:0;padding:0;background:${C.page};word-break:break-word;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};"><tr><td align="center" style="padding:16px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
      <tr><td style="padding:4px 2px 12px;">
        <div style="font:700 12px ${C.font};letter-spacing:3px;text-transform:uppercase;color:${C.cyan};">Landstar TMS</div>
        <div style="font:700 24px ${C.font};color:${C.text};margin-top:4px;">🔔 ${count}</div>
        ${intro ? `<div style="font:14px ${C.font};color:${C.dim};margin-top:4px;">${escapeHtml(intro.replace(/:\s*$/, ''))}</div>` : ''}
      </td></tr>
      ${problems.map(problem => problemCard(problem, siteUrl)).join('')}
      <tr><td style="padding:14px 2px 4px;font:12px/1.6 ${C.font};color:${C.dim};">${footer.map(escapeHtml).join('<br>')}</td></tr>
    </table>
  </td></tr></table></body></html>`;
}
