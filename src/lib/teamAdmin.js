// The TMS owner (Daniel): the only person who may add teammates (2026-11-23: "That add
// teammates button should only be for me"). The original workspace owner from
// supabase/per-user-workspaces.sql. Used by the TMS (to show the button) and by
// api/invite-user.js (which refuses everyone else).
export const TMS_OWNER_ID = '1ad2f272-4490-4fe8-9c7d-bd692e107f8a';

export const isTmsOwner = userId => Boolean(userId) && userId === TMS_OWNER_ID;

// Teammates' own lists: an account with a teammate's posting code in its name ("R X O 2429200 - SNB",
// "CH 593772 - SNB", "R X O 2429200 - AHP"). SNB = Ivan; AHP and HJK start 2026-12-14. Daniel's own
// Booked Loads, tracking problems and driver check-in texts leave these out: each teammate's TMS and
// bot look after their own loads.
export const TEAMMATE_LIST_CODES = ['SNB', 'AHP', 'HJK'];
const TEAMMATE_LIST = new RegExp(`\\b(${TEAMMATE_LIST_CODES.join('|')})\\b`, 'i');
export const isTeammateList = name => TEAMMATE_LIST.test(String(name || ''));
