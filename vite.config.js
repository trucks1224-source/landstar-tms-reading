import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { spawn } from 'node:child_process'
import path from 'node:path'
import os from 'node:os'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import * as XLSX from 'xlsx'
import { presplitBigList, snbChanges, BIG_LIST_ACCOUNT, SNB_ACCOUNT, AHP_ACCOUNT } from './api/_lib/bigListPresplit.js'
import { danielsRxoOrderIds } from './src/lib/bigListSplit.js'
import { getChatSheetAccount } from './src/app/chatAccounts.js'
import { findListedAccount, accountKey } from './src/lib/accountAliases.js'
import { TMS_OWNER_ID } from './src/lib/teamAdmin.js'
import { buildBotStatusSummary } from './src/lib/botStatusSummary.js'
import { processRoadMilesRequest } from './api/road-miles.js'
import { processDatRateRequest, getDatConfig, getDatUserToken, forgetDatUserToken, datPartnerHeaders } from './api/dat-rate.js'
import { searchCompanyLoads, groupDatMatches, datGroupToLoad } from './api/_lib/datSearch.js'
import { createDatPostingService, createDatRequest, getDatPostingConfig, DAT_REPOST_MINUTES } from './api/_lib/datPosting.js'
import { handleParamountEmail, runAmeriDispatchNotices, runAmeriPodReminders, runTenderReminders } from './api/_lib/gmailThread.js'
import { readScreenshotLoads } from './api/_lib/readScreenshot.js'
import { getServiceClient } from './api/_lib/server.js'
import { processInviteRequest } from './api/invite-user.js'
import { describeSaveResult, extractProspects, isBlockedProspect } from './src/lib/prospects.js'

