// 🤖 The bots' status for the assistant (Daniel 2026-12-09: "the assistant knows my bots and uploads").
// The TMS server on the bot computer builds this every minute from its own system check, the upload
// bot's status and the bot activity log, and saves it in the cloud (team_data 'botStatus'); the
// assistant (api/assistant.js, Daniel only) reads it, so "where's my 5th bot?" or "why didn't Para
// post?" gets a real answer. Tested in botStatusSummary.test.js.

const short = (value, max = 160) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// health: GET /api/health; status: the bot status server's GET /status; activity: GET /activity.
export function buildBotStatusSummary({ health, status, activity, now = Date.now() }) {
  const rows = Array.isArray(health?.rows) ? health.rows : [];
  const items = Array.isArray(activity) ? activity : Array.isArray(activity?.items) ? activity.items : [];
  const recent = items
    .filter(item => item && item.file)
    .sort((a, b) => Number(b.changedAt || b.exportedAt || 0) - Number(a.changedAt || a.exportedAt || 0))
    .slice(0, 15)
    .map(item => {
      const steps = Array.isArray(item.steps) ? item.steps : [];
      const last = steps[steps.length - 1] || {};
      return {
        at: Number(item.changedAt || item.exportedAt || 0),
        file: short(item.file, 90),
        customer: short(item.customer, 60),
        stage: short(item.stage, 20),
        label: short(item.label, 60),
        last: short(`${last.time || ''} ${last.text || ''}`, 220)
      };
    });
  const errors = (Array.isArray(status?.errorDrafts) ? status.errorDrafts : [])
    .slice(-8)
    .map(draft => ({
      at: Number(draft.at) || 0,
      customer: short(draft.customer, 60),
      lane: short(draft.lane, 80),
      reasons: (Array.isArray(draft.reasons) ? draft.reasons : []).slice(0, 4).map(reason => short(reason, 80)),
      action: short(draft.action, 20)
    }));
  return {
    at: now,
    worst: short(health?.worst, 10),
    bots: rows.map(row => ({ label: short(row.label, 40), level: short(row.level, 10), detail: short(row.detail, 180), fix: short(row.fix, 160) })),
    upload: {
      state: short(status?.state, 30),
      message: short(status?.message, 200),
      uploaded: Number(status?.progress?.uploaded) || 0,
      waiting: Number(status?.progress?.waiting) || 0
    },
    recent,
    errors
  };
}

const clock = at => (at ? new Date(at).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) : '?');

// The summary as plain lines for the assistant's question.
export function describeBotStatus(summary, now = Date.now()) {
  if (!summary || !summary.at) return ['No bot status from the bot computer yet.'];
  const minutes = Math.round((now - Number(summary.at)) / 60000);
  const lines = [`As of ${clock(summary.at)} (${minutes <= 1 ? 'just now' : `${minutes} minutes ago`}${minutes > 5 ? ': the bot computer may be off or the TMS server stopped' : ''}).`];
  (summary.bots || []).forEach(bot => lines.push(`${bot.label}: ${bot.level} - ${bot.detail}${bot.fix ? ` (fix: ${bot.fix})` : ''}`));
  if (summary.upload?.message) lines.push(`Upload bot right now: ${summary.upload.state} - ${summary.upload.message} (uploaded today ${summary.upload.uploaded}, waiting ${summary.upload.waiting})`);
  if ((summary.recent || []).length) {
    lines.push('Latest export files (newest first):');
    summary.recent.forEach(item => lines.push(`- ${clock(item.at)} ${item.file} [${item.customer}]: ${item.label || item.stage}. Last step: ${item.last}`));
  }
  if ((summary.errors || []).length) {
    lines.push('Loads Landstar refused lately (error drafts):');
    summary.errors.forEach(item => lines.push(`- ${clock(item.at)} ${item.customer} ${item.lane}: ${item.reasons.join('; ')} (${item.action})`));
  }
  return lines;
}
