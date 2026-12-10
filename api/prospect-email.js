// Prospect outreach from the website, from the signed-in teammate's OWN Gmail.
//   POST /api/prospect-email   Authorization: Bearer <Supabase access token>
//   { action: 'status' }                 -> { connected, email }
//   { action: 'connectUrl' }             -> { url }  (Google page to approve Gmail)
//   { action: 'disconnect' }             -> { ok }
//   { action: 'prospectSend' | 'prospectReplies' | 'prospectThreadReply', ... }  (same as the local TMS)
//   { action: 'settlements', days, max } -> { settlements } (the settlements Jorge emailed this user)
//   { action: 'trackingThread' | 'trackingSend', orderNumber, broker: 'rxo'?, since?, text? }
//        -> tracking emails on the load's rate-confirmation thread in this user's own Gmail (teammate
//           tracking step 2, Daniel 2026-12-08); same answers as the local TMS 'thread' / 'send'.
//           trackingSend needs emailKey: it is sent at most once (user_email_record, step 3).
//   { action: 'trackingSkip', emailKey } -> { ok }  ("Don't send": never sent by itself later)
//   { action: 'carrierInquiries' | 'carrierOfferSend' | 'ameriAvailabilitySend' | 'carrierCheck', ... }
//        -> AMERI carrier emails (78% offer, Teresa/Tego "still available?", MC check) in this user's
//           own Gmail, Cc their own Landstar address (Daniel 2026-12-09: Olga). Sends need emailKey.
// Nobody can send from someone else's Gmail: the user comes from their own sign-in token.
import { getServiceClient } from './_lib/server.js';
import { handleProspectEmail, handleSettlementEmail, handleTrackingOrderEmail, handleCarrierOffers, sendAmeriAvailability } from './_lib/gmailThread.js';
import { checkCarrierMc } from './_lib/fmcsa.js';
import {
  connectUserGmail, createUserState, googleConnectUrl, readUserGmail, removeUserGmail, userFromRequest
} from './_lib/userGmail.js';
import { sendOnceForUser, markUserEmailSkipped } from './_lib/userEmailRecord.js';

const EMAIL_ACTIONS = new Set(['prospectSend', 'prospectReplies', 'prospectThreadReply']);
const TRACKING_ACTIONS = { trackingThread: 'thread', trackingSend: 'send' };
const CARRIER_ACTIONS = new Set(['carrierInquiries', 'carrierOfferSend', 'ameriAvailabilitySend', 'carrierCheck']);

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(String(req.body || '{}')); } catch { return {}; }
}

// Dependencies are injectable so tests can run without a real database or Gmail.
export function createProspectEmailHandler({
  getClient = getServiceClient, getUser = userFromRequest, readGmail = readUserGmail, removeGmail = removeUserGmail,
  connectGmail = connectUserGmail, sendProspect = handleProspectEmail, readSettlements = handleSettlementEmail,
  trackingEmail = handleTrackingOrderEmail, sendOnce = sendOnceForUser, skipEmail = markUserEmailSkipped, env = process.env,
  carrierOffers = handleCarrierOffers, ameriAvailability = sendAmeriAvailability, carrierCheck = checkCarrierMc
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
    const supabase = getClient();
    if (!supabase || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI || !env.CRON_SECRET) {
      return res.status(503).json({ error: 'Gmail outreach is not set up on the website yet.' });
    }
    const user = await getUser(req, supabase);
    if (!user) return res.status(401).json({ error: 'Sign in to the TMS first.' });
    const body = readBody(req);
    try {
      if (body.action === 'status') {
        const saved = await readGmail(user.id, supabase);
        return res.status(200).json({ connected: Boolean(saved?.refresh_token), email: saved?.email || '' });
      }
      if (body.action === 'connectUrl') {
        return res.status(200).json({ url: googleConnectUrl(createUserState(user.id, env.CRON_SECRET)) });
      }
      if (body.action === 'disconnect') {
        await removeGmail(user.id, supabase);
        return res.status(200).json({ ok: true });
      }
      if (body.action === 'settlements') {
        const result = await readSettlements(body, { connectGmail: () => connectGmail(user.id, supabase) });
        return res.status(result.status).json(result.body);
      }
      if (TRACKING_ACTIONS[body.action]) {
        // Only the fields a tracking email needs; never Daniel's posting-code copies (Ivan's cc).
        const request = {
          action: TRACKING_ACTIONS[body.action], orderNumber: String(body.orderNumber || ''),
          ...(body.broker === 'rxo' ? { broker: 'rxo' } : {}),
          ...(body.since ? { since: String(body.since) } : {}),
          ...(body.action === 'trackingSend' ? { text: String(body.text || '') } : {})
        };
        const run = () => trackingEmail(request, { connectGmail: () => connectGmail(user.id, supabase) });
        if (request.action !== 'send') {
          const result = await run();
          return res.status(result.status).json(result.body);
        }
        // A send without its record key could go out twice: refused.
        const emailKey = String(body.emailKey || '').slice(0, 200);
        if (emailKey.length < 3) return res.status(400).json({ error: 'An email record key is required.' });
        const meta = { orderNumber: request.orderNumber, ...(request.broker ? { broker: request.broker } : {}) };
        const result = await sendOnce(supabase, user.id, emailKey, meta, run);
        return res.status(result.status).json(result.body);
      }
      if (CARRIER_ACTIONS.has(body.action)) {
        if (body.action === 'carrierCheck') {
          const result = await carrierCheck(String(body.mc || ''));
          return res.status(result.status).json(result.body);
        }
        const gmail = () => connectGmail(user.id, supabase);
        const landstarCc = /@landstarmail\.com$/i.test(String(user.email || '')) ? String(user.email).toLowerCase() : '';
        const run = body.action === 'ameriAvailabilitySend'
          ? () => ameriAvailability({ contact: String(body.contact || ''), subject: String(body.subject || ''), text: String(body.text || '') }, { connectGmail: gmail })
          : () => carrierOffers({ action: body.action, threadId: String(body.threadId || ''), text: String(body.text || ''), loadIds: Array.isArray(body.loadIds) ? body.loadIds.slice(0, 200).map(String) : [] }, { connectGmail: gmail, landstarCc });
        if (body.action === 'carrierInquiries') {
          const result = await run();
          return res.status(result.status).json(result.body);
        }
        const emailKey = String(body.emailKey || '').slice(0, 200);
        if (emailKey.length < 3) return res.status(400).json({ error: 'An email record key is required.' });
        const result = await sendOnce(supabase, user.id, emailKey, { kind: body.action }, run);
        return res.status(result.status).json(result.body);
      }
      if (body.action === 'trackingSkip') {
        await skipEmail(supabase, user.id, String(body.emailKey || '').slice(0, 200), { skippedBy: 'teammate' });
        return res.status(200).json({ ok: true });
      }
      if (!EMAIL_ACTIONS.has(body.action)) return res.status(400).json({ error: 'Unknown action.' });
      const result = await sendProspect(body, { connectGmail: () => connectGmail(user.id, supabase) });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('Prospect email failed:', error.message);
      return res.status(502).json({ error: error.message || 'The Gmail request failed.' });
    }
  };
}

export default createProspectEmailHandler();