// The TMS account that owns imported prospects, looked up once per server run.
let prospectOwnerId = null
const { readRatesStatus, readHelperStatus, readRemovalStatus } = createRequire(import.meta.url)('./bot/status-server.js')
const { buildHealthReport, readWatchdogStatus, readEmailBotStatus, postingBotFromStatus } = createRequire(import.meta.url)('./bot/health.js')
// Fresh copy on every TMS server restart, so new send-once email kinds apply (2026-11-28; settlement replies, paid history, totals with spaces, both Jorge addresses, styled alert emails, list pickup times 11-29).
try { const fresh = createRequire(import.meta.url); delete fresh.cache[fresh.resolve('./bot/email-record.js')] } catch { /* first load */ }
const { sendOnce, SEND_ACTIONS, markEmailSkipped, settleUnknownEmail, listUnknownEmails } = createRequire(import.meta.url)('./bot/email-record.js')
const { readBotControl, writeBotControl } = createRequire(import.meta.url)('./bot/local-bot-control.js')
const chatInbox = createRequire(import.meta.url)('./bot/chat-inbox.js')
// bot/today.js is read fresh on every request (its changes apply without restarting the TMS).
const requireLocal = createRequire(import.meta.url)
const readToday = options => {
  const file = requireLocal.resolve('./bot/today.js')
  delete requireLocal.cache[file]
  return requireLocal(file).readToday(options)
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  for (const key of ['GOOGLE_MAPS_API_KEY', 'DAT_USERNAME', 'DAT_PASSWORD', 'DAT_USER_USERNAME', 'DAT_AUTH_BASE', 'DAT_RATECAST_URL', 'DAT_FREIGHT_BASE', 'DAT_PARTNER_ID',
    'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
    // The AI key for reading customer screenshots (api/_lib/readScreenshot.js), Daniel 2026-11-27.
    'ANTHROPIC_API_KEY']) {
    if (!process.env[key] && env[key]) {
      process.env[key] = env[key]
    }
  }

  // The TMS's local API: bots on/off, exports, chat inbox, DAT, road miles (see each route).
  function localApi(server) {
          // 📱 Bots on/off from the phone (bot/phone-control.js): every 30 seconds this computer reads
          // the switch Daniel sets on the TMS website, applies it and reports the bots' state back.
          // Driver offers sent from the phone ('chatOutbox') are handed to the chat bot the same way,
          // and new driver offers and driver issues from 📞 calls go to bot/call-offers.json for the
          // alert email.
          // Read fresh on every server restart (Node keeps the first copy otherwise, so an update to
          // these files only counted after the whole TMS was closed and opened again).
          for (const file of ['./bot/phone-control.js', './bot/chat-outbox.js', './bot/alerts.js']) {
            try { delete requireLocal.cache[requireLocal.resolve(file)] } catch { /* not loaded yet */ }
          }
          const phoneControl = requireLocal('./bot/phone-control.js')
          const checkPhone = async () => {
            try {
              const botsUp = await fetch('http://127.0.0.1:47615/status', { signal: AbortSignal.timeout(3000) }).then(r => r.ok).catch(() => false)
              await phoneControl.checkPhoneControl({
                supabaseUrl: process.env.SUPABASE_URL, serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
                readBotControl, writeBotControl, botsUp: () => botsUp,
                log: message => console.log(`[phone] ${message}`)
              })
            } catch (error) {
              console.error(`[phone] Bot switch check failed: ${error.message}`)
            }
          }
          // 🤖 The bots' status for the assistant (Daniel 2026-12-09): every minute, this computer's system
          // check, upload bot and bot activity go to team_data 'botStatus' (src/lib/botStatusSummary.js).
          const publishBotStatus = async () => {
            const client = getServiceClient()
            if (!client) return
            const read = url => fetch(url, { signal: AbortSignal.timeout(8000) }).then(r => (r.ok ? r.json() : null)).catch(() => null)
            const port = server.config.server.port || 5173
            const [health, status, activity] = await Promise.all([
              read(`http://127.0.0.1:${port}/api/health`), read('http://127.0.0.1:47615/status'), read('http://127.0.0.1:47615/activity')
            ])
            const summary = buildBotStatusSummary({ health, status, activity })
            await client.from('team_data').upsert({ key: 'botStatus', value: JSON.stringify(summary), updated_at: new Date().toISOString() }, { onConflict: 'key' })
          }
          setTimeout(() => publishBotStatus().catch(error => console.error('Bot status for the assistant failed:', error.message)), 15000)
          const botStatusTimer = setInterval(() => publishBotStatus().catch(error => console.error('Bot status for the assistant failed:', error.message)), 60_000)
          server.httpServer?.once('close', () => clearInterval(botStatusTimer))
          setTimeout(checkPhone, 5000)
          const phoneTimer = setInterval(checkPhone, phoneControl.CHECK_EVERY_MS)
          server.httpServer?.once('close', () => clearInterval(phoneTimer))
          // "Bot off" light in the TMS header -> starts the upload bot in its own window.
          // Only this computer's TMS can call it (the dev server listens on 127.0.0.1 and
          // requests from other web pages are refused by the Origin check).
          let lastBotStart = 0
          let lastRatesStart = 0
          // Bot computer: exports are saved straight into THIS computer's Downloads, where the
          // posting bot watches, instead of downloading on the main computer's browser
          // (Daniel 2026-12-04: "the new computer is just gonna be bots").
          const exportsToServer = env.TMS_SERVE_LAN === '1'
          server.middlewares.use('/api/server-info', (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            res.end(JSON.stringify({ exportsToServer, computer: os.hostname() }))
          })
          server.middlewares.use('/api/save-export', (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              res.statusCode = 403
              return res.end(JSON.stringify({ error: 'Only the TMS can save exports here.' }))
            }
            if (req.method !== 'POST') {
              res.statusCode = 405
              return res.end(JSON.stringify({ error: 'Use POST.' }))
            }
            const chunks = []
            let size = 0
            req.on('data', chunk => {
              size += chunk.length
              if (size > 20 * 1024 * 1024) req.destroy()
              else chunks.push(chunk)
            })
            req.on('end', async () => {
              try {
                const { name, data, manual } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
                // Only Landstar bulk exports, by plain file name (no folders).
                if (!/^Landstar_Bulk_[\w.() -]+\.xlsx$/.test(String(name || ''))) throw new Error('Not a Landstar export file name.')
                const bytes = Buffer.from(String(data || ''), 'base64')
                if (!bytes.length) throw new Error('The export file is empty.')
                const { writeFile, rename } = await import('node:fs/promises')
                const { existsSync } = await import('node:fs')
                const folder = path.join(os.homedir(), 'Downloads')
                // A file still waiting to be posted is never overwritten: "name (1).xlsx", like Chrome.
                let target = path.join(folder, name)
                for (let n = 1; existsSync(target) && n < 1000; n += 1) target = path.join(folder, name.replace(/\.xlsx$/, ` (${n}).xlsx`))
                // Written under a temp name first so the posting bot never reads half a file.
                const temp = `${target}.${process.pid}.part`
                await writeFile(temp, bytes)
                await rename(temp, target)
                // Exported by hand: the rate check lets this file post over ATZ (bot/manual-exports.js).
                if (manual === true) {
                  try { requireLocal('./bot/manual-exports.js').recordManualExport(path.basename(target)) } catch (error) { console.error('Could not record a hand export:', error.message) }
                }
                res.end(JSON.stringify({ ok: true, name: path.basename(target), bytes: bytes.length, computer: os.hostname() }))
              } catch (error) {
                res.statusCode = 400
                res.end(JSON.stringify({ error: error.message }))
              }
            })
          })
          server.middlewares.use('/api/local-bots', (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              res.statusCode = 403
              return res.end(JSON.stringify({ error: 'Only the local TMS can control these bots.' }))
            }
            if (req.method === 'GET') {
              try { return res.end(JSON.stringify({ enabled: readBotControl() })) } catch (error) {
                res.statusCode = 500
                return res.end(JSON.stringify({ error: `Cannot read bot control: ${error.message}` }))
              }
            }
            if (req.method !== 'POST') {
              res.statusCode = 405
              return res.end(JSON.stringify({ error: 'Use GET or POST.' }))
            }
            let body = ''
            req.on('data', chunk => {
              body += chunk
              if (body.length > 1024) req.destroy()
            })
            req.on('end', () => {
              try {
                const { enabled } = JSON.parse(body)
                writeBotControl(enabled)
                res.end(JSON.stringify({ enabled }))
              } catch (error) {
                res.statusCode = 400
                res.end(JSON.stringify({ error: `Cannot change bot control: ${error.message}` }))
              }
            })
          })
          const requireBotsEnabled = res => {
            try {
              if (readBotControl()) return true
              res.statusCode = 409
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'Local bots are paused. Turn them on first.' }))
            } catch (error) {
              res.statusCode = 503
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: `Cannot read bot control: ${error.message}` }))
            }
            return false
          }
          server.middlewares.use('/api/rates/status', (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              res.statusCode = 403
              return res.end(JSON.stringify({ error: 'Only the local TMS can read rate-worker status.' }))
            }
            if (req.method !== 'GET') {
              res.statusCode = 405
              return res.end(JSON.stringify({ error: 'Use GET.' }))
            }
            res.end(JSON.stringify(readRatesStatus()))
          })
          // Google Chat inbox (bot/chat-bot.js): pictures and spreadsheets from Daniel's chats.
          //   GET  /api/chat-inbox              waiting items
          //   GET  /api/chat-inbox/file?name=   one item's file
          //   POST /api/chat-inbox/done {name}  imported or cancelled: move it out of the inbox
          // 💬 Messages for the chat bot to post (driver offers; bot/chat-outbox.js).
          //   POST /api/chat-outbox {kind, text, key}   queue one message (the same key only once)
          //   GET  /api/chat-outbox                      messages and their state (queued/sent/check/failed)
          server.middlewares.use('/api/chat-outbox', (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              res.statusCode = 403
              return res.end(JSON.stringify({ error: 'Only the local TMS can send chat messages.' }))
            }
            const outbox = requireLocal('./bot/chat-outbox.js')
            if (req.method === 'GET') return res.end(JSON.stringify({ items: outbox.listOutbox() }))
            if (req.method !== 'POST') {
              res.statusCode = 405
              return res.end(JSON.stringify({ error: 'Use GET or POST.' }))
            }
            let body = ''
            req.on('data', chunk => {
              body += chunk
              if (body.length > 4000) req.destroy()
            })
            req.on('end', () => {
              try {
                res.end(JSON.stringify(outbox.addToOutbox(JSON.parse(body || '{}'))))
              } catch (error) {
                res.statusCode = 400
                res.end(JSON.stringify({ error: error.message }))
              }
            })
          })
          server.middlewares.use('/api/chat-inbox', (req, res) => {
            res.setHeader('Cache-Control', 'no-store')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              res.statusCode = 403
              return res.end(JSON.stringify({ error: 'Only the local TMS can read the chat inbox.' }))
            }
            const url = new URL(req.url, 'http://x')
            try {
              if (req.method === 'GET' && url.pathname === '/file') {
                const name = url.searchParams.get('name')
                const bytes = readFileSync(chatInbox.inboxFilePath(name))
                res.setHeader('Content-Type', chatInbox.contentTypeOf(name))
                return res.end(bytes)
              }
              res.setHeader('Content-Type', 'application/json')
              if (req.method === 'GET') return res.end(JSON.stringify({ items: chatInbox.listInbox(), bot: chatInbox.readChatStatus() }))
              // The van reset (src/app/vanReset.js): this morning's big list back in the inbox.
              if (req.method === 'POST' && url.pathname === '/redo-big-list') return res.end(JSON.stringify({ name: chatInbox.redoNewestBigList() }))
              if (req.method === 'POST' && url.pathname === '/done') {
                let body = ''
                req.on('data', chunk => {
                  body += chunk
                  if (body.length > 1024) req.destroy()
                })
                req.on('end', () => {
                  try {
                    res.end(JSON.stringify({ done: chatInbox.markInboxDone(JSON.parse(body).name) }))
                  } catch (error) {
                    res.statusCode = 400
                    res.end(JSON.stringify({ error: error.message }))
                  }
                })
                return
              }
              res.statusCode = 405
              res.end(JSON.stringify({ error: 'Use GET, or POST /done.' }))
            } catch (error) {
              res.statusCode = 404
              res.end(JSON.stringify({ error: error.message }))
            }
          })
          // Today panel and the red problem banner (bot/today.js): what the bots did today and
          // what needs Daniel now, with the system check's rows folded in.
          server.middlewares.use('/api/today', async (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              res.statusCode = 403
              return res.end(JSON.stringify({ error: 'Only the local TMS can read today\'s activity.' }))
            }
            let health = null
            try {
              const port = server.config.preview?.port || server.config.server.port || 5173
              const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(5000) })
              if (response.ok) health = await response.json()
            } catch { /* no system check this time */ }
            let chatBot = null
            try { if (chatInbox.readChatConfig().enabled) chatBot = chatInbox.readChatStatus() } catch { /* off */ }
            try {
              res.end(JSON.stringify(readToday({ health, chatBot })))
            } catch (error) {
              res.statusCode = 500
              res.end(JSON.stringify({ error: error.message }))
            }
          })
          // Problem banner click (Daniel 2026-11-27: "take me to exactly where the error is"):
          // POST /api/go { target } brings that bot's window to the front, opens the
          // upload-review folder, or starts the watchdog. Only these fixed targets.
          const goTargets = {
            upload: { profile: 'browser-profile', title: 'Landstar Bot' },
            helper: { profile: 'browser-profile-helper', title: 'Landstar Helper Bot' },
            removal: { profile: 'browser-profile-removal', title: 'Landstar Removal Bot' },
            rates: { profile: 'browser-profile-rates', title: 'Landstar Rate Worker' },
            refresh: { profile: 'browser-profile-refresh', title: 'Landstar Refresh Bot' },
            emailbot: { title: 'Landstar Email Bot' },
            chatbot: { profile: 'browser-profile-chat', title: 'Landstar Google Chat Bot' }
          }
          // Today panel: "Send again" / "Clear" on an upload Landstar never confirmed (Daniel 2026-12-10:
          // no more deleting files by hand on the bot PC). bot/review-settle.js handleReviewFile does it
          // in this computer's Downloads\landstar-upload-review; read fresh, like bot/today.js.
          server.middlewares.use('/api/review-file', (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              res.statusCode = 403
              return res.end(JSON.stringify({ ok: false, message: 'Only the local TMS can do this.' }))
            }
            if (req.method !== 'POST') {
              res.statusCode = 405
              return res.end(JSON.stringify({ ok: false, message: 'Use POST.' }))
            }
            let body = ''
            req.on('data', chunk => {
              body += chunk
              if (body.length > 2048) req.destroy()
            })
            req.on('end', async () => {
              try {
                const { file, action } = JSON.parse(body || '{}')
                const settleFile = requireLocal.resolve('./bot/review-settle.js')
                delete requireLocal.cache[settleFile]
                const result = await requireLocal(settleFile).handleReviewFile(file, action)
                res.statusCode = result.ok ? 200 : 409
                res.end(JSON.stringify(result))
              } catch (error) {
                res.statusCode = 500
                res.end(JSON.stringify({ ok: false, message: error.message || 'It did not work.' }))
              }
            })
          })
          server.middlewares.use('/api/go', (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              res.statusCode = 403
              return res.end(JSON.stringify({ error: 'Only the local TMS can open bot windows.' }))
            }
            if (req.method !== 'POST') {
              res.statusCode = 405
              return res.end(JSON.stringify({ error: 'Use POST.' }))
            }
            let body = ''
            req.on('data', chunk => {
              body += chunk
              if (body.length > 512) req.destroy()
            })
            req.on('end', () => {
              let target = ''
              try { target = String(JSON.parse(body).target || '') } catch { /* bad request below */ }
              const done = (status, payload) => { res.statusCode = status; res.end(JSON.stringify(payload)) }
              const run = (command, args, onExit) => {
                const child = spawn(command, args, { windowsHide: true })
                let out = ''
                child.stdout?.on('data', chunk => { out += chunk })
                child.on('error', error => done(500, { error: error.message }))
                child.on('exit', () => onExit(out.trim()))
              }
              if (target === 'review-folder') {
                const folder = path.join(os.homedir(), 'Downloads', 'landstar-upload-review')
                spawn('explorer.exe', [folder], { detached: true, stdio: 'ignore' }).unref()
                return done(200, { opened: 'folder' })
              }
              if (target === 'watchdog') {
                return run('schtasks.exe', ['/Run', '/TN', 'Landstar Watchdog Keeper'], () => done(200, { opened: 'watchdog' }))
              }
              const window = goTargets[target]
              if (!window) return done(400, { error: 'Unknown target' })
              run('powershell.exe', [
                '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(process.cwd(), 'bot', 'focus-window.ps1'),
                '-Profile', window.profile || '', '-Title', window.title || ''
              ], out => done(200, { opened: out === 'found' ? 'window' : '', found: out === 'found' }))
            })
          })
          // Morning system check (header "System check"): every local piece in one answer.
          const signingInSince = {}
          server.middlewares.use('/api/health', async (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              res.statusCode = 403
              return res.end(JSON.stringify({ error: 'Only the local TMS can read the system check.' }))
            }
            if (req.method !== 'GET') {
              res.statusCode = 405
              return res.end(JSON.stringify({ error: 'Use GET.' }))
            }
            const now = Date.now()
            let upload = null
            try {
              const response = await fetch('http://127.0.0.1:47615/status', { signal: AbortSignal.timeout(2500) })
              if (response.ok) upload = await response.json()
            } catch { /* not running */ }
            let postingEnabled = true
            try {
              postingEnabled = JSON.parse(readFileSync(path.join(process.cwd(), 'bot', 'automation-policy.json'), 'utf8')).automaticPostingEnabled !== false
            } catch { /* default on */ }
            let botsEnabled = true
            try { botsEnabled = readBotControl() } catch { /* default on */ }
            // How long each bot has been signing in (a long wait means it needs Daniel's sign-in).
            const withSignIn = (key, status) => {
              if (status && ['signing-in', 'starting'].includes(status.state)) signingInSince[key] = signingInSince[key] || now
              else delete signingInSince[key]
              return status ? { ...status, signingInSince: signingInSince[key] } : null
            }
            res.end(JSON.stringify(buildHealthReport({
              now, bootedAt: now - os.uptime() * 1000, botsEnabled, postingEnabled,
              watchdog: readWatchdogStatus(now),
              // Only the posting bot itself counts (another program can hold its address).
              upload: withSignIn('upload', postingBotFromStatus(upload)),
              helper: withSignIn('helper', readHelperStatus()),
              removal: withSignIn('removal', readRemovalStatus()),
              rates: withSignIn('rates', readRatesStatus()),
              emailBot: readEmailBotStatus(),
              unknownEmails: (() => { try { return listUnknownEmails() } catch { return [] } })()
            })))
          })
          server.middlewares.use('/api/rates/start', async (req, res) => {
            const reply = (status, body) => {
              res.statusCode = status
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(body))
            }
            if (req.method !== 'POST') return reply(405, { error: 'Use POST.' })
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              return reply(403, { error: 'Only the local TMS can start the rate worker.' })
            }
            if (!requireBotsEnabled(res)) return
            if (process.platform !== 'win32') return reply(501, { error: 'Starting the rate worker from the TMS only works on Windows.' })
            const status = readRatesStatus()
            if (status.state !== 'off' && status.pid) {
              try {
                process.kill(status.pid, 0)
                return reply(200, { ok: true, alreadyRunning: true })
              } catch (error) {
                if (error.code !== 'ESRCH') return reply(500, { error: `Cannot verify the rate worker: ${error.message}` })
              }
            }
            if (Date.now() - lastRatesStart < 30_000) return reply(200, { ok: true, starting: true })
            lastRatesStart = Date.now()
            const botDir = path.resolve(process.cwd(), 'bot')
            const launcher = path.join(botDir, 'Start Rate Worker.bat')
            try {
              const child = spawn('cmd.exe', ['/c', `start "Landstar Rate Worker" "${launcher}"`], {
                cwd: botDir, detached: true, stdio: 'ignore', windowsVerbatimArguments: true
              })
              await new Promise((resolve, reject) => {
                child.once('spawn', resolve)
                child.once('error', reject)
              })
              child.unref()
              reply(200, { ok: true, starting: true })
            } catch (error) {
              lastRatesStart = 0
              console.error('Could not start the rate worker:', error)
              reply(500, { error: 'Could not start the rate worker. Double-click Start Rate Worker.bat in the bot folder.' })
            }
          })
          // "Helper off" light -> starts the helper bot (bot/helper.js) in its own window.
          let lastHelperStart = 0
          server.middlewares.use('/api/helper/start', async (req, res) => {
            const reply = (status, body) => {
              res.statusCode = status
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(body))
            }
            if (req.method !== 'POST') return reply(405, { error: 'Use POST.' })
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              return reply(403, { error: 'Only the TMS on this computer can start the helper bot.' })
            }
            if (!requireBotsEnabled(res)) return
            if (process.platform !== 'win32') return reply(501, { error: 'Starting the helper bot only works on Windows.' })
            if (Date.now() - lastHelperStart < 30_000) return reply(200, { ok: true, starting: true })
            lastHelperStart = Date.now()
            const botDir = path.resolve(process.cwd(), 'bot')
            const launcher = path.join(botDir, 'Start Helper Bot.bat')
            try {
              const child = spawn('cmd.exe', ['/c', `start "Landstar Helper Bot" "${launcher}"`], {
                cwd: botDir, detached: true, stdio: 'ignore', windowsVerbatimArguments: true
              })
              child.on('error', error => console.error('Could not start the helper bot:', error))
              child.unref()
              reply(200, { ok: true, started: true })
            } catch (error) {
              console.error('Could not start the helper bot:', error)
              lastHelperStart = 0
              reply(500, { error: 'The helper bot could not be started. Double-click Start Helper Bot.bat in the bot folder.' })
            }
          })

          server.middlewares.use('/api/bot/start', async (req, res) => {
            const reply = (status, body) => {
              res.statusCode = status
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(body))
            }
            if (req.method !== 'POST') return reply(405, { error: 'Use POST.' })
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              return reply(403, { error: 'Only the TMS on this computer can start the bot.' })
            }
            if (!requireBotsEnabled(res)) return
            if (process.platform !== 'win32') return reply(501, { error: 'Starting the bot from the TMS only works on Windows.' })
            try {
              const policy = JSON.parse(readFileSync(path.resolve(process.cwd(), 'bot', 'automation-policy.json'), 'utf8'))
              if (policy.automaticPostingEnabled === false) {
                return reply(409, { error: 'Automatic posting is paused after the bulk takedown request. Starting the posting bot is disabled until posting is explicitly re-enabled.' })
              }
            } catch (error) {
              console.error('Could not verify posting policy:', error)
              return reply(503, { error: 'Cannot verify whether posting is allowed. The bot was not started.' })
            }
            try {
              const running = await fetch('http://127.0.0.1:47615/status', { signal: AbortSignal.timeout(1000) })
              if (running.ok) return reply(200, { ok: true, alreadyRunning: true })
            } catch { /* not running */ }
            if (Date.now() - lastBotStart < 30_000) return reply(200, { ok: true, starting: true })
            lastBotStart = Date.now()
            const botDir = path.resolve(process.cwd(), 'bot')
            const launcher = path.join(botDir, 'Start Landstar Bot.bat')
            try {
              const child = spawn('cmd.exe', ['/c', `start "Landstar Bot" "${launcher}"`], {
                cwd: botDir,
                detached: true,
                stdio: 'ignore',
                windowsVerbatimArguments: true
              })
              child.on('error', error => console.error('Could not start the Landstar bot:', error))
              child.unref()
              reply(200, { ok: true, started: true })
            } catch (error) {
              console.error('Could not start the Landstar bot:', error)
              lastBotStart = 0
              reply(500, { error: 'The bot could not be started. Double-click Start Landstar Bot.bat in the bot folder.' })
            }
          })

          // Customer screenshots read by Claude (⚙ Rules "How to read this customer's screenshots").
          // Only this computer's TMS can call it; the AI key stays in .env on this computer.
          server.middlewares.use('/api/read-screenshot', async (req, res) => {
            const reply = (status, body) => {
              res.statusCode = status
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(body))
            }
            if (req.method !== 'POST') return reply(405, { error: 'Use POST.' })
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              return reply(403, { error: 'Only the TMS on this computer can read screenshots with AI.' })
            }
            let body = ''
            for await (const chunk of req) {
              body += chunk
              if (body.length > 40_000_000) return reply(413, { error: 'The pictures are too large. Send fewer at a time.' })
            }
            try {
              const request = JSON.parse(body || '{}')
              const result = await readScreenshotLoads({ images: request.images || [], instructions: request.instructions || '', customer: request.customer || '' })
              reply(result.status, result.body)
            } catch (error) {
              console.error('AI screenshot reading failed:', error.message)
              reply(502, { error: error.message || 'The AI could not read the picture.' })
            }
          })

          // Paramount tracking emails (reply-all on the rate confirmation thread, and
          // replies to watch for). Only this computer's TMS can call it.
          server.middlewares.use('/api/paramount-email', async (req, res) => {
            const reply = (status, body) => {
              res.statusCode = status
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(body))
            }
            if (req.method !== 'POST') return reply(405, { error: 'Use POST.' })
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              return reply(403, { error: 'Only the TMS on this computer can send these emails.' })
            }
            let body = ''
            for await (const chunk of req) {
              body += chunk
              if (body.length > 65_536) return reply(413, { error: 'The email is too large.' })
            }
            try {
              const request = JSON.parse(body || '{}')
              const { emailKey, emailMeta, ...rest } = request
              // Sends with a record key go through the email record (bot/email-record.js):
              // the same email is never sent twice, whichever process sends it.
              const result = emailKey && SEND_ACTIONS.has(rest.action)
                ? await sendOnce(String(emailKey), emailMeta || {}, () => handleParamountEmail(rest))
                : await handleParamountEmail(rest)
              reply(result.status, result.body)
            } catch (error) {
              console.error('Paramount email request failed:', error.message)
              reply(502, { error: error.message || 'The Gmail request failed.' })
            }
          })

          // Olga's (ANP) bookings for the owner's Bookings Report (api/_lib/teamBookings.js,
          // Daniel 2026-12-07). Signed-in owner only; the website has the same as team-key 'team-bookings'.
          server.middlewares.use('/api/team-bookings', async (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            try {
              const { processTeamBookingsRequest } = await import('./api/_lib/teamBookings.js')
              const { isTmsOwner } = await import('./src/lib/teamAdmin.js')
              const result = await processTeamBookingsRequest({ authorization: req.headers.authorization }, { getClient: getServiceClient, isOwner: isTmsOwner })
              res.statusCode = result.status
              res.end(JSON.stringify(result.body))
            } catch (error) {
              console.error('Team bookings failed:', error.message)
              res.statusCode = 500
              res.end(JSON.stringify({ error: 'Teammates\' bookings could not be read.' }))
            }
          })

          // "Add teammate" (⚙ My Settings): the same handler as the website's /api/invite-user.
          server.middlewares.use('/api/invite-user', async (req, res) => {
            let body = ''
            for await (const chunk of req) {
              body += chunk
              if (body.length > 4096) break
            }
            let parsed = {}
            try { parsed = JSON.parse(body || '{}') } catch { /* invalid JSON -> empty */ }
            try {
              const result = await processInviteRequest({
                method: req.method, authorization: req.headers.authorization, body: parsed, origin: req.headers.origin
              })
              res.statusCode = result.status
              res.setHeader('Content-Type', 'application/json')
              res.setHeader('Cache-Control', 'no-store')
              res.end(JSON.stringify(result.body))
            } catch (error) {
              console.error('Invite failed:', error.message)
              res.statusCode = 500
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'The invite could not be sent.' }))
            }
          })

          // Email record: "Don't send" clicks, and settling sends that never finished.
          server.middlewares.use('/api/email-record', async (req, res) => {
            const reply = (status, body) => {
              res.statusCode = status
              res.setHeader('Content-Type', 'application/json')
              res.setHeader('Cache-Control', 'no-store')
              res.end(JSON.stringify(body))
            }
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              return reply(403, { error: 'Only the TMS on this computer can change the email record.' })
            }
            try {
              if (req.method === 'GET') return reply(200, { unknown: listUnknownEmails() })
              if (req.method !== 'POST') return reply(405, { error: 'Use GET or POST.' })
              let body = ''
              for await (const chunk of req) {
                body += chunk
                if (body.length > 4096) return reply(413, { error: 'Too large.' })
              }
              const { action, key, meta, wentOut } = JSON.parse(body || '{}')
              if (!key) return reply(400, { error: 'An email key is required.' })
              if (action === 'skip') markEmailSkipped(String(key), meta || {})
              else if (action === 'settle') settleUnknownEmail(String(key), Boolean(wentOut))
              else return reply(400, { error: 'Unknown action.' })
              reply(200, { ok: true })
            } catch (error) {
              reply(500, { error: error.message })
            }
          })

          // "Save to TMS" bookmarklet on DAT: receives the DAT page text, pulls out the broker
          // contacts (src/lib/prospects.js) and saves them as prospects in Supabase. The browser
          // sends a preflight for https://one.dat.com -> http://127.0.0.1, so CORS answers too.
          server.middlewares.use('/api/prospects-import', async (req, res) => {
            // Only DAT's page (the bookmarklet) or the TMS itself (security review 2026-11-30: any
            // website could add prospects here and learn which emails are already saved).
            const prospectsOrigin = String(req.headers.origin || '')
            if (prospectsOrigin && !/^(https:\/\/one\.dat\.com|https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/.test(prospectsOrigin)) {
              res.statusCode = 403
              res.end('Only DAT or the TMS can save prospects here.')
              return
            }
            res.setHeader('Access-Control-Allow-Origin', prospectsOrigin || 'https://one.dat.com')
            res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
            res.setHeader('Access-Control-Allow-Headers', 'content-type')
            res.setHeader('Access-Control-Allow-Private-Network', 'true')
            const reply = (status, body) => {
              res.statusCode = status
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(body))
            }
            if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end() }
            if (req.method !== 'POST') return reply(405, { error: 'Use POST.' })
            let body = ''
            for await (const chunk of req) {
              body += chunk
              if (body.length > 2_000_000) return reply(413, { error: 'The page text is too large.' })
            }
            try {
              const supabase = getServiceClient()
              if (!supabase) return reply(503, { error: 'Supabase is not set up in .env.' })
              // Prospects belong to the office's main account: the user whose email matches
              // the connected Gmail (gmail_connection), not whichever account lists first.
              if (!prospectOwnerId) {
                const { data: connection } = await supabase.from('gmail_connection').select('email').eq('id', 1).maybeSingle()
                const { data, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 100 })
                if (error) throw error
                const ownerEmail = String(connection?.email || '').toLowerCase()
                const match = (data?.users || []).find(user => String(user.email || '').toLowerCase() === ownerEmail)
                prospectOwnerId = match?.id || data?.users?.[0]?.id
                if (!prospectOwnerId) return reply(503, { error: 'No TMS user account found.' })
              }
              const found = extractProspects(body)
                .filter(item => !isBlockedProspect(item)
                  && !/@dat\.com$/i.test(item.email) && item.email !== 'trucks1224@gmail.com')
              if (!found.length) {
                return reply(200, { saved: 0, skipped: 0, error: 'No broker emails on this DAT page. Open the posting so the contact email shows, then click the bookmark again.' })
              }
              const { data, error } = await supabase.from('prospects').upsert(
                found.map(item => ({
                  owner_id: prospectOwnerId, company: item.company || '', contact: item.contact || '',
                  email: item.email, phone: item.phone || '', lane: item.lane || ''
                })),
                { onConflict: 'owner_id,email', ignoreDuplicates: true }
              ).select('company, email')
              if (error) throw error
              // Who was already in the list (same email), with where they stand, for the pop-up.
              const added = new Set((data || []).map(row => row.email.toLowerCase()))
              const skippedEmails = [...new Set(found.map(item => item.email.toLowerCase()).filter(email => !added.has(email)))]
              const { data: existing } = skippedEmails.length
                ? await supabase.from('prospects').select('company, email, status, created_at')
                  .eq('owner_id', prospectOwnerId).in('email', skippedEmails)
                : { data: [] }
              reply(200, {
                saved: (data || []).length, skipped: skippedEmails.length,
                message: describeSaveResult(data || [], existing || [])
              })
            } catch (error) {
              console.error('Prospects import failed:', error.message)
              reply(502, { error: error.message || 'The prospects import failed.' })
            }
          })

          server.middlewares.use('/api/road-miles', async (req, res) => {
            let body = ''
            try {
              for await (const chunk of req) {
                body += chunk
                if (body.length > 16_384) {
                  res.statusCode = 413
                  res.end(JSON.stringify({ error: 'The road-miles request is too large.' }))
                  return
                }
              }

              const result = await processRoadMilesRequest({
                method: req.method,
                body: body || null
              }, process.env.GOOGLE_MAPS_API_KEY)
              res.statusCode = result.status
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(result.body))
            } catch (error) {
              console.error('Local road-miles request failed:', error)
              res.statusCode = 400
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'The road-miles request could not be processed.' }))
            }
          })

          server.middlewares.use('/api/dat-rate', async (req, res) => {
            let body = ''
            try {
              for await (const chunk of req) {
                body += chunk
                if (body.length > 16_384) {
                  res.statusCode = 413
                  res.end(JSON.stringify({ error: 'The DAT rate request is too large.' }))
                  return
                }
              }

              const result = await processDatRateRequest({
                method: req.method,
                body: body || null
              }, getDatConfig())
              res.statusCode = result.status
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(result.body))
            } catch (error) {
              console.error('Local DAT rate request failed:', error)
              res.statusCode = 400
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify({ error: 'The DAT rate request could not be processed.' }))
            }
          })

          // DAT load-board posting (api/_lib/datPosting.js). Local TMS only: it posts under
          // your DAT account. GET lists live postings; POST { action: 'post', postings } or
          // { action: 'remove', postingIds }. While this server runs, every posting is
          // reposted every DAT_REPOST_MINUTES and taken down when its pickup has passed.
          const datConfig = getDatPostingConfig()
          const datPostings = createDatPostingService({
            request: createDatRequest(datConfig),
            storePath: path.resolve(process.cwd(), 'bot', 'dat-postings.json')
          })
          const datConfigured = Boolean(datConfig.username && datConfig.password && datConfig.userUsername)
          if (globalThis.__datRefreshTimer) clearInterval(globalThis.__datRefreshTimer)
          if (datConfigured) {
            let reposting = false
            globalThis.__datRefreshTimer = setInterval(async () => {
              if (reposting) return
              reposting = true
              try {
                const summary = await datPostings.repostDue()
                if (summary.reposted || summary.removed || summary.failed.length) {
                  console.log(`DAT postings: ${summary.reposted} reposted, ${summary.removed} taken down${summary.failed.length ? `; failed: ${summary.failed.join('; ')}` : ''}`)
                }
              } catch (error) {
                console.error('DAT repost pass failed:', error.message)
              } finally {
                reposting = false
              }
            }, 30_000)
          }
          // 🚚 AMERI dispatch notice (Daniel 2026-12-09): every 2 minutes, Landstar's dispatch emails for
          // AMERI loads (carrier rate confirmation / BCO load detail) get the on-time fine + POD notice
          // in their thread (api/_lib/ameriDispatch.js). Sent list: bot/ameri-dispatch-sent.json.
          const ameriDispatchFile = path.resolve(process.cwd(), 'bot', 'ameri-dispatch-sent.json')
          const ameriDispatchStore = (() => {
            let saved = { startedAt: Date.now(), keys: [] }
            try { saved = { ...saved, ...JSON.parse(readFileSync(ameriDispatchFile, 'utf8')) } } catch { /* first run */ }
            const keys = new Set(saved.keys || [])
            const write = () => writeFileSync(ameriDispatchFile, JSON.stringify({ startedAt: saved.startedAt, keys: [...keys].slice(-2000) }, null, 2))
            write()
            return { startedAt: saved.startedAt, has: key => keys.has(key), add: key => { keys.add(key); write() } }
          })()
          const readPdfText = async buffer => {
            const pdfjs = await import(pathToFileURL(path.resolve(process.cwd(), 'bot', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs')).href)
            const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true }).promise
            const pages = []
            for (let number = 1; number <= Math.min(doc.numPages, 3); number += 1) {
              const content = await (await doc.getPage(number)).getTextContent()
              pages.push(content.items.map(item => item.str).join(' '))
            }
            return pages.join(' ')
          }
          const loadAmeriLoads = async () => {
            const client = getServiceClient()
            if (!client) return []
            const { data } = await client.from('shared_loads').select('data').ilike('customer_name', 'AMERI%')
            return (data || []).map(row => { try { return JSON.parse(row.data) } catch { return null } }).filter(Boolean)
          }
          const runAmeriDispatch = (dryRun = false) => runAmeriDispatchNotices({ store: ameriDispatchStore, readPdfText, loadAmeriLoads, dryRun })
          if (globalThis.__ameriDispatchTimer) clearInterval(globalThis.__ameriDispatchTimer)
          if (getServiceClient() && process.env.GOOGLE_CLIENT_ID) {
            let checking = false
            globalThis.__ameriDispatchTimer = setInterval(async () => {
              if (checking) return
              checking = true
              try {
                for (const item of await runAmeriDispatch()) {
                  if (item.sent) console.log(`AMERI dispatch notice sent: ${item.freightBill} to ${item.to.join(', ')} (${item.pickup})`)
                  else if (item.error) console.error(`AMERI dispatch notice ${item.freightBill}: ${item.error}`)
                }
                // AMERI carrier loads: daily POD reminder after delivery (first 3 as Gmail drafts), 12/11.
                for (const item of await runAmeriPodReminders({ store: ameriDispatchStore, readPdfText, loadAmeriLoads })) {
                  if (item.forwarded) console.log(`AMERI carrier POD for order ${item.order} (freight bill ${item.freightBill}) ${item.drafted ? 'saved as a Gmail draft' : 'sent'} to the customer: ${item.to.join(', ')} (${item.files.join(', ')})`)
                  else if (item.forwardAlready) console.log(`AMERI carrier POD for order ${item.order}: already sent to the customer by hand`)
                  else if (item.forwardNoThread) console.log(`AMERI carrier POD for order ${item.order} (freight bill ${item.freightBill}): no AMERICO "Rate Confirmation for order" email to reply on; forward it by hand`)
                  else if (item.forwardTooBig) console.log(`AMERI carrier POD for order ${item.order}: the files are over 20 MB; forward them by hand`)
                  else if (item.forwardError) console.error(`AMERI carrier POD ${item.freightBill}: ${item.forwardError}`)
                  else if (item.podReceived) console.log(`AMERI POD in from the carrier: ${item.freightBill}`)
                  else console.log(`AMERI POD reminder ${item.reminder} ${item.drafted ? 'saved as a Gmail draft' : 'sent'}: ${item.freightBill} to ${item.to.join(', ')}`)
                }
                // Carrier load tenders: "please accept" every hour until the carrier answers or accepts (Daniel 12/17).
                // Checked every 10 minutes (every 5th pass), so Gmail is asked little.
                globalThis.__tenderPass = ((globalThis.__tenderPass || 0) + 1) % 5
                if (globalThis.__tenderPass === 1) {
                  // Accepted on Landstar, as the helper bot read it in MercuryGate (bot/tender-status.js).
                  const tenderFiles = path.resolve(process.cwd(), 'bot')
                  let acceptedTenders = {}
                  try { acceptedTenders = JSON.parse(readFileSync(path.join(tenderFiles, 'tender-accepted.json'), 'utf8')) || {} } catch { /* none yet */ }
                  for (const bill of Object.keys(acceptedTenders)) if (!ameriDispatchStore.has(`tenderAccepted|${bill}`)) ameriDispatchStore.add(`tenderAccepted|${bill}`)
                  const waitingTenders = []
                  const tenderResults = await runTenderReminders({ store: ameriDispatchStore, readPdfText, waiting: waitingTenders })
                  try { writeFileSync(path.join(tenderFiles, 'tender-pending.json'), JSON.stringify({ at: Date.now(), bills: waitingTenders }, null, 2)) } catch { /* the helper reads it next time */ }
                  for (const item of tenderResults) {
                    if (item.accepted) console.log(`Load tender ${item.freightBill}: carrier answered (${item.accepted}), no more reminders`)
                    else console.log(`Load tender reminder ${item.reminder} ${item.drafted ? 'saved as a Gmail draft' : 'sent'}: ${item.freightBill} to ${item.to.join(', ')}`)
                  }
                }
              } catch (error) {
                console.error('AMERI dispatch notice check failed:', error.message)
              } finally {
                checking = false
              }
            }, 120_000)
          }
          // 📂 RXO big list split on arrival (Daniel 2026-12-09): every 20 seconds, a new "big list"
          // spreadsheet in the chat inbox gets SNB's share written straight into R X O 2429200 - SNB
          // (api/_lib/bigListPresplit.js). Daniel's TMS still imports the whole list as before.
          const presplitFile = path.resolve(process.cwd(), 'bot', 'big-list-presplit.json')
          const presplitDone = (() => { try { return new Set(JSON.parse(readFileSync(presplitFile, 'utf8')).done || []) } catch { return new Set() } })()
          const ownerValue = async (client, key, fallback) => {
            const { data } = await client.from('app_data').select('value').eq('user_id', TMS_OWNER_ID).eq('key', key).maybeSingle()
            try { return data?.value ? JSON.parse(data.value) : fallback } catch { return fallback }
          }
          // Google Routes charges per lookup: lanes already looked up are kept (like the TMS's own
          // cache), in bot/road-miles-cache.json.
          const milesCacheFile = path.resolve(process.cwd(), 'bot', 'road-miles-cache.json')
          const milesCache = (() => { try { return JSON.parse(readFileSync(milesCacheFile, 'utf8')) || {} } catch { return {} } })()
          const zip5 = value => String(value || '').trim().slice(0, 5)
          const laneOf = load => (/^\d{5}$/.test(zip5(load.origZip)) && /^\d{5}$/.test(zip5(load.destZip)) ? `${zip5(load.origZip)}>${zip5(load.destZip)}`
            : `${String(load.origCity || '').toUpperCase().replace(/[^A-Z]/g, '')},${load.origSt}>${String(load.destCity || '').toUpperCase().replace(/[^A-Z]/g, '')},${load.destSt}`)
          const runPresplit = async () => {
            const client = getServiceClient()
            if (!client) return
            const items = chatInbox.listInbox().filter(item => item.type === 'spreadsheet' && !presplitDone.has(item.name))
            if (!items.length) return
            const profile = await ownerValue(client, 'landstar_profile', {})
            const brokers = await ownerValue(client, 'landstar_brokers', [])
            for (const item of items) {
              presplitDone.add(item.name)
              writeFileSync(presplitFile, JSON.stringify({ done: [...presplitDone].slice(-500) }))
              const account = findListedAccount(getChatSheetAccount(profile.chatSheetAccounts, item.label), brokers)
              if (accountKey(account) !== 'RXO2429200ATZV') continue
              const { data: shared } = await client.from('shared_customers').select('name').eq('name', SNB_ACCOUNT).maybeSingle()
              if (!shared) { console.log('Big list split: R X O 2429200 - SNB is not shared, nothing sent ahead'); continue }
              const laneRates = await ownerValue(client, 'landstar_laneRates', {})
              // Orders already on Daniel's own RXO lists stay his (12/14: "I keep the panels loads").
              const keepIds = danielsRxoOrderIds(await ownerValue(client, 'landstar_customerOrdersMap', {}), [SNB_ACCOUNT, AHP_ACCOUNT])
              const { data: ahpShared } = await client.from('shared_customers').select('name').eq('name', AHP_ACCOUNT).maybeSingle()
              const readList = account => async () => {
                const { data } = await client.from('shared_loads').select('load_id, data').eq('customer_name', account)
                const { data: order } = await client.from('shared_customers').select('load_order').eq('name', account).maybeSingle()
                const byId = new Map((data || []).map(row => { try { return [row.load_id, JSON.parse(row.data)] } catch { return [row.load_id, null] } }).filter(([, load]) => load))
                let ids = []
                try { ids = JSON.parse(order?.load_order || '[]') } catch { ids = [] }
                return [...ids.filter(id => byId.has(id)).map(id => byId.get(id)), ...[...byId.keys()].filter(id => !ids.includes(id)).map(id => byId.get(id))]
              }
              const writeList = account => async (next, before) => {
                const { upsert, remove, order } = snbChanges(next, before)
                const at = new Date().toISOString()
                if (upsert.length) {
                  const { error } = await client.from('shared_loads').upsert(upsert.map(load => ({ customer_name: account, load_id: String(load.id), data: JSON.stringify(load), updated_at: at, updated_by: TMS_OWNER_ID })), { onConflict: 'customer_name,load_id' })
                  if (error) throw error
                }
                if (remove.length) await client.from('shared_loads').delete().eq('customer_name', account).in('load_id', remove)
                await client.from('shared_customers').update({ load_order: JSON.stringify(order) }).eq('name', account)
              }
              const readSnb = readList(SNB_ACCOUNT)
              const writeSnb = writeList(SNB_ACCOUNT)
              const result = await presplitBigList({
                buffer: readFileSync(chatInbox.inboxFilePath(item.name)), XLSX, profile, laneRates,
                getMiles: async load => {
                  const lane = laneOf(load)
                  if (Number(milesCache[lane]) > 0) return milesCache[lane]
                  const response = await processRoadMilesRequest({ method: 'POST', body: { origin: { city: load.origCity, state: load.origSt, zip: load.origZip }, destination: { city: load.destCity, state: load.destSt, zip: load.destZip } } }, process.env.GOOGLE_MAPS_API_KEY)
                  if (response.status !== 200) throw new Error(response.body?.error || 'Google Routes failed')
                  milesCache[lane] = response.body.miles
                  return response.body.miles
                },
                getDatRate: async load => (await processDatRateRequest({ method: 'POST', body: JSON.stringify({ origin: { city: load.origCity, state: load.origSt, zip: load.origZip }, destination: { city: load.destCity, state: load.destSt, zip: load.destZip }, equipment: load.eCode }) }, getDatConfig())).body,
                readSnb, writeSnb, keepIds,
                // AHP's share goes to his list once that list is shared (Daniel 2026-12-11).
                ...(ahpShared ? { readAhp: readList(AHP_ACCOUNT), writeAhp: writeList(AHP_ACCOUNT) } : {})
              })
              try { writeFileSync(milesCacheFile, JSON.stringify(milesCache)) } catch { /* next time */ }
              console.log(`Big list split on arrival (${item.label || item.fileName}): ${result.snb} of ${result.rows} for SNB, ${result.added} new${result.milesError ? `; miles: ${result.milesError}` : ''}${result.datError ? `; DAT: ${result.datError}` : ''}`)
            }
          }
          if (globalThis.__presplitTimer) clearInterval(globalThis.__presplitTimer)
          if (getServiceClient()) {
            let splitting = false
            globalThis.__presplitTimer = setInterval(async () => {
              if (splitting) return
              splitting = true
              try { await runPresplit() } catch (error) { console.error('Big list split on arrival failed:', error.message) } finally { splitting = false }
            }, 20_000)
          }
          // Local check without sending: GET /api/ameri-dispatch?dry=1
          server.middlewares.use('/api/ameri-dispatch', async (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) { res.statusCode = 403; return res.end('{}') }
            try {
              res.end(JSON.stringify({ startedAt: ameriDispatchStore.startedAt, results: await runAmeriDispatch(true) }))
            } catch (error) {
              res.statusCode = 500
              res.end(JSON.stringify({ error: error.message }))
            }
          })
          // 📡 Get from DAT (Daniel 2026-12-09): POST { company } -> every load that company has on DAT,
          // as TMS loads (api/_lib/datSearch.js). Local TMS only; uses the shared DAT sign-in.
          // One company at a time: DAT refuses many searches at once ("too many requests", 12/10).
          let datSearchQueue = Promise.resolve()
          server.middlewares.use('/api/dat-search', async (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            const send = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)) }
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return send(403, { error: 'Only the local TMS can search DAT.' })
            if (req.method !== 'POST') return send(405, { error: 'Use POST.' })
            let raw = ''
            for await (const chunk of req) { raw += chunk; if (raw.length > 4000) return send(413, { error: 'Too long.' }) }
            let body = {}
            try { body = JSON.parse(raw || '{}') } catch { return send(400, { error: 'Send JSON.' }) }
            // groups: what the customer's sections take (van, reefer, flatbed, hazmat); only hazmat = only
            // DAT's hazmat class is asked for (RXO).
            const job = datSearchQueue.then(async () => {
              const config = getDatConfig()
              const token = await getDatUserToken(config)
              try {
                return await searchCompanyLoads({ company: body.company, groups: Array.isArray(body.groups) ? body.groups : null, token, headers: datPartnerHeaders() })
              } catch (error) {
                if (error.status === 401) await forgetDatUserToken(token)
                throw error
              }
            })
            datSearchQueue = job.catch(() => {})
            try {
              const found = await job
              // One load per lane and pickup day (a company posts the same load many times).
              send(200, { total: found.total, complete: found.complete, postings: found.matches.length, queries: found.queries,
                loads: groupDatMatches(found.matches).map(group => datGroupToLoad(group, { company: body.company })) })
            } catch (error) {
              send(502, { error: error.message })
            }
          })
          server.middlewares.use('/api/dat-post', async (req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            const send = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)) }
            const origin = req.headers.origin
            if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
              return send(403, { error: 'Only the local TMS can post to DAT.' })
            }
            if (!datConfigured) {
              return send(503, { error: 'DAT is not configured. Add DAT_USERNAME, DAT_PASSWORD and DAT_USER_USERNAME to .env.' })
            }
            if (req.method === 'GET') return send(200, { postings: datPostings.list(), repostMinutes: DAT_REPOST_MINUTES })
            if (req.method !== 'POST') return send(405, { error: 'Use GET or POST.' })
            let raw = ''
            for await (const chunk of req) {
              raw += chunk
              if (raw.length > 512_000) return send(413, { error: 'Too many loads in one DAT request.' })
            }
            let body
            try { body = JSON.parse(raw || '{}') } catch { return send(400, { error: 'The DAT request must be JSON.' }) }
            try {
              if (body.action === 'post' && Array.isArray(body.postings)) {
                const results = []
                for (const posting of body.postings.slice(0, 200)) results.push(await datPostings.post(posting))
                return send(200, { results })
              }
              if (body.action === 'remove' && Array.isArray(body.postingIds)) {
                const results = []
                for (const postingId of body.postingIds.slice(0, 200)) results.push(await datPostings.remove(postingId))
                return send(200, { results })
              }
              return send(400, { error: 'Unknown DAT action.' })
            } catch (error) {
              console.error('DAT posting request failed:', error)
              return send(502, { error: error.message || 'Could not reach DAT.' })
            }
          })
  }

  return {
    // The built TMS (Start TMS / the watchdog: vite build, then vite preview) on the same address.
    preview: {
      host: env.TMS_SERVE_LAN === '1' ? '0.0.0.0' : '127.0.0.1',
      port: 5173,
      strictPort: true
    },
    server: {
      // Bot computer (Daniel 2026-12-04, new-pc/Allow Main Computer.bat): TMS_SERVE_LAN=1 in .env lets
      // the main computer reach this TMS through its Windows port forward (it still opens
      // http://127.0.0.1:5173 there). The firewall rule only lets the home network in.
      host: env.TMS_SERVE_LAN === '1' ? '0.0.0.0' : '127.0.0.1',
      watch: {
        // The bots write status files, logs, inbox files and exports every few seconds; watching
        // them kept the TMS server busy (Daniel 2026-11-27: pages took 30 s, "signal timed out").
        // Only the bot files the TMS imports (automation-policy.json) are still watched.
        ignored: (file) => {
          const name = String(file).replace(/\\/g, '/');
          if (name.includes('browser-profile') || name.includes('/teammate-setup/out/')) return true;
          if (!name.includes('/bot/')) return false;
          return !name.endsWith('/bot/automation-policy.json') && /\/bot\/(logs|chat-inbox|refresh-exports|node_modules)\/|\.(json|log|tmp|png|xlsx|lock)$/.test(name);
        }
      }
    },
    plugins: [
      react(),
      {
        name: 'road-miles-api',
        // The same local API for the dev server (npx vite) and the built TMS (vite preview, what
        // Start TMS runs: one prepared file instead of hundreds, so it uses less memory).
        configureServer: localApi,
        configurePreviewServer: localApi
      }
    ]
  }
})