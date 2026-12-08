// The posting codes of Daniel's team (Daniel 2026-12-06: "Yes, fix it" - Olga's bot raised her
// posting of Para #2293656 from $872 to $922 to beat Daniel's own ANQ posting at $897, so the
// team's bots were outbidding each other). A teammate's posting is never competition: no bot
// raises a rate to beat it. Each bot's own codes still come from agent-config.json.
//
// Daniel: ANQ, QNX. Ivan: SNB. Olga: ANP. Jorge: ATZ. Also on the team: ATK, AAQ.
// AHP: new agent on that code (Daniel 2026-12-08).
const TEAM_POSTING_CODES = ['ANQ', 'QNX', 'SNB', 'ANP', 'ATZ', 'ATK', 'AAQ', 'AHP'];

const isTeamCode = agency => TEAM_POSTING_CODES.includes(String(agency || '').trim().toUpperCase());

module.exports = { TEAM_POSTING_CODES, isTeamCode };
