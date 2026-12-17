import React, { useState, useEffect, useRef, useMemo, useDeferredValue } from 'react';
// The spreadsheet reader (xlsx, about 30% of the TMS's startup file) loads with the first Excel
// import or export, not when the TMS opens (Daniel 2026-12-05: faster opening). Every use is in an
// import/export step that calls loadXlsx() first.
let XLSX = null;
async function loadXlsx() {
  if (!XLSX) {
    const module = await import('xlsx');
    XLSX = module.read ? module : module.default;
  }
  return XLSX;
}
// Fetched quietly 15 seconds after the TMS opens, so the first import doesn't wait for it.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  setTimeout(() => { void loadXlsx().catch(() => {}); }, 15000);
}
import { supabase } from './lib/supabase';
import { isTmsOwner, TMS_OWNER_ID } from './lib/teamAdmin.js';
import { detectScreenshotGrid, readScreenshotGrid, rowStripInstructions } from './lib/screenshotTable.js';
import { findNtgCardRegions } from './lib/ntgCards.js';
import { parseTextLoadList } from './lib/textLoads.js';
import { createEmailWorker, describeEmailWorker } from './lib/emailWorker.js';
import { createSendSpacer, withGmailQuotaRetry } from './lib/gmailRetry.js';
import { buildHotLanes, describeHotLane, getHotLane, hotLaneRate, hotLanesKey } from './lib/hotLanes.js';
import { applyCoolmFlatCut } from './lib/coolmRateCut.js';
import { applyVanRateCut } from './lib/vanRateCut.js';
import { VAN_RESET_ID, VAN_RESET_LISTS, planVanReset, nextVanResetStep } from './app/vanReset.js';
import { loadTextLines, morningTextReport } from './lib/textDelivery.js';
import { applyBackgroundBrightness, readBackgroundBrightness } from './lib/backgroundBrightness.js';
import { isUploadedLogo, nflTeams, normalizeTeamLogo, teamLogoName, teamLogoSrc } from './lib/teamLogos.js';
import { getTeamRateRaise, newerHotLanes, teamHotLanesKey } from './lib/teamData.js';
import {
  splitScheduleRange, rxoCustomerName, rxoPayerCustomerName, ntgCustomerName, normalizeCustomerName, formatPhone, trackingStages, parseScheduleStart, hasPickupDayStarted, getBookedLoads, formatCheckTime, paramountTrackingCustomers, PARAMOUNT_AUTO_SEND_AFTER, paramountAlwaysAskKinds, MIN_LOADING_MINUTES, getLoadedTimeWarning, NEAR_STOP_HOLD_MILES, checkInOutStops, milesBetween, getNearStopWarning, getTrackingEmailWarning, LOCATION_EMAIL_HOUR, PICKUP_ETA_EMAIL_HOUR, paramountEmailKinds, paramountSignatureName, isParamountTrackingCustomer, isTrackedBookedLoad, trackingWatchEntry, getParamountWatchList, formatParamountTime, titleCase, paramountSignature, buildParamountEmail, getDueParamountEmails, cleanTrackingInfo, hasLeftShipper, isTrackingForLoad, isDeliveryConfirmed, confirmDelivered, snoozeDeliveryQuestion, trackingEmailOrder, isTrackingDraftStale, isDailyCustomerUpdateDue, markParamountEmail, applyParamountTrackingInfo, DRIVER_EMAIL_HOUR, TRACKING_WATCH_DAYS, driverEmailLabels, PAPERWORK_DUE_HOURS, PAPERWORK_REMINDER_DAYS, getDeliveredAt, getPaperworkTarget, getPaperworkSince, getTrackingWatchList, atHourOf, sameLocalDay, getDueDriverEmails, getTrackingAppName, trackingAppNotice, buildDriverEmail, buildPaperworkEmail, markDriverEmail, TRACKING_REMINDER_FIRST_MINUTES, TRACKING_REMINDER_EVERY_MINUTES, TRACKING_REMINDER_START_HOUR, TRACKING_REMINDER_END_HOUR, TRACKING_REMINDER_MAX, findTruckerToolsStart, markTrackingStarted, isTrackingReminderDue, getTruckerToolsStatus, getPendingDriverStatusReply, findDriverEta, cleanPickupEta, buildParamountEtaEmail, rxoTrackingCustomers, RXO_ETA_BLANK, isRxoTrackingCustomer, isRxoAccount, getTrackingEmailBroker, isCoolmAccount, isNtgAccount, isLaneTrackingAccount, laneTrackingName, trackingThreadParams, mustAskBeforeSending, getRxoWatchList, getEmailPostingCode, getRxoEmailPostingCodes, findRxoLoadForRequest, buildRxoUpdateEmail, getCustomerRequestOrders, greetingNameFrom,
  trackingEmailId, driverEmailId, dailyCustomerEmailId, manualUpdateKinds, buildManualUpdateEmail,
  sendsCustomerEmail, countsAsDeliveredWithoutCustomerEmail,
  matchCarrierBills, getsDriverEtaEmail, driverEtaPatch, isRxoOwnSection, getDueRxoReference, getDueRxoDelivery, rxoDeliveryWaiting, PARA_MERCURYGATE_FROM, ALL_MERCURYGATE_REFERENCE_FROM
} from './lib/trackingEmails.js';
import Prospects from './Prospects.jsx';
import ChOffers from './ChOffers.jsx';
import { ProblemBanner, TodayPanel } from './TodayPanel.jsx';
import { findBigListChanges, describeListChange, restoredPostedLoads, isDatOnlyChange } from './lib/undo.js';
import { getLoadProblems, describeImportProblems } from './lib/loadChecks.js';
import LoadTable from './LoadTable.jsx';
import { getCustomerRules, hasCustomerRules, filterByImportEquipment, ruleEquipment2, ruleLaneRate, startingRate, higherRate } from './app/customerRules.js';
import CustomerRulesPanel from './app/CustomerRulesPanel.jsx';
import { groupCustomers, moveCustomers, splitCustomerName, shortAccountName, accountTagKind } from './app/customerGroups.js';
import { massPlan, describeMassPlan, customerAccounts, customerShortName, isOnLandstar } from './app/massPost.js';
import { RAISE_APPROVALS_KEY, approvalFromReport, addApprovals, denyApproval, approvedExportLoad } from './app/raiseApprovals.js';
import RaiseApprovalsPanel from './app/RaiseApprovalsPanel.jsx';
import ParaRateConPanel from './app/ParaRateConPanel.jsx';
import { recallDatRate, rememberDatRate } from './app/datRateMemory.js';
import { countExport, overExportLimit, boardMismatches, describeMismatches, morningReport, MAX_EXPORTS_PER_DAY } from './lib/exportGuard.js';
import { createWriterLog, findRemovedLoads, buildRemovalRecord } from './lib/removalLog.js';
import { RATE_CON_INSTRUCTIONS, RATE_CON_FILE_TYPES, isRateConFile, rateConToLoad } from './app/rateConImport.js';
import { planAmeriTenders, ameriAccountFor, readHandled, HANDLED_KEY } from './app/ameriTenders.js';
import { TRAFFIC_ACCOUNT, TRAFFIC_INSTRUCTIONS, TRAFFIC_HANDLED_KEY, planTrafficLoads, readTrafficHandled, trafficToLoad } from './app/trafficTech.js';
import { ACCESSORIAL_NAMES, readAccessorials, addAccessorial, setAccessorialAmount, removeAccessorial, accessorialsTotal, getDueAccessorials } from './app/accessorials.js';
import { accountKey, findListedAccount } from './lib/accountAliases.js';
import { UPS_WEIGHT, isUpsAccount, upsSchedule, upsDeliveryAfterPickup } from './app/upsRules.js';
import { applyDatScheduleDefaults } from './app/datSchedule.js';
import { rateLockKeysOf } from './app/rateLocks.js';
import SpeedLogger from './app/SpeedLogger.jsx';
import LaneRateTidy from './app/LaneRateTidy.jsx';
import { slimOrders, slimLoad } from './app/slimLoads.js';
import { encodeOrders, encodeCounts, rememberParts, partsOf, sameEntries, decodeOrders, forgetOrderTexts } from './lib/ordersJson.js';
import { normalizeSavedLoad, isNormalizedSavedLoad } from './lib/savedLoads.js';
import { speedTimer, speedUntilDrawn, speedInfo } from './app/speedLog.js';
import { planDatSync, applyDatSync, isDatLoadWorked, datGroupsFor, datGroupsOfCompany, datGroupAllowed, isUnreadDatLoad, isDatLoadWithoutReference, keepRxoDatLoads, rxoLoadsWithoutNumber, isRxoAccount as isRxoDatAccount, applyDatRateRule, isNolanAccount, splitRxoDatLoads, missingDatAccounts, laneDayFinder, sisterAccounts } from './app/datSync.js';
import { ownerSharedRules, applySharedRules } from './app/sharedRules.js';
import { renameCustomerData } from './app/renameCustomer.js';
import { presplitBigList } from './app/bigListPresplit.js';
import { isBigListLabel, backupDueAt, isOtherAgentsRxoList, BACKUP_WAIT_MS, SNB_ACCOUNT as BIG_LIST_SNB } from './app/bigListBackup.js';
import { AHP_ACCOUNT as BIG_LIST_AHP } from './app/bigListPresplit.js';
import { expandDatCity } from './app/datCities.js';
import { makeCityStateLookup } from './app/cityZipLookup.js';
import { fillBookingZips, needsBookingRetry, MISSING_POSTING_NOTE } from './app/bookingZips.js';
import { payToRetry, payRetryKey, PAY_SETTLE_MS } from './app/payRetry.js';
import { readExcelLoadRows, getImportedHazmatTanker, isCircleCustomer, estimateRoadMilesFromZips } from './app/excelLoads.js';
import { restoreZipZero } from './lib/usZip.js';
import { normalizeCircleWorkbook } from './app/circleList.js';
import { lookupTruck, rememberTruck, lookupCarrier, rememberCarrier, fillFromTruck, truckKey } from './lib/capacityBook.js';
import { splitBigList, addToSnbList, AHP_MAX_MILES, SNB_MAX_MILES, isPriorityBigListLane, danielsRxoOrderIds } from './lib/bigListSplit.js';
import { SNB_ACCOUNT_KEY, SNB_LISTS, snbListOf, replaceSnbList, clearUntaggedSnbLoads } from './lib/snbLists.js';
import { PANELS_ACCOUNT_KEY, panelListOf, otherListLoads, tagPanelLists } from './lib/panelLists.js';
import { getTeamAutoExportAccounts, getLoadsToAutoExport, TEAM_EXPORT_SETTLE_MS, isTeammateAutoExported, holdTeamExport, OWNER_POSTS_FOR, getOwnerPostLoads, ownerAutoExportAccounts, ownerAutoExportLoads, ameriLoadsWithoutRate, inNightHold } from './lib/teamAutoExport.js';
import { isPastPickupLoad, removePastPickupLoads, shouldDeleteLoad } from './lib/pastPickupCleanup.js';
import { aiRowToLoad, imageForAi } from './lib/aiScreenshot.js';
import { chOfferToTmsLoad, getTodaysExportedLanes, CH_TMS_ACCOUNT } from './lib/chOffers.js';
import { parseChatLoadMessage, chatLoadAccount, chatLoadToTmsLoad } from './lib/chatLoads.js';
import automationPolicy from '../bot/automation-policy.json';
import {
  getEquipmentDescription,
  isTeamEquipment,
  isTeamLoad,
  normalizeEquipmentCode,
  getLandstarEquipment2,
  getLandstarEquipmentCode,
  isFlatbedEquipment
} from './app/equipment.js';
import {
  canadianPostalDatabase,
  findCanadianPlace,
  lookupCanadianPostalCode,
  normalizeCanadianPostalCode
} from './app/canada.js';
import {
  ameriCustomerKey,
  isAmeriCustomer,
  ameriColonyRates,
  ameriYorkRates,
  fixedLaneRates,
  ameriMenardsStops,
  ameriPickupHours,
  AMERI_MENARDS_WEIGHT,
  AMERI_WEIGHT,
  ameriPlaceKey,
  isAmeriMenardsLoad,
  applyAmeriLoadDefaults,
  withAmeriSaturdayPickup,
  normalizeFixedLaneCity,
  getFixedLaneRate,
  createLaneRateKey,
  getSavedLaneRate
} from './app/laneRates.js';
import {
  isNolanCustomer,
  isRxoCustomer,
  redHoldScreenshotCustomers,
  holdsRedScreenshotLoads,
  isCh593772Customer
} from './app/customers.js';
import {
  screenshotColumns,
  stateCodes,
  clusterPositions,
  detectColumnsFromData,
  detectScreenshotColumns,
  detectColumnsFromHeader,
  parseWeightPounds,
  parseScreenshotLines,
  findNtgCards,
  parseNtgScreenshotLines,
  editDistance,
  parseDatScreenshotLines,
  findChHeaders,
  getChColumnBounds,
  parseChWeight,
  parseChScreenshotLines,
  normalizeMilesValue
} from './app/screenshotParsers.js';
import {
  isCityGridScreenshot,
  ocrStateLookalikes,
  readCityGridDates,
  parseCityGridScreenshotText,
  isRedCityGridRow,
  applyEmailTableNotes
} from './app/cityGrid.js';
import {
  zipDatabase,
  autoFillLoadZipCodes,
  parseGmailLoadEmail
} from './app/gmailLoads.js';
import {
  exportedLoadRetentionMs,
  exportedRetentionMsFor,
  isLoadBeingWorked,
  findDroppedPostings,
  isSkippableEquipment,
  getEquipmentListCategory,
  getRxoEquipmentListCategory,
  getLandstarCommodity,
  isHazmatLoad,
  isBlockedHazmatOrigin,
  isTankerLoad,
  rxoSkippedVanOriginStates,
  vanEquipmentCodes,
  isRxoSkippedVanLoad,
  isMexicoPlace,
  isMexicoLoad,
  importStatusPreservationCustomers,
  preservesImportedLoadStatus,
  normalizeLoadId,
  createLaneDayKey,
  getImportedLoadKey,
  replaceImportedCustomerLoads,
  keepNewerDriverInfo,
  isNewDayForExistingLoad,
  toAlphabeticalSuffix,
  getBaseLoadId,
  hasPastPickupDate,
  assignImportedLoadIdentity,
  isDatRateSource
} from './app/importRules.js';
import {
  datRegionCityAliases,
  correctDatCities,
  correctCitiesFromZip
} from './app/cityFixes.js';
import {
  parseLineHaul,
  addBookingEntry,
  getBookingPotential,
  getBookingCustomerGroup,
  removeBookingEntry,
  getBookingWeekStart,
  summarizeBookings,
  fuelSurchargeRegions,
  getFuelSurchargeRegion,
  getFuelSurchargeRate
} from './app/bookings.js';
import {
  loadMatchesSearch,
  isExactNumberMatch,
  getLoadSearchEntries
} from './app/search.js';
import {
  bookingLogKey,
  BookingsReportPage
} from './app/BookingsReportPage.jsx';
import {
  SYSTEM_CHECK_URL,
  systemCheckShownKey,
  systemCheckColors,
  systemCheckRank,
  emailCheckRow,
  mergeSystemCheck,
  SystemCheck
} from './app/SystemCheck.jsx';
import {
  loadListHistoryReasons,
  describeLoadListSummary,
  LoadListHistory
} from './app/LoadListHistory.jsx';
import {
  TeamInvite
} from './app/TeamInvite.jsx';
import {
  toolsPinnedKey,
  isPhoneScreen,
  readToolsPinned,
  ToolsDrawer
} from './app/ToolsDrawer.jsx';
import {
  formatRxoExcelDateTime,
  toExcelDateTime,
  oneMinuteAfter,
  parseSchedulePickerParts,
  formatSchedulePickerParts
} from './app/dates.js';
import {
  truckLights,
  truckStacks,
  smokePuffs,
  truckFlashMs,
  TruckLights,
  canStartBotHere,
  LocalBotsSwitch,
  describeRateWorker,
  RateWorkerLight,
  HelperBotLight,
  EmailWorkerStatus
} from './app/BotLights.jsx';
import TeamChatSettings from './app/TeamChatSettings.jsx';
import TeamStatusPanel from './app/TeamStatusPanel.jsx';
import PhoneBotSwitch from './app/PhoneBotSwitch.jsx';
import PhoneNav from './app/PhoneNav.jsx';
import OfferBox from './app/OfferBox.jsx';
import DraftInput from './app/DraftInput.jsx';
import { sortLoadEntries } from './app/listSort.js';
import ChatOffersPanel from './app/ChatOffersPanel.jsx';
import PickupCalendar from './app/PickupCalendar.jsx';
import CustomerJump from './app/CustomerJump.jsx';
import { dayLabel as pickupDayLabel } from './lib/pickupCalendar.js';
import { mixedListKinds, splitSheetFile, rxoListFileName } from './lib/mixedLists.js';
import { unreadReplyCount, replyKeys, repliesForOffer, manualOfferText, ownOffers, offerTarget, coveredRemovals, chatCounter } from './lib/chatReplies.js';
import DatRateCard from './app/DatRateCard.jsx';
import { landstarExportChunks } from './app/exportChunks.js';
import LoadQuickActions from './app/LoadQuickActions.jsx';
import LaneHistoryNote from './app/LaneHistoryNote.jsx';
import AssistantPanel from './app/AssistantPanel.jsx';
import { trackingProblems, offerTrackingLinkAgain, isTeammateAccount, draftsWithoutCard, oldDeliveredLoads, OLD_DELIVERED_DAYS } from './app/trackingBoard.js';
import { otherLoadsForTruck, landstarAssignmentWarning } from './app/truckGuard.js';
import { dayChoices, deliveryChoices, withDay, withHours, readSchedule, HOUR_CHOICES, hoursLabel, dayText as scheduleDayText } from './app/scheduleQuick.js';
import StatePicker from './app/StatePicker.jsx';
// (12/11) The Recent loads row was removed at Daniel's request; this line also makes the bot PC's TMS server read this file again.
import { IMPORT_RECORDS_KEY, addImportRecord, readImportRecords } from './app/importRecords.js';
import SettlementPage, { AgentUnpaidPage } from './app/SettlementPage.jsx';
import { checkSettlement, applySettlement, settlementPay, unpaidReport, applyPaidIndex, rulesFor } from './lib/settlement.js';
import { applyAssistantAction, planLoadCopies, nextCopyId, planNewLoads, accountForNewLoad } from './lib/assistantActions.js';
import ToolbarMenu from './app/ToolbarMenu.jsx';
import CallsPanel, { dismissCallsFromPhone, countNewCalls, readDismissed as readDismissedCalls, DISMISSED_KEY as CALLS_DISMISSED_KEY } from './app/CallsPanel.jsx';
import { issueNote, findOfferedLoad } from './lib/callLeads.js';
import { offerChatKind, offerRate, buildOfferMessage, driverFromCall, offerDetails, offerSendState, postedRate, offerEmailTarget, buildOfferEmail } from './lib/offers.js';
import { applyCounters } from './lib/rxoCounters.js';
import { pruneExportedRegistry } from './lib/exportHistory.js';
import { mergeStaleOrders, mergeStaleBrokers } from './lib/staleMerge.js';
import { clearPostedMarks, countOpenLoads, officeAwayAccounts, officePostedLoads, markAwayRepost, backInOfficeIds, clearAwayRepost } from './lib/rxoPosting.js';
import { applyBoardSnapshot, dropForeignPosting, snapshotCodes, isForeignPosting } from './lib/boardPostings.js';
import { cleanRateText, hasRateWords, rateNumber } from './lib/rateText.js';
import { repostCandidates, applyRepostResults } from './lib/repostDropped.js';
import { fillFromClarity } from './lib/clarityFill.js';
import { ensureTeamBotKey } from './lib/teamBotKey.js';
import { TEAM_STATUS_EVERY_MS, lastExportTime, buildTeamStatusRow } from './lib/teamStatus.js';
import {
  InquiriesPanel,
  LoadEmailBox,
  paramountApprovedKey,
  driverApprovedKey,
  paperworkApprovedKey,
  rxoApprovedKey,
  coolmApprovedKey,
  ntgApprovedKey,
  carrierOfferApprovedKey,
  CarrierOffersPanel,
  readApprovedCount
} from './app/LoadEmailBox.jsx';
import { findAmeriLoadForInquiry, isAmeriLoadNumber, buildCarrierOfferEmail, describeCarrierAnswer, buildAmeriAvailabilityEmail, ameriContactKey, AMERI_CONTACTS, describeCarrierCheck, carrierEmailsForTeammate, buildAgentSignature, repeatedInquiryThreads, CARRIER_OFFER_SIGNATURE } from './lib/carrierOffers.js';
import {
  readCanvasStrip,
  voteNtgLoadNumber,
  fillMissingNtgCardDetails,
  readNtgScreenshotCards,
  readChScreenshot
} from './app/screenshotReading.jsx';
import {
  buildDriverDirectory,
  checkCallDueMs,
  getLastCheckCall,
  getTrackingAlert,
  buildDriverText,
  inquiryCompanyName,
  buildInquiryDetails
} from './app/driverInfo.js';
import {
  playExportSound,
  WELCOME_LINES,
  speakWelcomeGreeting
} from './app/sounds.jsx';
import {
  excelSerialToBoardTime,
  postingZip,
  buildLandstarPosting,
  BOT_UNPOST_URL,
  unpostQueueKey,
  readUnpostQueue,
  writeUnpostQueue,
  BOT_ASSIGN_URL,
  assignQueueKey,
  buildAssignRequest,
  mayPostFirst,
  sendAssignToBotNow,
  getCarrierMc,
  readAssignQueue,
  sendAssignQueueToBot,
  sendUnpostQueueToBot,
  setUnpostCloudSender,
  setAssignCloudSender
} from './app/botQueues.jsx';
import {
  getLoadCardRoute,
  getLoadCopyText,
  getLoadCardDates,
  hasLoadRate,
  getLoadCardFacts,
  getLoadUrgency,
  getRatePerMile,
  getDisplayEquipmentCode,
  getRxoAtzDatVanDiscount,
  getPickupSortValue,
  CARRIER_PAY_LOW,
  CARRIER_PAY_HIGH,
  getTruckPay,
  formatDollars,
  buildLoadTableRow,
  displayLoadId,
  hasOpenLandstarError
} from './app/loadCards.js';
import {
  defaultFuelSurchargeRates,
  normalizeFuelSurchargeRates,
  parseFuelSurchargeEmail
} from './app/fuelSurcharge.js';
import {
  datStateTimezones,
  excelSerialToZonedIso,
  getDatEquipment,
  buildDatPosting,
  isLandstarOnlyLoad
} from './app/datPosting.js';
import {
  sameZip,
  loadMatchesRateRaise,
  applyRateRaise,
  formatRaiseMoney,
  applyLandstarError,
  markRemovalQueued,
  applyRemovalResult,
  getRemovalBadge,
  applyAssignResult,
  duplicatePostingOf
} from './app/botResults.js';
import {
  MERCURYGATE_FROM,
  getMercuryGateSearchNumber,
  getDueMercuryGateStep,
  applyMercuryGateResult,
  tenderTimeMismatches,
  describeTenderMismatch,
  getFreightBillSync,
  applyFreightBillSyncResult
} from './app/mercuryGate.js';
import {
  pasteImportChoices,
  defaultChatSheetAccounts,
  chatAutoExportAccounts,
  isChatAutoExportAccount,
  isDanielsChatAccount,
  isRxoVanAccount,
  RXO_AUTO_EXPORT_STOPPED,
  isRxoPausedNow,
  isRxoResumeDue,
  RXO_RESUME_AT,
  SNB_CHAT_ACCOUNT,
  getSnbChatSheetAccount,
  getChatSheetKey,
  getChatSheetAccount,
  rememberChatSheetAccount,
  getChatInboxChoices,
  getParaChatAccount,
  getPasteImportChoices
} from './app/chatAccounts.js';
import {
  decodeGmailBody,
  getGmailMessageText,
  loadGoogleIdentityScript,
  getGmailApiError
} from './app/gmailHelpers.jsx';
import {
  logCheckCall,
  toUsPhoneE164,
  getGoogleVoiceUrl,
  openDriverText,
  isBookedLoadComplete,
  getPaperworkStatus
} from './app/driverContact.jsx';
import {
  parseDatRateText,
  formatExcelDateTime,
  formatRxoBusinessHours,
  applyRxoPayerBusinessHours,
  getEarliestPickupSerial,
  loadIdHeaders,
  originCityHeaders,
  phalanxColumns,
  addMissingPhalanxHeader,
  getLoadSheetNames,
  adjustPickupWindow,
  adjustDeliveryEnd,
  adjustSameTimeDelivery
} from './app/excelHelpers.js';
import {
  addToUnpostQueue,
  assignSeenKey,
  rateRaiseSeenKey,
  takeNewRateRaises,
  takeNewLandstarMiles,
  errorDraftSeenKey,
  takeNewErrorDrafts,
  removalSeenKey,
  readRemovalSeenAt,
  takeNewRemovalResults,
  addToAssignQueue,
  takeNewAssignResults
} from './app/botQueuesTake.jsx';

// Landstar's bulk upload accepts at most 25 loads per spreadsheet.
const landstarExportChunkSize = 25;

// A load added by hand (＋ Add Load). It stays in the TMS until you delete it: imports of
// the customer's list never remove it, it never expires, and its Landstar posting is never
// sent to the bot for removal.
function createManualLoad(id, fields = {}) {
  return {
    id: String(id || '').trim() || `MANUAL-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    eCode: 'VZ', status: 'OPEN', tag: 'OPEN', route: '', puDate: 'PU: Today', delDate: 'DFL: Upcoming',
    pickupTime: '', origCity: '', origSt: '', origZip: '', weight: '', deliveryTime: '',
    destCity: '', destSt: '', destZip: '', miles: '', planningComment: 'Added by hand',
    carrier: '', driver: '', truck: '', trailer: '', rateInput: '', brokerable: 'false', notes: '',
    ...fields,
    manualEntry: true
  };
}

function getCitySuggestions(zipData, query, state = '') {
  const text = String(query || '').trim().toUpperCase();
  if (text.length < 2) return [];
  const seen = new Set();
  return Object.values(zipData?.codes || {}).filter(place => {
    const key = `${place.city.toUpperCase()}, ${place.state}`;
    if (seen.has(key) || (state && place.state !== state.toUpperCase())
      || !key.startsWith(text)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.city.localeCompare(b.city) || a.state.localeCompare(b.state)).slice(0, 30);
}

function applyLocationInput(load, field, value, zipData) {
  const next = { ...load, [field]: value };
  const prefix = field.startsWith('orig') ? 'orig' : 'dest';
  const cityField = `${prefix}City`;
  const stateField = `${prefix}St`;
  const zipField = `${prefix}Zip`;
  if (field === zipField) {
    const place = zipData?.codes?.[String(value).trim()];
    if (place) Object.assign(next, { [cityField]: place.city.toUpperCase(), [stateField]: place.state });
  } else {
    if (field === cityField && value !== load[field]) next[zipField] = '';
    const label = String(next[cityField] || '').match(/^(.+),\s*([A-Z]{2})$/i);
    const city = String(label?.[1] || next[cityField] || '').trim();
    const state = String(label?.[2] || next[stateField] || '').trim().toUpperCase();
    const matches = (zipData?.lookupByName?.(city, state) || [])
      .filter(place => place.city.toUpperCase() === city.toUpperCase() && place.state === state)
      .sort((a, b) => a.zip.localeCompare(b.zip));
    if (matches.length) Object.assign(next, {
      [cityField]: matches[0].city.toUpperCase(), [stateField]: matches[0].state,
      [zipField]: matches.some(place => place.zip === next[zipField]) ? next[zipField] : matches[0].zip
    });
    else if (field === stateField && value !== load[field]) next[zipField] = '';
  }
  if (['google', 'estimated'].includes(load.milesSource)
    && [cityField, stateField, zipField].some(key => next[key] !== load[key])) {
    next.miles = '';
    delete next.milesSource;
  }
  return next;
}

// "📄 Copy Load" in the order editor: a new load in the same customer carrying the route,
// schedule, weight, miles, equipment, rate and comments of an existing one, so a repeat
// load only needs a new order # and whatever differs. The copy starts OPEN with no driver,
// truck or tracking, and imports keep it like any load added by hand.
const LOAD_COPY_FIELDS = [
  'eCode', 'route', 'puDate', 'delDate', 'pickupTime', 'origCity', 'origSt', 'origZip',
  'weight', 'deliveryTime', 'destCity', 'destSt', 'destZip', 'miles', 'rateInput',
  'rateSource', 'brokerable', 'postingCode', 'landstarComment', 'datComment', 'planningComment',
  'notes', 'team', 'hazmat', 'tanker', 'commodity', 'equipment2', 'equipment3'
];
function copyLoadDetails(load, newId) {
  const fields = {};
  LOAD_COPY_FIELDS.forEach(field => {
    if (load?.[field] !== undefined && load?.[field] !== '') fields[field] = load[field];
  });
  return createManualLoad(newId, fields);
}

function removeExpiredExportedLoads(customerOrders, now = Date.now()) {
  let changed = false;
  const nextOrders = {};
  Object.entries(customerOrders).forEach(([customer, loads]) => {
    nextOrders[customer] = loads.filter(load => {
      if (load.manualEntry || String(load.needsCapacity || '').trim()) return true;
      if (load.status !== 'ENT' || !load.landstarExportedAt) return true;
      const exportedAt = Date.parse(load.coveredAt || load.landstarExportedAt);
      // RXO lists keep covered loads 3 days, others 30 (importRules.exportedRetentionMsFor, 2026-12-04).
      const keep = !Number.isFinite(exportedAt) || now - exportedAt < exportedRetentionMsFor(customer);
      if (!keep) changed = true;
      return keep;
    });
  });
  return changed ? nextOrders : customerOrders;
}

// Standard comments from the "Comments" tab of Landstar's bulk template (column AA).
const landstarCommentOptions = [
  'All inclusive rate', 'Animals prohibited at facility', 'Driver Assist', 'Includes FSC', 'Load Ready now',
  'No Facial hair allowed', 'No touch', 'Round Trip', 'Tarping Required', 'Tracking Required',
  'Truck may be subject to security inspection onsite'
];

// The ZIP is the source of truth on export: when a valid US ZIP was entered, Landstar gets
// that ZIP's postal city and state, whatever city/state is typed on the load.
function getExportPlace(typedCity, typedState, zipLocation) {
  if (zipLocation?.city) {
    return { city: zipLocation.city, state: String(zipLocation.state || typedState || '').toUpperCase(), fromZip: true };
  }
  return { city: typedCity, state: typedState, fromZip: false };
}

function getStatusTag(status) {
  if (status === 'ENT') return 'ENT';
  if (status === 'ON HOLD') return 'HOLD';
  if (status === 'OFFER') return 'OFFER';
  if (status === 'BOOKED') return 'BOOKED';
  return 'OPEN';
}

function moveToOfferWithDriverPhone(load) {
  return load.status !== 'BOOKED' && /\d/.test(String(load.driverPhone || ''))
    ? { ...load, status: 'OFFER', tag: 'OFFER' }
    : load;
}

// Booking a load needs a driver; the load moves to the Booked Loads folder.
function bookLoad(load, bookedAt = new Date().toISOString()) {
  // An approved carrier (MC #) can be booked before its driver is known.
  if (!String(load?.driver || '').trim() && !String(load?.carrierMc || '').replace(/\D/g, '')) {
    throw new Error('Enter the driver name (or the approved carrier MC #) before booking this load.');
  }
  // Booking covers the capacity need, so the ⭐ flag clears itself. A load DAT or the customer's list
  // had dropped is live again once it is booked: its "dropped" marks go, so no later check treats a
  // booked load as one that is gone and may come back (12/11: the DAT check reopened a booked load).
  const { needsCapacity, datGoneAt, coveredAt, ...rest } = load;
  return { ...rest, status: 'BOOKED', tag: 'BOOKED', bookedAt: load.bookedAt || bookedAt };
}

// Takes the truck off a booked load: clears the driver, equipment, pickup ETA, previous
// empty location and tracking, and puts the load back in OPEN so it can be re-booked or
// exported. The rate and every other load detail are kept.
// The driver's details as one text block for chats and emails:
//   Driver 1 / name / phone / Tractor 1 / truck / Trailer 1 / trailer /
//   Previous Empty / location / Pickup ETA / eta / load#123
// A section with nothing filled in is left out.
function formatDriverInfo(load) {
  const value = field => String(load?.[field] || '').trim();
  const lines = [];
  if (value('driver') || value('driverPhone')) lines.push('Driver 1', ...[value('driver'), value('driverPhone')].filter(Boolean));
  if (value('truck')) lines.push('Tractor 1', value('truck'));
  if (value('trailer')) lines.push('Trailer 1', value('trailer'));
  if (value('emptyLocation')) lines.push('Previous Empty', value('emptyLocation'));
  if (value('pickupEta')) lines.push('Pickup ETA', value('pickupEta'));
  lines.push(`load#${value('id')}`);
  return lines.join('\n');
}

// "Copy Order #" by the order title: the order number, plus the previous empty
// location on the next line when one is entered.
function formatOrderCopy(load) {
  const emptyLocation = String(load?.emptyLocation || '').trim();
  return [displayLoadId(load).trim(), emptyLocation].filter(Boolean).join('\n');
}

function removeCapacity(load) {
  const { bookedAt, trackingStage, checkCalls, paramountTracking, driverEmails, trackingStartedAt,
    trackingStartedByHand, paperworkReceivedAt, paperworkFiles, paperworkSince, paperworkDone,
    paperworkSentAt, driverReplyIds, driverRepliesSeenAt, etaReplyIds, customerStatusReplyIds,
    customerStatusReportedAt, landstarPostFirst, ...rest } = load || {};
  return { ...rest, manualEntry: true, needsCapacity: 'true', status: 'OPEN', tag: 'OPEN', driver: '', driverPhone: '', truck: '', trailer: '', pickupEta: '', pickupEtaAt: '', deliveryEta: '', deliveryEtaAt: '', emptyLocation: '' };
}

function getPostingRefreshDetails(load) {
  return ['origCity', 'origSt', 'origZip', 'destCity', 'destSt', 'destZip', 'pickupTime',
    'deliveryTime', 'weight', 'eCode', 'rateInput', 'rateSource', 'landstarComment',
    'planningComment', 'team', 'brokerable', 'commodity', 'equipment2', 'equipment3']
    .map(field => String(load[field] || '').trim());
}

function getPostingMaintenanceLoads(customerOrders) {
  return Object.entries(customerOrders).flatMap(([customer, loads]) => loads
    // A booked load whose truck is on another posting already: its open copy is not kept (12/17, RXO 25021572).
    .filter(load => !load.landstarAssignment?.duplicatePosting)
    .filter(load => load.landstarPosting && (load.manualEntry || String(load.needsCapacity || '').trim() || load.status === 'BOOKED'))
    .map(load => ({
      customer, loadId: String(load.id), posting: load.landstarPosting,
      // Its Landstar # too (12/16): the 7 PM removal keeps it by number even when the posting's details were re-saved.
      landstarLoadId: String(load.landstarLoadId || ''),
      revision: getPostingRefreshDetails(load),
      refresh: Boolean(String(load.needsCapacity || '').trim()) && ['OPEN', 'ENT'].includes(load.status) && !String(load.truck || '').trim(),
      status: load.status, truck: load.truck || '',
      pickupTime: load.pickupTime || '', deliveryTime: load.deliveryTime || '',
      origCity: load.origCity || '', origSt: load.origSt || '',
      destCity: load.destCity || '', destSt: load.destSt || '',
      weight: load.weight || '', eCode: load.eCode || ''
    })));
}

function findKnownDriver(directory, name) {
  const key = String(name || '').trim().toUpperCase();
  return key ? directory.drivers.find(entry => entry.driver.toUpperCase() === key) || null : null;
}

// Exported loads stay in their folder (OPEN stays OPEN, Daniel 2026-11-27) and remember when they
// were posted; they move to ENT only when a new list no longer has them (covered).
// The removal bot is done with this load: it is off the Landstar board and can be posted again.
function isRemovalFinished(removal) {
  return ['gone', 'removed'].includes(removal?.state);
}

// On the Landstar board now (the board check linked its posting, and it has not left since).
function isLiveOnLandstar(load) {
  return Boolean(load?.landstarLoadId || load?.landstarConfirmedAt) && !load?.landstarOffBoardAt && !load?.landstarRemoval;
}

// "31309 lbs alright tell him..." -> "31309 lbs". A weight without words is left exactly as typed, and
// so is one being typed ("31309 pou" on the way to "pounds"): only 8+ letters besides lbs/pounds count.
function cleanWeightText(value) {
  const text = String(value ?? '');
  if ((text.replace(/\b(lbs?|pounds?)\b/gi, '').match(/[a-z]/gi) || []).length < 8) return text;
  const match = text.match(/(\d{1,3}(?:,\d{3})+|\d+)(\s*(?:lbs?|pounds?)\b)?/i);
  return match ? `${match[1]}${match[2] ? ' lbs' : ''}` : '';
}

function markLoadsExported(loads, exportedIds, exportedAt) {
  return loads.map(load => {
    if (!exportedIds.has(String(load.id))) return load;
    // A fresh export is on its way to the board: no longer "off the board".
    // A finished removal (Daniel 2026-12-10: 4 checked AMERI loads removed 12/09 said "No loads
    // selected for export") is over once the load is posted again.
    const { exportError, landstarConfirmedAt, landstarOffBoardAt, landstarRemoval, ...rest } = load;
    // Counted per day (src/lib/exportGuard.js): a load exported 3 times today is not exported again by itself.
    return countExport({ ...rest, landstarExportedAt: exportedAt, ...(landstarRemoval && !isRemovalFinished(landstarRemoval) ? { landstarRemoval } : {}) });
  });
}

const canadianProvinceCodes = new Set('AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '));

canadianProvinceCodes.forEach(code => stateCodes.add(code));
const sortedStateCodes = Array.from(stateCodes).sort();

function getCountryForRegion(region) {
  return canadianProvinceCodes.has(String(region || '').trim().toUpperCase()) ? 'CA' : 'US';
}

// AMERI 18347- ATZ (exact account; Daniel 2026-11-27): one posting offers both trailers,
// Equipment 1 VAN and Equipment 2 REFR, at the same contract rate. A REFR or other
// alternate picked by hand on the load (equipment2) still wins.
function getLandstarExportEquipment2(customer, ord, postingCode = '', rules = null) {
  // ⚙ This customer's rules win (a 2nd equipment picked by hand on the load still wins over them).
  if (ord?.equipment2 === undefined) {
    const fromRules = ruleEquipment2(rules);
    if (fromRules !== undefined) return fromRules;
  }
  if (isAmeriCustomer(customer) && ord?.equipment2 === undefined
    && getLandstarEquipmentCode(ord?.eCode) === 'VAN') return 'REFR';
  // Agent AAQ's Phalanx loads post as flatbed only: no Step Deck alternate.
  if (isFlatbedOnlyPhalanx(customer, postingCode) && ord?.equipment2 === undefined) return '';
  return getLandstarEquipment2(ord);
}

// Agent AAQ's PHAL account (Daniel 2026-11-27): imports only the F (flatbed) loads of a list and
// posts them as FLAT with no Step Deck alternate. Known by its name starting with "Phal" (PHAL /
// Phalanx), whatever posting code the TMS has, or by any "Pha" account in a TMS whose posting
// code is AAQ. Daniel's "Pha 882255 - ATZ" (posted under ANQ) stays as it is.
const FLATBED_ONLY_PHALANX_CODES = new Set(['AAQ']);
function isFlatbedOnlyPhalanx(customer, postingCode) {
  const name = normalizeCustomerName(customer);
  if (/^\s*phal/i.test(name)) return true;
  return FLATBED_ONLY_PHALANX_CODES.has(String(postingCode || '').trim().toUpperCase()) && /^\s*pha\b/i.test(name);
}

// Is this load a flatbed (F, FLAT, 48/53 ft flatbed)? Step deck and conestoga are not.
function isFlatbedLoad(load) {
  return ['FLAT', '48FL', '53FL'].includes(getLandstarEquipmentCode(load?.eCode));
}

const equipmentOptions = [
  ['V', 'Van'], ['VZ', 'Van - hazmat'], ['VE', 'Van - non-hazardous chemicals'],
  ['R', 'Reefer'], ['RZ', 'Reefer - hazmat'], ['RE', 'Reefer - non-hazardous chemicals'], ['F', 'Flatbed'],
  ['FV', 'Flatbed - hazmat'], ['SD', 'Step deck'], ['FH', 'Flatbed hotshot'],
  ['VF', 'Van or flatbed'], ['FT', 'Flatbed with tarps'], ['FD', 'Flatbed or step deck'],
  ['FLCS', 'Conestoga'], ['D-ST', 'Straight truck'], ['D-LG', 'Straight truck - liftgate required'],
  ['D-RF', 'Straight truck - reefer'],
  ['24VN', '24-foot van'], ['28VN', '28-foot van'], ['48VN', '48-foot van'], ['53VN', '53-foot van'],
  ['48FL', '48-foot flatbed'], ['53FL', '53-foot flatbed'], ['53SD', '53-foot step deck']
];


function getLoadCommodity(load) {
  if (['CGAPP', 'HAZMAT', 'CHEM'].includes(load?.commodity)) return load.commodity;
  return isHazmatLoad(load) ? 'HAZMAT' : getLandstarCommodity(load?.eCode);
}

function getLandstarCommodityValue(code) {
  const commodityValues = {
    CGAPP: 'CGAPP-CONSUMER GOODS OR APPLIANCES',
    HAZMAT: 'HAZMAT-HAZMAT NON-HIGH RISK OR AA&E BRP',
    CHEM: 'CHEM-CHEMICALS (NON-HAZ/REGULATED)'
  };
  return commodityValues[code] || '';
}

function getLandstarCity(value, location) {
  const city = String(value || '').trim();
  const postalCity = String(location?.city || '').trim();
  const normalize = name => name.toUpperCase()
    .replace(/\bST\b\.?/g, 'SAINT').replace(/\bMT\b\.?/g, 'MOUNT').replace(/\bFT\b\.?/g, 'FORT')
    .replace(/[^A-Z0-9]/g, '');
  return postalCity && normalize(city) === normalize(postalCity) ? postalCity : city;
}

// Landstar caps city fields at 18 characters; shorten known long names, then hard-truncate.
// ZIP city names Landstar rejects as "Invalid Origin/Destination", mapped to the
// spelling its city list uses (the Post Office's short name, as shown on the board).
const landstarCityAbbreviations = {
  'WASHINGTON COURT HOUSE': 'Washington CH',
  // ZIP 71901/71913. Was 'Hot Sprs' (12/06): Landstar refused it as "Invalid Origin" at least 5 times on 12/16-12/17
  // (RXO Hot Springs -> Oxford / San Antonio / Calhoun). The town's own name, as the RXO list has it.
  'HOT SPRINGS NATIONAL PARK': 'Hot Springs',
  'FEASTERVILLE TREVOSE': 'Fstrvl Trvose', // ZIP 19053
  'MC CORDSVILLE': 'McCordsville', // ZIP 46055
  // 12/14-12/15 refused as "Invalid Destination" after being cut at 18 characters ("LUTHERVILLE TIMONI",
  // "SAINT STEPHENS CHU"): the Post Office's own short names.
  'LUTHERVILLE TIMONIUM': 'Luthvle Timon', // ZIP 21093/21094
  'SAINT STEPHENS CHURCH': 'St Stephens Ch' // ZIP 23148
};
// Too long for Landstar's 18 characters and not in the list above (Daniel 2026-12-15, "you can do one through
// 4": cut names like "SAINT STEPHENS CHU" were refused): the Post Office's word abbreviations first, so a
// name is cut only when that is still not short enough.
const landstarCityWords = [
  [/\bSaint\b/gi, 'St'], [/\bSainte\b/gi, 'Ste'], [/\bFort\b/gi, 'Ft'], [/\bMount\b/gi, 'Mt'], [/\bHeights\b/gi, 'Hts'],
  [/\bSprings\b/gi, 'Spgs'], [/\bStation\b/gi, 'Sta'], [/\bJunction\b/gi, 'Jct'], [/\bCenter\b/gi, 'Ctr'],
  [/\bVillage\b/gi, 'Vlg'], [/\bTownship\b/gi, 'Twp'], [/\bChurch\b/gi, 'Ch'], [/\bNorth\b/gi, 'N'], [/\bSouth\b/gi, 'S'],
  [/\bEast\b/gi, 'E'], [/\bWest\b/gi, 'W']
];
// Landstar shortens military-base names (e.g. its city list has "MARCH ARB, CA" for
// ZIP 92518 "March Air Reserve Base"); cutting them at 18 characters instead gives a
// name Landstar rejects as "Invalid Origin".
const landstarCityPhrases = [
  [/\bAir Reserve Base\b/i, 'ARB'],
  [/\bAir Force Base\b/i, 'AFB'],
  [/\bNaval Air Station\b/i, 'NAS'],
  [/\bMarine Corps Air Station\b/i, 'MCAS'],
  // "Edmonton International Airport" was cut to "EDMONTON INTERNATI", which Landstar rejected as
  // "Invalid Destination" 9 times (2026-11-17 to 11-25); the city alone is found.
  [/\s+(International|Intl\.?)(\s+Airport)?\s*$/i, ''],
  [/\s+Airport\s*$/i, '']
];
// Business-only ZIP codes Landstar's map does not know -> the town's main ZIP (Westborough, MA
// 01580 was rejected 8 times as "Invalid Destination", 2026-11-17 to 11-25).
const landstarZipFixes = { '01580': '01581' };
const toLandstarZip = zip => landstarZipFixes[zip] || zip;
// The US ZIP the export sends: its digits, the leading zero an Excel list dropped put back when that ZIP
// is in the load's state (src/lib/usZip.js; lookupZip = the ZIP data), then Landstar's own fixes.
const toExportUsZip = (value, state, lookupZip) => toLandstarZip(restoreZipZero(String(value || '').replace(/\D/g, '').slice(0, 5), state, lookupZip));
// A Canadian airport stop ("Edmonton International Airport", postal T9E 0V6 near Leduc): Landstar
// matches the city with the postal code and rejected Edmonton + T9E (2026-11-28 Haz, Anzac -> Edmonton).
// The export sends the city and that city's own postal code instead.
const AIRPORT_SUFFIX = /\s+((International|Intl\.?)(\s+Airport)?|Airport)\s*$/i;
const withoutAirport = name => String(name || '').replace(AIRPORT_SUFFIX, '').trim();
const isAirportName = name => AIRPORT_SUFFIX.test(String(name || ''));
function toLandstarCity(value) {
  const city = String(value || '').trim();
  let abbreviated = landstarCityAbbreviations[city.toUpperCase()] || city;
  if (abbreviated.length > 18) {
    landstarCityPhrases.forEach(([phrase, short]) => { abbreviated = abbreviated.replace(phrase, short); });
  }
  // Word by word, only as far as needed.
  for (const [word, short] of landstarCityWords) {
    if (abbreviated.length <= 18) break;
    abbreviated = abbreviated.replace(word, short);
  }
  return abbreviated.length > 18 ? abbreviated.slice(0, 18).trim() : abbreviated;
}

function getImportedLoadSelection(customer, importedLoads) {
  return isNolanCustomer(customer)
    ? Array.from(new Set(importedLoads.map(load => load.id)))
    : [];
}

// R X O 2429200 - ATZ only: a load that picks up and delivers in the same city is never exported.
// Every RXO 2429200 section (12/11: the rule still checked the old name "R X O 2429200 - ATZ", so
// after the sections were renamed REEFER, VAN... same-city loads were exported again and Landstar
// never confirmed them: 3 REEFER files waited for review).
function isRxoSameCityLoad(customer, load) {
  // The Panels list (formerly ATZ P) never had this rule.
  const key = String(customer || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^RXO2429200/.test(key) || /^RXO2429200(ATZP|PANELS)/.test(key)) return false;
  const place = (city, state) => `${String(city || '').toUpperCase().replace(/[^A-Z]/g, '')}|${String(state || '').trim().toUpperCase()}`;
  const origin = place(load?.origCity, load?.origSt);
  return origin !== '|' && !origin.startsWith('|') && origin === place(load?.destCity, load?.destSt);
}


function isParaCustomer(name) {
  return accountKey(normalizeCustomerName(name)) === 'PARA1522166ATZ';
}

// When Google Routes can't answer, driving miles are estimated from the two ZIP codes:
// straight-line miles between them times 1.2 (roads are about 20% longer than a straight line).


// Google Routes charges per lookup, so the driving miles for each lane are saved the first
// time Google answers and reused after that (roads don't move). A lane is its origin and
// destination ZIPs, or city + state when a ZIP is missing. Saved in this browser only.
const roadMilesCacheKey = 'landstar_roadMilesCache';

function getRoadMilesLaneKey(order) {
  const zip5 = value => String(value || '').trim().slice(0, 5);
  if (/^\d{5}$/.test(zip5(order?.origZip)) && /^\d{5}$/.test(zip5(order?.destZip))) {
    return `${zip5(order.origZip)}>${zip5(order.destZip)}`;
  }
  const place = (city, state) => {
    const cityKey = String(city || '').toUpperCase().replace(/[^A-Z]/g, '');
    const stateKey = String(state || '').trim().toUpperCase();
    return cityKey && stateKey ? `${cityKey},${stateKey}` : '';
  };
  const origin = place(order?.origCity, order?.origSt);
  const destination = place(order?.destCity, order?.destSt);
  return origin && destination ? `${origin}>${destination}` : '';
}

function readRoadMilesCache() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(roadMilesCacheKey) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

function saveRoadMiles(laneKey, miles) {
  if (!laneKey) return;
  try {
    const cache = readRoadMilesCache();
    cache[laneKey] = miles;
    globalThis.localStorage?.setItem(roadMilesCacheKey, JSON.stringify(cache));
  } catch (error) {
    console.error('Could not save the lane miles:', error);
  }
}

// The website's DAT and road-miles lookups need the TMS sign-in (security review 2026-11-30: they
// were open to anyone and run on Daniel's DAT and Google accounts).
// A teammate's bot seen through the cloud (api/_lib/teamBotRequest.js; Daniel 2026-12-04: Jorge's Chrome never
// lets the website reach his bot at 127.0.0.1). Only on the website; asked at most every 30 seconds.
// -> { state, message } from the bot's own report of the last 5 minutes, or null.
const cloudBotCache = { at: 0, value: null };
async function readCloudBotStatus() {
  if (typeof window === 'undefined' || ['127.0.0.1', 'localhost'].includes(window.location?.hostname)) return null;
  if (Date.now() - cloudBotCache.at < 30 * 1000) return cloudBotCache.value;
  cloudBotCache.at = Date.now();
  try {
    const response = await fetch('/api/team-key', {
      method: 'POST', headers: await signedInJsonHeaders(), body: JSON.stringify({ action: 'mine' }), signal: AbortSignal.timeout(8000)
    });
    const reply = await response.json().catch(() => ({}));
    cloudBotCache.value = response.ok && reply.fresh && reply.report
      ? { state: reply.report.state, message: `${reply.report.message || 'Running'} (seen through the cloud)`, raises: reply.report.raises || [], removals: reply.report.removals || [], assigns: reply.report.assigns || [], tracking: reply.report.tracking || [] }
      : null;
  } catch {
    cloudBotCache.value = null;
  }
  return cloudBotCache.value;
}
// Leaves work for a teammate's bot in the cloud when the website cannot reach it (removals, Remove
// all). -> true when the server took it.
async function sendJobThroughCloud(type, payload) {
  if (typeof window === 'undefined' || ['127.0.0.1', 'localhost'].includes(window.location?.hostname)) return false;
  try {
    const response = await fetch('/api/team-key', {
      method: 'POST', headers: await signedInJsonHeaders(), body: JSON.stringify({ action: 'job', type, payload }), signal: AbortSignal.timeout(15000)
    });
    return response.ok && Boolean((await response.json().catch(() => ({})))?.ok);
  } catch {
    return false;
  }
}

// Removals the website cannot hand to this computer's bot go through the cloud (botQueues.jsx).
setUnpostCloudSender(queue => sendJobThroughCloud('unpost', { postings: queue }));

// Olga's (ANP) booked loads for Daniel's Bookings Report (api/_lib/teamBookings.js): from this
// computer's TMS server, or from the website's server on the phone. Owner only (the server checks).
async function loadTeamBookings() {
  const local = typeof window !== 'undefined' && ['127.0.0.1', 'localhost'].includes(window.location?.hostname);
  const response = local
    ? await fetch('/api/team-bookings', { headers: await signedInJsonHeaders(), signal: AbortSignal.timeout(20000) })
    : await fetch('/api/team-key', { method: 'POST', headers: await signedInJsonHeaders(), body: JSON.stringify({ action: 'team-bookings' }), signal: AbortSignal.timeout(20000) });
  const reply = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(reply.error || `HTTP ${response.status}`);
  return Array.isArray(reply.loads) ? reply.loads : [];
}

async function signedInJsonHeaders() {
  let token = '';
  try { token = (await supabase?.auth?.getSession?.())?.data?.session?.access_token || ''; } catch { token = ''; }
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

// The same lane asked for twice at once (a big import) waits for the first answer instead of
// asking Google again (Daniel 2026-12-05: faster imports).
const roadMilesInFlight = new Map();
async function getGoogleRoadMiles(order) {
  const laneKey = getRoadMilesLaneKey(order);
  const savedMiles = laneKey ? readRoadMilesCache()[laneKey] : undefined;
  if (Number(savedMiles) > 0) return String(savedMiles);
  if (!laneKey) return fetchGoogleRoadMiles(order, laneKey);
  if (!roadMilesInFlight.has(laneKey)) {
    roadMilesInFlight.set(laneKey, fetchGoogleRoadMiles(order, laneKey).finally(() => roadMilesInFlight.delete(laneKey)));
  }
  return roadMilesInFlight.get(laneKey);
}

async function fetchGoogleRoadMiles(order, laneKey) {
  const response = await fetch('/api/road-miles', {
    method: 'POST',
    headers: await signedInJsonHeaders(),
    body: JSON.stringify({
      origin: { city: order.origCity, state: order.origSt, zip: order.origZip },
      destination: { city: order.destCity, state: order.destSt, zip: order.destZip }
    })
  });
  let result;
  try {
    result = await response.json();
  } catch (error) {
    console.error('Could not read Google Routes road-mile response:', error);
    throw new Error(`Google Routes returned an invalid response for load ${order.id}.`);
  }
  if (!response.ok || !Number.isFinite(result?.miles) || result.miles <= 0) {
    throw new Error(`Could not calculate driving miles for load ${order.id}: ${result?.error || 'Google Routes returned no valid mileage.'}`);
  }
  saveRoadMiles(laneKey, String(result.miles));
  return String(result.miles);
}

// Import policy: every imported load uses Google Routes driving miles instead of
// the miles printed on the import, for every customer. Lookups run a few at a time
// so big imports do not wait on one request after another.
const importLookupConcurrency = 5;
// Google Routes takes more at once than DAT does (Daniel 2026-12-05: faster imports).
const roadMilesConcurrency = 8;

async function applyGoogleRoadMiles(...args) {
  const done = speedTimer('import: miles');
  try { return await applyGoogleRoadMilesUntimed(...args); } finally { done(); }
}
async function applyGoogleRoadMilesUntimed(loads, onProgress, sourceLabel) {
  const eligible = loads.filter(load => load.origCity && load.origSt && load.destCity && load.destSt);
  let mileageError = '';
  let done = 0;
  let failed = false;
  for (let start = 0; start < eligible.length; start += roadMilesConcurrency) {
    const batch = eligible.slice(start, start + roadMilesConcurrency);
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(batch.map(async load => {
      if (failed) return;
      try {
        load.miles = await getGoogleRoadMiles(load);
        const note = 'driving miles calculated by Google Routes';
        load.planningComment = load.planningComment ? `${load.planningComment}; ${note}` : `${sourceLabel}; ${note}`;
      } catch (error) {
        console.error('Google Routes could not calculate imported load miles:', error);
        if (!mileageError) mileageError = error.message || 'Google Routes could not calculate the driving miles.';
        failed = true;
      } finally {
        done += 1;
        if (onProgress) onProgress(`Calculating driving miles ${Math.min(done, eligible.length)} of ${eligible.length}...`);
      }
    }));
    if (failed) {
      for (let remaining = start; remaining < eligible.length; remaining += 1) {
        const remainingLoad = eligible[remaining];
        if (remainingLoad.planningComment?.includes('driving miles calculated by Google Routes')) continue;
        const note = Number(remainingLoad.miles) > 0
          ? 'Google Routes unavailable; miles kept from the import'
          : 'driving miles need to be entered manually';
        remainingLoad.planningComment = remainingLoad.planningComment
          ? `${remainingLoad.planningComment}; ${note}`
          : `${sourceLabel}; ${note}`;
      }
      break;
    }
  }
  return { mileageError };
}

// AMERI rates come only from the rate sheet or by hand (Daniel 2026-12-07): a DAT rate on an AMERI
// load (one fetched before the 12/04 $0 rule) is never used.
const isAmeriDatRate = load => ['dat-api', 'dat-screenshot'].includes(load?.rateSource);

// ==========================================
// DAT RATECAST API AUTO-FETCH HELPER
// ==========================================
async function fetchDatRateForImport(order, selectedBroker, laneRates) {
  // 1. Check local saved rates first
  const savedLaneRate = getSavedLaneRate(laneRates, selectedBroker, order);
  if (savedLaneRate) {
    return { rateInput: savedLaneRate, rateSource: 'user-entered' };
  }
  // AMERI (Daniel 2026-12-04): a lane not on the rate sheet stays at $0, never a DAT rate.
  if (isAmeriCustomer(selectedBroker)) return { rateInput: '', rateSource: undefined };

  // 2. DAT's answer for this lane from the last 30 days (src/app/datRateMemory.js, Daniel 2026-12-16): no new lookup.
  const remembered = recallDatRate(order);
  if (remembered) return { rateInput: remembered.rate, rateSource: 'dat-api', ...(remembered.details ? { datRate: remembered.details } : {}) };

  // 3. Fetch live rate automatically via backend DAT Ratecast API
  try {
    const response = await fetch('/api/dat-rate', {
      method: 'POST',
      headers: await signedInJsonHeaders(),
      body: JSON.stringify({
        origin: { city: order.origCity, state: order.origSt, zip: order.origZip },
        destination: { city: order.destCity, state: order.destSt, zip: order.destZip },
        equipment: order.eCode
      })
    });
    
    const data = await response.json();
    if (data && data.rate) {
      rememberDatRate(order, data.rate, data.details || null);
      // DAT's rate card details (rate type, area, range, reports, rate strength) go with the load.
      return { rateInput: String(data.rate), rateSource: 'dat-api', ...(data.details ? { datRate: data.details } : {}) };
    }
    return { rateInput: '', rateSource: undefined, error: data?.error || `DAT rate request failed (${response.status}).` };
  } catch (error) {
    console.error(`Could not auto-fetch DAT rate for order ${order.id}:`, error);
    return { rateInput: '', rateSource: undefined, error: error.message || 'Could not reach the DAT rate service.' };
  }
}

// Fetches DAT rates for every load missing one, a few at a time so big imports do
// not wait on one request after another. Fills rateInput/rateSource in place and
// remembers each rate in the lane list. Returns the first error, if any.
// ⏱ Import steps are timed in the speed log (Daniel 2026-12-15, "same thing with imports"): DAT rates, miles, reading the file.
async function applyDatRatesForImport(...args) {
  const done = speedTimer('import: DAT rates');
  try { return await applyDatRatesForImportUntimed(...args); } finally { done(); }
}
async function applyDatRatesForImportUntimed(loads, selectedBroker, laneRates, setLaneRates, shouldFetch = () => true) {
  let rateError = '';
  const targets = loads.filter(load => !(isCh593772Customer(selectedBroker) && load.rateSource === 'customer-bin')
    && load.rateSource !== 'customer-list'
    && !(Number(load.rateInput) > 0) && shouldFetch(load));
  // Big lists repeat lanes (Daniel 2026-12-05: faster imports): one DAT lookup per lane and
  // equipment, shared by every load on it, instead of one per load.
  const lanes = new Map();
  targets.forEach((load, index) => {
    const key = `${createLaneRateKey(selectedBroker, load) || `#${index}`}|${load.origZip || ''}|${load.destZip || ''}`;
    if (!lanes.has(key)) lanes.set(key, []);
    lanes.get(key).push(load);
  });
  const groups = [...lanes.values()];
  for (let start = 0; start < groups.length; start += importLookupConcurrency) {
    const batch = groups.slice(start, start + importLookupConcurrency);
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(batch.map(async group => {
      // Coolmore flatbeds start below DAT's rate (src/lib/coolmRateCut.js, Daniel 2026-12-15).
      // RXO VAN and Para van loads too (src/lib/vanRateCut.js, Daniel 2026-12-16).
      const datRateInfo = applyVanRateCut(applyCoolmFlatCut(await fetchDatRateForImport(group[0], selectedBroker, laneRates), selectedBroker, group[0]), selectedBroker, group[0]);
      if (datRateInfo.rateInput) {
        group.forEach(load => {
          load.rateInput = datRateInfo.rateInput;
          load.rateSource = datRateInfo.rateSource;
          if (datRateInfo.datRate) load.datRate = datRateInfo.datRate;
          if (datRateInfo.datRateCut) Object.assign(load, { datRateCut: datRateInfo.datRateCut, datRateBeforeCut: datRateInfo.datRateBeforeCut });
        });
        setLaneRates(prev => rememberLaneRate(prev, selectedBroker, group[0], datRateInfo.rateInput, datRateInfo.rateSource));
      } else if (!rateError && datRateInfo.error) {
        rateError = datRateInfo.error;
      }
    }));
  }
  return rateError;
}

function getExportedRecordsForCustomer(registry, customer) {
  const customerKey = normalizeCustomerName(customer).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const matchingEntries = Object.entries(registry || {}).filter(([key]) =>
    normalizeCustomerName(key).toUpperCase().replace(/[^A-Z0-9]/g, '') === customerKey
  );
  return matchingEntries.reduce((records, [, value]) => ({
    ids: [...records.ids, ...(Array.isArray(value?.ids) ? value.ids : []).map(normalizeLoadId)],
    laneDays: [...records.laneDays, ...(Array.isArray(value?.laneDays) ? value.laneDays : [])]
  }), { ids: [], laneDays: [] });
}

// Earliest pickup first; loads without a readable pickup date go last.
function getPickupDay(order) {
  const value = getPickupSortValue(order);
  return value === Number.MAX_SAFE_INTEGER ? '' : new Date(value).toISOString().slice(0, 10);
}

function removeDuplicateLoadImports(loads) {
  const seenLoadSchedules = new Set();
  let duplicateCount = 0;
  const uniqueLoads = loads.filter(load => {
    const loadId = normalizeLoadId(load.sourceLoadId || load.id);
    const scheduleKey = createLaneScheduleKey(load);
    if (!loadId || !scheduleKey) return true;
    const key = JSON.stringify([loadId, scheduleKey]);
    if (seenLoadSchedules.has(key)) {
      duplicateCount += 1;
      return false;
    }
    seenLoadSchedules.add(key);
    return true;
  });
  return { loads: uniqueLoads, duplicateCount };
}

function countPreviouslyExportedLoads(loads, records, { idOnly = false } = {}) {
  const ids = new Set(records.ids || []);
  const laneDays = new Set(records.laneDays || []);
  let exportedCount = 0;
  const exportedLoadIds = new Set();
  loads.forEach(load => {
    const key = createLaneDayKey(load);
    const worked = (ids.has(normalizeLoadId(load.id)) && (!key || laneDays.has(key)))
      || (!idOnly && Boolean(key) && laneDays.has(key));
    if (worked) {
      exportedCount += 1;
      exportedLoadIds.add(normalizeLoadId(load.id));
    }
  });
  return { exportedCount, exportedLoadIds };
}

function keepPreviouslyExportedLoadsOpen(loads, exportedLoadIds, customer) {
  return loads.map(load => exportedLoadIds.has(normalizeLoadId(load.id))
    ? { ...load, status: 'OPEN', tag: 'OPEN' }
    : load);
}

function getReimportedLoadStatus(existingLoad, wasPreviouslyExported) {
  if (existingLoad?.status === 'OFFER') return { status: 'OFFER', tag: 'OFFER' };
  return { status: 'OPEN', tag: 'OPEN' };
}

function deduplicateDatImports(importedLoads, existingLoads) {
  const existingByLaneDay = new Map(existingLoads.map(load => [createLaneDayKey(load), load]).filter(([key]) => key));
  const seenLaneDays = new Set();
  const unreadableRows = [];
  let skippedDuplicateCount = 0;
  const loads = importedLoads.flatMap((load, index) => {
    const key = createLaneDayKey(load);
    if (!key) {
      unreadableRows.push(`Row ${index + 1}: ${load.route || `${load.origCity || '?'} → ${load.destCity || '?'}`} (pickup: ${load.pickupTime || load.puDate || 'unreadable'})`);
      return [];
    }
    if (seenLaneDays.has(key)) {
      skippedDuplicateCount += 1;
      return [];
    }
    seenLaneDays.add(key);
    const existing = existingByLaneDay.get(key);
    if (existing) {
      return [{ ...load, id: existing.id, sourceLoadId: existing.sourceLoadId || existing.id }];
    }
    return [load];
  });
  if (unreadableRows.length === importedLoads.length && unreadableRows.length) {
    throw new Error(`No DAT rows had a readable lane and pickup date. Existing loads were not changed.\n${unreadableRows.join('\n')}`);
  }
  return { loads, skippedDuplicateCount, unreadableRows };
}

function getImportReplacementMessage(replacement) {
  const scopeLabel = replacement?.equipmentScope ? [...replacement.equipmentScope].join('/') : '';
  return replacement
    ? `• ${replacement.additive ? 'Imported list merged' : scopeLabel ? `${scopeLabel} list replaced` : 'Full list replaced'}; removed loads: ${replacement.removedCount}. ${replacement.additive ? 'Exported ENT loads retained for 30 days unless re-imported.' : scopeLabel ? `Loads missing from the file were deleted from the ${scopeLabel} list(s) only; other equipment, booked and hand-added loads kept.` : 'Loads not on the list were deleted (booked and hand-added loads kept).'}\n` +
      `• Duplicate load/day rows skipped: ${replacement.duplicateCount}; ${replacement.usesScreenshotStatus ? 'Para screenshot: red = ON HOLD, non-red = OPEN' : 'imported loads set to OPEN'}.\n`
      + (replacement.laneDayDuplicateCount ? `• Same-lane/pickup-day duplicates skipped: ${replacement.laneDayDuplicateCount} (first load kept).\n` : '')
      + (replacement.skippedRxoVanCount ? `• Skipped ${replacement.skippedRxoVanCount} RXO van load(s) picking up in WI, IN, OH, MI, MN, SD, ND, UT or ID.\n` : '')
      + (replacement.skippedMexicoCount ? `• Skipped ${replacement.skippedMexicoCount} load(s) to or from Mexico.\n` : '')
      + (replacement.skippedEquipmentCount ? `• Skipped ${replacement.skippedEquipmentCount} intermodal (INT) or oversized load(s).\n` : '')
      + (replacement.coveredCount ? `• Covered (posted, not on the new list): ${replacement.coveredCount} moved to ENT${replacement.droppedPostings?.length ? `; the upload bot removes ${replacement.droppedPostings.length} from Landstar` : ''}.\n` : '')
    : '';
}

function normalizeScheduleValue(value) {
  const text = String(value || '').trim().toUpperCase();
  if (!text) return '';

  const usDate = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/);
  const isoDate = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  const date = usDate
    ? `${usDate[3].length === 2 ? `20${usDate[3]}` : usDate[3]}-${usDate[1].padStart(2, '0')}-${usDate[2].padStart(2, '0')}`
    : isoDate
      ? `${isoDate[1]}-${isoDate[2].padStart(2, '0')}-${isoDate[3].padStart(2, '0')}`
      : '';
  const timeText = text
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, ' ')
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}\b/g, ' ');
  const times = Array.from(timeText.matchAll(/\b(\d{1,2}):?(\d{2})\s*(AM|PM)?\b/g))
    .map(([, hourText, minuteText, meridiem]) => {
      let hour = Number(hourText);
      const minute = Number(minuteText);
      if (meridiem) hour = hour % 12 + (meridiem === 'PM' ? 12 : 0);
      return hour <= 23 && minute <= 59
        ? `${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`
        : '';
    })
    .filter(Boolean);

  return JSON.stringify([date, times.length ? times : timeText.replace(/\s+/g, ' ').trim()]);
}

function createLaneScheduleKey(order) {
  const laneDayKey = createLaneDayKey(order);
  if (!laneDayKey) return '';
  return JSON.stringify([
    laneDayKey,
    normalizeScheduleValue(order.pickupTime || order.puDate),
    normalizeScheduleValue(order.deliveryTime || order.delDate)
  ]);
}

function markDifferentScheduleLoadsEnt(loads, existingLoads = [], customer) {
  return loads.map(load => ({ ...load, status: 'OPEN', tag: 'OPEN' }));
}

// Past-dated pickups import as ENT, new loads and re-imported ones alike
// (booked loads stay booked: replaceImportedCustomerLoads checks that last).
function applyPastPickupEntStatus(importedLoad, existingLoads) {
  if (!hasPastPickupDate(importedLoad)) return importedLoad;
  return { ...importedLoad, status: 'ENT', tag: 'ENT' };
}

// Landstar export columns that depend on the account. AMERI 18347- ATZ loads are brokerable
// with no Carrier Amt (the Rate column keeps the rate). Landstar validated but refused to post
// Brokerable Y + Carrier Amt 0 ("postingErrors":1, five uploads, 2026-11-25); Brokerable N + 0
// posted. Testing Brokerable Y with the Carrier Amt cell left blank instead of 0.
const AMERI_BROKERABLE = 'Y';

function getLandstarBrokerable(customer, ord) {
  // York, PA AMERI loads are not brokerable (Daniel 2026-12-08: Landstar only, never DAT).
  if (isLandstarOnlyLoad(customer, ord)) return 'N';
  if (isAmeriCustomer(customer)) return AMERI_BROKERABLE;
  return ['true', 'y'].includes(String(ord?.brokerable || '').trim().toLowerCase()) ? 'Y' : 'N';
}

// Carrier Amt is left blank for every customer (Daniel 2026-12-05): a Carrier Amt is what DAT
// shows as the rate (AMERI load #192938061 showed $3,120 on DAT). undefined = empty cell.
// Brokerable with no Carrier Amt needs Carrier Load Alerts N, which every load sends.
function getLandstarCarrierAmount() {
  return undefined;
}

// Carrier Load Alerts are off on every load, every account (Daniel 2026-12-05: "There should
// never be any carrier alerts going out"). AMERI already sent N since 2026-11-25.
function getLandstarCarrierLoadAlerts() {
  return 'N';
}

// ==========================================
// MULTI-TAB / MULTI-DEVICE WRITE GUARD
// ==========================================
// Every saved write carries a per-key version number. A tab may only write a key when
// its state is based on the latest saved version; otherwise an older tab's save would
// wipe newer data (e.g. freshly imported loads) saved from another tab or device.
const dataVersionKey = 'landstar_dataVersion';
const syncedDataKeys = [
  'landstar_brokers',
  'landstar_customerOrdersMap',
  'landstar_laneRates',
  'landstar_rateHistory',
  'landstar_exportedLoads',
  'landstar_profile'
];
let syncGuardReady = false;
const lastSavedValues = {};
const lastSavedVersions = {};
// ⚡ The pieces of the load list text last saved or adopted (src/lib/ordersJson.js), when they are known. Two
// 21 MB texts of the same length can only be compared by reading both to the end; their pieces say whether
// they are the same list at once.
let lastSavedOrdersParts = null;
const ORDERS_KEY = 'landstar_customerOrdersMap';
// Is `value` the load list text this tab last saved or adopted?
function isLastSavedOrdersText(value) {
  const saved = lastSavedValues[ORDERS_KEY];
  if (typeof value !== 'string' || typeof saved !== 'string') return saved === value;
  if (value.length !== saved.length) return false;
  const parts = lastSavedOrdersParts && lastSavedOrdersParts.exact ? partsOf(value) : null;
  if (parts && parts.exact) return sameEntries(parts.entries, lastSavedOrdersParts.entries);
  return saved === value;
}
const isLastSavedText = (key, value) => (key === ORDERS_KEY ? isLastSavedOrdersText(value) : lastSavedValues[key] === value);

// Edits are saved shortly after the last change, not on every keystroke (Daniel 2026-12-05: each
// typed character re-saved the whole 4 MB load list). What is waiting is saved at once when the tab
// is hidden or closed, before sign-out (AuthGate calls window.__tmsFlushSaves) and before another
// tab's or device's change is loaded, so nothing typed is lost.
const SAVE_DELAY_MS = 400;
let pendingSave = null;
let pendingSaveTimer = null;
// Set by typing in a load's boxes (handleInputChange): only typing waits; every other change
// (moves, bookings, imports, bot results) still saves at once.
let deferNextSave = false;
// ⚡ Fast saves (Daniel 2026-12-14, "Speed first"; src/lib/ordersJson.js): the load list's text is put together
// from each load's text kept from last time, after checking load by load that nothing in it changed, instead
// of writing all ~15,000 loads again on every save. Off with My Settings' fastSaves: false (then the long
// way, as before), and by itself for the rest of the visit should the check below ever find a difference.
let fastSaves = true;
// The fast text is compared with the long way's on the first save of a visit and every 10 minutes after
// (and on every save in the tests): a difference is reported, saved the long way and fast saves stop.
const SAVE_CHECK_EVERY_MS = 10 * 60 * 1000;
let lastSaveCheckAt = 0;
const saveTotals = { checks: 0, failed: 0, written: 0, reused: 0 };
function checkedOrdersText(fastText, orders, skipSlim) {
  const everySave = globalThis.__tmsCheckSaves === true;
  const totals = encodeCounts();
  saveTotals.written += totals.written;
  saveTotals.reused += totals.reused;
  if (!everySave && Date.now() - lastSaveCheckAt < SAVE_CHECK_EVERY_MS) return fastText;
  lastSaveCheckAt = Date.now();
  saveTotals.checks += 1;
  const exact = JSON.stringify(slimOrders(orders, skipSlim));
  const same = exact === fastText;
  if (!same) {
    saveTotals.failed += 1;
    fastSaves = false;
    forgetOrderTexts();
    console.error('Fast save: the quick text of the load list differed from the full one; saved the full one and went back to full saves for this visit.');
    if (everySave) throw new Error('Fast save text differs from JSON.stringify.');
  }
  speedInfo({ fastSaves: same, saveChecks: saveTotals.checks, saveChecksFailed: saveTotals.failed, saveLoadsWritten: saveTotals.written, saveLoadsKept: saveTotals.reused });
  return same ? fastText : exact;
}
function scheduleSave(save) {
  pendingSave = save;
  clearTimeout(pendingSaveTimer);
  pendingSaveTimer = setTimeout(flushPendingSave, SAVE_DELAY_MS);
}
function flushPendingSave() {
  clearTimeout(pendingSaveTimer);
  pendingSaveTimer = null;
  const save = pendingSave;
  pendingSave = null;
  if (save) save();
}
// An explicit save (an import, an export) already holds the newest list: the waiting one is dropped.
function dropPendingSave() {
  clearTimeout(pendingSaveTimer);
  pendingSaveTimer = null;
  pendingSave = null;
}
// Sign-out and the cloud save (AuthGate.jsx) and the History restore call this first.
globalThis.__tmsFlushSaves = flushPendingSave;
let reloadSavedDataFn = null;
let loadListHealTimer = null;

function readDataVersions() {
  try {
    const parsed = JSON.parse(localStorage.getItem(dataVersionKey));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    return {};
  }
}

function initSyncGuardFromStorage() {
  if (syncGuardReady) return;
  syncGuardReady = true;
  const versions = readDataVersions();
  syncedDataKeys.forEach(key => {
    try {
      lastSavedValues[key] = localStorage.getItem(key);
    } catch (error) {
      lastSavedValues[key] = null;
    }
    lastSavedVersions[key] = versions[key] || 0;
  });
  lastSavedOrdersParts = partsOf(lastSavedValues[ORDERS_KEY]);
}

function getLastSavedValue(key) {
  return key in lastSavedValues ? lastSavedValues[key] : undefined;
}

// Writes one synced key and bumps its version. Returns false without writing when
// storage already holds a newer version from another tab/device; the caller should
// adopt that newer data instead of overwriting it.
function writeSyncedKey(key, value) {
  initSyncGuardFromStorage();
  const versions = readDataVersions();
  if ((versions[key] || 0) > (lastSavedVersions[key] || 0)) return false;
  localStorage.setItem(key, value);
  const nextVersions = { ...versions, [key]: (versions[key] || 0) + 1 };
  localStorage.setItem(dataVersionKey, JSON.stringify(nextVersions));
  lastSavedValues[key] = value;
  lastSavedVersions[key] = nextVersions[key];
  if (key === ORDERS_KEY) lastSavedOrdersParts = partsOf(value);
  return true;
}

// Records values this tab loaded from storage so later change detection only reacts
// to writes made elsewhere. Keys whose content is unchanged simply track the latest
// version so unrelated version bumps do not mark them as externally changed.
function markStorageAdopted(values) {
  const versions = readDataVersions();
  syncedDataKeys.forEach(key => {
    if (key in values) {
      lastSavedValues[key] = values[key];
      lastSavedVersions[key] = versions[key] || 0;
      if (key === ORDERS_KEY) lastSavedOrdersParts = partsOf(values[key]);
    } else {
      try {
        if (isLastSavedText(key, localStorage.getItem(key))) lastSavedVersions[key] = versions[key] || 0;
      } catch (error) {
        // Keep the previous stamp when storage cannot be read.
      }
    }
  });
}

// Synced keys whose stored string differs from what this tab last saved or adopted.
function getChangedSyncedKeys(values) {
  initSyncGuardFromStorage();
  return Object.entries(values)
    .filter(([key, value]) => !isLastSavedText(key, value))
    .map(([key]) => key);
}

// True when a key changed without its version advancing, i.e. it was written by an
// outdated app version or a stale tab that does not version its writes.
function isUnversionedExternalChange(key) {
  initSyncGuardFromStorage();
  if (!(key in lastSavedValues)) return false;
  let current;
  try {
    current = localStorage.getItem(key);
  } catch (error) {
    return false;
  }
  if (isLastSavedText(key, current)) return false;
  const versions = readDataVersions();
  return (versions[key] || 0) <= (lastSavedVersions[key] || 0);
}

// Restores the last known-good value over an unversioned external write. The write
// goes through the normal path so it also syncs back to the cloud and other tabs.
function restoreLastSavedKey(key) {
  const value = getLastSavedValue(key);
  if (value === undefined || value === null) return false;
  if (!isUnversionedExternalChange(key)) return false;
  return writeSyncedKey(key, value);
}

// Splits changed synced keys into ones to adopt and a load-list change to treat as a
// regression. Only same-browser writes (the storage event) can be regressions: data
// that arrived from the cloud was saved by one of the user's own signed-in browsers,
// and its version row can be held back or arrive separately, so reverting it would
// push this browser's older list back over a fresh import on the other device.
function classifyChangedSyncedKeys(changedKeys, versions, fromCloud) {
  const adopt = [];
  let heal = false;
  changedKeys.forEach(key => {
    const versioned = (versions[key] || 0) > (lastSavedVersions[key] || 0);
    if (key === 'landstar_customerOrdersMap' && !versioned && !fromCloud) heal = true;
    else adopt.push(key);
  });
  return { adopt, heal };
}

// Gives a version bump a short window to arrive before treating a load-list change as
// a regression from an outdated app version; realtime echoes of the data and its
// version can arrive in either order.
function scheduleUnversionedLoadListHeal() {
  if (loadListHealTimer !== null || typeof setTimeout === 'undefined') return;
  loadListHealTimer = setTimeout(() => {
    loadListHealTimer = null;
    if (restoreLastSavedKey('landstar_customerOrdersMap')) {
      console.warn('Ignored a load-list change from an outdated app version or stale tab; kept the newer load list.');
    }
  }, 2500);
}

// Persist a rate for a lane so the next load in the same lane reuses it.
// Only rates you type are saved for reuse: DAT rates go to the rate history but never
// into laneRates, so a saved lane rate always means your own rate and beats DAT.
// Returns the updated laneRates map (or the original if the rate/key is invalid).
function rememberLaneRate(laneRates, customer, order, rate, source = 'manual') {
  const numericRate = Number(String(rate || '').replace(/[$,]/g, ''));
  const key = createLaneRateKey(customer, order);
  if (!key || !(numericRate > 0) || !Number.isFinite(numericRate)) return laneRates;
  recordRateHistory(customer, order, numericRate, source);
  if (isDatRateSource(source)) return laneRates;
  if (laneRates[key] === String(numericRate)) return laneRates;
  const next = { ...laneRates, [key]: String(numericRate) };
  try {
    writeSyncedKey('landstar_laneRates', JSON.stringify(next));
  } catch (error) {
    console.error('Could not save lane rate:', error);
  }
  return next;
}

// ==========================================
// HISTORICAL RATE LOOKUP
// ==========================================
// Every saved lane rate is also kept in a per-user history so the app can suggest
// past rates for an identical lane as soon as origin and destination are known.
// One row per distinct rate per lane; reusing a rate refreshes its timestamp.
const rateHistoryKey = 'landstar_rateHistory';
const rateHistoryLimit = 1000;

function readRateHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(rateHistoryKey));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Could not load rate history:', error);
    return [];
  }
}

// Lane match ignoring customer and equipment, e.g. CITYOFINDUSTRY, CA -> CALEXICO, CA.
function createLaneLookupKey(order) {
  const normalize = value => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const origin = normalize(order.origCity);
  const destination = normalize(order.destCity);
  if (!origin || !destination) return '';
  return JSON.stringify([origin, normalize(order.origSt), destination, normalize(order.destSt)]);
}

// Adds (or refreshes) one rate per item in a history list; pure, no saving.
function addRateHistoryEntries(history, customer, items, source, now = new Date().toISOString()) {
  let next = history.slice();
  items.forEach(({ order, rate }) => {
    const numericRate = Number(String(rate || '').replace(/[$,]/g, ''));
    const key = createLaneRateKey(customer, order);
    const lane = createLaneLookupKey(order);
    if (!key || !lane || !(numericRate > 0) || !Number.isFinite(numericRate)) return;
    const existingIndex = next.findIndex(entry => entry && entry.key === key && entry.rate === String(numericRate));
    if (existingIndex >= 0) {
      next[existingIndex] = { ...next[existingIndex], source, savedAt: now };
    } else {
      next.push({
        key,
        lane,
        customer: normalizeCustomerName(customer),
        origCity: String(order.origCity || '').trim().toUpperCase(),
        origSt: String(order.origSt || '').trim().toUpperCase(),
        destCity: String(order.destCity || '').trim().toUpperCase(),
        destSt: String(order.destSt || '').trim().toUpperCase(),
        eCode: String(order.eCode || '').trim().toUpperCase(),
        rate: String(numericRate),
        source,
        savedAt: now
      });
    }
  });
  if (next.length > rateHistoryLimit) {
    next = next.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt))).slice(0, rateHistoryLimit);
  }
  return next;
}

function saveRateHistory(next) {
  try {
    writeSyncedKey(rateHistoryKey, JSON.stringify(next));
  } catch (error) {
    console.error('Could not save rate history:', error);
  }
  return next;
}

function recordRateHistory(customer, order, rate, source = 'manual') {
  const history = readRateHistory();
  const next = addRateHistoryEntries(history, customer, [{ order, rate }], source);
  return next.length === history.length && next.every((entry, i) => entry === history[i]) ? history : saveRateHistory(next);
}

// Every load exported to Landstar becomes a past rate for its lane, so the rate
// outlives the ENT load (ENT loads are removed 30 days after export).
function recordExportedRates(customer, exportedLoads) {
  const items = exportedLoads.map(order => ({ order, rate: order.rateInput }));
  return saveRateHistory(addRateHistoryEntries(readRateHistory(), customer, items, 'exported'));
}

// One-time seed: lanes that already have a saved rate predate the history log.
// They appear as undated "saved" suggestions until a fresh rate is recorded.
function seedRateHistoryFromLaneRates(laneRates) {
  const seeded = [];
  Object.entries(laneRates || {}).forEach(([key, rate]) => {
    let parts;
    try {
      parts = JSON.parse(key);
    } catch (error) {
      return;
    }
    const numericRate = Number(String(rate || '').replace(/[$,]/g, ''));
    if (!Array.isArray(parts) || parts.length !== 8 || !(numericRate > 0)) return;
    const entry = {
      key,
      customer: parts[0],
      origCity: parts[1],
      origSt: parts[2],
      destCity: parts[4],
      destSt: parts[5],
      eCode: parts[7],
      rate: String(numericRate),
      source: 'saved',
      savedAt: ''
    };
    entry.lane = createLaneLookupKey(entry);
    if (entry.lane) seeded.push(entry);
  });
  return seeded;
}

// Past rates for the order's lane: exact customer/equipment matches first, then
// the same city pair under other customers or equipment. Newest first.
function getLaneRateHistory(history, customer, order) {
  const key = createLaneRateKey(customer, order);
  const lane = createLaneLookupKey(order);
  if (!lane) return [];
  const newestFirst = (a, b) => String(b.savedAt).localeCompare(String(a.savedAt));
  const exact = [];
  const similar = [];
  history.forEach(entry => {
    if (!entry) return;
    const entryLane = entry.lane || createLaneLookupKey(entry);
    if (entryLane !== lane) return;
    (key && entry.key === key ? exact : similar).push(entry);
  });
  return [...exact.sort(newestFirst), ...similar.sort(newestFirst)];
}

// Moves a customer to where another one sits (drag-and-drop in the customer list).
function moveCustomer(list, name, targetName) {
  const from = list.indexOf(name);
  const to = list.indexOf(targetName);
  if (from < 0 || to < 0 || from === to) return list;
  const next = list.filter(item => item !== name);
  next.splice(to, 0, name);
  return next;
}

const customerDragType = 'text/x-tms-customer';
const accountTabDragType = 'text/x-tms-account-tab';

// Sort choices for the load list ('' = pickup date, earliest first).
const LANE_SORT_CHOICES = [
  ['', 'Pickup date, earliest first'], ['pickup-desc', 'Pickup date, latest first'],
  ['origin-asc', 'Pickup city A–Z'], ['origin-desc', 'Pickup city Z–A'],
  ['destination-asc', 'Delivery city A–Z'], ['destination-desc', 'Delivery city Z–A'],
  ['origin-state-asc', 'Pickup state A–Z'], ['origin-state-desc', 'Pickup state Z–A'],
  ['destination-state-asc', 'Delivery state A–Z'], ['destination-state-desc', 'Delivery state Z–A']
];

// Today (0), tomorrow (1)... as YYYY-MM-DD in local time.
function pickupDayFromToday(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function normalizeBrokerList(value) {
  const brokerList = Array.isArray(value) ? value : ['Para 1522166 - ATZ', rxoCustomerName];
  const normalizedBrokers = Array.from(new Set(brokerList.map(normalizeCustomerName).filter(Boolean)));
  if (normalizedBrokers.some(isRxoCustomer)) {
    [rxoCustomerName, rxoPayerCustomerName].forEach(name => {
      if (!normalizedBrokers.includes(name)) normalizedBrokers.push(name);
    });
  }
  if (!normalizedBrokers.includes(ntgCustomerName)) normalizedBrokers.push(ntgCustomerName);
  return normalizedBrokers;
}

// Every customer that still has loads stays in the customer list. Deleting a customer
// deletes its loads too, so this only brings back names a stale or broken save dropped
// (11/23: another browser saved a 4-name list and 8 customers vanished from the sidebar).
function addCustomersWithLoads(brokerList, ordersMap) {
  const missing = Object.entries(ordersMap || {})
    .filter(([name, loads]) => Array.isArray(loads) && loads.length && !brokerList.includes(name))
    .map(([name]) => name);
  return missing.length ? [...brokerList, ...missing] : brokerList;
}

function normalizeCustomerOrders(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : defaultCustomerDatasets;
  const normalized = {};
  Object.entries(source).forEach(([name, loads]) => {
    const normalizedName = normalizeCustomerName(name);
    if (!Array.isArray(loads)) return;
    const merged = new Map((normalized[normalizedName] || []).map(load => [load.id, load]));
    loads.forEach(load => {
      // Visibility group and the default posting code come from each user's My Settings
      // at export time, so shared loads never carry one teammate's codes to another (src/lib/savedLoads.js).
      const normalizedLoad = normalizeSavedLoad(load);
      if (normalizedLoad) merged.set(load.id, normalizedLoad);
    });
    normalized[normalizedName] = Array.from(merged.values());
  });
  return normalized;
}

// ⚡ The saved list's text as the TMS keeps it. When the text came with its pieces (a list rebuilt by the cloud
// sync after a teammate's change, src/lib/ordersJson.js), only the loads whose text changed are read; every
// other load, and every list nothing changed in, is the very object the TMS already has. Otherwise the long
// way, as before.
const savedOrderRules = { normalizeName: normalizeCustomerName, normalizeLoad: normalizeSavedLoad, isNormalized: isNormalizedSavedLoad };
function readSavedOrders(text) {
  const parts = fastSaves ? partsOf(text) : null;
  if (parts) {
    try {
      return decodeOrders(parts, savedOrderRules).orders;
    } catch (error) {
      console.error('Could not read the saved list from its pieces; reading it whole:', error);
    }
  }
  return normalizeCustomerOrders(JSON.parse(text));
}

const horizontalFlag = (...colors) => `linear-gradient(to bottom, ${colors.map((color, index) => `${color} ${(index * 100) / colors.length}% ${((index + 1) * 100) / colors.length}%`).join(', ')})`;
const verticalFlag = (...colors) => horizontalFlag(...colors).replace('to bottom', 'to right');

// Simplified flags (no emblems) drawn with CSS, since Windows does not show emoji flags.
const countryFlags = {
  CO: { name: 'Colombia', background: 'linear-gradient(to bottom, #fcd116 0% 50%, #003893 50% 75%, #ce1126 75% 100%)' },
  US: { name: 'United States', background: 'linear-gradient(#3c3b6e, #3c3b6e) 0 0 / 40% 54% no-repeat, repeating-linear-gradient(to bottom, #b22234 0 7.69%, #fff 7.69% 15.38%)' },
  MX: { name: 'Mexico', background: verticalFlag('#006847', '#fff', '#ce1126') },
  VE: { name: 'Venezuela', background: horizontalFlag('#ffcc00', '#00247d', '#cf142b') },
  EC: { name: 'Ecuador', background: 'linear-gradient(to bottom, #ffdd00 0% 50%, #034ea2 50% 75%, #ed1c24 75% 100%)' },
  PE: { name: 'Peru', background: verticalFlag('#d91023', '#fff', '#d91023') },
  AR: { name: 'Argentina', background: horizontalFlag('#74acdf', '#fff', '#74acdf') },
  GT: { name: 'Guatemala', background: verticalFlag('#4997d0', '#fff', '#4997d0') },
  HN: { name: 'Honduras', background: horizontalFlag('#0073cf', '#fff', '#0073cf') },
  SV: { name: 'El Salvador', background: horizontalFlag('#0047ab', '#fff', '#0047ab') },
  NI: { name: 'Nicaragua', background: horizontalFlag('#0067c6', '#fff', '#0067c6') },
  CU: { name: 'Cuba', background: 'linear-gradient(to bottom right, #cf142b 0 25%, transparent 25%) 0 0 / 80% 100% no-repeat, repeating-linear-gradient(to bottom, #002a8f 0 20%, #fff 20% 40%)' },
  HT: { name: 'Haiti', background: horizontalFlag('#00209f', '#d21034') },
  PR: { name: 'Puerto Rico', background: 'linear-gradient(to bottom right, #0050f0 0 25%, transparent 25%) 0 0 / 80% 100% no-repeat, repeating-linear-gradient(to bottom, #ed0000 0 20%, #fff 20% 40%)' },
  UA: { name: 'Ukraine', background: horizontalFlag('#0057b7', '#ffd700') },
  PL: { name: 'Poland', background: horizontalFlag('#fff', '#dc143c') },
  RU: { name: 'Russia', background: horizontalFlag('#fff', '#0039a6', '#d52b1e') },
  IN: { name: 'India', background: horizontalFlag('#ff9933', '#fff', '#138808') },
  NG: { name: 'Nigeria', background: verticalFlag('#008751', '#fff', '#008751') },
  IT: { name: 'Italy', background: verticalFlag('#009246', '#fff', '#ce2b37') },
  FR: { name: 'France', background: verticalFlag('#0055a4', '#fff', '#ef4135') },
  DE: { name: 'Germany', background: horizontalFlag('#000', '#dd0000', '#ffce00') },
  // Green 2/5, red 3/5, with a gold dot for the armillary sphere on the line between them.
  PT: { name: 'Portugal', background: 'radial-gradient(circle at 40% 50%, #ffe000 0 18%, transparent 19%), linear-gradient(to right, #006600 0 40%, #ff0000 40% 100%)' }
};

const isValidPostingCode = value => {
  const code = String(value || '').trim();
  return code.length > 0 && code.length <= 10;
};
const emptyProfile = { phone: '', postingCode: '', visibilityGroup: '', flag: 'CO', teamLogo: '', fuelSurcharge: { ...defaultFuelSurchargeRates } };

function getUserProfile() {
  if (typeof localStorage === 'undefined') return { ...emptyProfile };
  try {
    const saved = JSON.parse(localStorage.getItem('landstar_profile'));
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { ...emptyProfile };
    return {
      phone: String(saved.phone || ''),
      postingCode: String(saved.postingCode || ''),
      visibilityGroup: String(saved.visibilityGroup || ''),
      flag: saved.flag === 'NONE' || countryFlags[saved.flag] ? saved.flag : 'CO',
      teamLogo: normalizeTeamLogo(saved.teamLogo),
      fuelSurcharge: normalizeFuelSurchargeRates(saved.fuelSurcharge),
      // ⚙ Customer rules and the Google Chat list-name answers are kept too (both were lost on
      // every reload before, 2026-11-27).
      customerRules: saved.customerRules && typeof saved.customerRules === 'object' && !Array.isArray(saved.customerRules) ? saved.customerRules : {},
      chatSheetAccounts: saved.chatSheetAccounts && typeof saved.chatSheetAccounts === 'object' && !Array.isArray(saved.chatSheetAccounts) ? saved.chatSheetAccounts : {},
      truckBook: saved.truckBook && typeof saved.truckBook === 'object' && !Array.isArray(saved.truckBook) ? saved.truckBook : {},
      carrierBook: saved.carrierBook && typeof saved.carrierBook === 'object' && !Array.isArray(saved.carrierBook) ? saved.carrierBook : {},
      // Drivers approved for new-load texts on their lanes, { phone: name } (src/lib/laneTexts.js).
      laneTextDrivers: saved.laneTextDrivers && typeof saved.laneTextDrivers === 'object' && !Array.isArray(saved.laneTextDrivers) ? saved.laneTextDrivers : {},
      // Jorge's weekly settlements, newest first (src/app/SettlementPage.jsx).
      settlements: Array.isArray(saved.settlements) ? saved.settlements.slice(0, 6) : [],
      // Ivan's settlement emails by settlement date: approved by Daniel's tap, then sent by this computer.
      settlementEmails: saved.settlementEmails && typeof saved.settlementEmails === 'object' && !Array.isArray(saved.settlementEmails) ? saved.settlementEmails : {},
      settlementHistoryAt: String(saved.settlementHistoryAt || ''),
      // A teammate's pay history: { date, totals, paidCount } per settlement, up to 60 weeks (2026-11-29).
      settlementWeeks: Array.isArray(saved.settlementWeeks) ? saved.settlementWeeks.slice(0, 60) : [],
      // A teammate's own pay rules for their settlements: { own: [codes], shares: { code: percent } }.
      ...(saved.settlementRules && typeof saved.settlementRules === 'object' ? { settlementRules: saved.settlementRules } : {}),
      // Stop / Resume RXO was forgotten on every reload before (2026-11-28).
      ...(typeof saved.rxoPostingStopped === 'boolean' ? { rxoPostingStopped: saved.rxoPostingStopped } : {}),
      // Accounts whose posting is paused (Daniel 2026-11-30: "remove all my RXO van loads off
      // Landstar for right now"): they never export or repost by themselves until resumed.
      pausedPostingAccounts: Array.isArray(saved.pausedPostingAccounts) ? saved.pausedPostingAccounts.map(String) : [],
      // 🚪 Leaving office: when it was pressed and which accounts it paused (Back in office resumes them).
      ...(saved.awayFromOffice && typeof saved.awayFromOffice === 'object' ? { awayFromOffice: saved.awayFromOffice } : {})
    };
  } catch (error) {
    console.error('Could not load My Settings:', error);
    return { ...emptyProfile };
  }
}

const defaultCustomerDatasets = {
  'Para 1522166 - ATZ': [
    { id: '2274611', visibilityGroup: 'ANQ', eCode: 'VZ', status: 'ENT', tag: 'ENT', route: 'NORFOLK, VA → CHARLOTTE, NC', puDate: 'PU: 10/15 0500', delDate: 'DFL: 10/16 0900', pickupTime: '10/15/2026 0500 - 1500', origCity: 'NORFOLK', origSt: 'VA', origZip: '23502', weight: '42,852 lbs', deliveryTime: '10/16/2026 0000 - 1500', destCity: 'CHARLOTTE', destSt: 'NC', destZip: '29217', miles: '327', planningComment: 'Standard Dry Van Load', carrier: '', driver: '', truck: '', trailer: '', rateInput: '', brokerable: 'false', notes: '' }
  ],
  [rxoCustomerName]: [
    { id: '24424438', visibilityGroup: 'RXO', eCode: 'VAN:VAN', status: 'OPEN', tag: 'OPEN', route: 'BOLINGBROOK, IL → SCOTTSVILLE, KY', puDate: 'PU: Today', delDate: 'DFL: Upcoming', pickupTime: '10/18/2026 0800 - 1200', origCity: 'BOLINGBROOK', origSt: 'IL', origZip: '60440', weight: '20000 lbs', deliveryTime: '10/20/2026 0800 - 1700', destCity: 'SCOTTSVILLE', destSt: 'KY', destZip: '42164', miles: '431', planningComment: 'Imported from Excel', carrier: '', driver: '', truck: '', trailer: '', rateInput: '', brokerable: 'false', notes: '' }
  ]
};

function getPastedImage(event) {
  if (event.target?.isContentEditable || event.target?.closest?.('input, textarea, select')) return null;
  const item = Array.from(event.clipboardData?.items || [])
    .find(item => item.type.startsWith('image/'));
  return item?.getAsFile() || null;
}

async function readClipboardImage(clipboard) {
  if (typeof clipboard?.read !== 'function') {
    throw new Error('Clipboard access is unavailable. Click the app background and press Ctrl+V, or use Import NTG Loads to choose a saved screenshot.');
  }
  const items = await clipboard.read();
  for (const item of items) {
    const type = item.types.find(type => type === 'image/png') || item.types.find(type => type.startsWith('image/'));
    if (type) return item.getType(type);
  }
  throw new Error('No screenshot is on the clipboard. Take a snip with Win+Shift+S, then return here and paste it.');
}

function BookedLoadsPage({ entries: allEntries, now, onBack, onOpen, onUpdate, onRemoveCapacity, emails = null, searchQuery = '', onSearch = null, textDelivery = null }) {
  const query = String(searchQuery || '').trim();
  const isMatch = load => Boolean(query) && loadMatchesSearch(load, query);
  const completed = allEntries.filter(({ load }) => isBookedLoadComplete(load));
  const completedMatches = completed.filter(({ load }) => isMatch(load));
  // Search matches go to the top, so the load you are looking for is the first card.
  const entries = allEntries.filter(({ load }) => !isBookedLoadComplete(load))
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => Number(isMatch(b.entry.load)) - Number(isMatch(a.entry.load)) || a.index - b.index)
    .map(({ entry }) => entry);
  const matchCount = entries.filter(({ load }) => isMatch(load)).length + completedMatches.length;
  const activeCount = entries.filter(({ load }) => load.trackingStage !== 'Delivered').length;
  const alertCount = entries.filter(({ load }) => getTrackingAlert(load, now)).length;
  // 🚨 What keeps tracking from working, worst first (src/app/trackingBoard.js, 12/11).
  const problems = trackingProblems(allEntries.filter(({ load }) => !isBookedLoadComplete(load)), now);
  const phoneDigits = value => String(value || '').replace(/[^\d+]/g, '');
  // Phone: this page sits under the load list, so jump down to it once when it opens.
  const jumpToPageOnPhone = node => {
    if (!node || node.dataset.jumped || !isPhoneScreen()) return;
    node.dataset.jumped = 'true';
    node.scrollIntoView?.({ block: 'start' });
  };
  return (
    <div ref={jumpToPageOnPhone} className="flex flex-col gap-4" aria-label="Booked Loads">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#161f36] px-3 sm:px-4 py-3 rounded-lg border border-purple-500/60">
        <div>
          <h2 className="text-lg font-bold text-purple-200">📦 Booked Loads</h2>
          <p className="text-xs text-gray-300">
            {activeCount} active · {entries.length - activeCount} delivered · {alertCount} need attention · {completed.length} completed · all customers · earliest pickup first
          </p>
        </div>
        {onSearch && (
          <div className="flex items-center gap-2 flex-1 min-w-[200px] max-w-md">
            <input
              type="text"
              value={searchQuery}
              onChange={event => onSearch(event.target.value)}
              placeholder="🔍 Find a booked load: load #, city, driver, truck..."
              aria-label="Find a booked load"
              className="w-full bg-[#0b132b] border-2 border-yellow-400/70 rounded-lg px-3 py-1.5 text-sm text-white placeholder-gray-400 outline-none focus:border-yellow-300"
            />
            {query && (
              <button type="button" onClick={() => onSearch('')} title="Clear the search" className="bg-slate-700 hover:bg-slate-600 text-white text-xs px-2 py-1.5 rounded cursor-pointer">✕</button>
            )}
          </div>
        )}
        <button type="button" onClick={onBack} className="bg-slate-700 hover:bg-slate-600 text-white text-xs px-3 py-1.5 rounded font-semibold cursor-pointer">
          ← Back to loads
        </button>
      </div>
      {emails && (() => {
        // Waiting emails with no load card below (the toolbar button counts them too).
        const loose = draftsWithoutCard(emails.drafts, entries);
        if (!loose.length) return null;
        const groups = [...new Map(loose.map(draft => [`${draft.customer}|${draft.loadId}`, draft])).values()];
        return (
          <div data-email-draft="waiting" className="rounded-lg border-2 border-amber-400 p-3 bg-[#1f1a0d]" aria-label="Emails for loads not on this list">
            <p className="text-sm font-bold text-amber-200">✉ Emails waiting for loads not on this list ({loose.length})</p>
            <p className="text-xs text-gray-300">The load is completed, back to OPEN, or no longer booked here. Send it or skip it.</p>
            {groups.map(({ customer, loadId }) => (
              <div key={`loose-${customer}|${loadId}`} className="mt-2">
                <p className="text-xs text-gray-300">
                  <span className="text-gray-400">{customer}</span>{' · '}
                  <button type="button" onClick={() => onOpen(customer, loadId)} className="font-bold text-white hover:underline cursor-pointer">#{loadId}</button>
                </p>
                <LoadEmailBox
                  drafts={loose.filter(draft => draft.customer === customer && String(draft.loadId) === String(loadId))}
                  replies={[]}
                  onChangeText={emails.onChangeText}
                  onChangeManual={emails.onChangeManual}
                  onSend={emails.onSend}
                  onSkip={emails.onSkip}
                  onDismissReply={emails.onDismissReply}
                />
              </div>
            ))}
          </div>
        );
      })()}
      {(() => {
        const old = oldDeliveredLoads(entries, now);
        if (old.length < 2) return null;
        return (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-600 p-3 bg-[#121829]" aria-label="Old delivered loads">
            <p className="text-xs text-gray-200">
              🧹 {old.length} loads were delivered more than {OLD_DELIVERED_DAYS} days ago and have no POD recorded.
            </p>
            <button
              type="button"
              onClick={() => {
                if (!window.confirm(`Move these ${old.length} delivered loads to Completed? Their POD reminders stop. Nothing is emailed, and each one has a "Back to booked" button.`)) return;
                const at = new Date().toISOString();
                old.forEach(({ customer, load }) => onUpdate(customer, load.id, {
                  ...load, paperworkReceivedAt: at, paperworkDone: true,
                  notes: [load.notes, `Cleared to Completed: delivered more than ${OLD_DELIVERED_DAYS} days ago, no POD recorded`].filter(Boolean).join('\n')
                }));
              }}
              title="Moves them to Completed and stops their POD reminders. Asks first. Nothing is emailed."
              className="bg-slate-700 hover:bg-slate-600 text-white text-xs px-3 rounded font-semibold cursor-pointer"
              style={{ minHeight: 38 }}
            >
              Clear old delivered loads
            </button>
          </div>
        );
      })()}
      {emails && emails.replies.some(reply => !reply.loadId) && (
        <div className="rounded-lg border border-sky-500 p-3 bg-[#121829]">
          <p className="text-sm font-bold text-sky-200">💬 Driver replies on loads not booked in the TMS</p>
          {emails.replies.filter(reply => !reply.loadId).map(reply => (
            <p key={`fb-${reply.id}`} className="text-xs text-gray-300 mt-1">Freight bill {reply.freightBill}</p>
          ))}
          <LoadEmailBox drafts={[]} replies={emails.replies.filter(reply => !reply.loadId)} onDismissReply={emails.onDismissReply} />
        </div>
      )}
      {problems.length > 0 && (
        <div className="rounded-lg border-2 border-red-500 p-3 bg-red-950/30" aria-label="Tracking problems">
          <p className="text-sm font-bold text-red-200">🚨 Tracking problems ({problems.length} load{problems.length === 1 ? '' : 's'})</p>
          <div className="flex flex-col gap-1.5 mt-2">
            {problems.map(({ customer, load, issues }) => (
              <div key={`problem-${customer}|${load.id}`} className="flex flex-wrap items-center gap-2 text-xs bg-[#121829] rounded px-2 py-1.5">
                <button type="button" onClick={() => onOpen(customer, load.id)} className="font-bold text-white hover:underline cursor-pointer" style={{ minHeight: 32 }}>
                  #{load.id} {load.origCity} → {load.destCity}
                </button>
                <span className="text-gray-400">{customer} · {load.driver || 'no driver'}</span>
                {issues.map((issue, index) => (
                  <span key={index} className={issue.level === 'red' ? 'text-red-300' : 'text-amber-200'}>
                    {issue.level === 'red' ? '🔴' : '🟡'} {issue.text}
                    {issue.fix === 'resendLink' && (
                      <button type="button" onClick={() => onUpdate(customer, load.id, offerTrackingLinkAgain(load))}
                        className="ml-2 bg-sky-700 hover:bg-sky-600 text-white px-2 rounded cursor-pointer" style={{ minHeight: 32 }}>✉ Send tracking link</button>
                    )}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
      {query && (
        <p role="status" className={`text-sm font-semibold rounded-lg px-4 py-2 border ${matchCount ? 'bg-yellow-400/15 border-yellow-400 text-yellow-200' : 'bg-red-900/30 border-red-500 text-red-200'}`}>
          {matchCount
            ? `🔎 ${matchCount} booked load${matchCount === 1 ? '' : 's'} match "${query}" (highlighted in yellow, shown first)`
            : `No booked load matches "${query}". Check the spelling, or try the load #, driver or truck.`}
        </p>
      )}
      {entries.length === 0 && (
        <p className="text-sm text-gray-300 bg-[#121829] border border-[#1c2541] rounded-lg p-6 text-center">
          No booked loads yet. Open a load, enter the driver, and click 📦 Book Load.
        </p>
      )}
      {entries.map(({ customer, load }) => {
        const stage = load.trackingStage || 'Booked';
        const alert = getTrackingAlert(load, now);
        const lastCall = getLastCheckCall(load);
        const delivered = stage === 'Delivered';
        const phone = phoneDigits(load.driverPhone);
        const matched = isMatch(load);
        return (
          <div
            key={`${customer}|${load.id}`}
            data-booked-load={load.id}
            data-search-match={matched ? 'true' : undefined}
            className={`tms-booked-card rounded-lg border p-3 sm:p-4 bg-[#121829] ${matched ? 'border-yellow-300 ring-4 ring-yellow-300/80 shadow-[0_0_24px_rgba(253,224,71,0.45)]' : alert?.level === 'late' ? 'border-red-500' : alert?.level === 'due' ? 'border-amber-400' : delivered ? 'border-[#1c2541] opacity-60' : 'border-purple-500/50'}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] text-gray-400">
                  {matched && <span className="mr-2 bg-yellow-300 text-black font-bold px-1.5 py-0.5 rounded">🔎 Match</span>}
                  {customer}
                </p>
                <button type="button" onClick={() => onOpen(customer, load.id)} title="Open this load" className="text-white font-bold text-sm hover:underline cursor-pointer">
                  #{load.id}
                </button>
                <p className="text-sm text-white">{load.origCity}, {load.origSt} → {load.destCity}, {load.destSt}</p>
                <p className="text-[11px] text-gray-300">PU {load.pickupTime || '—'} · DEL {load.deliveryTime || '—'}{load.rateInput ? ` · $${load.rateInput}` : ''}</p>
              </div>
              <div className="text-sm text-white">
                <p className="font-semibold">🚚 {load.driver || 'No driver'}</p>
                <p className="text-[11px] text-gray-300">Truck {load.truck || '—'} · Trailer {load.trailer || '—'}{load.pickupEta ? ` · PU ETA ${load.pickupEta}` : ''}{load.emptyLocation ? ` · Empty ${load.emptyLocation}` : ''}</p>
                {phone ? (
                  <p className="tms-booked-actions flex flex-wrap gap-2 mt-1">
                    <a href={`tel:${phone}`} className="bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] px-2 py-0.5 rounded font-semibold">📞 Call {load.driverPhone}</a>
                    <button
                      type="button"
                      onClick={event => { void openDriverText(event, load, customer); }}
                      title={`Opens Google Voice with this text copied:\n\n${buildDriverText(load, customer, now)}`}
                      className="bg-sky-700 hover:bg-sky-600 text-white text-[11px] px-2 py-0.5 rounded font-semibold cursor-pointer"
                    >
                      💬 Text (Google Voice)
                    </button>
                  </p>
                ) : <p className="text-[11px] text-amber-300 mt-1">No driver phone on file</p>}
                {/* 📱 Did today's text reach the driver's phone (src/lib/textDelivery.js, 12/15)? */}
                {loadTextLines(textDelivery, customer, load).map((item, index) => (
                  <p key={index} data-text-delivery={item.state} className={`text-[11px] mt-1 font-semibold ${item.state === 'delivered' ? 'text-emerald-300' : item.state === 'failed' ? 'text-red-300' : 'text-amber-200'}`}>
                    {item.state === 'delivered' ? '✅' : item.state === 'failed' ? '🔴' : '🕓'} {item.line}
                  </p>
                ))}
              </div>
              <div className="tms-booked-side flex flex-col items-start sm:items-end gap-1 w-full sm:w-auto">
                <label className="text-[11px] text-gray-400" htmlFor={`stage-${customer}-${load.id}`}>Stage</label>
                <select
                  id={`stage-${customer}-${load.id}`}
                  value={stage}
                  onChange={event => onUpdate(customer, load.id, logCheckCall(load, { stage: event.target.value, note: `Stage: ${event.target.value}` }))}
                  className="bg-[#0b132b] border border-[#1c2541] rounded p-1 text-xs text-white"
                >
                  {trackingStages.map(option => <option key={option} value={option}>{option}</option>)}
                </select>
                {alert && (
                  <span role="alert" className={`text-[11px] px-2 py-0.5 rounded font-bold ${alert.level === 'late' ? 'bg-red-600 text-white' : 'bg-amber-400 text-black'}`}>
                    {alert.level === 'late' ? '⚠ ' : '⏰ '}{alert.text}
                  </span>
                )}
                {(() => {
                  const tracking = getTruckerToolsStatus(load, customer);
                  if (!tracking) return null;
                  const tone = tracking.level === 'ok' ? 'bg-emerald-700 text-white' : tracking.level === 'late' ? 'bg-red-600 text-white' : 'bg-amber-400 text-black';
                  return (
                    <>
                      <span data-tracking-status={tracking.level} className={`text-[11px] px-2 py-0.5 rounded font-bold mt-1 max-w-[320px] text-right ${tone}`}>
                        {tracking.level === 'ok' ? '✅ ' : tracking.level === 'late' ? '⚠ ' : '⏳ '}{tracking.text}
                      </span>
                      {!load.trackingStartedAt && (
                        <button
                          type="button"
                          onClick={() => onUpdate(customer, load.id, markTrackingStarted(load, new Date().toISOString(), { byHand: true }))}
                          title="The driver is tracking but no Trucker Tools email came: stop the reminder emails. Nothing is emailed."
                          className="bg-slate-700 hover:bg-slate-600 text-white text-[11px] px-2 py-0.5 rounded font-semibold cursor-pointer"
                        >
                          Mark tracking started
                        </button>
                      )}
                    </>
                  );
                })()}
                {delivered && (() => {
                  const paperwork = getPaperworkStatus(load, now);
                  const tone = paperwork.level === 'ok' ? 'bg-emerald-700 text-white' : paperwork.level === 'late' ? 'bg-red-600 text-white' : paperwork.level === 'due' ? 'bg-amber-400 text-black' : 'bg-slate-600 text-white';
                  return (
                    <>
                      <span className={`text-[11px] px-2 py-0.5 rounded font-bold mt-1 max-w-[320px] text-right ${tone}`}>
                        {paperwork.level === 'ok' ? '✅ ' : '📄 '}{paperwork.text}
                      </span>
                      {!load.paperworkReceivedAt && (
                        <button
                          type="button"
                          onClick={() => onUpdate(customer, load.id, {
                            ...load, paperworkReceivedAt: new Date().toISOString(), paperworkDone: true,
                            notes: [load.notes, 'Paperwork marked received by hand'].filter(Boolean).join('\n')
                          })}
                          title="You got the POD another way (text, fax): stop the daily reminders and move this load to Completed. Nothing is emailed."
                          className="bg-slate-700 hover:bg-slate-600 text-white text-[11px] px-2 py-0.5 rounded font-semibold cursor-pointer"
                        >
                          Mark paperwork received
                        </button>
                      )}
                    </>
                  );
                })()}
                <div className="flex flex-wrap gap-1 mt-1">
                  <button type="button" onClick={() => onOpen(customer, load.id)} title="Open this load to change the rate, dates or driver" className="bg-slate-700 hover:bg-slate-600 text-white text-[11px] px-2 py-0.5 rounded font-semibold cursor-pointer">
                    ✏️ Edit load
                  </button>
                  {onRemoveCapacity && (
                    <button type="button" onClick={() => onRemoveCapacity(customer, load.id)} title="Clear the driver, truck and trailer and move this load back to OPEN" className="bg-amber-600 hover:bg-amber-500 text-white text-[11px] px-2 py-0.5 rounded font-semibold cursor-pointer">
                      ↩ Remove capacity
                    </button>
                  )}
                  {emails?.onCompose && (
                    <button type="button" onClick={() => emails.onCompose(customer, load)} title="Write your own update to the customer (with the real time) and send it reply-all on their email thread" className="bg-sky-700 hover:bg-sky-600 text-white text-[11px] px-2 py-0.5 rounded font-semibold cursor-pointer">
                      ✉ Customer update
                    </button>
                  )}
                </div>
              </div>
            </div>
            {emails && (
              <LoadEmailBox
                drafts={emails.drafts.filter(draft => draft.customer === customer && String(draft.loadId) === String(load.id))}
                replies={emails.replies.filter(reply => reply.customer === customer && String(reply.loadId) === String(load.id))}
                onChangeText={emails.onChangeText}
                onChangeManual={emails.onChangeManual}
                onSend={emails.onSend}
                onSkip={emails.onSkip}
                onDismissReply={emails.onDismissReply}
              />
            )}
            <form
              className="tms-checkcall flex gap-2 mt-3"
              onSubmit={event => {
                event.preventDefault();
                const form = event.currentTarget;
                const note = String(form.elements.note.value || '').trim();
                if (!note) return;
                const updated = logCheckCall(load, { stage, note });
                updated.checkCalls[updated.checkCalls.length - 1].customerEmailPending = true;
                onUpdate(customer, load.id, updated);
                form.reset();
              }}
            >
              <input name="note" type="text" placeholder="Check call note (location, ETA, issues)…" className="min-w-0 flex-1 bg-[#0b132b] border border-[#1c2541] rounded p-1.5 text-xs text-white" />
              <button type="submit" className="bg-purple-600 hover:bg-purple-500 text-white text-xs px-3 rounded font-semibold cursor-pointer">Log check call</button>
            </form>
            <p className="text-[11px] text-gray-300 mt-2">
              {lastCall
                ? `Last update ${formatCheckTime(lastCall.at)} · ${lastCall.stage}${lastCall.note ? ` · ${lastCall.note}` : ''}`
                : `Booked ${formatCheckTime(load.bookedAt) || ''} · no check calls yet`}
            </p>
          </div>
        );
      })}
      {completed.length > 0 && (
        <details
          key={completedMatches.length ? 'completed-open' : 'completed'}
          open={completedMatches.length > 0}
          className="rounded-lg border border-emerald-700/60 bg-[#0f1a24] p-3"
          aria-label="Completed loads"
        >
          <summary className="cursor-pointer text-sm font-bold text-emerald-200">
            ✅ Completed: delivered, paperwork received ({completed.length})
          </summary>
          <div className="flex flex-col gap-1 mt-2">
            {completed.map(({ customer, load }) => {
              const matched = isMatch(load);
              return (
                <div
                  key={`done-${customer}|${load.id}`}
                  data-booked-load={load.id}
                  data-search-match={matched ? 'true' : undefined}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded px-3 py-2 text-xs border ${matched ? 'border-yellow-300 ring-2 ring-yellow-300/80 bg-yellow-400/10' : 'border-[#1c2541] bg-[#121829]'}`}
                >
                  <span className="text-gray-200">
                    {matched && <span className="mr-2 bg-yellow-300 text-black font-bold px-1.5 py-0.5 rounded">🔎 Match</span>}
                    <span className="text-gray-400">{customer}</span>{' · '}
                    <button type="button" onClick={() => onOpen(customer, load.id)} className="font-bold text-white hover:underline cursor-pointer">#{load.id}</button>
                    {' · '}{load.origCity}, {load.origSt} → {load.destCity}, {load.destSt}
                    {' · '}🚚 {load.driver || 'No driver'}{load.truck ? ` (${load.truck})` : ''}
                    {' · '}paperwork {formatCheckTime(load.paperworkReceivedAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdate(customer, load.id, { ...load, paperworkReceivedAt: '', paperworkDone: false })}
                    title="Paperwork not in after all: put this load back on the Booked Loads list"
                    className="bg-slate-700 hover:bg-slate-600 text-white text-[11px] px-2 py-0.5 rounded font-semibold cursor-pointer"
                  >
                    ↩ Back to booked
                  </button>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}

// Long random code for a load's public driver link (not guessable).
function createInquiryToken() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Driver links always point at the live site, even when the TMS runs on this
// computer (a localhost link only works on your own PC). Override with
// VITE_PUBLIC_SITE_URL if the site address ever changes.
const publicSiteUrl = String(
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_PUBLIC_SITE_URL) || 'https://landstar-tms-reading-cffe.vercel.app'
).replace(/\/+$/, '');

function getInquiryUrl(token, siteUrl = publicSiteUrl) {
  return `${String(siteUrl).replace(/\/+$/, '')}/i/${token}`;
}

// What goes in Landstar column AA. The bulk upload treats it as a comment CODE: anything
// that is not exactly one of Landstar's standard comments fails the whole posting
// ("Comment Code Not Found"). So only a standard comment is sent, spelled the way
// Landstar has it; free text and links are left out.
function getLandstarExportComment(load) {
  const comment = String(load?.landstarComment || '').trim().toLowerCase();
  return landstarCommentOptions.find(option => option.toLowerCase() === comment) || '';
}

// Full-height list: hides everything above the load list (logo, tools, customers,
// filters) so the loads fill the whole sidebar. Remembered per browser.
const listFocusKey = 'landstar_listFocus';

// ▦ Table / ▤ Cards switch for the load list (Daniel 2026-11-27). Remembered in this browser;
// table view widens the list column (body.tms-table-view in global.css).
const listViewKey = 'landstar_listView';
function readListView() {
  try { return localStorage.getItem(listViewKey) === 'table' ? 'table' : 'cards'; } catch { return 'cards'; }
}

function ListFocusToggle() {
  const [focus, setFocus] = useState(() => {
    try { return localStorage.getItem(listFocusKey) === 'true'; } catch { return false; }
  });
  useEffect(() => {
    if (typeof document !== 'undefined') document.body.classList.toggle('tms-list-focus', focus);
    try { localStorage.setItem(listFocusKey, String(focus)); } catch { /* storage unavailable */ }
  }, [focus]);
  return (
    <button
      type="button"
      onClick={() => setFocus(on => !on)}
      aria-pressed={focus}
      title={focus ? 'Show the tools, customers and filters again' : 'Hide everything above the list so the loads fill the sidebar'}
      className="tms-list-bar-button"
    >
      {focus ? '⤡ Show controls' : '⤢ Full-height list'}
    </button>
  );
}

// The Landstar upload bot (bot/status-server.js) reports its login status on
// this computer while it runs. No answer means the bot is not running.
const BOT_STATUS_URL = 'http://127.0.0.1:47615/status';

// 🧾 Load removal log (src/lib/removalLog.js, Daniel 2026-12-17): which code changed the load list lately, and the
// list as of the last save, to see what each save took out. Records go to this computer's bot
// (GET 127.0.0.1:47615/load-removals to read them); a bot that is not running just misses them.
const ordersWriters = createWriterLog();
let lastComparedOrders = null;
const removalLogTab = Math.random().toString(36).slice(2, 8);
const notedSetters = new WeakMap();
// The AMERI tender check of the latest render (no hook: the App test harness counts hooks by position).
const ameriTendersRef = { current: null };
const trafficTechRef = { current: null };
function noteOrdersSetter(setter) {
  if (typeof setter !== 'function') return setter;
  if (!notedSetters.has(setter)) {
    notedSetters.set(setter, next => {
      ordersWriters.note('set', new Error().stack);
      return setter(next);
    });
  }
  return notedSetters.get(setter);
}
function logLoadRemovals(nextOrders, { saveStack = '', via = 'save', userId = null } = {}) {
  const previous = lastComparedOrders;
  lastComparedOrders = nextOrders;
  if (!previous || previous === nextOrders) return;
  try {
    const removed = findRemovedLoads(previous, nextOrders);
    if (!removed.length) { ordersWriters.take(); return; }
    const record = buildRemovalRecord({
      removed,
      writers: ordersWriters.take(),
      saveStack,
      via,
      session: { host: typeof location !== 'undefined' ? location.host : '', user: String(userId || '').slice(0, 8), tab: removalLogTab }
    });
    if (!record) return;
    console.warn(`🧾 ${record.count} load(s) left the TMS (${record.posted} posted):`, record);
    fetch('http://127.0.0.1:47615/load-removals', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record), keepalive: JSON.stringify(record).length < 60000
    }).catch(() => { /* the bot is not running here */ });
  } catch (error) {
    console.error('Removal log:', error);
  }
}

// More removals than this from one import, and over half the customer's posted loads, needs a yes.
const LARGE_DROP_MIN = 10;

// One export at a time (see handleExportToLandstar). Outside the App so it never shifts App state.
const exportGuard = { running: false, finishedAt: 0 };
// The newest "post a booked load first" starter (App.jsx startPostFirst), for the bot-result listener
// that is set up once.
const bookingPostLatest = { start: null };
// Accounts whose new chat list waits to be exported, oldest first (see queueAutoExport).
const autoExportQueue = [];
// RXO posting stopped? (read by the repost loop, which lives in an older effect).
const rxoPostingLatest = { stopped: true };
// Loads to export for an account in the line (only these, not the whole list): account -> [ids].
const autoExportIds = new Map();
// When each SNB list last came in tagged, and whether the one-time clean-up ran (src/lib/snbLists.js).
const SNB_LISTS_SEEN_KEY = 'landstar_snbListsSeen';
const EXPORT_REPEAT_MS = 15 * 1000;

// The LANDSTAR ERROR badge shows until the load is exported again after the error.
// Where a load stands on Landstar (Daniel 2026-11-27: posted loads now stay OPEN, so which ones
// have errors and which were never posted must show at a glance): 'error' (Landstar rejected
// it, or the export failed and it has not exported since), 'posted', 'unposted', or '' (booked).
// Posted only once the bot confirms Landstar took the upload (Daniel 2026-11-27): until then
// 'sent' (with the bot), and 'error' when no confirmation comes within 3 hours. Only the TMS
// on the bot computer gets confirmations; elsewhere (or with an older bot) exported = posted.
const POSTING_CONFIRM_LIMIT_MS = 3 * 60 * 60 * 1000;
const postedConfirmations = { supported: true, since: 0, keys: new Map() };
const usesPostingConfirmations = () => canStartBotHere() && postedConfirmations.supported;

// The bot's ledger key for a posting: origin ZIP | destination ZIP | pickup thru | weight.
function landstarPostingKey(posting) {
  const zip = value => {
    const text = String(value ?? '').trim().toUpperCase();
    return /^\d{1,5}$/.test(text) ? text.padStart(5, '0') : text;
  };
  return [zip(posting?.originZip), zip(posting?.destZip), String(posting?.pickupThru || '').trim(), Number(posting?.weight) || 0].join('|');
}

function getPostingState(load, now = Date.now()) {
  if (!load || load.status === 'BOOKED' || load.coveredAt) return '';
  const exportedAt = Date.parse(load.landstarExportedAt || '');
  const exportErrorOpen = load.exportError && !(Number.isFinite(exportedAt) && exportedAt > Date.parse(load.exportError.at));
  if (hasOpenLandstarError(load) || exportErrorOpen) return 'error';
  if (!Number.isFinite(exportedAt)) return 'unposted';
  // The live board (src/lib/boardPostings.js): gone from Landstar since its export -> not posted.
  if (load.landstarOffBoardAt && Date.parse(load.landstarOffBoardAt) > exportedAt) return 'unposted';
  if (load.landstarLoadId || load.landstarConfirmedAt || !usesPostingConfirmations()) return 'posted';
  return now - exportedAt > POSTING_CONFIRM_LIMIT_MS ? 'error' : 'sent';
}

function getPostingErrorText(load) {
  if (hasOpenLandstarError(load)) return `Landstar rejected this posting: ${(load.landstarError.reasons || []).join('; ') || 'no reason given'}. Fix the load and export it again.`;
  if (load?.exportError) return `Not exported: ${load.exportError.message}`;
  if (load?.landstarExportedAt && !load.landstarConfirmedAt) return `Sent to the bot ${new Date(load.landstarExportedAt).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}, but Landstar never confirmed it. Check Bulk Postings, or export it again.`;
  return '';
}

// ---------- Paramount tracking emails ----------
// Booked Paramount loads (Para 1522166 - ATZ and - ATZ H): the bot reads Clarity for the
// tracking link, pickup ETA and shipper arrival/departure (bot/clarity.js); the TMS replies
// all on Paramount's "Rate Confirmation for order: <order#>" email with them
// (/api/paramount-email), and flags replies from Paramount. The first few emails wait for
// a Send click; after that they go out on their own.
const BOT_TRACKING_URL = 'http://127.0.0.1:47615/tracking';
const PARAMOUNT_EMAIL_URL = '/api/paramount-email';

// info: the Clarity result ("arrived at the shipper" may go by itself once the truck's GPS confirms it).
const paramountMaySendItself = (kind, info) => !mustAskBeforeSending(kind, info) && readParamountApprovedCount() >= PARAMOUNT_AUTO_SEND_AFTER;
// Coolmore (Daniel 2026-12-10: "COOLM tracked just like Paramount and RXO"): its own count, so its
// first emails wait for Send whatever Paramount's count is; notes on the load name Coolmore.
const trackingApprovedKey = customer => (isNtgAccount(customer) ? ntgApprovedKey : isCoolmAccount(customer) ? coolmApprovedKey : paramountApprovedKey);
const trackingMaySendItself = (kind, customer, info) => !mustAskBeforeSending(kind, info) && readApprovedCount(trackingApprovedKey(customer)) >= PARAMOUNT_AUTO_SEND_AFTER;
const trackingNoteName = customer => (isLaneTrackingAccount(customer) ? { customerName: laneTrackingName(customer) } : {});
// The App's latest loads/profile for the email timers, and drafts already being handled.
const paramountLatest = {};
// Booked loads whose carrier pay was typed after the bot refused them (src/app/payRetry.js): key -> 'waiting' | 'sent'.
const payRetries = new Map();
// A chat list is importing (Daniel 2026-11-30): the next list waits until it is saved. Lists for the
// same account (lowes and $$ both go to SNB) imported side by side replaced each other's loads.
const chatImportGuard = { running: false };
// Daniel at work (12/17: "every time I'm working on a load I get an import or an export, it takes me off the load"): the last
// key, click or scroll. Automatic imports and exports wait until he has been still for USER_IDLE_MS, and afterwards the TMS goes
// back to the account, load and screen he was on.
const userActivity = { at: 0 };
const USER_IDLE_MS = 20 * 1000;
// On the document (the window's own listeners are kept to what the TMS cleans up).
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  ['keydown', 'mousedown', 'wheel', 'touchstart', 'input'].forEach(type => document.addEventListener(type, () => { userActivity.at = Date.now(); }, { capture: true, passive: true }));
}
const userIsBusy = () => Date.now() - userActivity.at < USER_IDLE_MS;
// Bots on another computer (Daniel 2026-12-04): the TMS server there says so (/api/server-info,
// TMS_SERVE_LAN=1), and exports are saved on it instead of downloaded here. Asked on every export
// (cheap), so switching computers needs no reload. The website has no such server: false.
async function getServerExportMode() {
  if (typeof window === 'undefined' || !['127.0.0.1', 'localhost'].includes(window.location?.hostname)) return false;
  try {
    const info = await fetch('/api/server-info', { cache: 'no-store', signal: AbortSignal.timeout(3000) }).then(r => (r.ok ? r.json() : {}));
    return info?.exportsToServer === true;
  } catch {
    return false;
  }
}
// manual: Daniel clicked Export himself (not an auto-export): such a file may post a load ATZ already
// has (Daniel 2026-12-09: "if I manually post it, yes you can go over ATZ"; bot/manual-exports.js).
async function saveExportOnServer(blob, name, { manual = false } = {}) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const response = await fetch('/api/save-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, data: btoa(binary), ...(manual ? { manual: true } : {}) }), signal: AbortSignal.timeout(30000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error(result.error || `HTTP ${response.status}`);
  return result;
}
const paramountBusy = new Set();
// 🔁 Freight bill sync: when each change was first seen ("customer|load|step" -> { key, at }), so it is sent after a minute unchanged.
const freightBillSyncSeen = new Map();
// Clarity results already handed to the App (the bot repeats them on every status check).
const paramountResultSeen = new Map();
// When the bot last read each load in Clarity ("customer|load" -> time). The time saved on the
// load only moves when something changed, so a parked truck looked "not checked in the last 30
// minutes" and got no daily location update (2026-12-08).
const trackingCheckedAt = new Map();
const freshTracking = (customer, load) => {
  const saved = load?.paramountTracking || {};
  const latest = trackingCheckedAt.get(`${customer}|${load?.id}`);
  return latest ? { ...saved, checkedAt: Math.max(latest, Number(saved.checkedAt) || 0) } : saved;
};
// A daily update that could not be sent (usually no customer email chain) is tried again
// DAILY_RETRY_MS later, not on every check.
const DAILY_RETRY_MS = 30 * 60 * 1000;
const dailyRetryAt = new Map();
// Duplicated freight bills already shown as a banner (the helper repeats them while they exist).
const duplicateBillSeen = new Map();
const refreshIssueSeen = new Map();
// The fuel surcharge email last applied (Gmail message id).
const fuelEmailSeenKey = 'landstar_fuelEmailSeen';
// Freight bills from recent BCO Load Detail emails (refreshed every few minutes).
const bcoBillsCache = { at: 0, bills: [] };
const carrierBillsCache = { at: 0, bills: [] };
const truckerToolsCache = { at: 0, okAt: 0, starts: [] };
// Daniel's VIP customers (2026-11-09): a gold banner + Windows notification the moment one
// of them emails, on any thread. Heather books the Paramount loads - never miss her.
const VIP_CONTACTS = [
  { email: 'heather.locke@rlglobal.com', name: 'Heather Locke (Paramount)' }
];
const vipSeenKey = 'landstar_vipSeen';
// Driver replies must be seen right away: a Windows notification (even when the TMS tab is in the
// background), a sound, and a blinking tab title until the TMS is looked at.
function alertDriverReply(title, body, gmailThreadId, tabTitle = '💬 DRIVER REPLIED') {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const note = new Notification(title, { body, requireInteraction: true, tag: `driver-${gmailThreadId || title}` });
      note.onclick = () => {
        window.focus();
        if (gmailThreadId) window.open(`https://mail.google.com/mail/u/0/#all/${gmailThreadId}`, '_blank');
        note.close();
      };
    }
  } catch { /* the banner still shows */ }
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    const audio = new AudioContext();
    [0, 0.25, 0.5].forEach(start => {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = 880;
      gain.gain.value = 0.25;
      tone.connect(gain).connect(audio.destination);
      tone.start(audio.currentTime + start);
      tone.stop(audio.currentTime + start + 0.15);
    });
  } catch { /* no sound */ }
  if (!blinkTimer) {
    const original = document.title;
    let on = false;
    blinkTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && document.hasFocus()) {
        clearInterval(blinkTimer);
        blinkTimer = null;
        document.title = original;
        return;
      }
      on = !on;
      document.title = on ? tabTitle : original;
    }, 1000);
  }
}
let blinkTimer = null;

// Driver replies already shown for loads that aren't booked in the TMS.
const driverReplySeenKey = 'landstar_driverReplySeenIds';
function readSeenDriverReplies() {
  try { const parsed = JSON.parse(localStorage.getItem(driverReplySeenKey)); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}
function markSeenDriverReplies(ids) {
  try { localStorage.setItem(driverReplySeenKey, JSON.stringify([...readSeenDriverReplies(), ...ids].slice(-300))); } catch { /* shown again next time */ }
}

function readParamountApprovedCount() {
  try { return Number(localStorage.getItem(paramountApprovedKey)) || 0; } catch { return 0; }
}

// The website (a teammate's TMS, teammate tracking step 4, Daniel 2026-12-08): only the load's
// tracking thread and reply, from the signed-in teammate's own Gmail; every other email action is
// for the TMS computer only.
const onTmsComputer = () => typeof window === 'undefined' || ['127.0.0.1', 'localhost'].includes(window.location?.hostname);
const WEBSITE_TRACKING_ACTIONS = { thread: 'trackingThread', send: 'trackingSend' };
// AMERI carrier emails a teammate sends from their own Gmail (api/prospect-email.js, 2026-12-09).
const WEBSITE_CARRIER_ACTIONS = new Set(['carrierInquiries', 'carrierOfferSend', 'ameriAvailabilitySend', 'carrierCheck']);
async function callOwnGmailTracking(body) {
  if (WEBSITE_CARRIER_ACTIONS.has(body.action)) {
    const fields = ['action', 'threadId', 'text', 'contact', 'subject', 'mc', 'emailKey'];
    const request = Object.fromEntries(fields.filter(key => body[key] !== undefined).map(key => [key, body[key]]));
    const response = await fetch('/api/prospect-email', { method: 'POST', headers: await signedInJsonHeaders(), body: JSON.stringify(request) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || `Email request failed (HTTP ${response.status}).`);
      if (result.emailRecord) error.emailRecord = result.emailRecord;
      throw error;
    }
    return result;
  }
  const action = WEBSITE_TRACKING_ACTIONS[body.action];
  if (!action) throw new Error('This email is sent only from the TMS computer.');
  const request = {
    action, orderNumber: body.orderNumber, ...(body.broker === 'rxo' ? { broker: 'rxo' } : {}),
    ...(body.since ? { since: body.since } : {}), ...(action === 'trackingSend' ? { text: body.text, emailKey: body.emailKey } : {})
  };
  const response = await fetch('/api/prospect-email', { method: 'POST', headers: await signedInJsonHeaders(), body: JSON.stringify(request) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || `Email request failed (HTTP ${response.status}).`);
    if (result.emailRecord) error.emailRecord = result.emailRecord;
    throw error;
  }
  return result;
}

// The week's fuel to every teammate (api/_lib/teamFuel.js through the TMS computer's server).
const teamFuelSentKey = 'landstar_teamFuelSentFor';
async function pushFuelToTeam(messageId, rates, date = '') {
  try { if (localStorage.getItem(teamFuelSentKey) === messageId) return; } catch { /* send it */ }
  try {
    const result = await callParamountEmail({ action: 'teamFuel', rates });
    if (result.failed?.length) throw new Error(`${result.failed.length} teammate(s) could not be updated; trying again at the next fuel check`);
    try { localStorage.setItem(teamFuelSentKey, messageId); } catch { /* sent again next time: no change for anyone */ }
    if (result.updated?.length) console.log(`Fuel ${date} sent to ${result.updated.length} teammate(s).`);
  } catch (error) {
    console.warn('Could not send the fuel to teammates:', error.message);
  }
}

async function callParamountEmail(body) {
  if (!onTmsComputer()) return callOwnGmailTracking(body);
  const response = await fetch(PARAMOUNT_EMAIL_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || `Email request failed (HTTP ${response.status}).`);
    // Refused by the email record (bot/email-record.js): 'sent', 'skipped', 'sending' or 'unknown'.
    if (result.emailRecord) error.emailRecord = result.emailRecord;
    throw error;
  }
  return result;
}

// Outgoing tracking emails go a few seconds apart so a batch doesn't hit Gmail's per-minute limit.
const spacedEmailSend = createSendSpacer();

// Tells the email record that Daniel chose "Don't send", so no sender sends it later.
function recordSkippedEmail(draft) {
  if (!canStartBotHere()) {
    // A teammate's "Don't send": their own email record on the server.
    void signedInJsonHeaders().then(headers => fetch('/api/prospect-email', {
      method: 'POST', headers, body: JSON.stringify({ action: 'trackingSkip', emailKey: draft.id })
    })).catch(() => { /* the load itself still records the skip */ });
    return;
  }
  void fetch('/api/email-record', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'skip', key: draft.id, meta: emailRecordMeta(draft) })
  }).catch(() => { /* the load itself still records the skip */ });
}

// What the email record keeps about a draft, for the system check.
function emailRecordMeta(draft) {
  return { customer: draft.customer, loadId: draft.loadId, kind: draft.kind === 'driver' ? `driver ${draft.driverKind}` : draft.kind };
}

 

async function checkBeforePodRequest(load, tracking, readPaperwork = callParamountEmail) {
  if (load.paperworkReceivedAt) return { received: true, files: [] };
  const result = await readPaperwork({
    action: 'driverPaperwork', freightBill: tracking.freightBill, since: getPaperworkSince(load, tracking),
    ...(load.paperworkToken ? { uploadToken: load.paperworkToken } : {})
  });
  if (!Array.isArray(result.files)) throw new Error('Could not verify driver paperwork: invalid attachment response.');
  // saidSent: the driver wrote that it is sent, or mailed it under another subject (stops reminders).
  return { received: result.files.length > 0, files: result.files, saidSent: Boolean(result.saidSent) };
}

// ---------- Notices (instead of alert() pop-ups) ----------
const NOTICE_INFO_MS = 45 * 1000;
// Daniel 2026-11-30: "I don't always want to be clicking out all these alerts": problem notices
// and Undo offers clear themselves too (the red ACT NOW / CHECK banners stay until fixed).
const NOTICE_WARN_MS = 3 * 60 * 1000;
const UNDO_OFFER_MS = 2 * 60 * 1000;
// A message about something that went wrong or needs input stays until closed (warn); news
// and confirmations clear themselves (info).
function noticeLevel(message) {
  return /could not|couldn'?t|failed|failure|error|not saved|missing|^enter |\benter (the|a|your)\b|^select |\bselect a\b|no loads|nothing to|cannot|can'?t|isn'?t|is not|not exported|warning|⚠|refus|reject|invalid|already exists|skipped/i
    .test(String(message || '')) ? 'warn' : 'info';
}

// ---------- Google Chat inbox (bot/chat-bot.js) ----------
// The Chat bot saves new pictures and spreadsheets from Daniel's Google Chat groups (Para
// lists; RXO's LANDJA.18, which sends Excel load lists). The TMS checks the inbox
// (GET /api/chat-inbox) and asks which account each one is for, like a Ctrl+V paste.
// A spreadsheet's account is remembered by its LIST LABEL, the message posted just above the
// file in the chat ("big list", "fbs", "reefer"). RXO's files are all named
// "allLoadsSearch_Export - <date>.xlsx", so the file name tells nothing (Daniel 2026-11-27:
// "Each list has a name on top of it"). The first time a label comes in the TMS asks which
// account; after that that label imports into that account by itself. Rules live in My
// Settings (profile.chatSheetAccounts), so they sync to the new laptop.
const chatInboxPollMs = 30 * 1000;

// ---------- MercuryGate (Landstar's TMS) for booked Paramount loads ----------
// The helper bot fills MercuryGate the way Daniel does by hand (bot/mercurygate-job.js):
// "booked": Customer Reference Number, pickup + drop from the rate confirmation PDF, special
// instructions; "pickedUp": upload the PDF as a Customer Confirmation Sheet. Loads booked before
// the bot started doing this (MERCURYGATE_FROM) were entered by hand and are left alone.
const BOT_MERCURYGATE_URL = 'http://127.0.0.1:47615/mercurygate';

const mercurygateSeenKey = 'landstar_mercurygateSeenAt';

const rxoHandledKey = 'landstar_rxoHandledRequests';

function readRxoHandled() {
  try {
    const parsed = JSON.parse(localStorage.getItem(rxoHandledKey));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function markRxoHandled(messageId) {
  try { localStorage.setItem(rxoHandledKey, JSON.stringify([...readRxoHandled(), messageId].slice(-300))); } catch { /* asked again next time */ }
}

// AMERI carrier emails from DAT: offers sent/skipped and carrier answers already shown (2026-12-08).
const carrierHandledKey = 'landstar_carrierOfferHandled';
function readCarrierHandled() {
  try {
    const parsed = JSON.parse(localStorage.getItem(carrierHandledKey));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
// Who sent the AMERI list being pasted (Teresa or Tego): stamped on every load the paste adds.
const ameriListContactKey = 'landstar_ameriListContact';
function readAmeriListContact() {
  try { return ameriContactKey(localStorage.getItem(ameriListContactKey)); } catch { return ''; }
}
// A carrier's question older than this gets no automatic answer (12/14).
const CARRIER_REPLY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
function markCarrierHandled(key) {
  try { localStorage.setItem(carrierHandledKey, JSON.stringify([...readCarrierHandled(), key].slice(-500))); } catch { /* shown again next time */ }
}

// Any customer's "update?" email about a booked load (answered or skipped once, by message id).
const customerHandledKey = 'landstar_customerHandledRequests';
function readCustomerHandled() {
  try {
    const parsed = JSON.parse(localStorage.getItem(customerHandledKey));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function markCustomerHandled(messageId) {
  try { localStorage.setItem(customerHandledKey, JSON.stringify([...readCustomerHandled(), messageId].slice(-500))); } catch { /* asked again next time */ }
}

const botStatusStyles = {
  'logged-in': { label: 'Bot logged in', dot: '#22c55e', glow: '0 0 8px #22c55e' },
  uploading: { label: 'Bot uploading', dot: '#22c55e', glow: '0 0 8px #22c55e' },
  'signing-in': { label: 'Bot signing in…', dot: '#facc15', glow: '0 0 8px #facc15' },
  starting: { label: 'Bot starting…', dot: '#facc15', glow: '0 0 8px #facc15' },
  off: { label: 'Bot off', dot: '#64748b', glow: 'none' }
};

// The local TMS (npm run dev) can start the bot; the live site can only show its status.
const BOT_START_URL = '/api/bot/start';
const BOT_START_GRACE_MS = 45_000;

// Whether this computer's bot runs, as the light below last saw it (for a teammate's automatic
// exports: src/lib/teamAutoExport.js holdTeamExport). everOn is remembered in this browser.
const BOT_SEEN_ON_KEY = 'landstar_botSeenOn';
const teamBotSeen = { state: '', everOn: false, told: false };
try { teamBotSeen.everOn = localStorage.getItem(BOT_SEEN_ON_KEY) === '1'; } catch { /* no storage */ }
function noteTeamBot(state) {
  teamBotSeen.state = String(state || 'off');
  if (teamBotSeen.state !== 'off' && !teamBotSeen.everOn) {
    teamBotSeen.everOn = true;
    try { localStorage.setItem(BOT_SEEN_ON_KEY, '1'); } catch { /* remembered for this visit only */ }
  }
}

export function BotStatusLight() {
  const [status, setStatus] = useState({ state: 'off', message: 'Upload bot is not running' });
  const startRequestedAt = useRef(0);
  const offStatus = () => (Date.now() - startRequestedAt.current < BOT_START_GRACE_MS
    ? { state: 'starting', message: 'Opening the bot window…' }
    : { state: 'off', message: 'Upload bot is not running' });
  useEffect(() => {
    // On the shared website the light shows the bot running on THIS person's computer (the bot
    // answers 127.0.0.1 with CORS); it only reads its status there, never hands it any work.
    const showOnly = !canStartBotHere();
    let cancelled = false;
    const check = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        const response = await fetch(`${BOT_STATUS_URL}?removalsSince=${readRemovalSeenAt()}`, { cache: 'no-store', signal: controller.signal });
        const next = await response.json();
        if (!cancelled) setStatus(botStatusStyles[next.state] ? next : offStatus());
        noteTeamBot(botStatusStyles[next.state] ? next.state : 'off');
        // Rates the bot raised on Landstar -> the load's rate and the ⬆ RAISED badge (one event per
        // batch). A teammate's TMS too (Daniel 2026-12-07: ATZ showed no banners for raises).
        const raises = takeNewRateRaises(next.rateRaises);
        if (raises.length) window.dispatchEvent(new CustomEvent('landstar-rate-raises', { detail: raises }));
        // Removal results -> RMOV / NOT REMOVED on the loads. A teammate's TMS too (Daniel 2026-12-07:
        // their covered loads stayed at "SENT TO REMOVAL BOT" after the bot took them off).
        const removals = takeNewRemovalResults(next.removalResults);
        if (removals.length) window.dispatchEvent(new CustomEvent('landstar-removal-results', { detail: removals }));
        // Assign Capacity results for booked loads: the TMS adds them to the load's notes. A
        // teammate's TMS too (Daniel 2026-12-07: their bookings never showed "Landstar: Assigned").
        takeNewAssignResults(next.assignResults).forEach(result => {
          window.dispatchEvent(new CustomEvent('landstar-assign-result', { detail: result }));
        });
        if (showOnly) return;
        // Landstar's (PCMiler) miles the bot used for "Bill as Miles" -> the loads and the lane memory.
        const landstarMiles = takeNewLandstarMiles(next.landstarMiles);
        if (landstarMiles.length) window.dispatchEvent(new CustomEvent('landstar-miles', { detail: landstarMiles }));
        // Bulk Postings error drafts the bot deleted -> a banner and a badge on the load.
        const errorDrafts = takeNewErrorDrafts(next.errorDrafts);
        if (errorDrafts.length) window.dispatchEvent(new CustomEvent('landstar-error-drafts', { detail: errorDrafts }));
        // MercuryGate results (helper bot) -> load notes.
        let mgSeen = 0;
        try { mgSeen = Number(localStorage.getItem(mercurygateSeenKey)) || 0; } catch { /* first time */ }
        const mgFresh = (Array.isArray(next.mercurygateResults) ? next.mercurygateResults : [])// (a practice run of the RXO reference shows too: it is how Daniel sees what the bot would type)
          // Para accept results too (12/17: 2296909's "could not accept" never reached the TMS, so its card stayed hidden).
          .filter(result => Number(result.at) > mgSeen && (result.mode === 'save' || result.step === 'reference' || result.step === 'delivery' || result.step === 'paraAccept'));
        if (mgFresh.length) {
          try { localStorage.setItem(mercurygateSeenKey, String(Math.max(...mgFresh.map(result => Number(result.at))))); } catch { /* shown again */ }
          mgFresh.forEach(result => window.dispatchEvent(new CustomEvent('landstar-mercurygate-result', { detail: result })));
        }
        // Clarity results for booked Paramount loads (tracking emails).
        (Array.isArray(next.trackingResults) ? next.trackingResults : []).forEach(result => {
          if (paramountResultSeen.get(result.key) === result.at) return;
          paramountResultSeen.set(result.key, result.at);
          window.dispatchEvent(new CustomEvent('landstar-tracking-result', { detail: result }));
        });
        // Freight bills the helper found duplicated in MercuryGate -> a warning banner.
        (Array.isArray(next.duplicateBills) ? next.duplicateBills : []).forEach(duplicate => {
          if (duplicateBillSeen.get(duplicate.bill) === duplicate.at) return;
          duplicateBillSeen.set(duplicate.bill, duplicate.at);
          window.dispatchEvent(new CustomEvent('landstar-duplicate-bill', { detail: duplicate }));
        });
        // Each important-load refresh problem is shown once (Daniel 2026-11-27: the same three
        // warnings came back every 3 seconds after ✕).
        (Array.isArray(next.postingRefresh) ? next.postingRefresh : []).forEach(issue => {
          if (refreshIssueSeen.get(issue.key) === issue.at) return;
          refreshIssueSeen.set(issue.key, issue.at);
          window.dispatchEvent(new CustomEvent('landstar-refresh-issue', { detail: issue }));
        });
      } catch {
        // Not reachable here: a teammate's bot may still report through the cloud.
        const cloud = showOnly ? await readCloudBotStatus() : null;
        if (!cancelled) setStatus(cloud && botStatusStyles[cloud.state] ? cloud : offStatus());
        noteTeamBot(cloud && botStatusStyles[cloud.state] ? cloud.state : 'off');
        // The teammate bot's raises come with its cloud report (Jorge's Chrome blocks 127.0.0.1).
        const cloudRaises = takeNewRateRaises(cloud?.raises);
        if (cloudRaises.length) window.dispatchEvent(new CustomEvent('landstar-rate-raises', { detail: cloudRaises }));
        // ...and its removal results (covered loads -> RMOV).
        const cloudRemovals = takeNewRemovalResults(cloud?.removals);
        if (cloudRemovals.length) window.dispatchEvent(new CustomEvent('landstar-removal-results', { detail: cloudRemovals }));
        // ...and its Assign Capacity results (Book Load -> "Landstar: Assigned ..." on the load).
        takeNewAssignResults(cloud?.assigns).forEach(result => {
          window.dispatchEvent(new CustomEvent('landstar-assign-result', { detail: result }));
        });
        // ...and its Clarity results for the teammate's booked loads (tracking step 1, 2026-12-08).
        (Array.isArray(cloud?.tracking) ? cloud.tracking : []).forEach(result => {
          if (paramountResultSeen.get(result.key) === result.at) return;
          paramountResultSeen.set(result.key, result.at);
          window.dispatchEvent(new CustomEvent('landstar-tracking-result', { detail: result }));
        });
      } finally {
        clearTimeout(timer);
      }
    };
    check();
    const interval = setInterval(check, 3000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);
  const startBot = async () => {
    startRequestedAt.current = Date.now();
    setStatus({ state: 'starting', message: 'Opening the bot window…' });
    try {
      const response = await fetch(BOT_START_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'The bot could not be started.');
    } catch (error) {
      startRequestedAt.current = 0;
      setStatus({ state: 'off', message: 'Upload bot is not running' });
      alert(`${error.message || 'The bot could not be started.'}\n\nYou can also double-click "Start Landstar Bot.bat" in the bot folder.`);
    }
  };
  const style = botStatusStyles[status.state] || botStatusStyles.off;
  if (!canStartBotHere()) {
    // Website: this computer's own bot, read-only. Off = not installed or not started here.
    if (status.state === 'off') {
      return (
        <span className="inline-flex flex-wrap items-center gap-1.5 text-xs normal-case tracking-normal" role="status">
          <span className="rounded border border-amber-600 bg-slate-800 px-2.5 py-1 text-amber-200"
            title="No Landstar bot is answering on this computer. Install it with the team setup file, then double-click Start Landstar Bot on the desktop.">
            Bot off on this computer
          </span>
          <span className="text-slate-300">Double-click "Start Landstar Bot" on your desktop.</span>
        </span>
      );
    }
    const detail = describeBotProgress(status);
    return (
      <span
        className="inline-flex items-center gap-1.5 bg-slate-800 text-white text-xs px-2.5 py-1 rounded font-medium normal-case tracking-normal max-w-full"
        title={[style.label, detail, 'Your Landstar bot on this computer'].filter(Boolean).join(' · ')}
        role="status"
        aria-live="polite"
      >
        <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: '50%', background: style.dot, boxShadow: style.glow, display: 'inline-block' }} />
        {style.label}
        {detail && <span className="text-slate-300 font-normal truncate max-w-[22rem]">· {detail}</span>}
      </span>
    );
  }
  const clickable = status.state === 'off' && canStartBotHere();
  const dot = (
    <span
      aria-hidden="true"
      style={{ width: 10, height: 10, borderRadius: '50%', background: style.dot, boxShadow: style.glow, display: 'inline-block' }}
    />
  );
  if (clickable) {
    return (
      <span className="inline-flex items-center gap-1.5 max-w-full">
      <LocalBotsSwitch />
      <button
        type="button"
        onClick={startBot}
        className="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs px-2.5 py-1 rounded font-medium normal-case tracking-normal cursor-pointer border border-slate-600"
        title="The upload bot is off. Click to start it (a bot window opens; log in to Landstar if asked)."
      >
        {dot}
        Bot off · Start bot
      </button>
      <RateWorkerLight />
      </span>
    );
  }
  const detail = status.state === 'off' ? '' : describeBotProgress(status);
  return (
    <span className="inline-flex items-center gap-1.5 max-w-full">
      <LocalBotsSwitch />
      <span
        className="inline-flex items-center gap-1.5 bg-slate-800 text-white text-xs px-2.5 py-1 rounded font-medium normal-case tracking-normal max-w-full"
        title={[style.label, detail].filter(Boolean).join(' · ') || status.message}
        role="status"
        aria-live="polite"
      >
        {dot}
        {style.label}
        {detail && <span className="text-slate-300 font-normal truncate max-w-[22rem]">· {detail}</span>}
      </span>
      {status.helper && <HelperBotLight helper={status.helper} />}
      <RateWorkerLight />
      {status.removal && (
        <span
          role="status"
          title={status.removal.message}
          className="inline-flex items-center bg-slate-800 text-white text-xs px-2.5 py-1 rounded"
        >
          Removals: {status.removal.state === 'off' ? 'off' : status.removal.message}
        </span>
      )}
    </span>
  );
}

// The bot light's progress line: files uploaded / still waiting, and what the bot is on.
// "Rate-checking R_X_O_2429200___ATZ_9of108" -> "12 uploaded · 94 waiting · Rate-checking file 9 of 108"
function describeBotProgress(status) {
  const parts = [];
  const progress = status?.progress;
  if (progress && (progress.uploaded > 0 || progress.waiting > 0)) {
    parts.push(`${progress.uploaded} uploaded`);
    if (progress.waiting > 0) parts.push(`${progress.waiting} waiting`);
  }
  // Export file names end in "_26of108": show that as "file 26 of 108".
  const message = String(status?.message || '').trim().replace(/\S*?(\d+)of(\d+)\b/, 'file $1 of $2');
  if (/^(Rate-checking|Uploading|Removing|Checking|Waiting for the rate worker|Uploads paused)/i.test(message)) parts.push(message);
  return parts.join(' · ');
}

// A value that changes often, kept outside a component's state. Only components that
// subscribe redraw, and an unchanged value notifies no one.
function createStatusStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    get: () => value,
    set: next => {
      if (JSON.stringify(next) === JSON.stringify(value)) return;
      value = next;
      listeners.forEach(listener => listener(value));
    },
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

// Load cards drawn at a time in the load list (more appear as you scroll).
const LOAD_LIST_PAGE = 100;

// ⚙ My Settings → Background brightness, saved on this computer.
applyBackgroundBrightness(readBackgroundBrightness());

export default function App({ sharing = null, userId = null } = {}) {
  const [brokers, setBrokers] = useState(() => {
    try {
      return normalizeBrokerList(JSON.parse(localStorage.getItem('landstar_brokers')));
    } catch (error) {
      console.error('Could not load saved customer names:', error);
      return normalizeBrokerList(null);
    }
  });
  
  const [selectedBroker, setSelectedBroker] = useState(() => {
    try {
      const savedBrokers = JSON.parse(localStorage.getItem('landstar_brokers'));
      return normalizeBrokerList(savedBrokers)[0] || 'Para 1522166 - ATZ';
    } catch (error) {
      console.error('Could not load the selected customer:', error);
      return 'Para 1522166 - ATZ';
    }
  });
  
  const [customerOrdersMap, setCustomerOrdersMapState] = useState(() => {
    try {
      return removeExpiredExportedLoads(readSavedOrders(localStorage.getItem('landstar_customerOrdersMap')));
    } catch (error) {
      console.error('Could not load saved customer loads:', error);
      return defaultCustomerDatasets;
    }
  });
  // 🧾 Every change to the load list notes which code made it (src/lib/removalLog.js, 12/17), so a save that
  // takes loads out can say what took them out. Same function every render (no extra hook).
  const setCustomerOrdersMap = noteOrdersSetter(setCustomerOrdersMapState);
  if (!lastComparedOrders) lastComparedOrders = customerOrdersMap;
  const [laneRates, setLaneRates] = useState(() => {
    try {
      const savedRates = JSON.parse(localStorage.getItem('landstar_laneRates'));
      return savedRates && typeof savedRates === 'object' && !Array.isArray(savedRates) ? savedRates : {};
    } catch (error) {
      console.error('Could not load saved lane rates:', error);
      return {};
    }
  });
  const [rateHistory, setRateHistory] = useState(() => readRateHistory());

  // One-time seed: pre-existing saved lane rates become undated history entries.
  useEffect(() => {
    if (rateHistory.length || localStorage.getItem(rateHistoryKey)) return;
    const seeded = seedRateHistoryFromLaneRates(laneRates);
    if (!seeded.length) return;
    try {
      writeSyncedKey(rateHistoryKey, JSON.stringify(seeded));
    } catch (error) {
      console.error('Could not save rate history:', error);
    }
    setRateHistory(seeded);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [exportedLoadRegistry, setExportedLoadRegistry] = useState(() => {
    try {
      const savedRegistry = JSON.parse(localStorage.getItem('landstar_exportedLoads'));
      return savedRegistry && typeof savedRegistry === 'object' && !Array.isArray(savedRegistry)
        ? savedRegistry
        : {};
    } catch (error) {
      console.error('Could not load previously exported load records:', error);
      return {};
    }
  });
  
  const orders = customerOrdersMap[selectedBroker] || [];
  const [selectedOrder, setSelectedOrder] = useState(() => orders[0] || null);

  const [filter, setFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [loadFilters, setLoadFilters] = useState({ rate: '', minMiles: '', maxMiles: '', pickupState: '', deliveryState: '', pickupDate: '', posting: '' });
  const [laneSort, setLaneSort] = useState('');
  // 🧠 Each customer keeps its own filters (Daniel 2026-12-16, "smarter"): Nolan VAN opens on With rate, RXO on what you
  // used last there. Saved on this computer. The pickup day is not kept (it is a different day tomorrow).
  // An RXO order export (loads other agents booked: it has the carrier's line haul pay) is not a
  // load list. 📂 Import Excel sends it here and it becomes the 🔥 hot lanes instead.
  const readOrderExportRows = async file => {
    await loadXlsx();
    const workbook = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', cellDates: false });
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { raw: false, defval: '' });
    const columns = rows[0] || {};
    return ['Origin - City', 'Destination - City', 'Carrier Line Haul Pay Current'].every(name => name in columns) ? rows : null;
  };
  // Reports as a TMS notice (also for Google Chat copies, LANDJA18 "this is whats been booked
  // this week", 2026-11-27).
  const importHotLanes = (rows, file) => {
    try {
      const built = buildHotLanes(rows);
      const laneCount = Object.keys(built.lanes).length;
      if (!laneCount) {
        notify('No lanes found in this file.');
        return;
      }
      const saved = { ...built, file: file.name, importedAt: new Date().toISOString() };
      localStorage.setItem(hotLanesKey, JSON.stringify(saved));
      setHotLanes(saved);
      const loads = Object.values(customerOrdersMap || {}).flat().filter(load => getHotLane(load, saved));
      notify(`🔥 ${laneCount} hot lanes saved from ${built.rows} loads booked by other agents.\n\n`
        + `${loads.length} of your loads are on a hot lane right now. They show a 🔥 HOT LANE badge and sit at the top of the list (under ⭐ IMPORTANT loads).\n\n`
        + 'Importing a newer export with 📂 Import Excel replaces these lanes.');
    } catch (error) {
      notify(`Could not read the hot lanes file: ${error.message}`);
    }
  };
  const [showTools, setShowTools] = useState(true);
  const [showCustomers, setShowCustomers] = useState(true);
  const [showHeader, setShowHeader] = useState(true);
 
  const [isAddingBroker, setIsAddingBroker] = useState(false);
  const [newBrokerInput, setNewBrokerInput] = useState('');
 
  const [editingBroker, setEditingBroker] = useState(null);
  const [editBrokerInput, setEditBrokerInput] = useState('');

  const [selectedIds, setSelectedIds] = useState([]);
  // 🔥 Hot lanes: lanes other agents are booking (from an RXO order export). Synced across computers.
  // Your own import or the team's (shared by the owner, src/lib/teamData.js), whichever is newer.
  const readHotLanes = () => {
    const read = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
    return newerHotLanes(read(hotLanesKey), read(teamHotLanesKey));
  };
  const [hotLanes, setHotLanes] = useState(readHotLanes);
  const [exportErrorIds, setExportErrorIds] = useState([]);
  const [isImportingScreenshot, setIsImportingScreenshot] = useState(false);
  const [screenshotImportMode, setScreenshotImportMode] = useState('');
  const [screenshotImportProgress, setScreenshotImportProgress] = useState('');
  const [isGmailImportOpen, setIsGmailImportOpen] = useState(false);
  // Paste Text List box: null = closed, else the pasted text.
  const [textImport, setTextImport] = useState(null);
  const [gmailClientId, setGmailClientId] = useState(() => {
    try {
      return localStorage.getItem('landstar_gmailClientId') || '';
    } catch (error) {
      console.error('Could not load the saved Google client ID:', error);
      return '';
    }
  });
  const [gmailQuery, setGmailQuery] = useState('');
  const [gmailAuthReady, setGmailAuthReady] = useState(false);
  const [gmailImportProgress, setGmailImportProgress] = useState('');
  const [storageError, setStorageError] = useState('');
  const [profile, setProfile] = useState(getUserProfile);
  // ⚡ Fast saves turned off for this user (see fastSaves above): before the first save of the visit.
  if (profile.fastSaves === false && fastSaves) { fastSaves = false; forgetOrderTexts(); }
  const [profileDraft, setProfileDraft] = useState(null);
  const [sharedCustomers, setSharedCustomers] = useState(() => sharing?.getSharedCustomers() || {});
  const [shareCustomerName, setShareCustomerName] = useState(null);
  const [teammates, setTeammates] = useState([]);
  const [shareSelection, setShareSelection] = useState([]);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareMessage, setShareMessage] = useState('');
  // Keep these last: tests address earlier state hooks by position.
  const [view, setView] = useState('loads');
  const [clock, setClock] = useState(() => Date.now());
  const [inquiries, setInquiries] = useState([]);
  const [showInquiries, setShowInquiries] = useState(false);
  const [locationData, setLocationData] = useState(null);

  const getLatestExportedRegistry = () => {
    try {
      const storedRegistry = JSON.parse(localStorage.getItem('landstar_exportedLoads'));
      return storedRegistry && typeof storedRegistry === 'object' && !Array.isArray(storedRegistry)
        ? storedRegistry
        : exportedLoadRegistry;
    } catch (error) {
      console.error('Could not read the latest exported-load history:', error);
      return exportedLoadRegistry;
    }
  };

  const persistAppData = (nextBrokers = brokers, nextOrders = customerOrdersMap) => {
    dropPendingSave();
    // How long each save takes on this computer goes in the TMS's speed record (src/app/speedLog.js).
    const saveTimed = speedTimer('save');
    let staleMerged = false;
    try {
      initSyncGuardFromStorage();
      const versions = readDataVersions();
      const brokersStale = (versions.landstar_brokers || 0) > (lastSavedVersions.landstar_brokers || 0);
      const ordersStale = (versions.landstar_customerOrdersMap || 0) > (lastSavedVersions.landstar_customerOrdersMap || 0);
      if (brokersStale || ordersStale) {
        // Another tab or device saved newer data since this tab's state was last synced.
        // The accounts this tab changed (an import) go on top of that newer copy, the rest keep
        // it (lib/staleMerge.js). Before 2026-12-04 the change was dropped while the import
        // still said "Saved" (Jorge's AMERI pictures: 49 added, then 49 removed, every time).
        const parse = (text, fallback) => { try { const value = JSON.parse(text); return value ?? fallback; } catch { return fallback; } };
        const baseOrdersText = lastSavedValues.landstar_customerOrdersMap;
        const storedOrdersText = localStorage.getItem('landstar_customerOrdersMap');
        const merged = baseOrdersText && storedOrdersText
          ? mergeStaleOrders(parse(baseOrdersText, {}), parse(storedOrdersText, {}), nextOrders)
          : { orders: null, changed: [] };
        const mergedBrokers = mergeStaleBrokers(parse(lastSavedValues.landstar_brokers, []), parse(localStorage.getItem('landstar_brokers'), []), nextBrokers);
        const brokersChanged = JSON.stringify(mergedBrokers) !== localStorage.getItem('landstar_brokers');
        if (!merged.orders || (!merged.changed.length && !brokersChanged)) {
          setStorageError('Newer data was saved from another tab or device, so the list was refreshed.');
          if (reloadSavedDataFn) reloadSavedDataFn();
          return true;
        }
        lastSavedVersions.landstar_brokers = versions.landstar_brokers || 0;
        lastSavedVersions.landstar_customerOrdersMap = versions.landstar_customerOrdersMap || 0;
        nextOrders = merged.orders;
        nextBrokers = mergedBrokers;
        setCustomerOrdersMap(merged.orders);
        setBrokers(mergedBrokers);
        console.warn(`Saved over newer data from another tab or device: kept this tab's ${merged.changed.join(', ') || 'customer list'}, took the rest from the saved copy.`);
        staleMerged = true;
      }
      // 🧾 Loads this save takes out, with the code that saved and the changes since the last save.
      logLoadRemovals(nextOrders, { saveStack: new Error().stack, via: staleMerged ? 'save after merging another tab/device' : 'save', userId });
      const brokersValue = JSON.stringify(nextBrokers);
      // Saved without what the loads carry for nothing (src/app/slimLoads.js; Daniel 2026-12-10). Shared
      // accounts are left exactly as they are.
      const skipSlim = name => Boolean(sharedCustomers[name]);
      // ⚡ The same text, put together from the loads' kept texts (see fastSaves above); its pieces go with it
      // to the cloud sync, which then has nothing to read back.
      let encoded = fastSaves ? encodeOrders(nextOrders, skipSlim, slimLoad) : null;
      let ordersValue = encoded ? encoded.text : JSON.stringify(slimOrders(nextOrders, skipSlim));
      if (encoded) {
        const checked = checkedOrdersText(encoded.text, nextOrders, skipSlim);
        if (!fastSaves) { encoded = null; ordersValue = checked; }
      }
      // Nothing changed since the last save (an import saves, then its screen update asks again):
      // skip the browser write, the cloud upload and the version bump.
      const ordersSame = encoded && lastSavedOrdersParts && lastSavedOrdersParts.exact
        ? sameEntries(encoded.entries, lastSavedOrdersParts.entries)
        : ordersValue === lastSavedValues.landstar_customerOrdersMap;
      if (brokersValue === lastSavedValues.landstar_brokers && ordersSame) {
        return true;
      }
      localStorage.setItem('landstar_brokers', brokersValue);
      // The pieces travel with the text (the cloud sync finds them by it).
      if (encoded) rememberParts(encoded);
      localStorage.setItem('landstar_customerOrdersMap', ordersValue);
      const nextVersions = {
        ...versions,
        landstar_brokers: (versions.landstar_brokers || 0) + 1,
        landstar_customerOrdersMap: (versions.landstar_customerOrdersMap || 0) + 1
      };
      localStorage.setItem(dataVersionKey, JSON.stringify(nextVersions));
      lastSavedValues.landstar_brokers = brokersValue;
      lastSavedValues.landstar_customerOrdersMap = ordersValue;
      lastSavedOrdersParts = encoded;
      lastSavedVersions.landstar_brokers = nextVersions.landstar_brokers;
      lastSavedVersions.landstar_customerOrdersMap = nextVersions.landstar_customerOrdersMap;
      setStorageError('');
      return true;
    } catch (error) {
      console.error('Could not save customer loads in this browser:', error);
      setStorageError('Could not save changes in this browser. Keep this page open and check available storage.');
      return false;
    } finally {
      saveTimed();
    }
  };

  useEffect(() => {
    const save = () => persistAppData(); // this render's brokers and loads (the defaults)
    if (deferNextSave) {
      deferNextSave = false;
      scheduleSave(save);
    } else {
      save();
    }
  }, [brokers, customerOrdersMap]);

  useEffect(() => {
    if (!supabase) return undefined;
    let cancelled = false;
    let applying = false;
    let applyAgain = false;
    const applyEmailLoads = async () => {
      if (applying) {
        applyAgain = true;
        return;
      }
      applying = true;
      try {
        const rows = [];
        let lastId = null;
        while (!cancelled) {
          let query = supabase.from('email_loads').select('id, customer, load')
            .eq('status', 'pending').order('id').limit(100);
          if (lastId !== null) query = query.gt('id', lastId);
          const { data, error } = await query;
          if (error) throw error;
          rows.push(...(data || []));
          if (!data || data.length < 100) break;
          lastId = data[data.length - 1].id;
        }
        if (cancelled || !rows.length) return;
        const latestRates = JSON.parse(localStorage.getItem('landstar_laneRates') || '{}');
        rows.forEach(row => {
          if (!row.load?.id) return;
          const savedRate = getSavedLaneRate(latestRates, row.customer, row.load);
          if (savedRate && (!(Number(row.load.rateInput) > 0) || isDatRateSource(row.load.rateSource))) {
            row.load = { ...row.load, rateInput: savedRate, rateSource: 'user-entered' };
          }
        });
        const emailImportLoads = [];
        rows.forEach(row => {
          if (normalizeCustomerName(row.customer) && row.load?.id) emailImportLoads.push(row.load);
        });
        await applyGoogleRoadMiles(emailImportLoads, null, 'Imported from email');
        if (cancelled) return;
        const fullLists = new Map();
        rows.forEach(row => {
          const customer = normalizeCustomerName(row.customer);
          if (!customer || !row.load?.id) return;
          getImportedLoadKey(row.load);
          const loads = fullLists.get(customer) || [];
          loads.push(row.load);
          fullLists.set(customer, loads);
        });
        setCustomerOrdersMap(current => {
          const next = { ...current };
          fullLists.forEach((loads, customer) => {
            const replacement = replaceImportedCustomerLoads(customer, loads, current[customer] || []);
            next[customer] = replacement.loads;
            // Background import: never asks, so an unusually large drop is skipped instead.
            queueDroppedPostings(replacement, current[customer] || [], { interactive: false });
          });
          return next;
        });
        const validIds = rows.filter(row => normalizeCustomerName(row.customer) && row.load?.id).map(row => row.id);
        if (validIds.length) {
          const { error } = await supabase.from('email_loads').update({ status: 'applied' }).in('id', validIds);
          if (error) throw error;
        }
      } catch (error) {
        console.error('Automatic email load import failed:', error);
        if (!cancelled) setStorageError(`Automatic email import failed: ${error.message || 'Could not update the load list.'}`);
      } finally {
        applying = false;
        if (applyAgain && !cancelled) {
          applyAgain = false;
          applyEmailLoads();
        }
      }
    };
    applyEmailLoads();
    const channel = supabase.channel('email-loads-apply')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'email_loads' }, applyEmailLoads)
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, []);

  // App only mounts after sign-in (or in local mode), so this greets each agent on login.
  useEffect(() => {
    speakWelcomeGreeting(getUserProfile().postingCode);
  }, []);

  useEffect(() => {
    const cleanupExpiredLoads = () => {
      setCustomerOrdersMap(current => removeExpiredExportedLoads(current));
    };
    const interval = window.setInterval(cleanupExpiredLoads, 60 * 60 * 1000);
    window.addEventListener('focus', cleanupExpiredLoads);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', cleanupExpiredLoads);
    };
  }, []);

  useEffect(() => {
    if (!isGmailImportOpen) return undefined;
    let active = true;
    setGmailAuthReady(false);
    setGmailImportProgress('Loading Google authorization...');
    loadGoogleIdentityScript()
      .then(() => {
        if (active) {
          setGmailAuthReady(true);
          setGmailImportProgress('');
        }
      })
      .catch(error => {
        console.error('Could not initialize Google authorization:', error);
        if (active) setGmailImportProgress(error.message);
      });
    return () => {
      active = false;
    };
  }, [isGmailImportOpen]);

  useEffect(() => {
    if (orders.length > 0) {
      if (!selectedOrder || !orders.some(o => o.id === selectedOrder.id)) {
        setSelectedOrder(orders[0]);
      }
    } else {
      setSelectedOrder(null);
    }
  }, [selectedBroker, customerOrdersMap]);

  const filterMemory = useRef({ byCustomer: null, for: '', skipRestore: false });
  // 🛑 Over $1,500: your call (src/app/raiseApprovals.js, Daniel 2026-12-16): one list to approve or deny.
  const [raiseApprovals, setRaiseApprovals] = useState(() => {
    try { const saved = JSON.parse(localStorage.getItem(RAISE_APPROVALS_KEY) || '{}'); return Array.isArray(saved.items) ? saved.items : []; } catch { return []; }
  });
  // 📝 Para rate confirmations waiting for Daniel's Accept (src/app/ParaRateConPanel.jsx, bot/para-accept.js, 12/16).
  const [paraRateCons, setParaRateCons] = useState([]);
  const [paraSending, setParaSending] = useState({});
  const raiseDenied = useRef((() => {
    try { return JSON.parse(localStorage.getItem(RAISE_APPROVALS_KEY) || '{}').denied || {}; } catch { return {}; }
  })());
  // The load last opened from a search, the Assistant, Calls or Billing (customer|id): kept on the list until the filters change.
  const openedLoad = useRef('');
  useEffect(() => {
    const storeKey = 'landstar_filtersByCustomer';
    if (!filterMemory.current.byCustomer) {
      try { filterMemory.current.byCustomer = JSON.parse(localStorage.getItem(storeKey) || '{}') || {}; } catch { filterMemory.current.byCustomer = {}; }
    }
    const memory = filterMemory.current.byCustomer;
    const previous = filterMemory.current.for;
    filterMemory.current.for = selectedBroker;
    if (!previous || previous === selectedBroker) return;
    const { rate, posting, minMiles, maxMiles, pickupState, deliveryState } = loadFilters;
    memory[previous] = { rate, posting, minMiles, maxMiles, pickupState, deliveryState, laneSort };
    try { localStorage.setItem(storeKey, JSON.stringify(memory)); } catch { /* kept for this visit */ }
    // An import, or a search result opening another customer, shows the loads as they are.
    if (filterMemory.current.skipRestore || searchQuery.trim()) { filterMemory.current.skipRestore = false; return; }
    const saved = memory[selectedBroker];
    if (!saved) return;
    setLoadFilters(current => ({
      ...current, rate: saved.rate || '', posting: saved.posting || '', minMiles: saved.minMiles || '', maxMiles: saved.maxMiles || '',
      pickupState: saved.pickupState || '', deliveryState: saved.deliveryState || ''
    }));
    setLaneSort(saved.laneSort || '');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBroker]);
  // Where Daniel was before an automatic import/export opened another account: put back when the automatic work is done.
  const autoReturnRef = useRef(null);
  const autoSwitchBroker = brokerName => {
    if (!autoReturnRef.current && brokerName !== selectedBroker) autoReturnRef.current = { broker: selectedBroker, orderId: selectedOrder ? String(selectedOrder.id) : '', view, filter };
    handleSelectBroker(brokerName);
  };
  const handleSelectBroker = (brokerName) => {
    speedUntilDrawn('switch customer');
    setSelectedBroker(brokerName);
    const brokerLoads = customerOrdersMap[brokerName] || [];
    if (brokerLoads.length > 0) {
      setSelectedOrder(brokerLoads[0]);
    } else {
      setSelectedOrder(null);
    }
    setSelectedIds([]);
  };

  const handleInputChange = (field, value) => {
    if (!selectedOrder) return;
    // Voice typing can put words in the rate box ("3200 alright that one"): keep only the number.
    if (field === 'rateInput' && hasRateWords(value)) value = cleanRateText(value);
    // ...and in the weight box (Daniel 2026-12-10: "31309 lbs alright tell him that you'll be there..."):
    // the number and "lbs" stay, the words go.
    if (field === 'weight') value = cleanWeightText(value);
    if (field === 'id' && orders.some(order => order.id !== selectedOrder.id
      && normalizeLoadId(order.id) === normalizeLoadId(value))) {
      notify(`Load #${value} already exists in ${selectedBroker}. The order number was not changed.`);
      return;
    }
    let updatedOrder = { ...selectedOrder, [field]: value };
    if (['origCity', 'origSt', 'origZip', 'destCity', 'destSt', 'destZip'].includes(field)) {
      updatedOrder = applyLocationInput(selectedOrder, field, value, locationData);
    }
    if (field === 'miles') updatedOrder.milesSource = 'manual';
    // The Delivery ETA is the driver's: typed here after talking to him, it counts from now (12/14).
    if (field === 'deliveryEta') updatedOrder.deliveryEtaAt = String(value || '').trim() ? new Date().toISOString() : '';
    // The Pickup ETA too: it reaches a customer only for PICKUP_ETA_GOOD_HOURS after it is typed (12/17).
    if (field === 'pickupEta') updatedOrder.pickupEtaAt = String(value || '').trim() ? new Date().toISOString() : '';
    if (field === 'driverPhone') updatedOrder = moveToOfferWithDriverPhone(updatedOrder);
    if (field === 'eCode' && isTeamEquipment(selectedOrder.eCode)) {
      updatedOrder.team = 'true';
    }
    if (field === 'rateInput') {
      if (String(value).trim()) {
        updatedOrder.rateSource = 'user-entered';
      } else {
        delete updatedOrder.rateSource;
      }
      const laneRateKey = createLaneRateKey(selectedBroker, updatedOrder);
      const numericRate = Number(String(value).replace(/[$,]/g, ''));
      if (laneRateKey && numericRate > 0 && Number.isFinite(numericRate)) {
        const nextLaneRates = { ...laneRates, [laneRateKey]: String(numericRate) };
        setLaneRates(nextLaneRates);
        setRateHistory(recordRateHistory(selectedBroker, updatedOrder, numericRate, 'manual'));
        try {
          writeSyncedKey('landstar_laneRates', JSON.stringify(nextLaneRates));
        } catch (error) {
          console.error('Could not save lane rate:', error);
          setStorageError('Could not save lane rates in this browser. Check available storage.');
        }
      }
      if (numericRate > 0 && Number.isFinite(numericRate)) {
        setSelectedIds(previousIds => (
          previousIds.includes(updatedOrder.id) ? previousIds : [...previousIds, updatedOrder.id]
        ));
      }
    } else if (['origCity', 'origSt', 'origZip', 'destCity', 'destSt', 'destZip', 'eCode'].includes(field)) {
      const savedRate = getSavedLaneRate(laneRates, selectedBroker, updatedOrder);
      if (savedRate) {
        updatedOrder.rateInput = savedRate;
        updatedOrder.rateSource = 'user-entered';
      } else {
        updatedOrder.rateInput = '';
        delete updatedOrder.rateSource;
      }
    }
    // A rate changed by hand (or by a lane change) is no longer the bot's raise: drop the badge.
    if (updatedOrder.rateInput !== selectedOrder.rateInput) delete updatedOrder.rateRaise;

    setSelectedOrder(updatedOrder);
    deferNextSave = true; // typing: saved once you pause, not on every key
    setCustomerOrdersMap(prev => ({
      ...prev,
      [selectedBroker]: (prev[selectedBroker] || []).map(o => o.id === selectedOrder.id ? updatedOrder : o)
    }));
    if (field === 'id') {
      setSelectedIds(ids => ids.map(id => id === selectedOrder.id ? updatedOrder.id : id));
    }
  };

  const handleOpenDatRateView = async () => {
    if (!selectedOrder) return;
    const origin = [selectedOrder.origCity, selectedOrder.origSt, selectedOrder.origZip].filter(Boolean).join(', ');
    const destination = [selectedOrder.destCity, selectedOrder.destSt, selectedOrder.destZip].filter(Boolean).join(', ');
    const equipment = getEquipmentDescription(selectedOrder.eCode) || selectedOrder.eCode || 'Not specified';
    const laneDetails = [
      `Customer: ${selectedBroker}`,
      `Origin: ${origin || 'Not specified'}`,
      `Destination: ${destination || 'Not specified'}`,
      `Equipment: ${equipment}`,
      `Pickup: ${selectedOrder.pickupTime || selectedOrder.puDate || 'Not specified'}`,
      `Weight: ${selectedOrder.weight || 'Not specified'}`,
      `Order #: ${selectedOrder.id || 'Not specified'}`
    ].join('\n');

    window.open('https://iq.dat.com/rateview', '_blank', 'noopener,noreferrer');

    try {
      await navigator.clipboard.writeText(laneDetails);
    } catch (error) {
      console.error('Could not copy the RateView lane details to the clipboard:', error);
    }
  };

  const handleOpenLandstarLoads = async () => {
    if (!selectedOrder) return;
    window.open('https://www.landstaronline.com/loads/', '_blank', 'noopener,noreferrer');

    const laneDetails = [
      `Origin: ${[selectedOrder.origCity, selectedOrder.origSt, selectedOrder.origZip].filter(Boolean).join(', ')}`,
      `Destination: ${[selectedOrder.destCity, selectedOrder.destSt, selectedOrder.destZip].filter(Boolean).join(', ')}`
    ].join('\n');

    try {
      await navigator.clipboard.writeText(laneDetails);
      notify('Landstar Loads opened. Origin and destination details are copied; paste them into the matching fields.');
    } catch (error) {
      console.error('Could not copy the Landstar origin and destination details:', error);
      notify('Landstar Loads opened, but the lane details could not be copied. Check clipboard permissions and try again.');
    }
  };

  const saveLoad = updatedOrder => {
    setSelectedOrder(updatedOrder);
    setCustomerOrdersMap(prev => ({
      ...prev,
      [selectedBroker]: (prev[selectedBroker] || []).map(o => o.id === updatedOrder.id ? updatedOrder : o)
    }));
  };

  const confirmRemoveCapacity = load => window.confirm(
    `Remove ${String(load.driver || '').trim() || 'the truck'} from load #${load.id} and move it back to OPEN?\n\n`
    + 'The driver, phone, truck, trailer, pickup ETA and tracking are cleared. The rate and load details stay. This load is marked IMPORTANT / NEEDS CAPACITY and protected from missing-list removal. The local posting bot will attempt a refresh every 15 minutes while it is available and the pickup window is still open.'
    + landstarAssignmentWarning(load)
  );

  // 🗑 Remove capacity also voids the load in MercuryGate (Daniel's video 12/16, "when I remove capacity of a load you can
  // automatically void the load"). Switch "voidOnRemoveCapacity" in bot/automation-policy.json: practice (picture only) or save.
  const voidInMercuryGate = (customer, load) => {
    if (!['practice', 'save'].includes(automationPolicy.voidOnRemoveCapacity)) return;
    const freightBill = getMercuryGateSearchNumber(load, load.paramountTracking || {});
    if (!freightBill) return;
    fetch(BOT_MERCURYGATE_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobs: [{ customer, loadId: String(load.id), freightBill, step: 'void', mode: automationPolicy.voidOnRemoveCapacity }] })
    }).catch(() => {});
  };
  const handleRemoveCapacity = () => {
    if (!selectedOrder || !confirmRemoveCapacity(selectedOrder)) return;
    voidInMercuryGate(selectedBroker, selectedOrder);
    dropBookingLogEntry(selectedBroker, selectedOrder.id);
    saveLoad(removeCapacity(selectedOrder));
  };

  // The booking fell through: it comes off the 📊 Bookings report too.
  const dropBookingLogEntry = (customer, loadId) => {
    try {
      const log = JSON.parse(localStorage.getItem(bookingLogKey) || '[]');
      localStorage.setItem(bookingLogKey, JSON.stringify(removeBookingEntry(log, customer, loadId)));
    } catch (error) {
      console.error('Could not update the booking log:', error);
    }
  };

  // ⭐ Needs capacity: flags a pre-booked load that still needs a truck. The star shows on
  // the load card until you turn it off (or book the load). Imports keep the flag.
  const handleToggleNeedsCapacity = () => {
    if (!selectedOrder) return;
    const next = { ...selectedOrder };
    if (String(next.needsCapacity || '').trim()) delete next.needsCapacity;
    else next.needsCapacity = 'true';
    saveLoad(next);
  };

  // Booking also sends the truck to the bot, which assigns it on Landstar (Assign Capacity).
  const handleBookLoad = () => {
    if (!selectedOrder) return;
    let booked;
    try {
      booked = bookLoad(selectedOrder);
    } catch (error) {
      notify(error.message);
      return;
    }
    // The same truck already on another load (12/11: two freight bills for one driver): ask first.
    const already = otherLoadsForTruck(customerOrdersMap, selectedBroker, booked);
    if (already.length && typeof window !== 'undefined' && !window.confirm(`Truck ${booked.truck} is already on ${already.map(({ customer, load }) => `#${load.id} ${load.origCity || ''} → ${load.destCity || ''} (${customer})`).join(', ')}.\n\nBook it on #${booked.id} too? Landstar will give this driver a second freight bill.`)) return;
    rememberCapacity(booked);
    const request = buildAssignRequest(selectedBroker, booked);
    if (request.item) {
      saveLoad(booked);
      addToAssignQueue(request.item);
      void sendAssignQueueToBot();
    } else {
      const line = `Landstar: not assigned automatically - ${request.reason} Assign it by hand.`;
      saveLoad({ ...booked, notes: booked.notes ? `${booked.notes}\n${line}` : line });
      // No ZIPs (a CH Offers load): the bots' TMS finds them from the cities and sends the truck (src/app/bookingZips.js, 12/16).
      notify(`Booked in the TMS only. ${line}${line.includes(MISSING_POSTING_NOTE) && booked.origCity && booked.destCity ? ' The TMS looks the ZIPs up from the cities and sends the truck to the bot in about a minute; check the load for "' + 'Landstar: Assigned' + '".' : ''}`);
    }
  };

  // Typing or picking a known driver fills in their phone, truck and trailer
  // (only into boxes that are still empty).
  const handleDriverChange = value => {
    if (!selectedOrder) return;
    const known = findKnownDriver(driverDirectory, value);
    let updatedOrder = { ...selectedOrder, driver: value };
    if (known) {
      ['driverPhone', 'truck', 'trailer'].forEach(field => {
        if (!String(selectedOrder[field] || '').trim() && known[field]) updatedOrder[field] = known[field];
      });
      if (updatedOrder.driverPhone !== selectedOrder.driverPhone) {
        updatedOrder = moveToOfferWithDriverPhone(updatedOrder);
      }
    }
    deferNextSave = true; // typing: saved once you pause
    saveLoad(updatedOrder);
  };

  // Truck # (Daniel 2026-11-27): a truck saved with its driver fills the empty driver boxes.
  const handleTruckChange = value => {
    if (!selectedOrder) return;
    const saved = lookupTruck(profile.truckBook, value)
      || driverDirectory.drivers.find(entry => entry.truck && truckKey(entry.truck) === truckKey(value)) || null;
    let { load: next } = fillFromTruck({ ...selectedOrder, truck: value }, saved);
    if (next.driverPhone !== selectedOrder.driverPhone) next = moveToOfferWithDriverPhone(next);
    deferNextSave = true; // typing: saved once you pause
    saveLoad(next);
  };

  // Carrier loads: who hauls it (BCO truck or an outside carrier), the carrier's name and MC #.
  // Back to BCO clears the MC # (with an MC # the bot assigns the load to that carrier).
  const setCapacityType = type => {
    if (!selectedOrder) return;
    saveLoad(type === 'carrier'
      ? { ...selectedOrder, capacityType: 'carrier' }
      : { ...selectedOrder, capacityType: 'bco', carrierMc: '' });
  };
  const handleCarrierMcChange = value => {
    if (!selectedOrder) return;
    const saved = lookupCarrier(profile.carrierBook, value);
    deferNextSave = true; // typing: saved once you pause
    saveLoad({ ...selectedOrder, carrierMc: value, ...(saved && !String(selectedOrder.carrierName || '').trim() ? { carrierName: saved.name } : {}) });
  };
  const handleCarrierNameChange = value => {
    if (!selectedOrder) return;
    const saved = Object.values(profile.carrierBook || {}).find(entry => entry.name.toUpperCase() === String(value).trim().toUpperCase());
    deferNextSave = true; // typing: saved once you pause
    saveLoad({ ...selectedOrder, carrierName: value, ...(saved && !getCarrierMc(selectedOrder) ? { carrierMc: saved.mc } : {}) });
  };

  // Calculate city-to-city driving miles after location editing stops.
  useEffect(() => {
    const order = selectedOrder;
    if (!order || Number(normalizeMilesValue(order.miles)) > 0) return undefined;
    const originZip = String(order.origZip || '').trim();
    const destZip = String(order.destZip || '').trim();
    if (![order.origCity, order.origSt, order.destCity, order.destSt].every(value => String(value || '').trim())) return undefined;
    const routeOrder = { ...order, origZip: '', destZip: '' };
    const laneKey = getRoadMilesLaneKey(routeOrder);
    const customer = selectedBroker;
    let cancelled = false;
    const timer = setTimeout(async () => {
      let miles = '';
      let note = '';
      try {
        miles = await getGoogleRoadMiles(routeOrder);
        note = 'city-to-city driving miles calculated by Google Routes';
      } catch (error) {
        try {
          const zipModule = await import('./lib/zipcodesLite.js');
          miles = estimateRoadMilesFromZips(zipModule.default || zipModule, originZip, destZip);
          note = 'miles estimated from the ZIPs (Google Routes unavailable); check before posting';
        } catch (zipError) {
          console.error('Could not estimate miles from the ZIPs:', zipError);
        }
      }
      if (cancelled) return;
      if (!miles) {
        pushNotice(`Could not calculate miles for load ${order.id}. Verify the cities and states or enter miles manually.`);
        return;
      }
      const fill = load => (String(load.id) === String(order.id)
        && !(Number(normalizeMilesValue(load.miles)) > 0)
        && getRoadMilesLaneKey({ ...load, origZip: '', destZip: '' }) === laneKey
        && String(load.origZip || '').trim() === originZip && String(load.destZip || '').trim() === destZip)
        ? { ...load, miles, milesSource: note.startsWith('city-to-city') ? 'google' : 'estimated', planningComment: load.planningComment ? `${load.planningComment}; ${note}` : note }
        : load;
      setCustomerOrdersMap(prev => ({ ...prev, [customer]: (prev[customer] || []).map(fill) }));
      setSelectedOrder(current => (current ? fill(current) : current));
    }, 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [selectedOrder?.id, selectedOrder?.origCity, selectedOrder?.origSt, selectedOrder?.destCity, selectedOrder?.destSt, selectedOrder?.origZip, selectedOrder?.destZip, selectedOrder?.miles, selectedBroker]);

  // ＋ Add Load: a blank load in the selected customer, filled in with the order editor.
  const handleAddManualLoad = () => {
    if (!selectedBroker) {
      notify('Select a customer before adding a load.');
      return;
    }
    const load = createManualLoad();
    handleClearAllFilters();
    setFilter('ALL');
    setSelectedIds([]);
    setView('loads');
    setCustomerOrdersMap(prev => ({ ...prev, [selectedBroker]: [load, ...(prev[selectedBroker] || [])] }));
    setSelectedOrder(load);
  };

  // 📄 Copy Load: a new load in the same customer with this load's details, so a repeat
  // load only needs a new order # and whatever differs.
  const handleCopyLoad = () => {
    if (!selectedOrder || !selectedBroker) return;
    // The order # is optional (Daniel 2026-12-07: "sometimes I don't have no numbers"): blank + OK
    // gives the copy its own number; AMERI loads have no order numbers, so AMERI never asks
    // (1209LOV1 -> 1209LOV2, the next free one). Cancel still cancels.
    const taken = new Set(orders.map(o => normalizeLoadId(o.id)));
    const automaticId = () => {
      const ameriBase = String(selectedOrder.id).match(/^(\d{4}[A-Z]{3})\d+$/i)?.[1];
      if (ameriBase) {
        for (let n = 1; n < 1000; n += 1) if (!taken.has(normalizeLoadId(`${ameriBase}${n}`))) return `${ameriBase}${n}`;
      }
      return createManualLoad().id;
    };
    let id;
    if (isAmeriCustomer(selectedBroker)) {
      id = automaticId();
    } else {
      const answer = window.prompt(`Order # of the new load, copied from #${selectedOrder.id} in ${selectedBroker}.\nNo order #? Leave it blank and press OK.`);
      if (answer === null) return;
      id = String(answer).trim() || automaticId();
    }
    const existing = orders.find(o => normalizeLoadId(o.id) === normalizeLoadId(id));
    if (existing) {
      notify(`Load #${id} is already in ${selectedBroker}. Pick a different order #.`);
      return;
    }
    const load = copyLoadDetails(selectedOrder, id);
    setCustomerOrdersMap(prev => ({ ...prev, [selectedBroker]: [load, ...(prev[selectedBroker] || [])] }));
    setSelectedOrder(load);
  };

  // 💲 CH Offers (Daniel 2026-11-27): loads checked in the bid list go into CH 593772- ATZ H as
  // loads added by hand (list imports never delete them), so they export to Landstar.
  const chOffersAccount = brokers.find(name => isCh593772Customer(name)
    && normalizeCustomerName(name).toUpperCase().replace(/[^A-Z0-9]/g, '') === CH_TMS_ACCOUNT.toUpperCase().replace(/[^A-Z0-9]/g, '')) || CH_TMS_ACCOUNT;
  const chOffersLoads = customerOrdersMap[chOffersAccount] || [];
  const handleAddChOffersToTms = offers => {
    const existingIds = new Set(chOffersLoads.map(load => normalizeLoadId(load.id)));
    const newLoads = [];
    let already = 0;
    for (const offer of offers) {
      const fields = chOfferToTmsLoad(offer);
      if (existingIds.has(normalizeLoadId(fields.id))) { already += 1; continue; }
      existingIds.add(normalizeLoadId(fields.id));
      newLoads.push(createManualLoad(fields.id, fields));
    }
    if (newLoads.length) {
      if (!brokers.includes(chOffersAccount)) setBrokers(prev => (prev.includes(chOffersAccount) ? prev : [...prev, chOffersAccount]));
      setCustomerOrdersMap(prev => ({ ...prev, [chOffersAccount]: [...newLoads, ...(prev[chOffersAccount] || [])] }));
    }
    return { added: newLoads.length, already };
  };
  const chOffersNewLanes = getTodaysExportedLanes(chOffersLoads);
  const chOffersInTmsKeys = new Set(chOffersLoads.flatMap(load => [load.chOfferKey, String(load.id)]).filter(Boolean));
  const openChOffersLoad = load => {
    handleSelectBroker(chOffersAccount);
    setView('loads');
    setSelectedOrder(load);
  };

  // Every load with a booking date lands in the booking log (and stays there even after
  // the load delivers, drops off a list or is deleted), feeding the 📊 Bookings report.
  // A booking comes off only when you remove capacity or move the load out of BOOKED
  // (dropBookingLogEntry), never because a load here has no booking date: the log syncs
  // across browsers, and one with an older load list would take fresh bookings off.
  useEffect(() => {
    try {
      let log = JSON.parse(localStorage.getItem(bookingLogKey) || '[]');
      let changed = false;
      for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
        for (const order of loads || []) {
          if (order.bookedAt) {
            const next = addBookingEntry(log, customer, order);
            if (next !== log) {
              log = next;
              changed = true;
            }
          }
        }
      }
      if (changed) localStorage.setItem(bookingLogKey, JSON.stringify(log));
    } catch (error) {
      console.error('Could not update the booking log:', error);
    }
  }, [customerOrdersMap]);

  const handleDelete = () => {
    if (!selectedOrder) return;
    const remaining = orders.filter(o => o.id !== selectedOrder.id);
    setCustomerOrdersMap(prev => ({ ...prev, [selectedBroker]: remaining }));
    if (remaining.length > 0) setSelectedOrder(remaining[0]);
    else setSelectedOrder(null);
  };

  // 🚫 Covered: the customer gave this load away (a driver called, you checked, it's gone).
  // One click queues its Landstar posting for removal by the local bot (same path as loads
  // that drop off an imported list) and deletes the load from the TMS so nothing re-posts it.
  const handleCoveredRemove = () => {
    if (!selectedOrder || !selectedBroker) return;
    const posting = selectedOrder.landstarPosting;
    if (!posting) {
      notify('This load has no saved Landstar posting, so there is nothing to take off the board. If it was posted by hand, remove it on LandstarOnline.');
      return;
    }
    const route = `${selectedOrder.origCity}, ${selectedOrder.origSt} → ${selectedOrder.destCity}, ${selectedOrder.destSt}`;
    const ok = window.confirm(
      `COVERED — load #${selectedOrder.id} (${route})\n\n`
      + 'Its posting comes off the Landstar board (the local bot removes it). The load stays here marked '
      + '⏳ SENT TO REMOVAL BOT, then RMOV once it is off Landstar, and it is never exported again.\n\nRemove it?'
    );
    if (!ok) return;
    addToUnpostQueue([{ customer: selectedBroker, loadId: String(selectedOrder.id), posting, landstarLoadId: String(selectedOrder.landstarLoadId || '') }]);
    void sendUnpostQueueToBot();
    saveLoad(markRemovalQueued(selectedOrder, 'covered'));
  };

  // 🎤 Assistant actions (Daniel 2026-11-30: "I want the assistant to be able to do everything I
  // tell her to do: unpost, post, book load, remove loads"), after his ✅ tap. Each runs the same
  // code as the button: Export, 🚫 Covered, Delete Load, Book Load. Returns '' or what went wrong.
  const runAssistantAction = async (action, target) => {
    // 💬 An offer from the assistant (Daniel 2026-12-11: "Can you also let my assistant put in offers
    // for me"): the same as 💬 New offer on the load: the driver's rate (said, or the posted rate) plus
    // the margin, to the customer's chat.
    if (action.type === 'send_offer') {
      const account = target?.customer;
      const current = (customerOrdersMap[account] || []).find(item => String(item.id) === String(target?.load?.id)) || target?.load;
      if (!current) return 'I could not find that load.';
      const driverRate = Number(String(action.rate || '').replace(/[^\d.]/g, '')) || Number(postedRate(current)) || 0;
      if (!(driverRate > 0)) return 'That load has no posted rate; say the driver\'s rate.';
      const margin = Number(profile.offerMargin ?? 200) || 0;
      const rate = offerRate(driverRate, margin);
      const withDriver = { ...current, ...(action.driver ? { driver: action.driver } : {}), ...(action.truck ? { truck: action.truck } : {}) };
      const details = offerDetails(withDriver);
      const notes = [withDriver.driver, withDriver.driverPhone, withDriver.truck && `Truck ${withDriver.truck}`].filter(Boolean).join(' · ');
      if (action.driver || action.truck) patchParamountLoad(account, current.id, item => ({ ...item, ...(action.driver ? { driver: action.driver } : {}), ...(action.truck ? { truck: action.truck } : {}) }));
      await sendDriverOffer(account, withDriver, { driverRate, margin, rate, eta: details.eta, notes, text: buildOfferMessage(withDriver, { rate, eta: details.eta, empty: details.empty }), kind: offerChatKind(account) });
      return '';
    }
    // 🎤 The same change on every load of a search (Daniel 2026-12-09): set rate, post, off Landstar
    // or delete, through the same code as one load. Booked loads are never changed this way.
    if (action.type === 'change_loads') {
      const list = (Array.isArray(target) ? target : []).map(({ customer: account, load: item }) => ({
        customer: account, load: (customerOrdersMap[account] || []).find(current => String(current.id) === String(item.id)) || item
      }));
      const open = list.filter(({ load: item }) => String(item.status || '').toUpperCase() !== 'BOOKED');
      if (!open.length) return 'Those loads are booked; nothing was changed.';
      const keys = new Set(open.map(({ customer: account, load: item }) => `${account}|${item.id}`));
      const withPosting = open.filter(({ load: item }) => item.landstarPosting && !item.landstarRemoval);
      const unpost = () => {
        if (!withPosting.length) return;
        addToUnpostQueue(withPosting.map(({ customer: account, load: item }) => ({ customer: account, loadId: String(item.id), posting: item.landstarPosting, landstarLoadId: String(item.landstarLoadId || '') })));
        void sendUnpostQueueToBot();
      };
      if (action.bulk === 'set_rate') {
        const rate = String(action.rate || '').replace(/[^\d.]/g, '');
        if (!(Number(rate) > 0)) return 'No rate was given.';
        setCustomerOrdersMap(prev => Object.fromEntries(Object.entries(prev).map(([account, loads]) => [account, Array.isArray(loads)
          ? loads.map(item => (keys.has(`${account}|${item.id}`) ? { ...item, rateInput: rate, rateSource: 'user-entered' } : item)) : loads])));
      } else if (action.bulk === 'post') {
        const byAccount = {};
        open.forEach(({ customer: account, load: item }) => { (byAccount[account] = byAccount[account] || []).push(String(item.id)); });
        setShowAssistant(false);
        Object.entries(byAccount).forEach(([account, ids], index) => setTimeout(() => queueAutoExport(account, { force: true, ids }), 400 * index));
      } else if (action.bulk === 'unpost') {
        if (!withPosting.length) return 'None of those loads has a saved Landstar posting.';
        unpost();
        withPosting.forEach(({ customer: account, load: item }) => patchParamountLoad(account, String(item.id), current => markRemovalQueued(current, 'covered')));
      } else if (action.bulk === 'delete') {
        unpost();
        setCustomerOrdersMap(prev => Object.fromEntries(Object.entries(prev).map(([account, loads]) => [account, Array.isArray(loads)
          ? loads.filter(item => !keys.has(`${account}|${item.id}`)) : loads])));
        setSelectedOrder(selected => (selected && open.some(({ load: item }) => String(item.id) === String(selected.id)) ? null : selected));
      } else {
        return 'I did not understand what to change.';
      }
      if (open.length < list.length) pushNotice(`🎤 ${list.length - open.length} booked load(s) were left as they are.`, 'info');
      return '';
    }
    // 🎤 A new load from what was said (Daniel 2026-12-10: "just create a load if I tell it to"): one per
    // pickup day, ZIPs from the city names, miles from Google, then posted when asked.
    if (action.type === 'create_load') {
      const saidAccount = String(action.customer || '').trim();
      // Short names and sections: "COOLM" + a van load -> "COOLM 2698845 - VAN" (12/14).
      const picked = accountForNewLoad(saidAccount, Object.keys(customerOrdersMap || {}), action.newLoad?.equipment);
      const account = picked.account;
      if (!account) {
        return picked.choices.length
          ? `"${saidAccount}" fits more than one customer: ${picked.choices.join(', ')}. Say which one.`
          : `There is no customer named "${saidAccount}". Say which customer.`;
      }
      const plan = planNewLoads(action, Date.now());
      if (plan.problem) return plan.problem;
      let zipData = null;
      try { const zipModule = await import('./lib/zipcodesLite.js'); zipData = zipModule.default || zipModule; } catch { zipData = null; }
      const made = plan.loads.map(({ fields }) => {
        let next = createManualLoad('', fields);
        if (zipData) {
          next = applyLocationInput(next, 'origCity', next.origCity, zipData);
          next = applyLocationInput(next, 'destCity', next.destCity, zipData);
        }
        return next;
      });
      if (made.some(item => !item.origZip || !item.destZip)) {
        const where = !made[0].origZip ? `${made[0].origCity}, ${made[0].origSt}` : `${made[0].destCity}, ${made[0].destSt}`;
        return `I could not find ${where}. Check the city name and say it again.`;
      }
      try { await applyGoogleRoadMiles(made, null, 'Created by the assistant'); } catch { /* miles can be typed */ }
      setCustomerOrdersMap(prev => ({ ...prev, [account]: [...made, ...(prev[account] || [])] }));
      if (action.post) {
        if (!made.every(item => Number(item.rateInput) > 0)) {
          pushNotice('\uD83C\uDFA4 The new load(s) have no rate, so they were not posted. Type a rate and export them.', 'warn');
        } else {
          setShowAssistant(false);
          setTimeout(() => queueAutoExport(account, { force: true, ids: made.map(item => item.id) }), 500);
        }
      }
      return '';
    }
    const { customer, load } = target || {};
    // 🎤 "post one for every day next week" (Daniel 2026-12-09): copies on the new pickup days,
    // added by hand (imports keep them), then posted when he asked for that.
    if (action.type === 'copy_load') {
      const plan = planLoadCopies(customerOrdersMap, { customer, load }, action.dates || [], Date.now(), { deliveryDays: action.deliveryDays });
      const skippedText = plan.skipped.length ? ` Skipped: ${plan.skipped.map(item => `${item.date} (${item.reason})`).join(', ')}.` : '';
      if (!plan.copies.length) return `No copies were made.${skippedText || ' No pickup dates were given.'}`;
      // Exact ids: normalizeLoadId turns "IMG-…-0-ALTA" and "-ALTB" into the same digits (12/09 duplicate ids).
      const taken = new Set((customerOrdersMap[customer] || []).map(item => String(item.id).toUpperCase()));
      // Copies the assistant made earlier for the same days (other hours or delivery, Daniel 2026-12-10)
      // are replaced: off Landstar and out of the list. Their numbers are not used again, so the
      // removal bot's answer about an old copy can never land on a new one.
      const replacedIds = new Set(plan.copies.flatMap(copy => copy.replaces || []));
      const replaced = (customerOrdersMap[customer] || []).filter(item => replacedIds.has(String(item.id)));
      const replacedPosted = replaced.filter(item => item.landstarPosting && !item.landstarRemoval);
      if (replacedPosted.length) {
        addToUnpostQueue(replacedPosted.map(item => ({ customer, loadId: String(item.id), posting: item.landstarPosting, landstarLoadId: String(item.landstarLoadId || '') })));
        void sendUnpostQueueToBot();
      }
      const copies = plan.copies.map(copy => {
        const id = nextCopyId(load, copy.date, taken);
        taken.add(id.toUpperCase());
        return createManualLoad(id, { ...copy.fields, planningComment: [copy.fields.planningComment, `Copied from ${load.id} by the assistant`].filter(Boolean).join('; ') });
      });
      setCustomerOrdersMap(prev => ({ ...prev, [customer]: [...copies, ...(prev[customer] || []).filter(item => !replacedIds.has(String(item.id)))] }));
      setSelectedOrder(selected => (selected && replacedIds.has(String(selected.id)) ? null : selected));
      if (replaced.length) pushNotice('\uD83C\uDFA4 ' + replaced.length + ' earlier cop' + (replaced.length === 1 ? 'y' : 'ies') + ' of ' + load.id + ' replaced' + (replacedPosted.length ? ' (' + replacedPosted.length + ' coming off Landstar)' : '') + '.', 'info');
      if (action.post) {
        setShowAssistant(false);
        setTimeout(() => queueAutoExport(customer, { force: true, ids: copies.map(copy => copy.id) }), 500);
      }
      if (skippedText) pushNotice(`🎤 ${copies.length} cop${copies.length === 1 ? 'y' : 'ies'} of ${load.id} added.${skippedText}`, 'warn');
      return '';
    }
    const id = String(load.id);
    const current = (customerOrdersMap[customer] || []).find(item => String(item.id) === id) || load;
    const where = `load ${id} (${current.origCity || ''} → ${current.destCity || ''})`;
    if (action.type === 'post_load') {
      if (String(current.status || '').toUpperCase() === 'BOOKED') return `${where} is booked; booked loads are not posted.`;
      setShowAssistant(false);
      queueAutoExport(customer, { force: true, ids: [id] });
      return '';
    }
    if (action.type === 'unpost_load') {
      if (!current.landstarPosting) return `${where} has no saved Landstar posting. If it was posted by hand, remove it on LandstarOnline.`;
      addToUnpostQueue([{ customer, loadId: id, posting: current.landstarPosting, landstarLoadId: String(current.landstarLoadId || '') }]);
      void sendUnpostQueueToBot();
      patchParamountLoad(customer, id, item => markRemovalQueued(item, 'covered'));
      return '';
    }
    if (action.type === 'delete_load') {
      // Off Landstar first (the removal request carries the posting, so the load can go now).
      if (current.landstarPosting && !current.landstarRemoval) {
        addToUnpostQueue([{ customer, loadId: id, posting: current.landstarPosting, landstarLoadId: String(current.landstarLoadId || '') }]);
        void sendUnpostQueueToBot();
      }
      if (String(current.status || '').toUpperCase() === 'BOOKED') dropBookingLogEntry(customer, id);
      setCustomerOrdersMap(prev => ({ ...prev, [customer]: (prev[customer] || []).filter(item => String(item.id) !== id) }));
      setSelectedOrder(selected => (selected && String(selected.id) === id ? null : selected));
      return '';
    }
    if (action.type === 'mark_booked') {
      let next = { ...current };
      const rate = String(action.rate || '').replace(/[^\d.]/g, '');
      if (Number(rate) > 0) Object.assign(next, { rateInput: rate, rateSource: 'user-entered' });
      if (action.driver) next.driver = String(action.driver).trim();
      if (action.truck) {
        next.truck = String(action.truck).trim();
        const saved = lookupTruck(profile.truckBook, next.truck)
          || driverDirectory.drivers.find(entry => entry.truck && truckKey(entry.truck) === truckKey(next.truck)) || null;
        next = fillFromTruck(next, saved).load;
      }
      let booked;
      try { booked = bookLoad(next); } catch (error) { return error.message; }
      booked = await fillBookingZips(booked);
      rememberCapacity(booked);
      const request = buildAssignRequest(customer, booked);
      if (request.item) {
        patchParamountLoad(customer, id, () => booked);
        addToAssignQueue(request.item);
        void sendAssignQueueToBot();
        return '';
      }
      const line = `Landstar: not assigned automatically - ${request.reason} Assign it by hand.`;
      patchParamountLoad(customer, id, () => ({ ...booked, notes: booked.notes ? `${booked.notes}\n${line}` : line }));
      return `Booked in the TMS only. ${line}`;
    }
    return 'Nothing to do.';
  };

  const selectionKey = (customer, id) => filter === 'OFFER' ? JSON.stringify([customer, String(id)]) : id;

  const handleToggleSelect = (id, e, customer = selectedBroker) => {
    e.stopPropagation();
    const key = selectionKey(customer, id);
    if (selectedIds.includes(key)) {
      setSelectedIds(selectedIds.filter(item => item !== key));
    } else {
      setSelectedIds([...selectedIds, key]);
    }
  };

  const handleSelectAll = (filteredOrders) => {
    const filteredIds = filter === 'OFFER'
      ? visibleOrderEntries.map(({ customer, order }) => selectionKey(customer, order.id))
      : filteredOrders.map(o => o.id);
    const allSelected = filteredIds.every(id => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds(selectedIds.filter(id => !filteredIds.includes(id)));
    } else {
      const combined = Array.from(new Set([...selectedIds, ...filteredIds]));
      setSelectedIds(combined);
    }
  };

  // ⬆ Post all / ⬇ Unpost all for the customer that is open (Daniel 2026-12-16: "give me the ability to mass post and mass
  // unpost per customer"). Booked loads, covered (ENT) loads and loads already on their way off are left alone. Posting goes
  // through the normal export (its rules: AMERI sheet rates, Nolan no-rate, Mexico...); a re-post replaces the old posting.
  const massPostable = load => String(load?.status || '').toUpperCase() !== 'BOOKED' && String(load?.status || '').toUpperCase() !== 'ENT' && !load?.landstarRemoval;
  const handleClearExportFiles = async () => {
    try {
      const reply = await fetch('http://127.0.0.1:47615/clear-exports', { method: 'POST', signal: AbortSignal.timeout(15000) });
      const result = await reply.json();
      if (!reply.ok || !result.ok) throw new Error(result.error || `HTTP ${reply.status}`);
      notify(`🧹 ${result.removed} export file(s) deleted from Downloads.${result.keptAmeri ? ` ${result.keptAmeri} AMERI file(s) kept (the refresh bot uses them for 2 weeks).` : ''} Files still waiting to post were kept.`);
    } catch {
      // A teammate on the website whose browser cannot reach the bot: the bot gets it through the cloud within a minute.
      if (isTeammate && await sendJobThroughCloud('clear-exports', {})) notify('🧹 Sent to your bot: it deletes the finished export files within a minute.');
      else notify('🧹 The bot on this computer did not answer, so nothing was deleted. Is the bot running?');
    }
  };
  // Both buttons work on the WHOLE customer: every account that shares the open account's name and number (Daniel
  // 2026-12-16: "I wanted it to be the whole customer, not just certain accounts within the customer"; src/app/massPost.js).
  // A list another agent's TMS posts under their own code is left to that agent (the owner's TMS: SNB, the Coolmore
  // vans; a teammate's TMS: a shared list it does not export itself), and the question says so.
  const massPostedByOthers = account => {
    const shared = sharedCustomers[account];
    if (!shared) return false;
    return isTmsOwner(userId)
      ? Boolean(shared.isOwner) && isTeammateAutoExported(account, { ownerExports: isDanielsChatAccount })
      : !shared.isOwner && !teamExport.some(item => item.account === account);
  };
  const massPlanFor = pick => massPlan({
    brokers, selected: selectedBroker, ordersMap: paramountLatest.map || customerOrdersMap, pick, postedByOthers: massPostedByOthers
  });
  const massLeftOut = plan => (plan.others.length ? ` ${plan.others.join(', ')} ${plan.others.length > 1 ? 'are' : 'is'} posted from a teammate's TMS and left alone.` : '');
  const handlePostAllForCustomer = () => {
    // Only loads not on Landstar now (Daniel 12/16): loads already up are left as they are.
    const plan = massPlanFor(load => massPostable(load) && !isOnLandstar(load));
    if (!selectedBroker || !plan.total) { notify(`${plan.label || 'This customer'} has no open loads that are not on Landstar already.${massLeftOut(plan)}`); return; }
    const detail = describeMassPlan(plan);
    if (!window.confirm(`Post ${plan.total} load(s) of ${plan.label} that are not on Landstar?${detail ? `\n\n${detail}` : ''}\n\nLoads already on Landstar, booked loads and covered loads are left alone.`)) return;
    plan.accounts.filter(account => account.loads.length)
      .forEach(account => queueAutoExport(account.name, { force: true, ids: account.loads.map(load => String(load.id)) }));
  };
  const handleUnpostAllForCustomer = () => {
    const plan = massPlanFor(load => massPostable(load) && load.landstarPosting);
    if (!selectedBroker || !plan.total) { notify(`${plan.label || 'This customer'} has no loads posted on Landstar from this TMS.${massLeftOut(plan)}`); return; }
    const detail = describeMassPlan(plan);
    if (!window.confirm(`Take all ${plan.total} posted load(s) of ${plan.label} off Landstar?${detail ? `\n\n${detail}` : ''}\n\nThe loads stay in your TMS; booked loads are left alone. The removal bot takes them down in a few minutes.`)) return;
    const posted = plan.accounts.flatMap(account => account.loads.map(load => ({ customer: account.name, load })));
    addToUnpostQueue(posted.map(({ customer, load }) => ({ customer, loadId: String(load.id), posting: load.landstarPosting, landstarLoadId: String(load.landstarLoadId || '') })));
    void sendUnpostQueueToBot();
    posted.forEach(({ customer, load }) => patchParamountLoad(customer, String(load.id), current => markRemovalQueued(current, 'mass unpost')));
  };

  // What the two buttons are called: with several accounts, the customer's short name goes on them.
  const massAccounts = customerAccounts(brokers, selectedBroker);
  const massAccountCount = massAccounts.length;
  const massWholeCustomer = massAccountCount > 1;
  const massCustomerName = customerShortName(selectedBroker);
  const massAccountTags = massAccounts.map(account => account.tag || account.name).join(', ');

  useEffect(() => {
    try { localStorage.setItem(RAISE_APPROVALS_KEY, JSON.stringify({ items: raiseApprovals, denied: raiseDenied.current })); } catch { /* full */ }
  }, [raiseApprovals]);
  // Approve: a load left out of an export takes their rate + $25 and posts; a posted load is raised by the bot on its next pass.
  const approveRaiseItem = async item => {
    if (item.kind === 'export') {
      if (!item.customer || !item.loadId) { notify(`Could not find ${item.lane || 'that load'} in your TMS: post it by hand at $${item.to}.`); return false; }
      patchParamountLoad(item.customer, item.loadId, load => approvedExportLoad(load, item));
      queueAutoExport(item.customer, { force: true, ids: [item.loadId] });
      return true;
    }
    try {
      const reply = await fetch('http://127.0.0.1:47615/approve-raise', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ landstarLoadId: item.landstarLoadId, rate: item.to }), signal: AbortSignal.timeout(10000)
      });
      if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
      return true;
    } catch {
      notify(`The bot did not answer, so ${item.lane || 'that load'} was not approved. Is the bot running?`);
      return false;
    }
  };
  const handleApproveRaise = async item => {
    if (await approveRaiseItem(item)) setRaiseApprovals(current => current.filter(other => other.id !== item.id));
  };
  const handleDenyRaise = item => {
    raiseDenied.current = denyApproval(raiseDenied.current, item);
    setRaiseApprovals(current => current.filter(other => other.id !== item.id));
  };
  const handleApproveAllRaises = async () => {
    const done = [];
    for (const item of raiseApprovals) if (await approveRaiseItem(item)) done.push(item.id);
    setRaiseApprovals(current => current.filter(other => !done.includes(other.id)));
  };
  const handleDenyAllRaises = () => {
    raiseApprovals.forEach(item => { raiseDenied.current = denyApproval(raiseDenied.current, item); });
    setRaiseApprovals([]);
  };

  // 📄 AMERI tenders (src/app/ameriTenders.js, 12/17): every 5 minutes on the TMS of the bot computer, an accepted
  // AMERI rate confirmation whose order no AMERI account has is read from its PDF and added as ⭐ Needs capacity.
  // Through a ref, so each check uses this render's loads and import (not the ones from when the timer started).
  ameriTendersRef.current = async () => {
    const { items = [] } = await callParamountEmail({ action: 'ameriRateCons' });
    const handled = readHandled(localStorage.getItem(HANDLED_KEY));
    const due = planAmeriTenders(items, paramountLatest.map || customerOrdersMap, { handled });
    for (const item of due) {
      const order = item.orderNumber;
      handled[order] = Date.now();
      localStorage.setItem(HANDLED_KEY, JSON.stringify(handled));
      try {
        const pdf = await callParamountEmail({ action: 'rateConPdf', orderNumber: order });
        const response = await fetch('/api/read-screenshot', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ images: [{ data: pdf.data, mediaType: 'application/pdf' }], instructions: RATE_CON_INSTRUCTIONS, customer: 'AMERI' })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `the AI reader answered HTTP ${response.status}`);
        const read = rateConToLoad(result);
        if (read.error) throw new Error(read.error);
        const account = ameriAccountFor(read.load, brokers);
        if (!account) throw new Error('no AMERI account in this TMS');
        await importScreenshotFile([], 'ai', account, { presetLoads: [read.load], rateCon: true, addOnly: true, quiet: true });
        pushNotice(`📄 AMERI tender ${order} added to ${account} as ⭐ Needs capacity: ${read.load.route}, pickup ${read.load.pickupTime}, $${read.load.rateInput}. Check it and export it.`, 'warn');
      } catch (error) {
        pushNotice(`📄 AMERI tender ${order} was accepted but could not be added (${error.message || 'unknown error'}). Add it with Data → Load from rate con.`, 'warn');
      }
    }
  };
  useEffect(() => {
    if (!canStartBotHere() || !isTmsOwner(userId)) return undefined;
    const run = () => { void ameriTendersRef.current?.().catch(() => { /* next time */ }); };
    const first = setTimeout(run, 60 * 1000);
    const timer = setInterval(run, 5 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [userId]);
  // 📧 Traffic Tech loads (src/app/trafficTech.js, 12/17): every 3 minutes on the TMS of the bot computer, a new email from
  // Justin (rate in the subject, the load in two pictures) is read by the AI reader and added to Traffic 1831661 at the
  // subject rate + $200, then exported to Landstar by itself.
  trafficTechRef.current = async () => {
    const { items = [] } = await callParamountEmail({ action: 'trafficTechLoads' });
    const handled = readTrafficHandled(localStorage.getItem(TRAFFIC_HANDLED_KEY));
    const due = planTrafficLoads(items, paramountLatest.map || customerOrdersMap, { handled });
    for (const item of due) {
      handled[item.messageId] = Date.now();
      localStorage.setItem(TRAFFIC_HANDLED_KEY, JSON.stringify(handled));
      try {
        const email = await callParamountEmail({ action: 'trafficTechImages', messageId: item.messageId });
        const response = await fetch('/api/read-screenshot', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ images: email.images, instructions: TRAFFIC_INSTRUCTIONS, customer: TRAFFIC_ACCOUNT })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `the AI reader answered HTTP ${response.status}`);
        const read = trafficToLoad(result, item);
        if (read.error) throw new Error(read.error);
        if (!brokers.includes(TRAFFIC_ACCOUNT)) setBrokers(prev => (prev.includes(TRAFFIC_ACCOUNT) ? prev : [...prev, TRAFFIC_ACCOUNT]));
        await importScreenshotFile([], 'ai', TRAFFIC_ACCOUNT, { presetLoads: [read.load], addOnly: true, quiet: true });
        pushNotice(`📧 Traffic Tech load added to ${TRAFFIC_ACCOUNT}: ${read.load.route}, pickup ${read.load.pickupTime}, $${read.load.rateInput}. Exporting it to Landstar.`, 'auto');
        queueAutoExport(TRAFFIC_ACCOUNT, { ids: [read.load.id] });
      } catch (error) {
        pushNotice(`📧 Traffic Tech email "${item.subject}" could not be added (${error.message || 'unknown error'}). Add that load by hand.`, 'warn');
      }
    }
  };
  useEffect(() => {
    if (!canStartBotHere() || !isTmsOwner(userId)) return undefined;
    const run = () => { void trafficTechRef.current?.().catch(() => { /* next time */ }); };
    const first = setTimeout(run, 45 * 1000);
    const timer = setInterval(run, 3 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [userId]);
  // Para's rate confirmation emails, every 3 minutes, on the TMS of the bot computer.
  useEffect(() => {
    if (!canStartBotHere() || !isTmsOwner(userId)) return undefined;
    let stopped = false;
    const read = async () => {
      try {
        const { items = [] } = await callParamountEmail({ action: 'paraRateCons' });
        if (!stopped) setParaRateCons(items);
      } catch { /* next time */ }
    };
    void read();
    const timer = setInterval(read, 3 * 60 * 1000);
    return () => { stopped = true; clearInterval(timer); };
  }, [userId]);
  // One card per booked Para load whose rate confirmation is not accepted yet. The button stays off without the driver,
  // cell and tractor, or while one is being sent (or was sent in the last 30 minutes).
  // A link older than 4 hours has expired (Para: 1 hour, AMERI: 1.5 hours): no card for it.
  // Only the newest link of each order (Daniel 12/17, 2298551: the first link expired and Para sent a new one).
  const newestParaLinks = paraRateCons.filter(item => item.url && !item.accepted && !(Date.now() - Date.parse(item.at) > 4 * 60 * 60 * 1000))
    .filter((item, index, list) => !list.some((other, i) => i !== index && other.order === item.order && (Date.parse(other.at) > Date.parse(item.at) || (other.at === item.at && i < index))));
  const paraRateConCards = newestParaLinks.flatMap(item => {
    for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
      // AMERI signs the same way (Daniel 12/17).
      if (!/^\s*(para\b|ameri)/i.test(customer)) continue;
      const load = (loads || []).find(entry => String(entry.id) === item.order && String(entry.status || '').toUpperCase() === 'BOOKED');
      if (!load) continue;
      const sentAt = Date.parse(load.paraRateCon?.sentAt || '');
      // The last try was on this link (its error or "being sent" counts only for it; a new link starts fresh, 12/17).
      const sameLink = load.paraRateCon?.url ? load.paraRateCon.url === item.url : !(Date.parse(item.at) > sentAt);
      // Done: accepted here, or found already accepted (12/17: AMERI 2556212 was accepted 12/15; that email is not in this Gmail).
      if (load.paraRateCon?.confirmation || load.paraRateCon?.acceptedAt || (sameLink && Number.isFinite(sentAt) && Date.now() - sentAt < 30 * 60 * 1000 && !load.paraRateCon?.error)) return [];
      // No driver info on the load: Daniel's own (Daniel 12/17: "just add my name for driver, my phone number, truck 1 trailer 1").
      const noDriver = !String(load.driver || '').trim() && !String(load.driverPhone || '').trim() && !String(load.truck || '').trim();
      const driver = noDriver ? 'Daniel Gomez' : String(load.driver || '').trim();
      const cell = noDriver ? '484-575-6486' : String(load.driverPhone || '').trim();
      const tractor = noDriver ? '1' : String(load.truck || '').trim();
      const missing = [!driver && 'driver name', !cell && 'driver cell', !tractor && 'truck #'].filter(Boolean);
      return [{ ...item, customer, loadId: String(load.id), driver, cell, tractor, trailer: noDriver ? '1' : String(load.trailer || '').trim(),
        lane: `${load.origCity || ''}, ${load.origSt || ''} → ${load.destCity || ''}, ${load.destSt || ''}`,
        rate: load.rateInput ? `$${load.rateInput}` : '', sending: Boolean(paraSending[item.order]),
        problem: missing.length ? `Add the ${missing.join(', ')} on the load first.` : sameLink && load.paraRateCon?.error ? `Last try: ${load.paraRateCon.error}` : '' }];
    }
    return [];
  });
  const handleParaAccept = async item => {
    setParaSending(current => ({ ...current, [item.order]: true }));
    try {
      const reply = await fetch('http://127.0.0.1:47615/para-accept', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: item.order, url: item.url, driver: item.driver, cell: item.cell, tractor: item.tractor, trailer: item.trailer, customer: item.customer, loadId: item.loadId }),
        signal: AbortSignal.timeout(10000)
      });
      const result = await reply.json().catch(() => ({}));
      if (!reply.ok) throw new Error(result.error || `HTTP ${reply.status}`);
      patchParamountLoad(item.customer, item.loadId, load => ({ ...load, paraRateCon: { sentAt: new Date().toISOString(), url: item.url } }));
    } catch (error) {
      notify(`Rate confirmation #${item.order} was not sent to the bot: ${error.message}`);
    } finally {
      setParaSending(current => { const next = { ...current }; delete next[item.order]; return next; });
    }
  };

  useEffect(() => { openedLoad.current = ''; }, [loadFilters, filter, laneSort]);
  const handleClearAllFilters = () => {
    setSearchQuery('');
    setLoadFilters({ rate: '', minMiles: '', maxMiles: '', pickupState: '', deliveryState: '', pickupDate: '', posting: '' });
    setLaneSort('');
  };

  // After an import: show the imported list itself, not a leftover search, filter or the
  // Booked Loads page (those made fresh imports look like they never arrived).
  const showImportedList = (customer, importedLoads) => {
    // An import shows its whole list: the customer's saved filters are not put back this time.
    filterMemory.current.skipRestore = true;
    handleClearAllFilters();
    setView('loads');
    // The import is done: close the Tools & Customers drawer (even when kept open) so the
    // imported loads are right there (Daniel 2026-11-27).
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
      window.dispatchEvent(new Event('tms-close-drawer'));
    }
    // Loads that came in misread or that the export would refuse (src/lib/loadChecks.js,
    // Daniel 2026-12-05): one warning listing them, instead of finding out at export.
    const problems = customer ? describeImportProblems(customer, importedLoads) : '';
    if (problems) pushNotice(problems, 'warn');
  };

  // Paste Text List: a load list written as text (Ryan's Square 2570577 messages) into the
  // selected customer, through the same merge as every other import (src/lib/textLoads.js).
  const handleTextImport = () => {
    if (!selectedBroker) {
      notify('Pick the customer on the left first (for example Square 2570577), then import.');
      return;
    }
    const { loads, problems } = parseTextLoadList(textImport || '', { source: `${selectedBroker} text list` });
    const problemText = problems.length ? `\n\nNot imported (fix and paste again):\n• ${problems.join('\n• ')}` : '';
    if (!loads.length) {
      notify(`No loads found. Each load needs a "City, ST ZIP → City, ST ZIP" line, then its weight, Ref # and DEL date.${problemText}`);
      return;
    }
    try {
      const existingOrders = customerOrdersMap[selectedBroker] || [];
      const replacement = replaceImportedCustomerLoads(selectedBroker, loads, existingOrders);
      queueDroppedPostings(replacement, existingOrders);
      // From the current accounts, not the copy from when this import started (2026-11-30: lists
      // imported side by side erased each other).
      const keptLoads = keepNewerDriverInfo(replacement.loads, (paramountLatest.map || {})[selectedBroker]);
      const nextOrders = { ...(paramountLatest.map || customerOrdersMap), [selectedBroker]: keptLoads };
      const saved = persistAppData(brokers, nextOrders);
      setCustomerOrdersMap(prev => ({ ...prev, [selectedBroker]: keepNewerDriverInfo(replacement.loads, prev[selectedBroker]) }));
      setSelectedIds(getImportedLoadSelection(selectedBroker, replacement.processedLoads));
      showImportedList(selectedBroker, replacement.processedLoads);
      setFilter('OPEN');
      setTextImport(null);
      notify(
        `📋 Text list imported into ${selectedBroker}:\n`
        + `• Loads read: ${loads.length}\n`
        + `• Total in list: ${replacement.loads.length}\n`
        + getImportReplacementMessage(replacement)
        + '• Pickup days are estimated from the delivery date and miles (see each load\'s notes): confirm them before exporting.\n'
        + '• No rates were in the list: add yours before exporting.'
        + problemText
        + (saved ? '' : '\n\nWarning: saving failed, check browser storage.')
      );
    } catch (error) {
      notify(`Text import failed: ${error.message}`);
    }
  };

  const handleDeleteSelected = () => {
    if (selectedIds.length === 0) return;
    if (window.confirm(`Are you sure you want to delete ${selectedIds.length} selected loads?`)) {
      const remaining = orders.filter(o => !selectedIds.includes(selectionKey(selectedBroker, o.id)));
      setCustomerOrdersMap(prev => Object.fromEntries(Object.entries(prev).map(([customer, loads]) => [
        customer, filter === 'OFFER' || customer === selectedBroker
          ? loads.filter(o => !selectedIds.includes(selectionKey(customer, o.id))) : loads
      ])));
      setSelectedIds([]);
      if (remaining.length > 0) setSelectedOrder(remaining[0]);
      else setSelectedOrder(null);
    }
  };

  const handleStatusChange = (newStatus) => {
    if (!selectedOrder) return;
    const updatedOrder = {
      ...selectedOrder,
      status: newStatus,
      tag: getStatusTag(newStatus)
    };
    if (newStatus !== 'BOOKED') {
      if (selectedOrder.bookedAt) dropBookingLogEntry(selectedBroker, selectedOrder.id);
      delete updatedOrder.bookedAt;
    }
    setSelectedOrder(updatedOrder);
    setCustomerOrdersMap(prev => ({
      ...prev,
      [selectedBroker]: prev[selectedBroker].map(o => o.id === updatedOrder.id ? updatedOrder : o)
    }));
  };

  const handleMoveSelected = (newStatus) => {
    if (selectedIds.length === 0) return;
    const tag = getStatusTag(newStatus);
    // Moved out of BOOKED: off the bookings report too, like a single load (review 2026-11-30).
    const moved = load => {
      const next = { ...load, status: newStatus, tag };
      if (newStatus !== 'BOOKED') delete next.bookedAt;
      return next;
    };
    if (newStatus !== 'BOOKED') {
      for (const [customer, loads] of Object.entries(paramountLatest.map || customerOrdersMap)) {
        if (!(filter === 'OFFER' || customer === selectedBroker)) continue;
        for (const load of loads || []) {
          if (load?.bookedAt && selectedIds.includes(selectionKey(customer, load.id))) dropBookingLogEntry(customer, load.id);
        }
      }
    }
    setCustomerOrdersMap(prev => Object.fromEntries(Object.entries(prev).map(([customer, loads]) => [
      customer, filter === 'OFFER' || customer === selectedBroker
        ? loads.map(o => selectedIds.includes(selectionKey(customer, o.id)) ? moved(o) : o)
        : loads
    ])));
    setSelectedOrder(current => (
      current && selectedIds.includes(selectionKey(selectedBroker, current.id)) ? moved(current) : current
    ));
  };

  const copyToClipboard = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      console.error(`Could not copy ${label} to the clipboard:`, error);
    }
  };

  useEffect(() => {
    const complete = addCustomersWithLoads(brokers, customerOrdersMap);
    if (complete !== brokers) setBrokers(complete);
  }, [brokers, customerOrdersMap]);

  // Picks up changes saved from another browser or by teammates on shared customers.
  // Only keys whose stored value actually changed are adopted, so an unrelated sync
  // event (e.g. a lane-rate update) never replaces the load list being worked on.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const reloadSavedData = event => {
      // Edits still waiting to be saved go first, so a change from another tab or device can't
      // replace them (the save's own newer-data check merges the two).
      flushPendingSave();
      const fromCloud = event?.type === 'landstar-data-changed';
      // 🔥 Hot lanes imported on another computer arrive with the cloud sync too.
      if (fromCloud) setHotLanes(readHotLanes());
      let values;
      try {
        values = {
          landstar_brokers: localStorage.getItem('landstar_brokers'),
          landstar_customerOrdersMap: localStorage.getItem('landstar_customerOrdersMap'),
          landstar_laneRates: localStorage.getItem('landstar_laneRates'),
          landstar_rateHistory: localStorage.getItem('landstar_rateHistory'),
          landstar_exportedLoads: localStorage.getItem('landstar_exportedLoads'),
          landstar_profile: localStorage.getItem('landstar_profile')
        };
      } catch (error) {
        console.error('Could not load the latest saved data:', error);
        return;
      }
      initSyncGuardFromStorage();
      const versions = readDataVersions();
      const changedKeys = getChangedSyncedKeys(values);
      const adopted = {};
      const { adopt, heal } = classifyChangedSyncedKeys(changedKeys, versions, fromCloud);
      // A same-browser load-list change without a version bump came from an outdated
      // app version or a stale tab; keep this tab's newer list and restore it instead.
      if (heal) scheduleUnversionedLoadListHeal();
      // A missing value is never adopted: an empty slot would otherwise load the
      // sample loads over the real list.
      adopt.forEach(key => { if (values[key] !== null) adopted[key] = values[key]; });
      // Track version bumps that arrived without content changes.
      markStorageAdopted({});
      if (!Object.keys(adopted).length) return;
      let nextBrokers;
      let nextOrders;
      let nextRates;
      let nextRateHistory;
      let nextRegistry;
      let brokerList;
      let ordersMap;
      try {
        if ('landstar_brokers' in adopted) {
          nextBrokers = normalizeBrokerList(JSON.parse(adopted.landstar_brokers));
        }
        if ('landstar_customerOrdersMap' in adopted) {
          // How long taking in a changed list takes goes in the speed record (a teammate's change, mostly).
          const reloadTimed = speedTimer('reload list');
          nextOrders = removeExpiredExportedLoads(readSavedOrders(adopted.landstar_customerOrdersMap));
          reloadTimed();
        }
        if ('landstar_laneRates' in adopted) {
          const savedRates = JSON.parse(adopted.landstar_laneRates);
          nextRates = savedRates && typeof savedRates === 'object' && !Array.isArray(savedRates) ? savedRates : {};
        }
        if ('landstar_rateHistory' in adopted) {
          const savedHistory = JSON.parse(adopted.landstar_rateHistory);
          nextRateHistory = Array.isArray(savedHistory) ? savedHistory : [];
        }
        if ('landstar_exportedLoads' in adopted) {
          const savedRegistry = JSON.parse(adopted.landstar_exportedLoads);
          nextRegistry = savedRegistry && typeof savedRegistry === 'object' && !Array.isArray(savedRegistry) ? savedRegistry : {};
        }
        if (nextBrokers || nextOrders) {
          brokerList = nextBrokers || normalizeBrokerList(JSON.parse(values.landstar_brokers));
          ordersMap = nextOrders || removeExpiredExportedLoads(readSavedOrders(values.landstar_customerOrdersMap));
        }
      } catch (error) {
        console.error('Could not load the latest saved data:', error);
        return;
      }
      markStorageAdopted(adopted);
      if (nextBrokers) setBrokers(nextBrokers);
      if (nextOrders) setCustomerOrdersMap(nextOrders);
      if (nextRates) setLaneRates(nextRates);
      if (nextRateHistory) setRateHistory(nextRateHistory);
      if (nextRegistry) setExportedLoadRegistry(nextRegistry);
      setProfile(getUserProfile());
      if (nextBrokers || nextOrders) {
        const nextSelected = brokerList.includes(selectedBroker) ? selectedBroker : brokerList[0];
        setSelectedBroker(nextSelected);
        setSelectedOrder(current => {
          const loads = ordersMap[nextSelected] || [];
          return (current && loads.find(load => String(load.id) === String(current.id))) || loads[0] || null;
        });
      }
    };
    reloadSavedDataFn = reloadSavedData;
    window.addEventListener('landstar-data-changed', reloadSavedData);
    window.addEventListener('storage', reloadSavedData);
    return () => {
      if (reloadSavedDataFn === reloadSavedData) reloadSavedDataFn = null;
      window.removeEventListener('landstar-data-changed', reloadSavedData);
      window.removeEventListener('storage', reloadSavedData);
    };
  }, [selectedBroker]);

  useEffect(() => (sharing ? sharing.onSharedCustomersChange(setSharedCustomers) : undefined), [sharing]);
  // ⚡ Fast saves can be turned off for one user from the database (My Settings' fastSaves: false): this TMS
  // and its cloud sync then work the long way again, without an update.
  useEffect(() => {
    const on = profile.fastSaves !== false;
    if (!on) { fastSaves = false; forgetOrderTexts(); }
    sharing?.setFastOrders?.(on && fastSaves);
  }, [profile.fastSaves, sharing]);

  const openProfileSettings = () => setProfileDraft({ ...profile, phone: formatPhone(profile.phone) });
  // The signed-in account bar (bottom right, next to Sign out) opens My Settings through this.
  if (typeof window !== 'undefined') window.__tmsOpenSettings = openProfileSettings;

  const handleSaveProfile = (e) => {
    e.preventDefault();
    const nextProfile = {
      // Everything else in the profile stays as it is (review 2026-11-30: saving My Settings used to
      // drop paused accounts, Stop/Resume RXO, settlements and lane-text drivers).
      ...profile,
      // Kept as they are: ⚙ customer rules and Google Chat list-name answers (set elsewhere).
      customerRules: profile.customerRules || {},
      chatSheetAccounts: profile.chatSheetAccounts || {},
      truckBook: profile.truckBook || {},
      carrierBook: profile.carrierBook || {},
      phone: profileDraft.phone.replace(/\D/g, ''),
      postingCode: profileDraft.postingCode.trim().toUpperCase(),
      visibilityGroup: profileDraft.visibilityGroup.trim().toUpperCase(),
      flag: profileDraft.flag,
      teamLogo: normalizeTeamLogo(profileDraft.teamLogo),
      fuelSurcharge: normalizeFuelSurchargeRates(profileDraft.fuelSurcharge)
    };
    const invalidFuelSurcharge = Object.entries(profileDraft.fuelSurcharge || {})
      .some(([, value]) => String(value ?? '').trim() !== '' && !(Number(String(value).replace(/[$,]/g, '')) > 0));
    if (invalidFuelSurcharge) {
      notify('Fuel surcharge rates must be a positive $/mile number, or blank to skip a region.');
      return;
    }
    if (nextProfile.phone.length !== 10) {
      notify('Enter a 10-digit phone number.');
      return;
    }
    if (!nextProfile.postingCode || !nextProfile.visibilityGroup) {
      notify('Enter your posting code and visibility group.');
      return;
    }
    if (!isValidPostingCode(nextProfile.postingCode)) {
      notify('Posting code must be 10 characters or fewer.');
      return;
    }
    try {
      writeSyncedKey('landstar_profile', JSON.stringify(nextProfile));
    } catch (error) {
      console.error('Could not save My Settings:', error);
      notify('Could not save My Settings. Check available browser storage and try again.');
      return;
    }
    setProfile(nextProfile);
    setProfileDraft(null);
  };

  const openShareDialog = async (customer) => {
    setShareCustomerName(customer);
    setShareSelection([]);
    setShareMessage('Loading teammates…');
    try {
      setTeammates(await sharing.listTeammates());
      setShareMessage('');
    } catch (error) {
      console.error('Could not load teammates:', error);
      setShareMessage(error.message || 'Could not load teammates.');
    }
  };

  const runShareAction = async (action, successMessage) => {
    setShareBusy(true);
    setShareMessage('');
    try {
      await action();
      setShareSelection([]);
      setShareMessage(successMessage);
      return true;
    } catch (error) {
      console.error('Customer sharing failed:', error);
      setShareMessage(error.message || 'Something went wrong. Try again.');
      return false;
    } finally {
      setShareBusy(false);
    }
  };

  const teammateEmail = (userId) => teammates.find(person => person.id === userId)?.email || 'a teammate';

  const toggleShareSelection = (userId) => {
    setShareSelection(current => current.includes(userId)
      ? current.filter(id => id !== userId)
      : [...current, userId]);
  };

  const renderSchedulePicker = field => {
    const parts = parseSchedulePickerParts(selectedOrder?.[field]);
    const update = (side, key, inputValue) => {
      const current = parseSchedulePickerParts(selectedOrder?.[field]);
      const next = { from: current.from || {}, to: current.to || {} };
      next[side] = { ...next[side], [key]: inputValue };
      if (key === 'time' && inputValue && !next[side].date) {
        const other = side === 'from' ? next.to : next.from;
        next[side].date = other.date || new Date().toISOString().slice(0, 10);
      }
      if (!next[side].date && !next[side].time) next[side] = null;
      handleFieldChange(field, formatSchedulePickerParts(next.from, next.to));
    };
    const pickerClass = 'w-full min-w-0 min-h-[48px] bg-[#0b132b] border border-[#1c2541] rounded-lg px-3 py-2 text-base text-white [color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-blue-400';
    const scheduleLabel = field === 'pickupTime' ? 'Pickup' : 'Delivery';
    // 📅 One-tap days and hours (Daniel 2026-12-11: "make the calendar more user friendly"); the exact
    // date and time boxes stay below for anything else.
    const current = selectedOrder?.[field] || '';
    const { dates: pickedDates, hours: pickedHours } = readSchedule(current);
    const pickedDay = pickedDates.length === 1 ? scheduleDayText(pickedDates[0]) : '';
    const days = field === 'deliveryTime' && deliveryChoices(selectedOrder?.pickupTime).length
      ? deliveryChoices(selectedOrder?.pickupTime) : dayChoices(new Date());
    const chip = active => `px-3 rounded-lg text-sm font-semibold cursor-pointer border ${active ? 'bg-violet-700 border-violet-400 text-white' : 'bg-slate-800 border-slate-600 text-gray-100 hover:bg-slate-700'}`;
    return (
      <div className="mt-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${scheduleLabel} day`}>
        {days.map(({ date, label }) => (
          <button key={label} type="button" onClick={() => handleFieldChange(field, withDay(current, date))}
            className={chip(pickedDay === scheduleDayText(date))} style={{ minHeight: 38 }}>{label}</button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5 mt-1.5" role="group" aria-label={`${scheduleLabel} hours`}>
        {HOUR_CHOICES.map(hours => (
          <button key={hours.join('-')} type="button" onClick={() => handleFieldChange(field, withHours(current, hours))}
            className={chip(Boolean(pickedHours) && pickedHours[0] === hours[0] && pickedHours[1] === hours[1])} style={{ minHeight: 38 }}>{hoursLabel(hours)}</button>
        ))}
      </div>
      <p className="text-xs text-gray-400 mt-2">Or the exact dates and times:</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
        {['from', 'to'].map(side => (
          <div key={side} className="min-w-0">
            <span className="block text-sm font-semibold text-gray-300 mb-1">{side === 'from' ? 'From' : 'To'}</span>
            <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2">
              <input aria-label={`${scheduleLabel} ${side} date`} type="date" value={parts[side]?.date || ''} onChange={e => update(side, 'date', e.target.value)} className={pickerClass} />
              <input aria-label={`${scheduleLabel} ${side} time`} type="time" value={parts[side]?.time || ''} onChange={e => update(side, 'time', e.target.value)} className={pickerClass} />
            </div>
          </div>
        ))}
      </div>
      </div>
    );
  };

  const renderCopyableField = (label, field) => (
    <div className="min-w-0">
      <button type="button" onClick={() => copyToClipboard(selectedOrder[field] || '', label)} aria-label={`Copy ${label}`} title={`Click to copy the ${label.toLowerCase()}`} className="tms-copy-label">{label}<span aria-hidden="true">⧉</span></button>
      <div className="flex gap-1">
        <input
          type="text"
          aria-label={label}
          list={field === 'origCity' || field === 'destCity' ? `${field}-suggestions` : undefined}
          onFocus={() => {
            if (!locationData) void import('./lib/zipcodesLite.js').then(module => setLocationData(module.default || module))
              .catch(error => { console.error('Could not load city suggestions:', error); pushNotice('City suggestions could not load. Enter the city, state and ZIP by hand.'); });
          }}
          value={selectedOrder[field] || ''}
          onChange={(e) => handleFieldChange(field, e.target.value)}
          className="min-w-0 w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-xs text-white"
        />
        {(field === 'origCity' || field === 'destCity') && (
          <datalist id={`${field}-suggestions`}>
            {getCitySuggestions(locationData, selectedOrder[field]).map(place => (
              <option key={`${place.city}|${place.state}`} value={`${place.city.toUpperCase()}, ${place.state}`} label={`ZIP ${place.zip}`} />
            ))}
          </datalist>
        )}
      </div>
    </div>
  );

  const handleAddBroker = (e) => {
    e.preventDefault();
    const name = normalizeCustomerName(newBrokerInput);
    if (name && !brokers.includes(name)) {
      const updatedBrokers = [...brokers, name];
      setBrokers(updatedBrokers);
      setCustomerOrdersMap(prev => ({ ...prev, [name]: [] }));
      handleSelectBroker(name);
      setNewBrokerInput('');
      setIsAddingBroker(false);
    }
  };

  const handleSaveEditBroker = (oldName, e) => {
    e.preventDefault();
    if (sharedCustomers[oldName]) {
      notify('This customer is shared, so its name cannot be changed. Use 🤝 Share to stop sharing first.');
      return;
    }
    const newName = normalizeCustomerName(editBrokerInput);
    if (newName && !brokers.includes(newName)) {
      const updatedBrokers = brokers.map(b => b === oldName ? newName : b);
      setBrokers(updatedBrokers);
      
      setCustomerOrdersMap(prev => {
        const copy = { ...prev };
        copy[newName] = copy[oldName];
        delete copy[oldName];
        return copy;
      });

      // Everything else that belongs to the customer moves too (Daniel 2026-12-09, COOLM): rules,
      // chat list names, lane rates, export history, rate history (src/app/renameCustomer.js).
      const moved = renameCustomerData({
        customerRules: profile.customerRules, chatSheetAccounts: profile.chatSheetAccounts,
        laneRates, exportedRegistry: exportedLoadRegistry, rateHistory
      }, oldName, newName);
      setLaneRates(moved.laneRates);
      setExportedLoadRegistry(moved.exportedRegistry);
      setRateHistory(moved.rateHistory);
      const nextProfile = { ...profile, customerRules: moved.customerRules, chatSheetAccounts: moved.chatSheetAccounts };
      try {
        if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
      } catch (error) {
        console.error('Could not move the customer rules to the new name:', error);
      }

      if (selectedBroker === oldName) {
        setSelectedBroker(newName);
      }
      setEditingBroker(null);
      setEditBrokerInput('');
    }
  };

  const handleDeleteBroker = (brokerToDelete, e) => {
    e.stopPropagation();
    if (sharedCustomers[brokerToDelete]) {
      notify(sharedCustomers[brokerToDelete].isOwner
        ? 'This customer is shared. Use 🤝 Share → Stop sharing before deleting it.'
        : 'This customer is shared with you. Use 🤝 Share → Leave to remove it from your list.');
      return;
    }
    if (brokers.length <= 1) {
      notify("You must keep at least one customer/broker.");
      return;
    }
    if (window.confirm(`Delete customer "${brokerToDelete}"?`)) {
      const updatedBrokers = brokers.filter(b => b !== brokerToDelete);
      setBrokers(updatedBrokers);
      
      setCustomerOrdersMap(prev => {
        const copy = { ...prev };
        delete copy[brokerToDelete];
        return copy;
      });

      if (selectedBroker === brokerToDelete) {
        handleSelectBroker(updatedBrokers[0]);
      }
    }
  };

  const handleGmailImport = async () => {
    if (!gmailAuthReady || !window.google?.accounts?.oauth2) {
      notify(gmailImportProgress || 'Google authorization is still loading. Wait a moment and try again.');
      return;
    }
    if (!gmailClientId.trim()) {
      notify('Enter a Google OAuth Web client ID first. The Gmail setup instructions are shown above the search box.');
      return;
    }
    if (!gmailQuery.trim()) {
      notify('Enter a Gmail search query, such as newer_than:7d or from:loads@example.com.');
      return;
    }

    let accessToken;
    try {
      localStorage.setItem('landstar_gmailClientId', gmailClientId.trim());
      accessToken = await new Promise((resolve, reject) => {
        const tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: gmailClientId.trim(),
          scope: 'https://www.googleapis.com/auth/gmail.readonly',
          callback: response => {
            if (response.error || !response.access_token) {
              reject(new Error(response.error_description || response.error || 'Google did not grant Gmail read-only access.'));
              return;
            }
            resolve(response.access_token);
          },
          error_callback: error => reject(new Error(error.message || 'Google authorization was cancelled or blocked.'))
        });
        tokenClient.requestAccessToken({ prompt: 'consent' });
      });

      setGmailImportProgress('Searching Gmail...');
      const apiHeaders = { Authorization: `Bearer ${accessToken}` };
      const searchResponse = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(gmailQuery.trim())}&maxResults=1`,
        { headers: apiHeaders }
      );
      if (!searchResponse.ok) {
        throw await getGmailApiError(searchResponse, 'search');
      }
      const searchResult = await searchResponse.json();
      const messages = searchResult.messages || [];
      if (!messages.length) {
        notify('Gmail search found no matching messages.');
        return;
      }

      const parsedLoads = [];
      for (let index = 0; index < messages.length; index += 1) {
        setGmailImportProgress('Reading newest matching email...');
        const messageResponse = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messages[index].id)}?format=full`,
          { headers: apiHeaders }
        );
        if (!messageResponse.ok) {
          throw await getGmailApiError(messageResponse, `message read for ${messages[index].id}`);
        }
        const message = await messageResponse.json();
        const text = getGmailMessageText(message.payload || {}, selectedBroker);
        parsedLoads.push(...parseGmailLoadEmail(text, selectedBroker, laneRates));
      }

      if (!parsedLoads.length) {
        notify('The newest matching email was read, but no load rows could be recognized. Check that the email contains load numbers, origin/destination, weight, and pickup-date headings.');
        return;
      }

      const payerLoads = applyRxoPayerBusinessHours(parsedLoads, selectedBroker);
      const latestRegistry = getLatestExportedRegistry();
      const exportedRecords = getExportedRecordsForCustomer(latestRegistry, selectedBroker);
      const { exportedCount, exportedLoadIds } = countPreviouslyExportedLoads(payerLoads, exportedRecords);
      const { loads: deduplicatedLoads, duplicateCount } = isRxoCustomer(selectedBroker)
        ? removeDuplicateLoadImports(payerLoads)
        : { loads: payerLoads, duplicateCount: 0 };
      const existingOrders = customerOrdersMap[selectedBroker] || [];
      const uniqueLoads = keepPreviouslyExportedLoadsOpen(
        markDifferentScheduleLoadsEnt(deduplicatedLoads, existingOrders, selectedBroker),
        exportedLoadIds,
        selectedBroker
      );
      if (!uniqueLoads.length) {
        notify(`Found ${parsedLoads.length} loads, but they were all duplicates.`);
        return;
      }

      // Auto-fetch DAT rates for Gmail imported loads if missing
      const gmailDatRateError = await applyDatRatesForImport(uniqueLoads, selectedBroker, laneRates, setLaneRates);
      setRateHistory(readRateHistory());

      const { mileageError: mileageCalculationError } = await applyGoogleRoadMiles(
        deduplicatedLoads,
        setGmailImportProgress,
        'Imported from Gmail'
      );

      const resolvedLoads = [];
      uniqueLoads.forEach(load => {
        resolvedLoads.push(assignImportedLoadIdentity(applyPastPickupEntStatus(load, existingOrders), existingOrders, resolvedLoads));
      });
      const merged = new Map(existingOrders.map(load => [String(load.id), load]));
      resolvedLoads.forEach(load => {
        const existingLoad = merged.get(String(load.id));
        const keepsEnt = existingLoad && existingLoad.status === 'ENT' && !isNewDayForExistingLoad(existingLoad, load);
        const wasPreviouslyExported = exportedLoadIds.has(normalizeLoadId(load.id));
        const preserveStatus = preservesImportedLoadStatus(selectedBroker);
        merged.set(String(load.id), existingLoad
          ? {
            ...existingLoad,
            ...load,
            ...(preserveStatus
              ? getReimportedLoadStatus(existingLoad, wasPreviouslyExported)
              : {}),
            ...(!preserveStatus && existingLoad.status !== 'OFFER' && wasPreviouslyExported
              ? { status: 'OPEN', tag: 'OPEN' }
              : !preserveStatus && keepsEnt ? { status: 'ENT', tag: 'ENT' } : {}),
            ...(existingLoad.status === 'OFFER' && !isNewDayForExistingLoad(existingLoad, load)
              ? { status: 'OFFER', tag: 'OFFER' } : {}),
            ...(isNewDayForExistingLoad(existingLoad, load) ? { landstarExportedAt: undefined } : {}),
            miles: load.miles || existingLoad.miles,
            rateInput: load.rateSource === 'customer-bin' ? load.rateInput : existingLoad.rateInput || load.rateInput,
            rateSource: load.rateSource === 'customer-bin' ? load.rateSource : existingLoad.rateSource || load.rateSource
          }
          : load);
      });
      const mergedList = Array.from(merged.values());
      const { loads: mergedFinalLoads, duplicateCount: existingDuplicates } = isRxoCustomer(selectedBroker)
        ? removeDuplicateLoadImports(mergedList)
        : { loads: mergedList, duplicateCount: 0 };
      const replacement = replaceImportedCustomerLoads(selectedBroker, payerLoads, existingOrders);
      queueDroppedPostings(replacement, existingOrders);
      const finalLoads = replacement ? replacement.loads : mergedFinalLoads;
      const nextOrders = { ...(paramountLatest.map || customerOrdersMap), [selectedBroker]: keepNewerDriverInfo(finalLoads, (paramountLatest.map || {})[selectedBroker]) };
      const saved = persistAppData(brokers, nextOrders);
      setCustomerOrdersMap(prev => ({ ...prev, [selectedBroker]: keepNewerDriverInfo(finalLoads, prev[selectedBroker]) }));
      setSelectedOrder(finalLoads.find(load => load.id === resolvedLoads[0].id) || finalLoads[0]);
      setSelectedIds(getImportedLoadSelection(selectedBroker, replacement?.processedLoads || resolvedLoads));
      showImportedList(selectedBroker, replacement?.processedLoads || resolvedLoads);
      setFilter('OPEN');
      
      notify(
        `✉️ Gmail Import Complete for ${selectedBroker}:\n` +
        `• Recognized loads: ${parsedLoads.length}\n` +
        `• Unique loads imported: ${replacement ? finalLoads.length : uniqueLoads.length}\n` +
        `• Total in list: ${finalLoads.length}\n` +
        getImportReplacementMessage(replacement) +
        (exportedCount > 0
          ? preservesImportedLoadStatus(selectedBroker)
            ? `• Previously exported; moved to OPEN: ${exportedCount}\n`
            : `• Previously exported; kept OPEN: ${exportedCount}\n`
          : '') +
        (gmailDatRateError ? `• DAT rates could not be fetched; enter rates manually. DAT reported: ${gmailDatRateError}\n` : '') +
        (saved ? '• Status: Saved successfully in browser storage.' : '• Warning: Save failed, check browser storage.')
      );

      if (!saved || mileageCalculationError) notify(`${saved ? '' : 'Saving failed; keep this page open and check browser storage. '}${mileageCalculationError ? `Driving miles were not calculated and remain blank where no prior miles were saved. You can still enter miles manually. Google Routes reported: ${mileageCalculationError}` : ''}`.trim());
    } catch (error) {
      console.error('Gmail load import failed:', error);
      notify(`Gmail import failed: ${error.message || 'Check your Google OAuth client ID, Gmail API setup, and search query.'}`);
    } finally {
      setGmailImportProgress('');
    }
  };

  // One customer's list often comes as several Excel files (or tabs). Pick them all at
  // once: they are combined into one list first, so a Landstar posting is only removed
  // when its load is on none of them. Importing them one at a time treats each file as
  // the whole list and removes the other files' postings. RXO is the exception: its van,
  // flatbed and reefer lists can be uploaded one at a time — an import only replaces the
  // equipment categories in the file (see replaceImportedCustomerLoads).
  // options.quiet: the "Import Complete" summary shows as a TMS notice, not a pop-up (Google
  // Chat imports). Resolves true once the loads are imported and selected.
  // SNB: this list's loads replace its loads from last time; once all three lists (lowes, $$,
  // big list) have come in tagged, untagged loads from before are cleared once (Daniel 2026-11-28).
  const applySnbList = (loads, incoming, list) => {
    const { loads: replaced, removed, covered } = replaceSnbList(loads, incoming, list);
    let result = replaced;
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem(SNB_LISTS_SEEN_KEY) || '{}') || {}; } catch { /* first time */ }
    seen[list] = new Date().toISOString();
    let untagged = 0;
    if (!seen.cleared && SNB_LISTS.every(name => seen[name])) {
      const cleared = clearUntaggedSnbLoads(result);
      result = cleared.loads;
      untagged = cleared.removed;
      seen.cleared = new Date().toISOString();
    }
    try { localStorage.setItem(SNB_LISTS_SEEN_KEY, JSON.stringify(seen)); } catch { /* tried again next list */ }
    const label = { lowes: 'Lowes', money: '$$', big: "big list (Ivan's part)" }[list] || list;
    if (removed || covered || untagged) {
      pushNotice(`🧹 SNB ${label}: ${removed} load${removed === 1 ? '' : 's'} no longer on the list deleted${covered ? `, ${covered} posted one${covered === 1 ? '' : 's'} moved to ENT` : ''}${untagged ? `; ${untagged} old load${untagged === 1 ? '' : 's'} on none of the three lists cleared` : ''}.`, 'info');
    }
    return result;
  };

  // 📥 One import record (src/app/importRecords.js): this browser, and its own row in the database.
  const [importRecords, setImportRecords] = useState(() => readImportRecords());
  const saveImportRecord = rec => {
    try {
      const next = addImportRecord(readImportRecords(), rec);
      localStorage.setItem(IMPORT_RECORDS_KEY, JSON.stringify(next));
      setImportRecords(next);
      if (supabase?.from && userId) {
        supabase.from('app_data').upsert([{ user_id: userId, key: IMPORT_RECORDS_KEY, value: JSON.stringify(next), updated_at: new Date().toISOString() }], { onConflict: 'user_id,key' })
          .then(({ error }) => { if (error) console.error('Import record not saved:', error.message); }, () => {});
      }
    } catch (error) {
      console.error('Import record not saved:', error);
    }
  };
  const handleExcelImport = (e, options = {}) => {
    let files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    const runImport = async () => {
      try {
        await loadXlsx();
        // 🔥 Order exports of other agents' bookings become hot lanes, not loads.
        const loadFiles = [];
        for (const file of files) {
          const orderRows = await readOrderExportRows(file);
          if (orderRows) importHotLanes(orderRows, file);
          else loadFiles.push(file);
        }
        if (!loadFiles.length) return;
        files = loadFiles;
        // An RXO list only goes into an RXO customer (Daniel 2026-12-14: "What happened to my AMERI van
        // loads and why do I have hazmat loads in there" - an RXO hazmat list was imported into AMERI from a
        // teammate's TMS; a list import replaces the customer's whole list).
        const rxoFile = rxoListFileName(files.map(file => file.name));
        // Any RXO account: the main one and every section (VAN, REEFER, Flat, Haz, Panels, UPS, SNB, AHP).
        const intoRxo = /^RXO/.test(String(selectedBroker || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
        if (rxoFile && !intoRxo) {
          notify(`"${rxoFile}" is an RXO list, and the customer picked is ${selectedBroker}.\n\nNothing was imported. Pick the RXO customer this list belongs to, then import it again.`);
          return;
        }
        // ⚙ This customer's rules (src/app/customerRules.js): column names, equipment, rates.
        const importRules = getCustomerRules(profile.customerRules, selectedBroker);
        const ruleColumns = importRules.excelColumns;
        const isRxoImport = isRxoCustomer(selectedBroker);
        // Rows -> loads: src/app/excelLoads.js (shared with the bot PC's big list split).
        const workbooks = [];
        for (const file of files) workbooks.push(XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', cellDates: false }));
        const readTimed = speedTimer('import: read file');
        const read = readExcelLoadRows(workbooks, XLSX, { customer: selectedBroker, importRules, laneRates });
        readTimed();
        const { sheetCount, skippedEquipmentCount, anyRxoDateTimeFormat } = read;
        // 📥 The file's rows, for the import record (src/app/importRecords.js).
        const rowsInFile = read.importedRows.length + (Number(skippedEquipmentCount) || 0);
        const recordImport = details => saveImportRecord({
          account: selectedBroker, source: options.fromChat ? 'chat' : 'file', label: options.label || '',
          files: files.map(file => file.name), rows: rowsInFile, ...details
        });
        let { importedRows } = read;

        if (!sheetCount) {
          notify(files.length > 1
            ? 'The selected Excel files are empty or only contain headers!'
            : 'The uploaded Excel sheet is empty or only contains headers!');
          return;
        }

        let datRateError = '';

        // Agent AAQ's Phalanx account takes only the list's F (flatbed) loads.
        let skippedNotFlatbed = 0;
        if (isFlatbedOnlyPhalanx(selectedBroker, profile.postingCode)) {
          const flatbeds = importedRows.filter(isFlatbedLoad);
          skippedNotFlatbed = importedRows.length - flatbeds.length;
          importedRows = flatbeds;
        }
        // ⚙ Rules: only the equipment this customer's rules allow.
        const equipmentRule = filterByImportEquipment(importedRows, importRules);
        importedRows = equipmentRule.kept;
        const skippedByRules = equipmentRule.skipped;
        // Run ZIP code auto-fill on Excel import rows
        importedRows = autoFillLoadZipCodes(importedRows);
        importedRows = applyRxoPayerBusinessHours(importedRows, selectedBroker);
        // Auto-fetch DAT rates for rows with no saved lane rate (a few at a time).
        // Logged in the rate history only; your typed rates are what get reused.
        const excelDatRateError = await applyDatRatesForImport(importedRows, selectedBroker, laneRates, setLaneRates);
        if (excelDatRateError && !datRateError) datRateError = excelDatRateError;
        // ⚙ Rules, "higher of the two": the bigger of DAT and the customer's rate in the file.
        importedRows.forEach(load => {
          if (load.ruleFileRate === undefined) return;
          const best = higherRate(load.rateInput, load.ruleFileRate);
          if (best && best !== load.rateInput) { load.rateInput = best; load.rateSource = 'user-entered'; }
          delete load.ruleFileRate;
        });
        const { mileageError: excelMileageError } = await applyGoogleRoadMiles(importedRows, null, 'Imported from Excel');
        // RXO's big list is shared with Ivan (Daniel 2026-11-27): Texas pickups and loads over 500
        // miles stay here; the rest goes to R X O 2429200 - SNB (Ivan's; his own TMS exports it).
        const snbAccount = accountKey(selectedBroker) === 'RXO2429200ATZV' ? findListedAccount('R X O 2429200 - SNB', brokers) : '';
        let sentToSnb = 0;
        let snbOrders = null;
        // AHP's share (0-450 miles, Daniel 2026-12-11: "turn on AHP, he's gonna start"), once his list
        // R X O 2429200 - AHP is in this TMS.
        const ahpAccount = snbAccount ? findListedAccount(BIG_LIST_AHP, brokers) : '';
        let sentToAhp = 0;
        let ahpOrders = null;
        let ahpShare = null;
        const ahpFrom = map => {
          const { list, added } = addToSnbList((map || {})[ahpAccount] || [], ahpShare);
          sentToAhp = added;
          return applySnbList(list, ahpShare, 'big');
        };
        // Ivan's share is added to SNB as it is when saved, not as it was when this import started
        // (2026-11-30: a lowes or $$ list importing at the same time would otherwise be lost).
        let snbShare = null;
        const snbFrom = map => {
          const { list, added } = addToSnbList((map || {})[snbAccount] || [], snbShare);
          sentToSnb = added;
          return applySnbList(list, snbShare, 'big');
        };
        if (snbAccount) {
          // Google down at import (Daniel 2026-12-07: five New Iberia -> Wilson, 491-mile loads stayed
          // here with no miles): the ZIP estimate decides when it is clearly inside a band
          // (src/lib/bigListSplit.js); a load near a line still stays with Daniel.
          let zipData = null;
          if (importedRows.some(load => !(Number(normalizeMilesValue(load.miles)) > 0))) {
            try {
              const zipModule = await import('./lib/zipcodesLite.js');
              zipData = zipModule.default || zipModule;
            } catch (error) {
              console.error('Could not estimate big list miles from the ZIPs:', error);
            }
          }
          const estimate = zipData ? load => estimateRoadMilesFromZips(zipData, load.origZip, load.destZip) : null;
          // 3-way split (Daniel 2026-12-09); AHP's 0-450 goes to AHP once his list is here (12/11).
          // Orders already on his own RXO lists (Panels, Reefer, Flat, Haz) stay his (12/14).
          const keepIds = danielsRxoOrderIds(paramountLatest.map || customerOrdersMap, [snbAccount, ahpAccount].filter(Boolean));
          const split = splitBigList(importedRows, { estimate, ahp: Boolean(ahpAccount), keepIds });
          if (split.snb.length) {
            snbShare = split.snb;
            snbOrders = snbFrom(paramountLatest.map || customerOrdersMap);
          }
          if (split.ahp.length) {
            ahpShare = split.ahp;
            ahpOrders = ahpFrom(paramountLatest.map || customerOrdersMap);
          }
          if (split.snb.length || split.ahp.length) importedRows = split.mine;
        }
        if (!importedRows.length && (snbOrders || ahpOrders)) {
          if (snbOrders) snbOrders = snbFrom(paramountLatest.map || customerOrdersMap);
          if (ahpOrders) ahpOrders = ahpFrom(paramountLatest.map || customerOrdersMap);
          const nextOrders = { ...(paramountLatest.map || customerOrdersMap), ...(snbOrders ? { [snbAccount]: snbOrders } : {}), ...(ahpOrders ? { [ahpAccount]: ahpOrders } : {}) };
          persistAppData(brokers, nextOrders);
          setCustomerOrdersMap(prev => ({ ...prev, ...(snbOrders ? { [snbAccount]: snbFrom(prev) } : {}), ...(ahpOrders ? { [ahpAccount]: ahpFrom(prev) } : {}) }));
          notify(`📂 Big list: every load was for ${snbAccount} (outside Texas, ${AHP_MAX_MILES}-${SNB_MAX_MILES} miles). Added there: ${sentToSnb}.`);
          recordImport({ listed: 0, toSnb: snbShare?.length || sentToSnb, skipped: { 'sent to AHP': ahpShare?.length || 0, 'oversized equipment': skippedEquipmentCount, "left out by Rules": skippedByRules, 'not flatbed': skippedNotFlatbed } });
          return true;
        }

        const latestRegistry = getLatestExportedRegistry();
        const exportedRecords = getExportedRecordsForCustomer(latestRegistry, selectedBroker);
        const { exportedCount, exportedLoadIds } = countPreviouslyExportedLoads(importedRows, exportedRecords);
        const { loads: deduplicatedLoads, duplicateCount: duplicateImportCount } = isRxoImport
          ? removeDuplicateLoadImports(importedRows)
          : { loads: importedRows, duplicateCount: 0 };
        const existingLoads = customerOrdersMap[selectedBroker] || [];
        const importedLoads = keepPreviouslyExportedLoadsOpen(
          markDifferentScheduleLoadsEnt(deduplicatedLoads, existingLoads, selectedBroker),
          exportedLoadIds,
          selectedBroker
        );

        if (importedLoads.length === 0) {
          notify("No valid loads found in the spreadsheet rows.");
          return;
        }

        const resolvedImportedLoads = [];
        importedLoads.forEach(load => {
          resolvedImportedLoads.push(assignImportedLoadIdentity(applyPastPickupEntStatus(load, existingLoads), existingLoads, resolvedImportedLoads));
        });
        const mergedLoads = new Map(existingLoads.map(load => [load.id, load]));
        resolvedImportedLoads.forEach(load => {
          const existingLoad = mergedLoads.get(load.id);
          const wasPreviouslyExported = exportedLoadIds.has(normalizeLoadId(load.id));
          const preserveStatus = preservesImportedLoadStatus(selectedBroker);
          if (existingLoad && preserveStatus && !isNewDayForExistingLoad(existingLoad, load)) {
            mergedLoads.set(load.id, {
              ...existingLoad,
              ...getReimportedLoadStatus(existingLoad, wasPreviouslyExported)
            });
          }
          if (!existingLoad || isNewDayForExistingLoad(existingLoad, load)) {
            mergedLoads.set(load.id, existingLoad ? { ...load, rateInput: load.rateInput || existingLoad.rateInput } : load);
          } else if (existingLoad.status === 'OFFER') {
            mergedLoads.set(load.id, { ...existingLoad, status: 'OFFER', tag: 'OFFER' });
          } else if (wasPreviouslyExported && !preserveStatus) {
            mergedLoads.set(load.id, { ...existingLoad, status: 'OPEN', tag: 'OPEN' });
          } else if (load.status === 'ENT' && existingLoad.status !== 'ENT' && !preserveStatus) {
            mergedLoads.set(load.id, { ...existingLoad, status: 'ENT', tag: 'ENT' });
          } else if (anyRxoDateTimeFormat) {
            mergedLoads.set(load.id, {
              ...mergedLoads.get(load.id),
              pickupTime: load.pickupTime || existingLoad.pickupTime,
              deliveryTime: load.deliveryTime || existingLoad.deliveryTime,
              rateInput: existingLoad.rateInput || load.rateInput,
              rateSource: existingLoad.rateSource || load.rateSource,
              puDate: load.puDate,
              delDate: load.delDate
            });
          }
        });
        const mergedLoadList = Array.from(mergedLoads.values());
        const { loads: mergedFinalLoads, duplicateCount: duplicateExistingCount } = isRxoImport
          ? removeDuplicateLoadImports(mergedLoadList)
          : { loads: mergedLoadList, duplicateCount: 0 };
        // Panels gets two lists ("panels", "solar"): the other list's loads count as still listed,
        // so each list replaces only its own loads (src/lib/panelLists.js, Daniel 2026-11-30).
        const panelList = options.panelList && accountKey(selectedBroker) === PANELS_ACCOUNT_KEY ? options.panelList : '';
        // RXO hazmat is Daniel's only (Daniel 2026-12-14: "I should be the only one getting the hazmat for
        // RXO, no other agent should be"): hazmat rows of an agent's own list (Ivan's Lowes and $$) go to
        // Daniel's R X O 2429200 - Haz list instead. (The big list split keeps them already.)
        const agentList = [SNB_ACCOUNT_KEY, accountKey(BIG_LIST_AHP)].includes(accountKey(selectedBroker));
        const hazRows = agentList ? importedRows.filter(load => isHazmatLoad(load)) : [];
        const hazAccount = hazRows.length ? findListedAccount('R X O 2429200 - Haz', brokers) : '';
        if (hazRows.length && hazRows.length < importedRows.length) importedRows = importedRows.filter(load => !isHazmatLoad(load));
        const hazFrom = map => addToSnbList((map || {})[hazAccount] || [], hazRows).list;
        const replaceRows = panelList ? [...importedRows, ...otherListLoads(existingLoads, importedRows, panelList)] : importedRows;
        const replacement = replaceImportedCustomerLoads(selectedBroker, replaceRows, existingLoads);
        queueDroppedPostings(replacement, existingLoads);
        let finalLoads = replacement ? replacement.loads : mergedFinalLoads;
        if (panelList) finalLoads = tagPanelLists(finalLoads, importedRows, panelList);
        // Ivan's "lowes" and "$$" lists replace only their own loads in SNB (src/lib/snbLists.js).
        if (options.snbList && accountKey(selectedBroker) === SNB_ACCOUNT_KEY) finalLoads = applySnbList(finalLoads, importedRows, options.snbList);
        // From the current accounts, not the copy from when this import started (Daniel
        // 2026-11-30: chat lists come 6-7 at a time and import side by side; each one that
        // finished put the other accounts back to their older lists).
        if (snbShare) snbOrders = snbFrom(paramountLatest.map || customerOrdersMap);
        const hazOrders = hazAccount && hazRows.length && !importedRows.some(load => isHazmatLoad(load)) ? hazFrom(paramountLatest.map || customerOrdersMap) : null;
        if (hazOrders) pushNotice(`☢ ${hazRows.length} hazmat load(s) on ${selectedBroker}'s list went to ${hazAccount} (RXO hazmat is Daniel's only).`, 'info');
        const imported = { [selectedBroker]: finalLoads, ...(snbOrders ? { [snbAccount]: snbOrders } : {}), ...(ahpOrders ? { [ahpAccount]: ahpOrders } : {}), ...(hazOrders ? { [hazAccount]: hazOrders } : {}) };
        const keepWorked = map => Object.fromEntries(Object.entries(imported).map(([account, loads]) => [account, keepNewerDriverInfo(loads, map?.[account])]));
        const nextOrders = { ...(paramountLatest.map || customerOrdersMap), ...keepWorked(paramountLatest.map) };
        const saved = persistAppData(brokers, nextOrders);
        setCustomerOrdersMap(prev => ({ ...prev, ...keepWorked(prev) }));
        // The saved load (driver and offer kept), not the bare imported copy (Daniel 2026-12-02).
        const shownLoads = nextOrders[selectedBroker] || finalLoads;
        setSelectedOrder(shownLoads.find(load => load.id === resolvedImportedLoads[0].id) || shownLoads[0]);
        setSelectedIds(getImportedLoadSelection(selectedBroker, replacement?.processedLoads || resolvedImportedLoads));
        showImportedList(selectedBroker, replacement?.processedLoads || resolvedImportedLoads);
        setFilter('OPEN');

        const duplicatesRemoved = replacement ? 0 : duplicateImportCount + duplicateExistingCount;

        recordImport({
          listed: replacement ? replacement.processedLoads.length : importedLoads.length,
          toSnb: snbShare?.length || sentToSnb,
          removed: replacement?.removedCount || 0,
          skipped: {
            'sent to AHP': ahpShare?.length || 0,
            duplicates: duplicatesRemoved + (replacement?.laneDayDuplicateCount || 0) + (replacement?.duplicateCount || 0),
            'oversized equipment': skippedEquipmentCount + (replacement?.skippedEquipmentCount || 0),
            'left out by Rules': skippedByRules,
            'not flatbed': skippedNotFlatbed,
            'RXO van states (WI, IN, OH...)': replacement?.skippedRxoVanCount || 0,
            Mexico: replacement?.skippedMexicoCount || 0
          }
        });
        (options.quiet ? message => pushNotice(message.replace(/\s*\n+\s*/g, ' '), 'info') : notify)(
          `📂 Excel Import Complete for ${selectedBroker}:\n` +
          (files.length > 1 || sheetCount > 1
            ? `• Combined into one list: ${files.length} file(s), ${sheetCount} tab(s)\n`
            : '') +
          `• Added/Processed: ${replacement ? finalLoads.length : importedLoads.length} loads\n` +
          `• Total in list: ${finalLoads.length} loads\n` +
          getImportReplacementMessage(replacement) +
          (exportedCount > 0
            ? preservesImportedLoadStatus(selectedBroker)
              ? `• Previously exported; moved to OPEN: ${exportedCount}\n`
              : `• Previously exported; kept OPEN: ${exportedCount}\n`
            : '') +
          (duplicatesRemoved > 0 ? `• Skipped duplicates: ${duplicatesRemoved}\n` : '') +
          (skippedEquipmentCount > 0 ? `• Skipped oversized/specialized equipment: ${skippedEquipmentCount}\n` : '') +
          (skippedNotFlatbed > 0 ? `• Not imported (not F / flatbed; this Phalanx account takes flatbeds only): ${skippedNotFlatbed}\n` : '') +
          (skippedByRules > 0 ? `• Not imported (equipment this customer's ⚙ Rules leave out): ${skippedByRules}\n` : '') +
          (snbOrders ? `• Sent to ${snbAccount} (outside Texas, ${AHP_MAX_MILES}-${SNB_MAX_MILES} miles): ${sentToSnb} new\n` : '') +
          (ahpOrders ? `• Sent to ${ahpAccount} (outside Texas, up to ${AHP_MAX_MILES} miles): ${sentToAhp} new\n` : '') +
          (datRateError ? `• DAT rates could not be fetched; enter rates manually. DAT reported: ${datRateError}\n` : '') +
          (excelMileageError ? `• Driving miles could not be calculated for some loads; enter them manually. Google Routes reported: ${excelMileageError}\n` : '') +
          (saved ? '• Status: Saved successfully in browser storage.' : '• Warning: Save failed, check browser storage.')
        );

        if (!saved) notify('Saving failed; keep this page open and check browser storage.');
        return saved;
      } catch (err) {
        console.error(err);
        notify(`Excel import failed: ${err.message || "Please make sure it's a valid .xlsx, .xls or OpenOffice .ods file."}`);
      }
      return false;
    };
    const wholeImport = speedTimer('import: whole Excel import');
    return runImport().finally(wholeImport);
  };

  // ✨ Customer Screenshot takes several pictures at once (Daniel, 2026-11-25): they are read
  // one by one and imported together as one list, so a later picture never replaces the
  // loads read from an earlier one. Other screenshot imports take one picture.
  const handleScreenshotImport = async (event, importMode = 'ai') => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (isImportingScreenshot) return;
    await importScreenshotFile(importMode === 'ai' ? files : files[0], importMode);
  };

  // textLines: an AMERI table copied out of an email as text (Daniel 2026-12-07: "they're not
  // coming in as screenshots, they're just coming in as an email"), read by the same city reader.
  // presetLoads: loads already read (📡 Get from DAT, 12/09); they go through the same import steps.
  // quiet (12/09, the automatic 📡 Get from DAT): no screen change and no summary window, a short notice only.
  const importScreenshotFile = async (fileInput, importMode, customerOverride = '', { addOnly = false, textLines = null, presetLoads = null, quiet = false, rateCon = false } = {}) => {
    const files = (Array.isArray(fileInput) ? fileInput : [fileInput]).filter(Boolean);
    if (!files.length && !textLines && !presetLoads) return;
    const brokerName = customerOverride || selectedBroker;
    let worker;
    let imageUrl;
    // A picture too small to read every load number (Daniel 2026-12-02: a 512-pixel-wide Para
    // list, copied from the chat's preview, gave 1 readable load # out of 26 rows).
    let smallPicture = false;
    // 🔎 Load numbers of rows the picture reader could not make out and the second reader read (12/11).
    const rescuedRowIds = [];
    // The second reader: the cut-out rows go to the TMS server's AI reader (/api/read-screenshot).
    // Any problem (no AI key, no answer in 45 seconds) leaves the rows skipped, as before.
    const readHardRows = async ({ data, mediaType, rows }) => {
      let authorization = {};
      try {
        const token = (await supabase?.auth?.getSession?.())?.data?.session?.access_token;
        if (token) authorization = { Authorization: `Bearer ${token}` };
      } catch { /* local TMS: no sign-in needed */ }
      const response = await fetch('/api/read-screenshot', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authorization },
        body: JSON.stringify({ images: [{ data, mediaType }], instructions: rowStripInstructions(rows), customer: brokerName }),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(45000) : undefined
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(result.loads)) throw new Error(result.error || 'The second reader did not answer.');
      return result.loads.map(row => ({ loadId: row.loadId, equipment: row.equipment }));
    };

    setScreenshotImportMode(importMode);
    setIsImportingScreenshot(true);
    setScreenshotImportProgress(importMode === 'dat' ? 'Preparing DAT screenshot...' : importMode === 'ntg' ? 'Preparing NTG screenshot...' : importMode === 'ch' ? 'Preparing CH screenshot...' : 'Preparing customer screenshot...');
    try {
      // 📄 A rate confirmation may be a PDF (src/app/rateConImport.js, 12/17).
      if (files.some(file => (rateCon ? !isRateConFile(file) : !String(file.type || '').startsWith('image/')))) {
        throw new Error(files.length > 1 ? 'Please choose only image files.' : 'Please choose an image file.');
      }

      // ⚙ Rules say how to read this customer's screenshots: read by AI, no OCR engine needed.
      const aiInstructions = rateCon && !presetLoads ? RATE_CON_INSTRUCTIONS
        : importMode === 'ai' && !textLines && !presetLoads ? getCustomerRules(profile.customerRules, brokerName).screenshotInstructions : '';
      let createWorker = null;
      if (!aiInstructions && !textLines && !presetLoads) {
        setScreenshotImportProgress('Loading OCR module...');
        const tesseractModule = await import('tesseract.js');
        createWorker = tesseractModule.createWorker || tesseractModule.default?.createWorker;
        if (typeof createWorker !== 'function') {
          throw new Error('The OCR engine could not be loaded.');
        }
      }
      // Reads one picture into load rows; the import below runs once on all of them.
      const readScreenshotImage = async (file, label = '') => {
      setScreenshotImportProgress(label ? `${label}: opening...` : 'Opening screenshot...');
      const image = new Image();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      imageUrl = URL.createObjectURL(file);
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('The selected image could not be opened.'));
        image.src = imageUrl;
      });
      // An empty picture (Daniel 2026-12-09: "The source height is 0"): copying an email whose table
      // is itself a picture, together with its text, puts an empty placeholder on the clipboard.
      if (!image.width || !image.height) {
        throw new Error('The picture on the clipboard is empty. Right-click the table in the email, choose "Copy image", then press Ctrl+V here again. Nothing was imported.');
      }
      setScreenshotImportProgress('Loading OCR engine...');

      const narrowPicture = importMode === 'ai' && image.width < 900;
      const scale = Math.min(3, 5000 / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * scale);
      canvas.height = Math.round(image.height * scale);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not prepare the image for text recognition.');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      if (!worker) worker = await createWorker('eng', 1, {
        logger: message => {
          if (message.status === 'recognizing text' && Number.isFinite(message.progress)) {
            setScreenshotImportProgress(`Recognizing ${Math.round(message.progress * 100)}%`);
          } else if (message.status) {
            setScreenshotImportProgress(message.status);
          }
        }
      });
      setScreenshotImportProgress('Recognizing text...');
      await worker.setParameters({
        tessedit_pageseg_mode: importMode === 'dat' || importMode === 'ntg' ? '3' : '6',
        // An earlier picture may have left the digits-only setting on.
        tessedit_char_whitelist: ''
      });
      const { data } = await worker.recognize(canvas, {}, { blocks: true });
      let lines = (data.blocks || []).flatMap(block =>
        block.paragraphs.flatMap(paragraph => paragraph.lines)
      );
      // Shipper-portal lists with Origin city / state / Dest city / Dest st columns and no load
      // numbers (AMERI 18347- ATZ) have their own reader; rows it cannot read are listed, not guessed.
      // AMERI only: Paramount's list also has "Origin City" and "Dest" columns (2026-11-25).
      if (importMode === 'ai' && isAmeriCustomer(brokerName) && isCityGridScreenshot(lines.map(line => line.text))) {
        setScreenshotImportProgress('Reading cities and dates...');
        const zipModule = await import('./lib/zipcodesLite.js');
        // Rows painted red are pickups already past: left out, not counted as unreadable.
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const gridLines = lines.filter(line => !isRedCityGridRow(pixels, canvas.width, canvas.height, line.bbox));
        const cityGrid = parseCityGridScreenshotText(gridLines.map(line => line.text), zipModule.default || zipModule, brokerName);
        if (!cityGrid.loads.length) {
          throw new Error(`No rows could be read from this list. Existing loads were not changed.${cityGrid.skippedRows.length ? `\n${cityGrid.skippedRows.slice(0, 10).join('\n')}` : ''}`);
        }
        return { recognizedLoads: cityGrid.loads, gridSkippedRows: cityGrid.skippedRows, chSkipNote: '', canvas };
      }
      // AMERI lists are not held to the width rule (Daniel 2026-12-07: they come by email at about
      // 570 pixels wide, the picture's real size, and can only be downloaded): the city reader above
      // lists every row it cannot read, and any such row still keeps old loads.
      if (narrowPicture) smallPicture = true;
      const tableGrid = importMode === 'ai' ? detectScreenshotGrid(canvas) : null;
      let gridSkippedRows = [];
      if (tableGrid) {
        lines = await readScreenshotGrid(worker, canvas, tableGrid, setScreenshotImportProgress, image,
          { knownIds: ((paramountLatest.map || customerOrdersMap)[brokerName] || []).map(load => String(load?.id || '')), rescue: readHardRows });
        gridSkippedRows = lines.skippedRows || [];
        rescuedRowIds.push(...(lines.rescuedIds || []));
        if (!lines.length) {
          throw new Error(`No screenshot rows could be read. Existing loads were not deleted.\n${gridSkippedRows.join('\n')}`);
        }
      }
      const dataLines = lines
        .filter(line => line.bbox.y0 >= canvas.height * 0.035)
        .sort((a, b) => a.bbox.y0 - b.bbox.y0);
      const centers = dataLines.map(line => (line.bbox.y0 + line.bbox.y1) / 2);
      const spacings = centers.slice(1)
        .map((center, index) => center - centers[index])
        .filter(spacing => spacing > 0 && spacing < canvas.height * 0.08)
        .sort((a, b) => a - b);
      const rowSpacing = spacings[Math.floor(spacings.length / 2)];

      if (!tableGrid && rowSpacing && importMode !== 'ntg' && importMode !== 'ch') {
        for (let index = 1; index < dataLines.length; index += 1) {
          const previousCenter = centers[index - 1];
          const nextCenter = centers[index];
          const missingCount = Math.max(0, Math.round((nextCenter - previousCenter) / rowSpacing) - 1);

          for (let missingIndex = 0; missingIndex < missingCount; missingIndex += 1) {
            const expectedCenter = previousCenter + rowSpacing * (missingIndex + 1);
            const cropTop = Math.max(0, Math.round(expectedCenter - rowSpacing * 1.5));
            const cropHeight = Math.min(Math.round(rowSpacing * 1.9), canvas.height - cropTop);
            const rowCanvas = document.createElement('canvas');
            rowCanvas.width = canvas.width;
            rowCanvas.height = cropHeight;
            const rowContext = rowCanvas.getContext('2d');
            if (!rowContext) throw new Error('Could not isolate a missed screenshot row.');
            rowContext.drawImage(canvas, 0, cropTop, canvas.width, cropHeight, 0, 0, canvas.width, cropHeight);

            const { data: rowData } = await worker.recognize(rowCanvas, {}, { blocks: true });
            const croppedLines = (rowData.blocks || []).flatMap(block =>
              block.paragraphs.flatMap(paragraph => paragraph.lines)
            );
            const targetCenter = expectedCenter - cropTop;
            const missedLine = croppedLines
              .map(line => ({
                line,
                distance: Math.abs((line.bbox.y0 + line.bbox.y1) / 2 - targetCenter)
              }))
              .filter(candidate => candidate.distance < rowSpacing * 0.6)
              .sort((a, b) => a.distance - b.distance)[0]?.line;

            if (missedLine) {
              lines.push({
                ...missedLine,
                bbox: {
                  ...missedLine.bbox,
                  y0: missedLine.bbox.y0 + cropTop,
                  y1: missedLine.bbox.y1 + cropTop
                }
              });
            }
          }
        }
      }

      if (importMode === 'ai' && !tableGrid) {
        await worker.setParameters({
          tessedit_pageseg_mode: '7',
          tessedit_char_whitelist: '0123456789'
        });
        const detectedColumns = detectScreenshotColumns(lines, canvas.width);
        const orderCellX = Math.round(canvas.width * detectedColumns[1]);
        const orderCellWidth = Math.round(canvas.width * (detectedColumns[2] + 0.016 - detectedColumns[1]));
        const orderCellHeight = Math.max(1, Math.round(rowSpacing * 0.9));
        for (const line of lines) {
          if (line.bbox.y0 < canvas.height * 0.035) continue;
          const centerY = (line.bbox.y0 + line.bbox.y1) / 2;
          const sourceY = Math.max(0, Math.min(
            canvas.height - orderCellHeight,
            Math.round(centerY - orderCellHeight / 2)
          ));
          const cropCanvas = document.createElement('canvas');
          cropCanvas.width = orderCellWidth * 3;
          cropCanvas.height = orderCellHeight * 3;
          const cropContext = cropCanvas.getContext('2d', { willReadFrequently: true });
          if (!cropContext) throw new Error('Could not isolate an order number for recognition.');
          cropContext.drawImage(
            canvas,
            orderCellX,
            sourceY,
            orderCellWidth,
            orderCellHeight,
            0,
            0,
            cropCanvas.width,
            cropCanvas.height
          );

          const imageData = cropContext.getImageData(0, 0, cropCanvas.width, cropCanvas.height);
          let redPixels = 0;
          for (let offset = 0; offset < imageData.data.length; offset += 4) {
            if (imageData.data[offset] > 180 && imageData.data[offset + 1] < 100 && imageData.data[offset + 2] < 100) {
              redPixels += 1;
            }
          }
          line.orderNumberHighlighted = redPixels > cropCanvas.width * cropCanvas.height * 0.2;
          let backgroundLuminance = 0;
          let edgeSamples = 0;
          for (let x = 0; x < cropCanvas.width; x += 4) {
            for (const y of [0, cropCanvas.height - 1]) {
              const offset = (y * cropCanvas.width + x) * 4;
              backgroundLuminance += imageData.data[offset] * 0.299
                + imageData.data[offset + 1] * 0.587
                + imageData.data[offset + 2] * 0.114;
              edgeSamples += 1;
            }
          }
          const isHighlighted = backgroundLuminance / edgeSamples < 150;
          const threshold = isHighlighted ? 130 : 170;
          for (let offset = 0; offset < imageData.data.length; offset += 4) {
            const luminance = imageData.data[offset] * 0.299
              + imageData.data[offset + 1] * 0.587
              + imageData.data[offset + 2] * 0.114;
            const pixel = isHighlighted
              ? (luminance < threshold ? 255 : 0)
              : (luminance < threshold ? 0 : 255);
            imageData.data[offset] = pixel;
            imageData.data[offset + 1] = pixel;
            imageData.data[offset + 2] = pixel;
            imageData.data[offset + 3] = 255;
          }
          cropContext.putImageData(imageData, 0, 0);
          const { data: orderData } = await worker.recognize(cropCanvas);
          line.verifiedOrderId = orderData.text.replace(/\D/g, '').match(/22\d{5}/)?.[0] || '';
        }
      }

      const isDatImport = importMode === 'dat';
      const isNtgImport = importMode === 'ntg';
      const isChImport = importMode === 'ch';
      let chSkipNote = '';
      let ntgCardLoads = [];
      if (isNtgImport) {
        ntgCardLoads = await readNtgScreenshotCards(worker, image, setScreenshotImportProgress);
      }
      if (isNtgImport && !ntgCardLoads.length) {
        const { cards: ntgCards, spacing: ntgSpacing } = findNtgCards(lines, canvas.width, canvas.height);
        const readStrip = (x0, y0, x1, y1, pattern) => readCanvasStrip(worker, canvas, x0, y0, x1, y1, pattern);
        const cardNeedsId = card => !card.words.some(word => word.x0 < 0.2 && /^\d{7}$/.test(word.text));
        const cardNeedsWeight = card => !card.words.some(word =>
          word.cx > 0.6 && /^(\d{1,3}(,\d{3})+|\d{4,6})(\.\d+)?$/.test(word.text)
        );
        if (ntgCards.some(card => cardNeedsId(card) || cardNeedsWeight(card))) {
          setScreenshotImportProgress('Reading missed load details...');
          await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789,.' });
          for (const card of ntgCards) {
            if (cardNeedsId(card)) {
              const idWordSize = card.words.find(word => /^total$/i.test(word.text))?.h || canvas.height * 0.06;
              const loadNumber = (await readStrip(
                canvas.width * 0.01, card.cy - idWordSize, canvas.width * 0.1, card.cy + idWordSize * 2.4, /\d{7}/
              )).slice(0, 7);
              if (loadNumber) {
                lines.push({
                  bbox: { x0: 0, y0: card.cy - 5, x1: canvas.width * 0.08, y1: card.cy + 5 },
                  text: loadNumber,
                  words: [{ text: loadNumber, bbox: { x0: canvas.width * 0.03, y0: card.cy - 5, x1: canvas.width * 0.08, y1: card.cy + 5 } }]
                });
              }
            }
            const totalWord = card.words.find(word => /^total$/i.test(word.text));
            if (cardNeedsWeight(card) && totalWord) {
              const weightText = await readStrip(
                canvas.width * 0.69, totalWord.cy + totalWord.h * 1.5,
                totalWord.x0 * canvas.width - 8, totalWord.cy + totalWord.h * 4.2,
                /\d{1,3}(,\d{3})+(\.\d+)?|\d{4,6}(\.\d+)?/
              );
              if (weightText) {
                const y = totalWord.cy + totalWord.h * 2.7;
                lines.push({
                  bbox: { x0: canvas.width * 0.74, y0: y - 5, x1: canvas.width * 0.8, y1: y + 5 },
                  text: weightText,
                  words: [{ text: weightText, bbox: { x0: canvas.width * 0.74, y0: y - 5, x1: canvas.width * 0.8, y1: y + 5 } }]
                });
              }
            }
          }
        }
        const cardHasHazmat = card => card.words.some(word => /^haz/i.test(word.text));
        if (ntgCards.some(card => !cardHasHazmat(card))) {
          setScreenshotImportProgress('Checking cards for Hazmat tags...');
          await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '' });
          for (const card of ntgCards) {
            if (cardHasHazmat(card)) continue;
            const tagText = await readStrip(
              canvas.width * 0.005, card.cy + ntgSpacing * 0.3, canvas.width * 0.3, card.cy + ntgSpacing * 0.78, /haz\w*/i
            );
            if (tagText) {
              const y = card.cy + ntgSpacing * 0.5;
              lines.push({
                bbox: { x0: 0, y0: y - 5, x1: canvas.width * 0.1, y1: y + 5 },
                text: 'Hazmat',
                words: [{ text: 'Hazmat', bbox: { x0: 0, y0: y - 5, x1: canvas.width * 0.1, y1: y + 5 } }]
              });
            }
          }
        }
      }
      let recognizedLoads;
      if (isChImport) {
        setScreenshotImportProgress('Reading states and rates...');
        const chResult = await readChScreenshot(worker, canvas, lines, brokerName, laneRates, scale);
        recognizedLoads = chResult.loads;
        chSkipNote = (chResult.skippedLtl ? `• Skipped LTL rows: ${chResult.skippedLtl}\n` : '')
          + (chResult.skippedNoDate ? `• Skipped rows with no date heading above them: ${chResult.skippedNoDate}\n` : '');
      } else {
        recognizedLoads = isDatImport
          ? parseDatScreenshotLines(lines, canvas.width, canvas.height, brokerName, laneRates)
          : isNtgImport
            ? (ntgCardLoads.length ? ntgCardLoads : parseNtgScreenshotLines(lines, canvas.width, canvas.height))
            : parseScreenshotLines(lines, canvas.width, canvas.height, brokerName);
      }
      if (tableGrid && recognizedLoads.length !== tableGrid.rows.length - gridSkippedRows.length) {
        throw new Error(`Read ${recognizedLoads.length} of ${tableGrid.rows.length - gridSkippedRows.length} screenshot load rows. Existing loads were not deleted. Use a clearer image with every origin and destination visible.`);
      }
      return { recognizedLoads, gridSkippedRows, chSkipNote, canvas };
      };

      let recognizedLoads = [];
      const gridSkippedRows = [];
      let chSkipNote = '';
      let canvas;
      // Claude reads them (the TMS server's /api/read-screenshot) instead of the built-in reader.
      if (aiInstructions) {
        setScreenshotImportProgress(files.length > 1 ? `Reading ${files.length} pictures with AI...` : 'Reading the picture with AI...');
        const images = await Promise.all(files.map(imageForAi));
        // On the website (teammates) the reader checks the TMS sign-in; the local TMS ignores it.
        let authorization = {};
        try {
          const token = (await supabase?.auth?.getSession?.())?.data?.session?.access_token;
          if (token) authorization = { Authorization: `Bearer ${token}` };
        } catch { /* local TMS: no sign-in needed */ }
        const response = await fetch('/api/read-screenshot', {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...authorization },
          body: JSON.stringify({ images, instructions: aiInstructions, customer: brokerName })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(`${result.error || `The AI reader answered HTTP ${response.status}.`} Nothing was imported.`);
        if (!Array.isArray(result.loads) || !result.loads.length) throw new Error('The AI found no loads in the picture. Nothing was imported.');
        const now = Date.now();
        if (rateCon) {
          const read = rateConToLoad(result, { now });
          if (read.error) throw new Error(read.error);
          recognizedLoads = [read.load];
        } else {
          recognizedLoads = result.loads.map((row, index) => aiRowToLoad(row, { index, now, holdsOnHold: true }));
        }
        if (result.unreadable) gridSkippedRows.push(`AI could not read: ${result.unreadable}`);
      }
      for (const [fileIndex, file] of (aiInstructions ? [] : files).entries()) {
        const label = files.length > 1 ? `Picture ${fileIndex + 1} of ${files.length}` : '';
        let picture;
        try {
          picture = await readScreenshotImage(file, label);
        } catch (error) {
          if (label) error.message = `${label} (${file.name}): ${error.message} Nothing was imported.`;
          throw error;
        }
        recognizedLoads.push(...picture.recognizedLoads);
        gridSkippedRows.push(...picture.gridSkippedRows.map(row => label ? `${label}: ${row}` : row));
        chSkipNote += picture.chSkipNote;
        canvas = picture.canvas;
      }
      if (textLines) {
        setScreenshotImportProgress('Reading the email table...');
        const zipModule = await import('./lib/zipcodesLite.js');
        // Only the table rows (two dates each); the notes and greetings around it are read separately.
        const rows = textLines.filter(line => (String(line).match(/\d{1,2}\/\d{1,2}\/\d{2,4}/g) || []).length >= 2);
        const table = parseCityGridScreenshotText(rows, zipModule.default || zipModule, brokerName);
        if (!table.loads.length) {
          throw new Error(`No loads could be read from the copied table. Existing loads were not changed.${table.skippedRows.length ? `\n${table.skippedRows.slice(0, 10).join('\n')}` : ''}`);
        }
        // The notes under the table ("WY to CA is a flatbed", "TX to WY is HAZMAT load").
        recognizedLoads = applyEmailTableNotes(table.loads, textLines);
        gridSkippedRows.push(...table.skippedRows);
      }
      if (presetLoads) recognizedLoads = presetLoads.map(load => ({ ...load }));
      const isDatImport = importMode === 'dat';
      const isNtgImport = importMode === 'ntg';
      const isChImport = importMode === 'ch';
      
      // Run ZIP Code Auto-fill on Screenshot loads
      recognizedLoads = autoFillLoadZipCodes(recognizedLoads);

      if (!isDatImport && !isNtgImport && recognizedLoads.length > 0) {
        try {
          const zipModule = await import('./lib/zipcodesLite.js');
          correctCitiesFromZip(recognizedLoads, zipModule.default || zipModule);
        } catch (error) {
          console.error('Could not use ZIP data to verify screenshot cities:', error);
        }
      }
      const applyDatCityFix = async () => {
        if (!(isDatImport || isChImport) || recognizedLoads.length === 0) return;
        try {
          const zipModule = await import('./lib/zipcodesLite.js');
          correctDatCities(recognizedLoads, zipModule.default || zipModule);
        } catch (error) {
          console.error('Could not verify DAT cities:', error);
        }
      };
      if (isDatImport && recognizedLoads.length === 0) {
        for (const pageSegMode of ['6', '11']) {
          setScreenshotImportProgress('Trying another DAT table recognition mode...');
          await worker.setParameters({ tessedit_pageseg_mode: pageSegMode });
          const { data: retryData } = await worker.recognize(canvas, {}, { blocks: true });
          const retryLines = (retryData.blocks || []).flatMap(block =>
            block.paragraphs.flatMap(paragraph => paragraph.lines)
          );
          let retryLoads = parseDatScreenshotLines(
            retryLines,
            canvas.width,
            canvas.height,
            brokerName,
            laneRates
          );
          retryLoads = autoFillLoadZipCodes(retryLoads);
          if (retryLoads.length > recognizedLoads.length) recognizedLoads = retryLoads;
          if (recognizedLoads.length > 0) break;
        }
      }

      if (isDatImport && recognizedLoads.length > 0) {
        setScreenshotImportProgress('Reading DAT rates...');
        await worker.setParameters({
          tessedit_pageseg_mode: '7',
          tessedit_char_whitelist: '0123456789,$./mi'
        });
        for (const load of recognizedLoads) {
          const crop = load.rateCrop;
          if (!crop || crop.x1 <= crop.x0) continue;
          // Lanes with your own saved rate keep it; the DAT rate is not read.
          if (load.rateSource === 'user-entered') continue;
          const miles = Number(load.miles) || 0;
          const isPlausible = value => value >= 100 && value < 100000
            && (!(miles > 0) || (value / miles >= 0.4 && value / miles <= 25));
          const variants = [
            [-0.34, 0.1, 140], [-0.34, 0.1, 110], [-0.34, 0.1, 170],
            [-0.45, 0.02, 140], [-0.3, 0.2, 140], [-0.5, 0.15, 125]
          ];
          let found = 0;
          const candidates = new Map();
          for (const [top, bottom, threshold] of variants) {
            const y0 = Math.max(0, Math.round(crop.centerY + crop.rowHeight * top));
            const y1 = Math.min(canvas.height, Math.round(crop.centerY + crop.rowHeight * bottom));
            if (y1 <= y0) continue;
            const scale = 4;
            const cropCanvas = document.createElement('canvas');
            cropCanvas.width = (crop.x1 - crop.x0) * scale + 32;
            cropCanvas.height = (y1 - y0) * scale + 32;
            const cropContext = cropCanvas.getContext('2d', { willReadFrequently: true });
            if (!cropContext) break;
            cropContext.imageSmoothingQuality = 'high';
            cropContext.fillStyle = '#fff';
            cropContext.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
            cropContext.drawImage(canvas, crop.x0, y0, crop.x1 - crop.x0, y1 - y0, 16, 16, cropCanvas.width - 32, cropCanvas.height - 32);
            const cropData = cropContext.getImageData(0, 0, cropCanvas.width, cropCanvas.height);
            for (let offset = 0; offset < cropData.data.length; offset += 4) {
              const luminance = cropData.data[offset] * 0.299 + cropData.data[offset + 1] * 0.587 + cropData.data[offset + 2] * 0.114;
              const pixel = luminance < threshold ? 0 : 255;
              cropData.data[offset] = pixel;
              cropData.data[offset + 1] = pixel;
              cropData.data[offset + 2] = pixel;
              cropData.data[offset + 3] = 255;
            }
            cropContext.putImageData(cropData, 0, 0);
            const { data: rateData } = await worker.recognize(cropCanvas);
            const rateValue = parseDatRateText(rateData.text);
            if (isPlausible(rateValue)) {
              candidates.set(rateValue, (candidates.get(rateValue) || 0) + 1);
            }
          }
          const ranked = [...candidates].sort((a, b) => b[1] - a[1]);
          if (ranked[0]?.[1] >= 2 && (!ranked[1] || ranked[0][1] > ranked[1][1])) found = ranked[0][0];
          if (found) {
            load.rateInput = String(found);
            load.rateSource = 'dat-screenshot';
          } else if (load.rateInput && !isPlausible(Number(load.rateInput))) {
            load.rateInput = '';
            delete load.rateSource;
          }
        }
      }
      await applyDatCityFix();
      recognizedLoads.forEach(load => { delete load.rateCrop; });

      // DAT screenshots must retain posted rates rather than substitute market estimates.
      // Nolan posts at the load board's own rate: never a DAT rate (Daniel, 2026-11-06).
      // Every Nolan account (Daniel 2026-12-09: no rate on DAT = $0, never a DAT market rate).
      if (!isDatImport && !isNolanCustomer(brokerName) && !isNolanAccount(brokerName)) {
        await applyDatRatesForImport(recognizedLoads, brokerName, laneRates, setLaneRates);
      }

      if (recognizedLoads.length === 0) {
        throw new Error(isChImport
          ? `No CH loads were recognized.${chSkipNote ? ` Skipped rows:\n${chSkipNote}` : ' Capture the board straight-on with the Load #, Origin, OST, Destination, DST, Pickup Hours, Mode, Weight and Bin columns and a date heading visible.'}`
          : isDatImport
          ? 'No DAT load rows were recognized. Capture the DAT results table straight-on with the Origin, Destination, Pick Up, EQ, and Weight columns visible.'
          : isNtgImport
            ? 'No NTG loads were recognized. The text in the screenshot is probably too small to read: set the browser zoom to 100% (Ctrl+0), then capture about 4-5 load cards at a time with the Load #, cities, miles, weight and Total Rate visible.'
          : 'No load rows could be read. Try a clearer, straight-on screenshot that includes the full table.');
      }

      recognizedLoads = applyRxoPayerBusinessHours(recognizedLoads, brokerName);
      const { mileageError } = await applyGoogleRoadMiles(
        recognizedLoads,
        setScreenshotImportProgress,
        `Imported from ${isDatImport ? 'DAT' : isNtgImport ? 'NTG' : isChImport ? 'CH' : 'customer'} screenshot`
      );
      // DAT screenshots (and AI-read pictures, e.g. COOLM's DAT loads) leave times out (Daniel 2026-12-09):
      // pickup 0800-1600, delivery 1/2/3 business days by miles (src/app/datSchedule.js).
      if ((isDatImport || importMode === 'ai') && !isNolanCustomer(brokerName)) recognizedLoads = recognizedLoads.map(applyDatScheduleDefaults);
      // AMERI Colony, WY on a Saturday picks up 0800 - 1200, not the 0800 - 1600 default (Daniel 2026-12-17).
      recognizedLoads = recognizedLoads.map(load => withAmeriSaturdayPickup(brokerName, load));
      const existingOrders = customerOrdersMap[brokerName] || [];
      const latestRegistry = getLatestExportedRegistry();
      const exportedRecords = getExportedRecordsForCustomer(latestRegistry, brokerName);
      const { exportedCount, exportedLoadIds } = countPreviouslyExportedLoads(
        recognizedLoads,
        exportedRecords,
        { idOnly: isNtgImport || isChImport }
      );
      let importedLoads = recognizedLoads;
      let skippedDuplicateCount = 0;
      let datUnreadableRows = [];
      if (isDatImport) {
        const deduplicated = deduplicateDatImports(importedLoads, existingOrders);
        importedLoads = deduplicated.loads;
        skippedDuplicateCount = deduplicated.skippedDuplicateCount;
        datUnreadableRows = deduplicated.unreadableRows;
      }
      importedLoads = keepPreviouslyExportedLoadsOpen(
        markDifferentScheduleLoadsEnt(importedLoads, existingOrders, brokerName),
        exportedLoadIds,
        brokerName
      );

      if (importedLoads.length === 0) {
        const exportedMessage = !isDatImport && exportedCount
          ? preservesImportedLoadStatus(brokerName)
            ? ` ${exportedCount} previously exported loads moved to OPEN.`
            : ` ${exportedCount} previously exported loads remain in OPEN.`
          : '';
        notify(`Read ${recognizedLoads.length} load rows, but none were added for ${brokerName}.${exportedMessage}${skippedDuplicateCount ? ' They duplicated a lane and pickup date already imported.' : ''}${datUnreadableRows.length ? `\nSkipped unreadable rows:\n${datUnreadableRows.join('\n')}` : ''}`);
        return;
      }

      const resolvedImportedLoads = [];
      importedLoads.forEach(load => {
        resolvedImportedLoads.push(assignImportedLoadIdentity(applyPastPickupEntStatus(load, existingOrders), existingOrders, resolvedImportedLoads));
      });

      const existingIds = new Set(existingOrders.map(order => order.id));
      const mergeableFields = [
        'pickupTime', 'origCity', 'origSt', 'origZip', 'weight',
        'deliveryTime', 'destCity', 'destSt', 'destZip', 'miles',
        'planningComment', 'rateInput', 'rateSource'
      ];
      const mergedImportedLoads = resolvedImportedLoads.map(importedLoad => {
        const existingLoad = existingOrders.find(order => order.id === importedLoad.id);
        if (!existingLoad) return importedLoad;
        const wasPreviouslyExported = exportedLoadIds.has(normalizeLoadId(importedLoad.id));
        if (isNewDayForExistingLoad(existingLoad, importedLoad)) {
          const { landstarExportedAt, ...rest } = existingLoad;
          return { ...rest, ...importedLoad, rateInput: importedLoad.rateInput || existingLoad.rateInput };
        }
        const mergedLoad = { ...importedLoad, ...existingLoad };
        if (isDatImport && importedLoad.rateSource === 'dat-screenshot'
          && existingLoad.rateSource !== 'user-entered' && Number(importedLoad.rateInput) > 0) {
          mergedLoad.rateInput = importedLoad.rateInput;
          mergedLoad.rateSource = 'dat-screenshot';
        }
        const fixedLaneRate = getFixedLaneRate(brokerName, mergedLoad);
        if (fixedLaneRate && existingLoad.rateSource !== 'user-entered') {
          mergedLoad.rateInput = fixedLaneRate;
          mergedLoad.rateSource = 'user-entered';
        }
        const preserveStatus = preservesImportedLoadStatus(brokerName);
        if (existingLoad.status === 'OFFER') {
          mergedLoad.status = 'OFFER';
          mergedLoad.tag = 'OFFER';
        } else if (preserveStatus) {
          Object.assign(mergedLoad, getReimportedLoadStatus(existingLoad, wasPreviouslyExported));
        } else if (wasPreviouslyExported) {
          mergedLoad.status = 'OPEN';
          mergedLoad.tag = 'OPEN';
        } else if (importedLoad.status === 'ENT' && !preserveStatus) {
          mergedLoad.status = 'ENT';
          mergedLoad.tag = 'ENT';
        }
        if (!isDatImport) {
          [
            'eCode', 'route', 'puDate', 'delDate', 'pickupTime', 'origCity', 'origSt', 'origZip',
            'weight', 'deliveryTime', 'destCity', 'destSt', 'destZip', 'miles'
          ].forEach(field => {
            if (String(importedLoad[field] || '').trim()) mergedLoad[field] = importedLoad[field];
          });
        }
        mergeableFields.forEach(field => {
          if (!String(existingLoad[field] || '').trim() && String(importedLoad[field] || '').trim()) {
            mergedLoad[field] = importedLoad[field];
          }
        });
        return mergedLoad;
      });
      const newLoads = mergedImportedLoads.filter(order => !existingIds.has(order.id));
      const mergedOrders = new Map(existingOrders.map(order => [order.id, order]));
      mergedImportedLoads.forEach(order => mergedOrders.set(order.id, order));
      // AMERI pictures only add loads, never replace the list (Daniel 2026-12-07: "AMERI import should
      // not replace any list that's already in my TMS, it should just be taking the loads that are not
      // on that list"; lists come in pieces, e.g. a 5-load Vancouver/York/Alvin email next to the
      // Colony list). Past pickups still leave by themselves; covered loads are removed by hand.
      const ameriAddOnly = importMode === 'ai' && isAmeriCustomer(brokerName);
      // Read off the customer's list today: the past-pickup cleanup leaves it until tomorrow
      // (lib/pastPickupCleanup.js; AMERI lists show the early pickup day).
      // A rate confirmation is not a list: no listedAt (the 48-hour list cleanup is for list loads).
      if (importMode === 'ai' && !rateCon) {
        const listedAt = new Date().toISOString();
        recognizedLoads = recognizedLoads.map(load => ({ ...load, listedAt }));
      }
      // AMERI rows have no load # (ids like 1208PAL1 = pickup day + destination + count), so two
      // pictures can give two different loads the same id: the later one gets the next number.
      if (importMode === 'ai' && isAmeriCustomer(brokerName) && !rateCon) {
        const sameLoad = (a, b) => a.route === b.route && a.pickupTime === b.pickupTime;
        const taken = new Map(existingOrders.map(order => [String(order.id), order]));
        recognizedLoads = recognizedLoads.map(load => {
          const base = String(load.id).replace(/\d+$/, '');
          let id = String(load.id);
          let count = Number(id.slice(base.length)) || 1;
          while (taken.has(id) && !sameLoad(taken.get(id), load)) id = `${base}${++count}`;
          taken.set(id, load);
          return id === load.id ? load : { ...load, id };
        });
        // Who sent this list (Teresa or Tego), for the "still available?" email (2026-12-08).
        const listContact = readAmeriListContact();
        if (listContact) recognizedLoads = recognizedLoads.map(load => ({ ...load, ameriContact: load.ameriContact || listContact }));
        else pushNotice(`${brokerName}: pick who sent this list (Teresa or Tego) with the "List from" buttons, so the TMS knows who to ask if a load is still available.`, 'warn');
      }
      // Full-list accounts (Para, RXO, Nolan) need a load number on every row. A row whose number was
      // not read is skipped like an unreadable row (Daniel 2026-12-08: one such row failed the whole
      // Para picture with "An imported load has no readable load number"); it still blocks removals.
      if (!isDatImport && preservesImportedLoadStatus(brokerName)) {
        const noNumber = load => !String(load?.id || '').trim() || /^(?:IMG|IMP|NTG|DAT)-\d+-\d+$/i.test(String(load.id));
        const unnumbered = recognizedLoads.filter(noNumber);
        if (unnumbered.length && unnumbered.length < recognizedLoads.length) {
          recognizedLoads = recognizedLoads.filter(load => !noNumber(load));
          unnumbered.forEach(load => gridSkippedRows.push(`Load number not readable: ${[load.origCity, load.origSt].filter(Boolean).join(', ') || '?'} → ${[load.destCity, load.destSt].filter(Boolean).join(', ') || '?'}${load.pickupTime ? ` (${String(load.pickupTime).slice(0, 10)})` : ''}`));
        }
      }
      // A skipped row whose load number was read (only its equipment was not; Daniel 2026-12-08: an
      // RE row on Para HAZ stopped every removal) is still on the list: that load is kept, and the rest
      // of the list still removes loads that dropped off. Only rows without a load number block removals.
      const skippedLoadIds = gridSkippedRows.map(row => (String(row).match(/equipment unreadable for load (\d{7})\b/) || [])[1]).filter(Boolean);
      // A row that is a new load (its number far from every load here) does not block removals either:
      // no load already here can be the one it hides (Daniel 2026-12-11, Para HAZ row 10).
      const unreadLoadRows = gridSkippedRows.filter(row => !/equipment unreadable for load \d{7}\b|a new load, add it by hand/.test(String(row)));
      // A narrow picture whose every row was read with its load number is the whole list (Daniel
      // 2026-12-11: "when I import a list into PARA it's still not removing the loads that are not on
      // that list"; chat pictures under 900 pixels were always add-only). The width rule was for a
      // picture too small to read the numbers (12/02: 1 of 26), and such rows show up as unreadable.
      if (smallPicture && !unreadLoadRows.length && preservesImportedLoadStatus(brokerName) && recognizedLoads.length >= 3) smallPicture = false;
      const replacement = replaceImportedCustomerLoads(brokerName, isDatImport ? importedLoads : recognizedLoads, existingOrders,
        isDatImport ? { additive: true, allowGeneratedIds: true, reportDroppedPostings: false }
          : unreadLoadRows.length || addOnly || smallPicture || ameriAddOnly || presetLoads
            ? { additive: true, allowGeneratedIds: !preservesImportedLoadStatus(brokerName), reportDroppedPostings: false, ...(presetLoads ? { keepOtherLoads: true } : {}) }
            : { keepManualEnt: true, keepLoadIds: skippedLoadIds });
      queueDroppedPostings(replacement, existingOrders);
      // A full list that could only add loads says why nothing came off (it used to stay silent).
      if (!isDatImport && !addOnly && !presetLoads && !ameriAddOnly && preservesImportedLoadStatus(brokerName) && replacement?.additive) {
        const why = unreadLoadRows.length ? `${unreadLoadRows.length} row(s) could not be read` : smallPicture ? 'the picture is too small to read every load number' : 'only part of the list was read';
        pushNotice(`📷 ${brokerName}: new loads were added, but loads missing from this list were NOT taken off because ${why}. Import a clearer or bigger picture to clean up the list.`, 'warn');
      }
      if (ameriAddOnly) {
        pushNotice(`📷 ${brokerName}: ${recognizedLoads.length} load(s) read from ${textLines ? 'the email table' : `${files.length} picture(s)`}. New loads were added; loads already in the list stay as they are and nothing is removed.`, 'info');
      }
      // A load matched to a different lane must not keep that lane's Landstar link (12/09 Ranchester).
      let finalLoads = (replacement ? replacement.loads : Array.from(mergedOrders.values())).map(dropForeignPosting);
      // From the current accounts, not the copy from when this import started (2026-11-30).
      const keptLoads = keepNewerDriverInfo(finalLoads, (paramountLatest.map || {})[brokerName]);
      const nextOrders = {
        ...(paramountLatest.map || customerOrdersMap),
        [brokerName]: keptLoads
      };
      const saved = persistAppData(brokers, nextOrders);
      setCustomerOrdersMap(prev => ({ ...prev, [brokerName]: keepNewerDriverInfo(finalLoads, prev[brokerName]) }));
      // Open the saved load (driver, truck, offer kept), not the bare copy read off the picture
      // (Daniel 2026-12-02: a Para picture at 10:33 left #2292682's driver boxes empty on screen,
      // though LJ / truck 582212 stayed saved).
      const firstImported = replacement.processedLoads[0];
      if (!quiet) {
        setSelectedOrder(keptLoads.find(load => String(load.id) === String(firstImported?.id)) || firstImported);
        setSelectedIds(getImportedLoadSelection(brokerName, replacement.processedLoads));
        showImportedList(brokerName, replacement.processedLoads);
        setFilter(replacement.usesScreenshotStatus ? 'ALL' : 'OPEN');
      }
      // A picture with rows the TMS could not read only adds loads (a missing load and an unreadable
      // row look the same): say so, so old loads left in the list are not a surprise (2026-11-30).
      if (smallPicture && !ameriAddOnly) {
        pushNotice(`⚠ ${brokerName}: this picture is too small to read every load number, so loads were only added, none removed. Open the picture full size in Google Chat (click it), then right-click → Copy image and paste it again.`, 'warn');
      }
      if (!isDatImport && unreadLoadRows.length) {
        pushNotice(`⚠ ${brokerName}: ${unreadLoadRows.length} row(s) of the picture could not be read, so loads missing from it were NOT removed. Check: ${gridSkippedRows.slice(0, 3).join(' · ')}${gridSkippedRows.length > 3 ? ' …' : ''}`, 'warn');
      }
      if (rescuedRowIds.length) {
        pushNotice(`🔎 ${brokerName}: ${rescuedRowIds.length} row${rescuedRowIds.length === 1 ? '' : 's'} the picture reader could not make out ${rescuedRowIds.length === 1 ? 'was' : 'were'} read a second way and imported: #${rescuedRowIds.join(', #')}.`, 'info');
      }

      const unreadableIds = isChImport ? 0 : importedLoads.filter(order => order.notes).length;
      const unreadableWeights = importedLoads.filter(order => !order.weight).length;
      const unreadablePickups = importedLoads.filter(order => !order.pickupTime).length;
      const unreadableRates = isDatImport || isChImport ? importedLoads.filter(order => !(Number(order.rateInput) > 0)).length : 0;
      const missingChStates = isChImport ? importedLoads.filter(order => !order.origSt || !order.destSt).length : 0;
      const missingChMiles = isChImport ? importedLoads.filter(order => order.status !== 'ENT' && !(Number(order.miles) > 0)).length : 0;
      const newLoadCount = replacement.processedLoads.filter(load => !existingIds.has(load.id)).length;
      const updatedLoads = replacement.processedLoads.length - newLoadCount;

      if (quiet) {
        if (newLoadCount) pushNotice(`📡 ${brokerName}: ${newLoadCount} new load(s) from DAT.`, 'auto');
        if (!saved) pushNotice(`⚠ ${brokerName}: the loads from DAT could not be saved.`, 'warn');
        return;
      }
      notify(
        `📸 ${isDatImport ? 'DAT' : isNtgImport ? 'NTG' : isChImport ? 'CH' : 'Customer'} Screenshot Import Complete for ${brokerName}:\n` +
        (files.length > 1 ? `• Pictures read: ${files.length}\n` : '') +
        `• Recognized rows: ${recognizedLoads.length}\n` +
        `• New loads added: ${newLoadCount}\n` +
        `• Existing loads updated: ${updatedLoads}\n` +
        getImportReplacementMessage(replacement) +
        (isDatImport && skippedDuplicateCount ? `• Duplicate lane/pickup-day rows skipped: ${skippedDuplicateCount}\n` : '') +
        (datUnreadableRows.length ? `• Skipped unreadable rows (not imported):\n${datUnreadableRows.join('\n')}\n` : '') +
        (gridSkippedRows.length ? `• Skipped rows (not imported; existing loads kept). Add these by hand or widen the column and re-import:\n${gridSkippedRows.join('\n')}\n` : '') +
        (exportedCount > 0
          ? replacement?.usesScreenshotStatus
            ? `• Previously exported; status taken from screenshot color: ${exportedCount}\n`
          : preservesImportedLoadStatus(brokerName)
            ? `• Previously exported; moved to OPEN: ${exportedCount}\n`
            : `• Previously exported; kept OPEN: ${exportedCount}\n`
          : '') +
        chSkipNote +
        (unreadableWeights > 0 ? `• Missing weights: ${unreadableWeights}\n` : '') +
        (unreadablePickups > 0 ? `• Missing pickup times: ${unreadablePickups}\n` : '') +
        (isChImport && unreadableRates > 0 ? `• No rate on the board (enter manually): ${unreadableRates}\n` : '') +
        (missingChStates > 0 ? `• State not read: ${missingChStates}\n` : '') +
        (missingChMiles > 0 ? `• Driving miles missing: ${missingChMiles}${mileageError ? ` (${mileageError})` : ''}\n` : '') +
        (!isChImport && mileageError ? `• Google driving miles unavailable; miles kept from the import where present. Google Routes reported: ${mileageError}\n` : '') +
        (saved ? '• Status: Saved successfully.' : '• Warning: Save failed.')
      );

      const importWarnings = `${saved ? '' : ' Saving failed; keep this page open and check browser storage.'}${unreadableIds ? ` ${unreadableIds} order number${unreadableIds === 1 ? ' was' : 's were'} unreadable.` : ''}${unreadablePickups ? ` ${unreadablePickups} pickup date/time${unreadablePickups === 1 ? ' was' : 's were'} not recognized; please check those loads.` : ''}${unreadableWeights ? ` ${unreadableWeights} weight${unreadableWeights === 1 ? ' was' : 's were'} not recognized; please check those loads.` : ''}${unreadableRates ? ` ${unreadableRates} DAT rate${unreadableRates === 1 ? ' was' : 's were'} not recognized; enter them manually.` : ''}`.trim();
      if (importWarnings && !saved) notify(importWarnings);
    } catch (error) {
      const source = importMode === 'ntg' ? 'NTG screenshot' : importMode === 'dat' ? 'DAT screenshot' : 'Customer screenshot';
      console.error(`${source} import failed:`, error);
      if (quiet) pushNotice(`📡 ${brokerName}: the loads from DAT could not be imported (${error.message || 'unknown error'}).`, 'warn');
      else notify(`${source} import failed: ${error.message || 'Could not read the image.'}`);
    } finally {
      if (worker) await worker.terminate();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      setIsImportingScreenshot(false);
      setScreenshotImportMode('');
      setScreenshotImportProgress('');
    }
  };

  // 📡 Get from DAT (Daniel 2026-12-09): every load this customer's company has on DAT (⚙ Rules →
  // company name on DAT), read by the TMS server's DAT search (api/_lib/datSearch.js), imported like a
  // screenshot list.
  // 📡 What changed on DAT for one customer (2026-12-09 fix): only lane-days not in the account are
  // imported; loads already here are never reset; loads gone from DAT come off after two checks
  // (src/app/datSync.js). Each account takes its own equipment (⚙ Rules, or its name: VAN / HAZ ...).
  const datMissingRef = useRef({});
  const datAccounts = () => brokers
    .map(name => ({ name, ...getCustomerRules(profile.customerRules, name) }))
    .filter(item => item.datCompany);
  // One account's side of a DAT check (src/app/datSync.js). foreign: another agent's shared list (SNB).
  const syncDatAccount = async (customer, mine, { allLoads, groups, answered = null, complete, quiet, company, foreign = false }) => {
    const missingKey = foreign ? `${customer}|dat` : customer;
    const existing = (paramountLatest.map || customerOrdersMap)[customer] || [];
      const plan = planDatSync({ existing, datLoads: mine, allDatLoads: allLoads, groups, answered, complete, missingSince: datMissingRef.current[missingKey] || {} });
      datMissingRef.current[missingKey] = plan.missingSince;
  // Another agent's list (SNB): their postings are theirs to take off; only never-posted loads go.
  if (foreign) plan.gone = plan.gone.filter(id => !existing.some(load => String(load.id) === id && (load.landstarPosting || load.landstarExportedAt)));
      if (plan.heldBack) pushNotice('\uD83D\uDCE1 ' + customer + ': ' + plan.heldBack + ' loads are no longer on DAT, more than half of this section at once. That is unusual, so they wait: they come off if DAT still does not have them after 45 minutes.', 'warn');
      if (plan.misfiledPosted.length && !quiet) pushNotice(`📡 ${customer}: ${plan.misfiledPosted.length} posted load(s) are equipment this account no longer takes from DAT. They were left as they are.`, 'warn');
      // New loads first, removals after, on the account as it is then (12/09: the import saved the list from
    // before the removals and put every removed load back).
    // Loads the TMS never takes (Mexico, intermodal, oversized) are left out here (Daniel 2026-12-14, "I don't
    // think the import from DAT is working": Nolan REEFER's only new loads were such loads, so every check
    // showed "could not be imported ... nothing was imported" although the import itself worked).
    plan.fresh = plan.fresh.filter(load => !isMexicoLoad(load) && !isSkippableEquipment(load.eCode));
    if (plan.fresh.length) {
        if (!quiet) pushNotice(`📡 ${company}: ${plan.fresh.length} new load(s) on DAT for ${customer} (${groups.join(', ')}).`, 'info');
        await importScreenshotFile([], 'ai', customer, { presetLoads: plan.fresh, quiet });
      } else if (!quiet) {
        notify(`📡 ${customer}: no new loads on DAT (${mine.length} of ${company}'s loads go to this account; all already here).`);
      }
    const changes = applyDatSync(existing, plan);
      if (changes.unpost.length) {
        addToUnpostQueue(changes.unpost.map(item => ({ customer, ...item })));
        void sendUnpostQueueToBot();
      }
      if (changes.covered || changes.deleted || changes.restored || changes.adopted || changes.renamed) {
        // Changed loads by their old number: the new load, or null when it came off.
        const ids = changes.changed;
        const byId = new Map([...changes.changed].filter(([, next]) => next));
        setCustomerOrdersMap(prev => {
          const list = (prev[customer] || []).flatMap(load => {
            const id = String(load.id);
            if (!ids.has(id)) return [load];
            return byId.has(id) ? [byId.get(id)] : [];
          });
          const next = { ...prev, [customer]: list };
          persistAppData(brokers, next);
          return next;
        });
        const gone = changes.covered + changes.deleted;
        if (gone) pushNotice(`📡 ${customer}: ${gone} load(s) are no longer on DAT (or are another account's equipment) and came off${changes.covered ? ` (${changes.covered} taken off Landstar)` : ''}.`, 'info');
        if (changes.restored) pushNotice(`📡 ${customer}: ${changes.restored} load(s) are back on DAT and open again.`, 'info');
      }
    };
  // Missing equipment sections of a split customer (Nolan 965974 - VAN -> - FLAT, - REEFER, - HAZ), made
  // with the same ⚙ Rules (src/app/datSync.js missingDatAccounts). true when some were made.
  const ensureDatAccounts = () => {
    const missing = missingDatAccounts(datAccounts(), brokers);
    if (!missing.length) return false;
    const nextRules = { ...(profile.customerRules || {}) };
    missing.forEach(item => { nextRules[item.name] = { ...getCustomerRules(profile.customerRules, item.from), datLoads: [] }; });
    const nextProfile = { ...profile, customerRules: nextRules };
    if (!writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) return false;
    setProfile(nextProfile);
    const added = missing.filter(item => !brokers.includes(item.name)).map(item => item.name);
    if (added.length) {
      setBrokers(prev => [...prev, ...added.filter(name => !prev.includes(name))]);
      setCustomerOrdersMap(prev => ({ ...prev, ...Object.fromEntries(added.filter(name => !prev[name]).map(name => [name, []])) }));
    }
    // A section of a customer you share is shared with the same teammates (COOLM: Ivan and Olga).
    missing.forEach(item => {
      const parent = sharedCustomers[item.from];
      if (!sharing || !parent?.isOwner || !parent.memberIds?.length || sharedCustomers[item.name]) return;
      sharing.shareCustomer(item.name, parent.memberIds)
        .catch(error => pushNotice(`Could not share ${item.name}: ${error.message}. Share it with the 🤝 button.`, 'warn'));
    });
    pushNotice(`📡 DAT sections ready: ${missing.map(item => item.name).join(', ')}. Each takes its own equipment from DAT (flatbeds and step decks go to FLAT).`, 'info');
    return true;
  };
  const getFromDat = async (customer, { quiet = false, found = null } = {}) => {
    const company = getCustomerRules(profile.customerRules, customer).datCompany;
    if (!company) { if (!quiet) notify("Put this customer's company name on DAT in ⚙ Rules first."); return null; }
    if (!canStartBotHere()) { if (!quiet) notify('📡 Get from DAT works on the TMS on your computer.'); return null; }
    const groups = datGroupsFor(customer, datAccounts());
    if (!groups.length) {
      // RXO: only hazmat comes from DAT (Daniel 2026-12-10), into its Haz section.
      if (!quiet) notify(!datGroupAllowed(customer, 'van') ? customer + ' takes nothing from DAT: for RXO only the hazmat loads come from DAT, into the Haz section. Its vans, reefers and flatbeds come from the lists.' : customer + ' takes no equipment from DAT: your other ' + company + ' accounts take it all. Change it in \u2699 Rules.');
      return null;
    }
    if (!quiet) setScreenshotImportProgress(`Getting ${company}'s loads from DAT...`);
    let result = found;
    // What every section of this customer takes, so the server asks DAT only for that (RXO: hazmat only).
    // Loads of other equipment are then not judged by DAT's answer (it says nothing about them).
    const companyGroups = datGroupsOfCompany(company, datAccounts());
    try {
      if (!result) {
        // The TMS server can be away for a few seconds (restarting after "Update Landstar TMS"): the browser
        // then says only "Failed to fetch" (Daniel 2026-12-14). Asked again for up to about 30 seconds.
        const askDat = () => fetch('/api/dat-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company, groups: companyGroups }) });
        let response;
        for (let attempt = 1; ; attempt += 1) {
          try {
            response = await askDat();
            break;
          } catch (networkError) {
            if (attempt >= 4) throw new Error('the TMS server did not answer (it may be restarting); try again in a minute');
            // eslint-disable-next-line no-await-in-loop
            await new Promise(resolve => setTimeout(resolve, 8000));
          }
        }
        result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `The TMS server answered HTTP ${response.status}.`);
        // DAT's list was cut off (12/10: Nolan came back 3,327 of 4,009 postings for hours and nothing said so).
        if (result.complete === false) pushNotice('\uD83D\uDCE1 ' + company + ': DAT did not give its whole list this time, so some of its loads may be missing and loads that left DAT stay for now. It tries again in 15 minutes.', 'warn');
      }
      // DAT's "WASHINGTON CH" is Washington Court House (12/14: AMERI's picture and DAT added the same load twice).
      const courtHouse = city => String(city || '').replace(/\s+CH\.?$/i, ' COURT HOUSE');
      const allLoads = (Array.isArray(result.loads) ? result.loads : []).map(load => ([load.origCity, load.destCity].some(city => /\sCH\.?$/i.test(String(city || '')))
        ? { ...load, origCity: courtHouse(load.origCity), destCity: courtHouse(load.destCity), route: String(load.route || '').replace(/\s+CH\.?(?=,)/gi, ' COURT HOUSE') }
        : load));
      // None on DAT right now: nothing changes (an empty answer never takes loads off).
      if (!allLoads.length) {
        if (!quiet) notify(`DAT has no loads from ${company} right now. Nothing changed.`);
        return result;
      }
      // A lane and day a sister account already has (a COOLM van posted before the split) is not added again.
      const ordersNow = paramountLatest.map || customerOrdersMap;
      // Also every section of the same customer number (RXO's Panels, UPS and SNB lists, 12/10).
      const elsewhereNames = new Set([
        ...datAccounts().filter(item => item.name !== customer && item.datCompany.toLowerCase() === company.toLowerCase()).map(item => item.name),
        ...sisterAccounts(customer, Object.keys(ordersNow))
      ]);
      // An old DAT load of equipment DAT is no longer asked for (an RXO van from DAT) does not count as "already here".
      const elsewhere = new Set([...elsewhereNames]
        .flatMap(name => (ordersNow[name] || []).filter(load => String(load.status || '').toUpperCase() !== 'ENT' && !isUnreadDatLoad(load, companyGroups))));
      const findElsewhere = laneDayFinder([...elsewhere]);
      const mine = allLoads.filter(load => groups.includes(load.datGroup) && !findElsewhere(load).length).map(load => {
        const ruled = applyDatRateRule(load, customer);
        // AMERI: rate-sheet rates only, never a DAT rate; DAT's Aladdin, WY is Colony, WY (the sheet, hours,
        // commodity). Nolan with no rate on DAT: $0.
        if (isAmeriCustomer(customer)) {
          const colony = ruled.origCity === 'ALADDIN' && ruled.origSt === 'WY';
          return { ...ruled, rateInput: '', rateSource: undefined, ...(colony ? { origCity: 'COLONY', route: ruled.route.replace(/^ALADDIN, WY/, 'COLONY, WY') } : {}) };
        }
        if (isNolanAccount(customer) && !ruled.rateLocked) return { ...ruled, rateInput: '', rateSource: undefined };
        return ruled;
      });
      // RXO (Daniel 2026-12-09): DAT loads split like the big list: 450-900 miles to SNB (Ivan), the rest here.
      const split = splitRxoDatLoads(customer, keepRxoDatLoads(customer, mine), { snbAccount: BIG_LIST_SNB, hasSnb: Boolean((paramountLatest.map || customerOrdersMap)[BIG_LIST_SNB]),
        ahpAccount: BIG_LIST_AHP, hasAhp: Boolean((paramountLatest.map || customerOrdersMap)[BIG_LIST_AHP]) });
      await syncDatAccount(customer, split.mine, { allLoads, groups, answered: companyGroups, complete: Boolean(result.complete), quiet, company });
      if (split.ahp?.length || split.forAhp) await syncDatAccount(BIG_LIST_AHP, split.ahp || [], { allLoads, groups, answered: companyGroups, complete: Boolean(result.complete), quiet, company, foreign: true });
      if (split.snb.length || split.forSnb) await syncDatAccount(BIG_LIST_SNB, split.snb, { allLoads, groups, answered: companyGroups, complete: Boolean(result.complete), quiet, company, foreign: true });
      // RXO DAT loads without a load number that were already in a list come out (this section and the two
      // agents' lists; never a load that was posted, offered, booked or given a truck).
      if (isRxoDatAccount(customer)) {
        const cleared = {};
        setCustomerOrdersMap(prev => {
          let next = prev;
          for (const name of [customer, BIG_LIST_AHP, BIG_LIST_SNB]) {
            const ids = new Set(rxoLoadsWithoutNumber(name, prev[name]));
            if (!ids.size) continue;
            cleared[name] = ids.size;
            next = { ...next, [name]: prev[name].filter(load => !ids.has(String(load.id))) };
          }
          if (next !== prev) persistAppData(brokers, next);
          return next;
        });
        const total = Object.values(cleared).reduce((sum, count) => sum + count, 0);
        if (total) pushNotice(`📡 RXO: ${total} DAT load(s) without a load number were taken out of your lists (${Object.entries(cleared).map(([name, count]) => `${name}: ${count}`).join(', ')}).`, 'info');
      }
    } catch (error) {
      if (quiet) pushNotice(`📡 ${customer}: getting the loads from DAT did not work (${error.message}). It tries again in 15 minutes.`, 'warn');
      else notify(`📡 Get from DAT did not work: ${error.message}`);
    } finally {
      if (!quiet) setScreenshotImportProgress('');
    }
    return result;
  };
  // The button brings the customer's whole DAT list (Daniel 2026-12-10: "does it bring every equipment
  // ... or only the section I click"): the section on screen first, then the customer's other sections
  // from the same DAT answer, each taking its own equipment, quietly.
  const handleGetFromDat = async () => {
    if (ensureDatAccounts()) { setTimeout(() => void autoDatRef.current?.(), 3000); return; }
    const customer = selectedBroker;
    const company = String(getCustomerRules(profile.customerRules, customer).datCompany || '').toLowerCase();
    // A section that takes nothing from DAT (RXO VAN: only hazmat comes from DAT) says so; the customer's
    // sections that do take loads are still checked.
    const takes = name => datGroupsFor(name, datAccounts()).length > 0;
    const sections = datAccounts().filter(item => item.datCompany.toLowerCase() === company);
    const first = takes(customer) ? customer : (sections.find(item => takes(item.name))?.name || customer);
    if (first !== customer) await getFromDat(customer);
    const result = await getFromDat(first);
    if (!result || !company) return;
    const others = sections.filter(item => item.name !== first && takes(item.name));
    for (const { name } of others) {
      // eslint-disable-next-line no-await-in-loop
      await getFromDat(name, { quiet: true, found: result });
    }
    if (others.length) pushNotice(`📡 ${others.map(item => item.name).join(', ')}: checked too, each with its own equipment.`, 'info');
  };
  // 📡 Automatically (Daniel 2026-12-09: "do it without me pushing that button"): every 15 minutes this
  // computer's TMS gets the DAT loads of every customer with a company name on DAT, quietly. It waits
  // while another import or an export is running.
  const autoDatRef = useRef(null);
  autoDatRef.current = async () => {
    if (isImportingScreenshot || chatImportGuard.running || exportGuard.running || pendingChatSheet) return;
    // New sections first; the run starts again once they are saved.
    if (ensureDatAccounts()) { setTimeout(() => void autoDatRef.current?.(), 3000); return; }
    // One DAT search per company, shared by its accounts (VAN, HAZ ...).
    const answers = new Map();
    for (const { name, datCompany } of datAccounts()) {
      const key = datCompany.toLowerCase();
      // eslint-disable-next-line no-await-in-loop
      const result = await getFromDat(name, { quiet: true, found: answers.get(key) || null });
      if (result && !answers.has(key)) answers.set(key, result);
    }
  };
  useEffect(() => {
    if (!canStartBotHere()) return undefined;
    const run = () => { void autoDatRef.current?.(); };
    const first = setTimeout(run, 2 * 60 * 1000);
    const timer = setInterval(run, 15 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, []);

  const handlePasteScreenshot = async (importMode) => {
    if (isImportingScreenshot) return;
    setIsImportingScreenshot(true);
    setScreenshotImportMode(importMode);
    setScreenshotImportProgress('Reading clipboard...');
    try {
      const image = await readClipboardImage(navigator.clipboard);
      await importScreenshotFile(image, importMode);
    } catch (error) {
      console.error(`Could not read the ${importMode.toUpperCase()} screenshot from the clipboard:`, error);
      notify(`Could not paste the ${importMode.toUpperCase()} screenshot: ${error.message}\n\nIf clipboard access was blocked, click the app background and press Ctrl+V instead.`);
    } finally {
      setIsImportingScreenshot(false);
      setScreenshotImportMode('');
      setScreenshotImportProgress('');
    }
  };


  useEffect(() => {
    const handlePaste = event => {
      // An AMERI email table usually comes with a picture of itself on the clipboard too: its text
      // is read first, since it is exact (Daniel 2026-12-09: the selected, highlighted Ranchester row
      // was lost when the picture was read instead).
      const pastedText = event.clipboardData?.getData('text/plain') || '';
      const tableLines = pastedText.split(/\r?\n/).map(line => line.replace(/\t+/g, ' | ').trim()).filter(Boolean);
      const tableRows = tableLines.filter(line => (line.match(/\d{1,2}\/\d{1,2}\/\d{2,4}/g) || []).length >= 2);
      const typing = event.target && (event.target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName));
      if (!typing && tableRows.length && isAmeriCustomer(selectedBroker) && !isImportingScreenshot) {
        event.preventDefault();
        void importScreenshotFile([], 'ai', selectedBroker, { textLines: tableLines });
        return;
      }
      const image = getPastedImage(event);
      if (!image) {
        // An AMERI table copied out of an email (Daniel 2026-12-07): Ctrl+V with an AMERI account
        // open imports it like a picture (only adds loads). Typing into a box is left alone.
        const target = event.target;
        if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
        const text = event.clipboardData?.getData('text/plain') || '';
        if (!isAmeriCustomer(selectedBroker) || isImportingScreenshot) return;
        const lines = text.split(/\r?\n/).map(line => line.replace(/\t+/g, ' | ').trim()).filter(Boolean);
        const dated = lines.filter(line => (line.match(/\d{1,2}\/\d{1,2}\/\d{2,4}/g) || []).length >= 2);
        if (!dated.length) return;
        event.preventDefault();
        void importScreenshotFile([], 'ai', selectedBroker, { textLines: lines });
        return;
      }
      event.preventDefault();
      if (isImportingScreenshot) return;
      // A screenshot pasted while an AMERI account is open goes straight into it (Daniel
      // 2026-12-08: AMERI lists are email tables; a screenshot of one can't be downloaded).
      if (isAmeriCustomer(selectedBroker)) {
        void importScreenshotFile(image, 'ai', selectedBroker);
        return;
      }
      // A customer with AI reading rules (⚙ Rules) gets its pasted picture straight away too
      // (Daniel 2026-12-09: new customer COOLM could not be picked in the "Which list" window).
      if (selectedBroker && getCustomerRules(profile.customerRules, selectedBroker).screenshotInstructions) {
        void importScreenshotFile(image, 'ai', selectedBroker);
        return;
      }
      // Para lists come from Heather in Google Chat: ask which account (or NTG cards).
      setPastedImage(image);
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [isImportingScreenshot, importScreenshotFile, selectedBroker, profile.customerRules]);

  // 🔒 Locked rates -> the bots (bot/rate-locks.js): on any change and every minute, this computer only.
  const rateLockKeys = useMemo(() => JSON.stringify(rateLockKeysOf(customerOrdersMap)), [customerOrdersMap]);
  useEffect(() => {
    if (!canStartBotHere()) return undefined;
    const send = () => fetch('http://127.0.0.1:47615/rate-locks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keys: JSON.parse(rateLockKeys) })
    }).catch(() => {});
    send();
    const timer = setInterval(send, 60 * 1000);
    return () => clearInterval(timer);
  }, [rateLockKeys]);

  // Refreshes Booked Loads alerts (check call due / late) every minute.
  // Keep this the last effect: tests address earlier effects by position.
  useEffect(() => {
    if (view !== 'booked') return undefined;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 60 * 1000);
    return () => clearInterval(timer);
  }, [view]);

  const updateCustomerLoad = (customer, id, updatedLoad) => {
    setCustomerOrdersMap(prev => ({
      ...prev,
      [customer]: (prev[customer] || []).map(o => (String(o.id) === String(id) ? updatedLoad : o))
    }));
    setSelectedOrder(current => (current && customer === selectedBroker && String(current.id) === String(id) ? updatedLoad : current));
  };

  const openBookedLoad = (customer, id) => {
    const target = (customerOrdersMap[customer] || []).find(o => String(o.id) === String(id));
    if (!target) return;
    if (customer !== selectedBroker) handleSelectBroker(customer);
    setFilter('BOOKED');
    setSelectedOrder(target);
    setView('loads');
  };

  // Driver inquiries: checked when the app opens and every minute after.
  // Keep this the last effect: tests address earlier effects by position.
  useEffect(() => {
    if (!supabase) return undefined;
    let cancelled = false;
    const loadInquiries = async () => {
      const { data, error } = await supabase
        .from('load_inquiries')
        .select('id, customer, load_id, driver_name, driver_phone, mc_or_truck, message, notify_error, seen, created_at')
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) {
        // Table not created yet (run supabase/load-inquiries.sql) or signed out: stay quiet.
        if (!/does not exist|schema cache/i.test(error.message || '')) console.error('Could not load driver inquiries:', error);
        return;
      }
      // Unchanged list (the usual case): keep the old one so the TMS isn't redrawn every minute.
      if (!cancelled) setInquiries(current => (JSON.stringify(current) === JSON.stringify(data || []) ? current : data || []));
    };
    loadInquiries();
    const timer = setInterval(loadInquiries, 60 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  // Hands loads that dropped off a customer's list to the upload bot, which removes
  // their Landstar postings. Retries every 30 seconds while the bot is off.
  // Keep this the last effect: tests address earlier effects by position.
  // Also hands booked loads to the bot for Landstar Assign Capacity (every 5 seconds while
  // any are waiting) and writes the bot's results onto the loads.
  useEffect(() => {
    const timer = setInterval(() => { void sendUnpostQueueToBot(); }, 30 * 1000);
    const assignTimer = setInterval(() => { void sendAssignQueueToBot(); }, 5 * 1000);
    const onAssignResult = event => {
      const result = event.detail || {};
      // Not on Landstar at all: the TMS posts the load first and books it again (startPostFirst).
      // Nothing is written on the load for this answer; the outcome of the second try is.
      if (!result.ok && result.notPosted && bookingPostLatest.start && bookingPostLatest.start(result)) return;
      setCustomerOrdersMap(prev => {
        const loads = prev[result.customer];
        if (!Array.isArray(loads) || !loads.some(load => String(load.id) === String(result.loadId))) return prev;
        return { ...prev, [result.customer]: loads.map(load => (String(load.id) === String(result.loadId) ? applyAssignResult(load, result) : load)) };
      });
      setSelectedOrder(current => (current && String(current.id) === String(result.loadId)
        ? applyAssignResult(current, result) : current));
      const capacity = result.carrierMc ? `carrier MC ${result.carrierMc}` : `truck ${result.truck}`;
      // The truck is on another posting of this order already: the open copy goes to the removal bot (12/17, RXO 25021572).
      const duplicate = duplicatePostingOf(result);
      if (duplicate && result.posting) {
        addToUnpostQueue([{ customer: result.customer, loadId: String(result.loadId), posting: result.posting, landstarLoadId: duplicate.duplicate }]);
        void sendUnpostQueueToBot();
        return;
      }
      if (!result.ok && result.refused) {
        // The bot would not try an order a second time; nothing was clicked (the message says what to do).
        pushNotice(`Landstar Assign Capacity: load #${result.loadId} (${capacity}) was not assigned by the bot. ${result.message}`);
      } else if (!result.ok && result.unconfirmed) {
        pushNotice(`Landstar Assign Capacity: load #${result.loadId} (${capacity}) - Landstar did not confirm. ${result.message} It may already be assigned: check the load on Landstar before assigning it again.`);
      } else if (!result.ok) {
        pushNotice(`Landstar Assign Capacity: load #${result.loadId} (${capacity}) was NOT assigned. ${result.message} Assign it by hand on Landstar.`);
      }
      if (!result.ok) {
        alertDriverReply(`Capacity assignment needs attention - load #${result.loadId}`,
          `${result.carrierMc ? `Carrier MC ${result.carrierMc}` : `Truck ${result.truck}`}: ${result.message}. ${result.unconfirmed
            ? 'Check Landstar before retrying; the assignment may already exist.'
            : result.carrierMc ? 'Verify the MC number and finish the assignment on Landstar.' : 'Verify the tractor number and finish the assignment on Landstar.'}`,
          undefined, 'CAPACITY ASSIGNMENT FAILED');
      }
    };
    window.addEventListener('landstar-assign-result', onAssignResult);
    // The bot raised these postings on Landstar because another agency paid the same or more.
    const onRateRaises = event => {
      const all = Array.isArray(event.detail) ? event.detail : [];
      // Left out of the export: another agent is more than $1,500 over the load's rate (bot/rate-check.js, Daniel 2026-12-16).
      const money = value => `${Math.round(Number(value) || 0).toLocaleString('en-US')}`;
      // Daniel 2026-12-16: no warning per load; one list to approve or deny (src/app/raiseApprovals.js). Loads left out of an
      // export and posted loads bumped again by more than $1,500 (sweep) both go there.
      void money;
      const held = all.filter(raise => raise.held);
      if (held.length) {
        const findMatch = raise => {
          for (const [customer, loads] of Object.entries(paramountLatest.map || {})) {
            const load = (loads || []).find(item => loadMatchesRateRaise(item, raise));
            if (load) return { customer, load };
          }
          return null;
        };
        const items = held.map(raise => approvalFromReport(raise, findMatch(raise)));
        setRaiseApprovals(current => addApprovals(current, items, raiseDenied.current));
      }
      const raises = all.filter(raise => !raise.held);
      const found = [];
      setCustomerOrdersMap(prev => {
        let changed = false;
        const next = { ...prev };
        Object.entries(prev).forEach(([customer, loads]) => {
          if (!Array.isArray(loads)) return;
          let customerChanged = false;
          // AMERI: sheet rates only; the bots never raise them (Daniel 2026-12-04 / 12-09).
          if (isAmeriCustomer(customer)) return;
          const updated = loads.map(load => {
            const raise = raises.find(item => loadMatchesRateRaise(load, item));
            // 🔒 A locked load keeps its rate (Daniel 2026-12-09).
            if (!raise || load.rateLocked) return load;
            customerChanged = true;
            found.push({ customer, load, raise });
            return applyRateRaise(load, raise);
          });
          if (customerChanged) { next[customer] = updated; changed = true; }
        });
        return changed ? next : prev;
      });
      setSelectedOrder(current => {
        const raise = current && !current.rateLocked && raises.find(item => loadMatchesRateRaise(current, item));
        return raise ? applyRateRaise(current, raise) : current;
      });
      // No pop-up (Daniel, 2026-11-23): the ⬆ RAISED badge and the note by the rate box show it.
      // A comeback raise held at +$1,500 is the exception: he wants to know (2026-12-08).
      raises.filter(raise => raise.capped).forEach(raise => {
        const money = value => `$${Math.round(Number(value) || 0).toLocaleString('en-US')}`;
        pushNotice(`⚠ Bumped again after your first raise: ${raise.competitor || 'an agent'} is at ${money(raise.competitorRate)} on ${raise.lane || 'a load'}. The bot raised you only ${money(raise.from)} → ${money(raise.to)} (+$1,500 max) instead of ${money(raise.wanted)}. Decide the rate yourself.`, 'warn');
      });
    };
    window.addEventListener('landstar-rate-raises', onRateRaises);
    // Landstar's own miles (PCMiler, Daniel 2026-12-05): the bot put them into "Bill as Miles";
    // loads on those lanes take them, and the lane memory keeps them for the next imports.
    const onLandstarMiles = event => {
      const byLane = new Map();
      (Array.isArray(event.detail) ? event.detail : []).forEach(entry => {
        const key = getRoadMilesLaneKey(entry);
        if (key && Number(entry.miles) > 0) byLane.set(key, String(Math.round(Number(entry.miles))));
      });
      if (!byLane.size) return;
      byLane.forEach((miles, key) => saveRoadMiles(key, miles));
      // The bot reports the ZIPs the export posted (Colony, WY went out as Aladdin 82710), which the
      // load keeps in landstarPosting; the load's own lane key matches loads typed with ZIPs.
      const milesFor = load => {
        const posted = load?.landstarPosting;
        const postedKey = posted?.originZip && posted?.destZip
          ? getRoadMilesLaneKey({ origZip: posted.originZip, destZip: posted.destZip }) : '';
        return (postedKey && byLane.get(postedKey)) || byLane.get(getRoadMilesLaneKey(load));
      };
      const withLandstarMiles = load => {
        const miles = milesFor(load);
        if (!miles) return load;
        // Remember it under the load's own lane too (a load typed with no ZIP), for the next import.
        saveRoadMiles(getRoadMilesLaneKey(load), miles);
        if (String(load.miles) === miles) return load;
        const note = 'miles from Landstar (PCMiler)';
        const comment = String(load.planningComment || '').replace(/driving miles calculated by Google Routes/g, note);
        return { ...load, miles, planningComment: comment.includes(note) ? comment : (comment ? `${comment}; ${note}` : note) };
      };
      setCustomerOrdersMap(prev => {
        let changed = false;
        const next = { ...prev };
        Object.entries(prev).forEach(([customer, loads]) => {
          if (!Array.isArray(loads)) return;
          const updated = loads.map(withLandstarMiles);
          if (updated.some((load, index) => load !== loads[index])) { next[customer] = updated; changed = true; }
        });
        return changed ? next : prev;
      });
      setSelectedOrder(current => (current ? withLandstarMiles(current) : current));
    };
    window.addEventListener('landstar-miles', onLandstarMiles);
    // Landstar rejected these postings; the bot deleted the error drafts from Bulk Postings.
    const onErrorDrafts = event => {
      const drafts = Array.isArray(event.detail) ? event.detail : [];
      const found = [];
      setCustomerOrdersMap(prev => {
        let changed = false;
        const next = { ...prev };
        Object.entries(prev).forEach(([customer, loads]) => {
          if (!Array.isArray(loads)) return;
          let customerChanged = false;
          const updated = loads.map(load => {
            const draft = drafts.find(item => loadMatchesRateRaise(load, item));
            if (!draft) return load;
            customerChanged = true;
            found.push({ load, draft });
            return applyLandstarError(load, draft);
          });
          if (customerChanged) { next[customer] = updated; changed = true; }
        });
        return changed ? next : prev;
      });
      setSelectedOrder(current => {
        const draft = current && drafts.find(item => loadMatchesRateRaise(current, item));
        return draft ? applyLandstarError(current, draft) : current;
      });
      const lines = drafts.map(draft => {
        const match = found.find(item => item.draft === draft);
        return `${draft.hazmat ? '☢ ' : ''}${match ? `#${match.load.id}` : draft.customer} ${draft.lane} (pickup ${draft.pickup}): ${(draft.reasons || []).join('; ')}`;
      });
      pushNotice(`🗑 Landstar rejected ${drafts.length} posting${drafts.length === 1 ? '' : 's'}; the bot deleted ${drafts.length === 1 ? 'it' : 'them'} from Bulk Postings: `
        + `${lines.slice(0, 5).join(' · ')}${lines.length > 5 ? ` · …and ${lines.length - 5} more (look for ⚠ LANDSTAR ERROR on the loads)` : ''}`);
    };
    window.addEventListener('landstar-error-drafts', onErrorDrafts);
    const onRemovalResults = event => {
      const results = new Map((Array.isArray(event.detail) ? event.detail : []).map(result => [`${result.customer}|${result.loadId}`, result]));
      if (!results.size) return;
      setCustomerOrdersMap(prev => {
        let changed = false;
        const next = { ...prev };
        Object.entries(prev).forEach(([customer, loads]) => {
          if (!Array.isArray(loads) || !loads.some(load => results.has(`${customer}|${load.id}`))) return;
          next[customer] = loads.map(load => {
            const result = results.get(`${customer}|${load.id}`);
            return result ? applyRemovalResult(load, result) : load;
          });
          changed = true;
        });
        return changed ? next : prev;
      });
      setSelectedOrder(current => {
        const result = current && [...results.values()].find(item => String(item.loadId) === String(current.id));
        return result ? applyRemovalResult(current, result) : current;
      });
    };
    window.addEventListener('landstar-removal-results', onRemovalResults);
    return () => {
      window.removeEventListener('landstar-error-drafts', onErrorDrafts);
      window.removeEventListener('landstar-removal-results', onRemovalResults);
      clearInterval(timer);
      clearInterval(assignTimer);
      window.removeEventListener('landstar-assign-result', onAssignResult);
      window.removeEventListener('landstar-rate-raises', onRateRaises);
      window.removeEventListener('landstar-miles', onLandstarMiles);
    };
  }, []);

  // ---------- Paramount tracking emails ----------
  const [paramountDrafts, setParamountDrafts] = useState([]);
  const [carrierAnswers, setCarrierAnswers] = useState([]);
  // Toolbar "Carrier emails" button: how many wait, and a click that opens them (Daniel 2026-12-09).
  const [carrierOpenSignal, setCarrierOpenSignal] = useState(0);
  // AMERI carrier offers show in their own panel, not with the tracking emails on Booked Loads.
  const trackingDraftCount = paramountDrafts.filter(draft => draft.kind !== 'carrierOffer' && draft.kind !== 'ameriAvailability').length;
  const [ameriListContact, setAmeriListContactState] = useState(readAmeriListContact);
  const setAmeriListContact = value => {
    setAmeriListContactState(value);
    try { localStorage.setItem(ameriListContactKey, value); } catch { /* picked again next time */ }
  };
  const [paramountReplies, setParamountReplies] = useState([]);
  // The email worker reports its status several times a minute. It is kept outside the App's
  // state so those reports redraw only the small status chip, not the whole TMS.
  const [emailWorkerStatusStore] = useState(() => createStatusStore({ state: 'starting', message: 'Starting scheduled checks', issues: [] }));
  // Background warnings (bot results, fuel updates): banners instead of notify() pop-ups,
  // because an open alert freezes the whole tab and stops the email timers.
  const [notices, setNotices] = useState([]);
  // Info notices clear themselves after 45 seconds, Undo offers after 10 minutes; warnings stay
  // until closed (✕). action = { label, run } draws a button (↩ Undo).
  const pushNotice = (text, level = 'warn', action = null) => {
    // Plain news is not shown (Daniel 2026-11-27: no corner notices); problems and Undo are.
    // What the bots did by themselves ('auto') is not shown either (Daniel 2026-11-30: "Only show
    // me alerts if there's any issues").
    if (level === 'info' || level === 'auto') return;
    const id = `${Date.now()}-${Math.random()}`;
    // 'auto': what the bots did by themselves (chat list imported, auto-export), shown so you
    // can tell it happened (Daniel 2026-11-27: "I can't tell"); clears itself.
    setNotices(current => [
      ...current.filter(item => item.text !== text),
      { id, text, level, action, at: new Date().toISOString() }
    ].slice(-6));
    const clearAfter = level === 'info' || level === 'auto' ? NOTICE_INFO_MS : level === 'undo' ? UNDO_OFFER_MS : NOTICE_WARN_MS;
    if (clearAfter) setTimeout(() => setNotices(current => current.filter(item => item.id !== id)), clearAfter);
  };
  // Every message that used to be an notify() pop-up (Daniel 2026-11-27: "fewer pop-ups"): a
  // notice in the corner instead, so nothing waits for an OK click. "Are you sure?" questions
  // (confirm) stay pop-ups: those are decisions. Tests read the messages through
  // __tmsNoticeHook (the TMS itself never sets it).
  function notify(message, level = noticeLevel(message)) {
    const text = String(message ?? '');
    if (typeof __tmsNoticeHook === 'function') __tmsNoticeHook(text);
    pushNotice(text, level);
  }

  // ↩ Undo (src/lib/undo.js): every change to the load lists is compared with the one before;
  // an account that lost 3+ loads, gained 5+ or was deleted gets a notice with Undo, which puts
  // that account back exactly as it was. Undo itself is not offered again.
  const previousOrdersRef = useRef(null);
  const skipUndoRef = useRef(false);
  useEffect(() => {
    const previous = previousOrdersRef.current;
    previousOrdersRef.current = customerOrdersMap;
    if (!previous || skipUndoRef.current) {
      skipUndoRef.current = false;
      return;
    }
    for (const change of findBigListChanges(previous, customerOrdersMap)) {
      // Lists the chat bot replaces (RXO accounts, Ivan's SNB): a big change there is the normal new
      // list, not a mistake to undo, so no notice (Daniel 2026-11-30: only alerts for issues).
      if (isDanielsChatAccount(change.customer) || accountKey(change.customer) === SNB_ACCOUNT_KEY) continue;
      if (isDatOnlyChange(change, customerOrdersMap[change.customer])) continue;
      pushNotice(`↩ ${describeListChange(change)}`, 'undo', { label: 'Undo', run: () => undoListChange(change) });
    }
  }, [customerOrdersMap]);
  const undoListChange = change => {
    const current = customerOrdersMap[change.customer] || [];
    const reposted = restoredPostedLoads(change, current);
    // Removals this change queued for the Landstar removal bot and not yet sent: drop them.
    const restoredIds = new Set((change.before || []).map(load => String(load.id)));
    writeUnpostQueue(readUnpostQueue().filter(item => !(item.customer === change.customer && restoredIds.has(String(item.loadId)))));
    skipUndoRef.current = true;
    setCustomerOrdersMap(prev => {
      const next = { ...prev };
      if (change.created) delete next[change.customer];
      else next[change.customer] = change.before;
      return next;
    });
    if (change.deleted) setBrokers(prev => (prev.includes(change.customer) ? prev : [...prev, change.customer]));
    if (change.customer === selectedBroker) setSelectedOrder((change.created ? [] : change.before)[0] || null);
    notify(`↩ Undone: ${change.customer} is back as it was (${(change.before || []).length} loads).`
      + (reposted.length ? ` ${reposted.length} of them had Landstar postings that this change may have sent for removal: check the board and re-export any that are gone.` : ''),
      reposted.length ? 'warn' : 'info');
  };
  // New emails from VIP customers (Heather), shown until dismissed.
  const [vipMessages, setVipMessages] = useState([]);
  const [pastedImage, setPastedImage] = useState(null);
  paramountLatest.profile = profile;
  // Applies the weekly fuel email's rates to My Settings (once per email).
  const applyFuelSurchargeEmail = found => {
    const parsed = parseFuelSurchargeEmail(found?.subject) || parseFuelSurchargeEmail(found?.text);
    if (!parsed || !found.messageId) return;
    // The same week's fuel goes to every teammate's TMS (Daniel 2026-12-09), once per fuel email;
    // a failure is tried again at the next hourly fuel check.
    if (canStartBotHere()) void pushFuelToTeam(found.messageId, normalizeFuelSurchargeRates(parsed.rates), parsed.date);
    let seen = '';
    try { seen = localStorage.getItem(fuelEmailSeenKey) || ''; } catch { /* first time */ }
    if (seen === found.messageId) return;
    const current = paramountLatest.profile || getUserProfile();
    const nextRates = normalizeFuelSurchargeRates(parsed.rates);
    const changed = JSON.stringify(normalizeFuelSurchargeRates(current.fuelSurcharge)) !== JSON.stringify(nextRates);
    try { localStorage.setItem(fuelEmailSeenKey, found.messageId); } catch { /* applied again next time */ }
    if (!changed) return;
    const nextProfile = { ...current, fuelSurcharge: nextRates };
    try {
      writeSyncedKey('landstar_profile', JSON.stringify(nextProfile));
    } catch (error) {
      console.error('Could not save the new fuel surcharge:', error);
      return;
    }
    setProfile(nextProfile);
    pushNotice(`⛽ Fuel surcharge updated from the ${parsed.date || 'latest'} fuel email: East ${nextRates.east} · Midwest ${nextRates.midwest} · West ${nextRates.west} · New England ${nextRates.newEngland}`, 'info');
  };
  // The Google Chat item on screen (a picture shown in the paste window, or a spreadsheet
  // waiting for its account), and a spreadsheet to import once its account is selected.
  const [chatItem, setChatItem] = useState(null);
  const [chatSheet, setChatSheet] = useState(null);
  const [pendingChatSheet, setPendingChatSheet] = useState(null);
  // The second half of a mixed chat list (src/lib/mixedLists.js: "reefr/fb"), imported right after the first.
  const splitChatQueue = useRef([]);
  // Where the chat inbox is: the local TMS server for Daniel's TMS on this computer; a teammate's
  // own bot (bot/team-chat.js) for a teammate on the website. Daniel's TMS on the website reads
  // none, so his lists are never imported twice (his local TMS takes them).
  const chatInboxBase = typeof window !== 'undefined' && /^(127\.0\.0\.1|localhost)$/.test(window.location?.hostname || '')
    ? '/api/chat-inbox'
    : userId && !isTmsOwner(userId) ? 'http://127.0.0.1:47615/chat-inbox' : '';
  // A teammate's TMS keeps their bot's update key in place (src/lib/teamBotKey.js): now and every
  // 30 minutes, the same rhythm as the bot's own update check.
  useEffect(() => {
    if (!userId || isTmsOwner(userId)) return undefined;
    const getToken = async () => (await supabase.auth.getSession())?.data?.session?.access_token || '';
    const run = () => { ensureTeamBotKey({ getToken }).catch(() => {}); };
    run();
    const timer = setInterval(run, 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, [userId]);
  const finishChatItem = name => {
    if (!name || !chatInboxBase) return;
    fetch(`${chatInboxBase}/done`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
      .catch(error => console.error('Could not clear the chat inbox item:', error));
  };
  const importPastedImage = (customer) => {
    const image = pastedImage;
    setPastedImage(null);
    if (chatItem) {
      finishChatItem(chatItem.name);
      setChatItem(null);
    }
    if (!image) return;
    if (!customer) {
      void importScreenshotFile(image, 'ntg');
      return;
    }
    if (customer !== selectedBroker) handleSelectBroker(customer);
    void importScreenshotFile(image, 'ai', customer);
  };
  const cancelPastedImage = () => {
    setPastedImage(null);
    if (chatItem) {
      finishChatItem(chatItem.name);
      setChatItem(null);
    }
  };
  // Imports a chat spreadsheet into an account (switches to it first: the Excel import
  // reads the selected account). remember = save "this file name goes to this account".
  const importChatSheet = (customer, { remember = false } = {}) => {
    const sheet = chatSheet;
    setChatSheet(null);
    if (!sheet) return;
    finishChatItem(sheet.item.name);
    if (!customer) return;
    if (remember) {
      const nextProfile = { ...profile, chatSheetAccounts: rememberChatSheetAccount(profile.chatSheetAccounts, sheet.item.label, customer) };
      try {
        if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
      } catch (error) {
        console.error('Could not save the spreadsheet account:', error);
      }
    }
    if (customer !== selectedBroker) handleSelectBroker(customer);
    setPendingChatSheet({ file: sheet.file, customer, snbList: snbListOf(sheet.item.label), panelList: panelListOf(sheet.item.label), label: sheet.item.label || '' });
  };
  // 🚨 / 📅 What the bots did today and what needs Daniel (GET /api/today, bot/today.js),
  // checked every 30 seconds on the bot PC only (the website has no bots to ask).
  const [today, setToday] = useState(null);
  useEffect(() => {
    if (!canStartBotHere()) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch('/api/today');
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled) setToday(data);
      } catch { /* try again next time */ }
    };
    void load();
    const timer = setInterval(load, 30 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  // After a chat list for an auto-export account is imported (and its loads selected), the
  // next render exports them; set to the account name until then. Several lists in a row wait
  // in line (autoExportQueue): 2026-11-28 8:16 AM seven lists came within two minutes and each
  // import replaced the one waiting before it, so Flat and Haz were never exported.
  const [autoExportFor, setAutoExportFor] = useState('');
  const [autoExportNudge, setAutoExportNudge] = useState(0);
  // RXO posting on/off, saved in My Settings (Mass unpost RXO turns it off, Resume RXO on;
  // src/lib/rxoPosting.js). Until it is saved once, the code default applies.
  const rxoPostingStopped = isRxoPausedNow() || (profile.rxoPostingStopped ?? RXO_AUTO_EXPORT_STOPPED);
  rxoPostingLatest.stopped = rxoPostingStopped;
  const pausedPostingAccounts = profile.pausedPostingAccounts || [];
  rxoPostingLatest.paused = pausedPostingAccounts;
  const savePausedPostingAccounts = list => {
    const nextProfile = { ...profile, pausedPostingAccounts: [...new Set(list)] };
    try {
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
    } catch (error) {
      console.error('Could not save paused posting:', error);
    }
  };
  // ▶ Resume (Daniel 2026-11-30: mass unpost and resume are for RXO VAN only): the account posts
  // again; its open loads export now if he says so (otherwise he exports them himself).
  const resumePostingAccount = account => {
    const open = (customerOrdersMap[account] || []).filter(load => String(load?.status || '').toUpperCase() === 'OPEN').length;
    savePausedPostingAccounts(pausedPostingAccounts.filter(name => name !== account));
    if (open && window.confirm(`${account} can post again.\n\nExport its ${open} open load(s) to Landstar now?\n(Cancel: nothing exports now; export them yourself later.)`)) {
      setCustomerOrdersMap(prev => clearPostedMarks(prev, name => name === account).orders);
      setFilter('OPEN');
      queueAutoExport(account, { force: true });
    }
  };
  const saveRxoPostingStopped = stopped => {
    const nextProfile = { ...profile, rxoPostingStopped: stopped };
    try {
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
    } catch (error) {
      console.error('Could not save RXO posting on/off:', error);
    }
  };
  // ⏰ RXO posting back on at RXO_RESUME_AT (src/app/chatAccounts.js), checked every minute on the bot computer.
  useEffect(() => {
    if (!canStartBotHere() || !isTmsOwner(userId)) return undefined;
    const check = () => {
      if (!isRxoResumeDue(profile, rxoPostingStopped)) return;
      const nextProfile = { ...profile, rxoPostingStopped: false, rxoResumeDone: new Date(RXO_RESUME_AT).toISOString() };
      try {
        if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
        pushNotice('⏰ RXO posting is back on (6:00 AM, as you asked): new RXO lists from Google Chat post by themselves again. Loads already in the TMS were not re-exported.', 'auto');
      } catch (error) {
        console.error('Could not turn RXO posting back on:', error);
      }
    };
    check();
    const timer = setInterval(check, 60 * 1000);
    return () => clearInterval(timer);
  }, [profile, rxoPostingStopped, userId]);
  const queueAutoExport = (account, { force = false, ids = null } = {}) => {
    if (!account) return;
    if (ids?.length) autoExportIds.set(account, [...new Set([...(autoExportIds.get(account) || []), ...ids.map(String)])]);
    // RXO posting stopped by Daniel: lists import, nothing exports (force: Resume RXO).
    if (!force && rxoPostingStopped && isDanielsChatAccount(account)) return;
    // Posting paused for this account: nothing exports by itself (reposts included).
    if (!force && pausedPostingAccounts.includes(account)) return;
    // UPS never exports by itself (Daniel 2026-12-02: "do not auto export the UPS list anymore").
    if (!force && isUpsAccount(normalizeCustomerName(account))) return;
    if (!autoExportQueue.includes(account)) autoExportQueue.push(account);
    setAutoExportFor(current => current || autoExportQueue[0]);
  };
  // A single load Tyler posted as a message in LANDJA18 (src/lib/chatLoads.js): into the RXO
  // account for its equipment, at the higher of his price and the DAT rate, then exported to
  // Landstar by itself. A load already in that account is left as it is (one copy).
  const addChatSingleLoad = async (text, item) => {
    const load = parseChatLoadMessage(text);
    if (!load) {
      pushNotice(`💬 A load message from Google Chat${item.chat ? ` (${item.chat})` : ''} could not be read; add it by hand.`, 'info');
      return;
    }
    const account = findListedAccount(chatLoadAccount(load), brokers);
    if (!account) {
      pushNotice(`💬 Load ${load.loadNumber} from Google Chat goes to ${chatLoadAccount(load)}, which is not in your customer list. Add that customer, then add the load by hand.`, 'info');
      return;
    }
    const existing = (customerOrdersMap[account] || []).find(order => normalizeLoadId(order.id) === normalizeLoadId(load.loadNumber));
    if (existing) {
      pushNotice(`💬 Load ${load.loadNumber} from Google Chat is already in ${account}; left as it is.`, 'info');
      return;
    }
    let datRate = 0;
    try {
      const response = await fetch('/api/dat-rate', {
        method: 'POST',
        headers: await signedInJsonHeaders(),
        body: JSON.stringify({
          origin: { city: load.origin.city, state: load.origin.state, zip: load.origin.zip },
          destination: { city: load.destination.city, state: load.destination.state, zip: load.destination.zip },
          equipment: load.equipmentCode
        })
      });
      datRate = Number((await response.json().catch(() => ({})))?.rate) || 0;
    } catch { /* his price alone */ }
    const order = createManualLoad(load.loadNumber, chatLoadToTmsLoad(load, datRate));
    setCustomerOrdersMap(prev => ({ ...prev, [account]: [order, ...(prev[account] || [])] }));
    autoSwitchBroker(account);
    setSelectedOrder(order);
    pushNotice(`💬 Load ${load.loadNumber} (${load.origin.city}, ${load.origin.state} → ${load.destination.city}, ${load.destination.state}) from Google Chat added to ${account} at $${order.rateInput || '?'} (RXO $${load.price || 'n/a'}, DAT $${Math.round(datRate) || 'n/a'}).`, 'info');
    if (!(Number(order.rateInput) > 0)) return;
    // RXO VAN waits for Daniel to export it (2026-11-27).
    if (!isChatAutoExportAccount(account)) return;
    setSelectedIds([selectionKey(account, order.id)]);
    queueAutoExport(account);
  };
  useEffect(() => {
    if (!pendingChatSheet || pendingChatSheet.customer !== selectedBroker) return;
    const { file, customer, snbList, panelList, label = '' } = pendingChatSheet;
    const autoExport = isChatAutoExportAccount(customer);
    setPendingChatSheet(null);
    chatImportGuard.running = true;
    Promise.resolve(handleExcelImport({ target: { files: [file], value: '' } }, { quiet: autoExport || isDanielsChatAccount(customer), snbList, panelList, fromChat: true, label }))
      .then(imported => { if (autoExport && imported) queueAutoExport(customer); })
      .catch(error => console.error('Chat list import failed:', error))
      .finally(() => { chatImportGuard.running = false; });
  }, [pendingChatSheet, selectedBroker]);
  // Starts once the imported list is on screen (Daniel 2026-11-27: it waited for checked loads,
  // but a list import checks none, so RXO lists never exported by themselves). With nothing
  // checked it exports the open list, like the Export button; a single chat load is checked.
  // The next account in line waits while another list is importing or an export runs; then the
  // TMS opens that account and exports it, and moves on to the next one.
  useEffect(() => {
    if (!autoExportFor) return;
    if (exportGuard.running || pendingChatSheet) return;
    const account = autoExportFor;
    const nextInLine = () => {
      const index = autoExportQueue.indexOf(account);
      if (index >= 0) autoExportQueue.splice(index, 1);
      setAutoExportFor(autoExportQueue[0] || '');
    };
    if (!brokers.includes(account)) { nextInLine(); return; }
    // Daniel is working: the export waits until he has been still for a moment (it needs the account on screen).
    if (account !== selectedBroker && userIsBusy()) { const wait = setTimeout(() => setAutoExportNudge(n => n + 1), 5000); return () => clearTimeout(wait); }
    if (account !== selectedBroker) { autoSwitchBroker(account); return; }
    // Only some loads of this account (reposts of dropped loads): check exactly those first.
    const onlyIds = autoExportIds.get(account);
    if (onlyIds?.length) {
      const wanted = onlyIds.map(id => selectionKey(account, id));
      if (wanted.length !== selectedIds.length || wanted.some(key => !selectedIds.includes(key))) { setSelectedIds(wanted); return; }
      autoExportIds.delete(account);
    }
    pushNotice(`🚀 Exporting the new ${account} list to Landstar automatically${selectedIds.length ? ` (${selectedIds.length} load${selectedIds.length === 1 ? '' : 's'})` : ''}...`, 'auto');
    Promise.resolve(handleAutoExport()).catch(error => console.error('Auto-export failed:', error)).finally(nextInLine);
  }, [autoExportFor, selectedBroker, selectedIds, customerOrdersMap, pendingChatSheet, autoExportNudge]);
  // The automatic work is done (no export waiting or running, no list importing): back to the account, load and screen Daniel
  // was on (12/17).
  useEffect(() => {
    const back = autoReturnRef.current;
    if (!back || autoExportFor || pendingChatSheet || splitChatQueue.current.length) return undefined;
    const timer = setTimeout(() => {
      if (exportGuard.running || chatImportGuard.running || autoExportQueue.length || autoReturnRef.current !== back) return;
      autoReturnRef.current = null;
      if (!brokers.includes(back.broker)) return;
      if (back.broker !== selectedBroker) handleSelectBroker(back.broker);
      if (back.filter) setFilter(back.filter);
      const load = ((paramountLatest.map || customerOrdersMap)[back.broker] || []).find(item => String(item.id) === back.orderId);
      if (load) setSelectedOrder(load);
      if (back.view) setView(back.view);
    }, 1500);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoExportFor, pendingChatSheet, selectedBroker]);
  const bigListBackupRunning = useRef(false);
  // Checks the Google Chat inbox every 30 seconds. A file that needs you (a picture, a list with
  // a new name) opens a question; while one is open, files that run by themselves keep going
  // (single loads, lists with a known name, other agents' booking exports) and the others wait
  // (Daniel 2026-11-27: "known lists keep importing" while he is away).
  useEffect(() => {
    if (pendingChatSheet || isImportingScreenshot) return undefined;
    const asking = Boolean(pastedImage || chatItem || chatSheet);
    let cancelled = false;
    const knownAccount = item => {
      const account = findListedAccount(getChatSheetAccount(paramountLatest.profile?.chatSheetAccounts, item.label), brokers);
      return account && brokers.includes(account) ? account : '';
    };
    const openName = chatItem?.name || chatSheet?.item?.name || '';
    const check = async () => {
      try {
        if (!chatInboxBase) return;
        // One list at a time: the next one is taken after this one is saved AND exported
        // (Daniel 2026-12-04: "do not let new list come in unless you finish the old import").
        if (chatImportGuard.running || pendingChatSheet || autoExportQueue.length || exportGuard.running) return;
        // Daniel is working: the next list waits for the next check (every 30 seconds).
        if (userIsBusy()) return;
        if (splitChatQueue.current.length) {
          const next = splitChatQueue.current.shift();
          if (next.customer !== selectedBroker) autoSwitchBroker(next.customer);
          setPendingChatSheet(next);
          return;
        }
        const response = await fetch(chatInboxBase);
        if (!response.ok) return;
        const { items = [] } = await response.json();
        if (cancelled) return;
        // Files that need an answer from you, besides the one on screen.
        const backupHandles = item => isTeammate && item.type === 'spreadsheet' && paramountLatest.map?.[BIG_LIST_SNB]
          && (isBigListLabel(item.label) || isOtherAgentsRxoList(item.label, brokers));
        setChatWaitingCount(items.filter(item => item.name !== openName && !getParaChatAccount(item, brokers) && !backupHandles(item)
          && (item.type === 'picture' || item.type === 'image' || (item.type === 'spreadsheet' && !knownAccount(item)))
          && item.type !== 'load').length);
        for (const item of items) {
          if (cancelled || item.name === openName) continue;
          // 🛟 Big list backup (Daniel 2026-12-09): a teammate with SNB (Ivan) whose bot watches the RXO
          // chat splits the big list himself when Daniel's computer has not done it within 10 minutes
          // (src/lib/bigListBackup.js). Daniel's other RXO lists are skipped quietly.
          if (isTeammate && item.type === 'spreadsheet' && paramountLatest.map?.[BIG_LIST_SNB]) {
            if (isBigListLabel(item.label)) {
              if (bigListBackupRunning.current) continue;
              const due = backupDueAt(item) || Date.now();
              if (Date.now() < due) continue;
              const since = new Date(due - BACKUP_WAIT_MS).toISOString();
              const { count: danielSplit } = await supabase.from('shared_loads').select('load_id', { count: 'exact', head: true })
                .eq('customer_name', BIG_LIST_SNB).eq('updated_by', TMS_OWNER_ID).gte('updated_at', since);
              if (cancelled) return;
              if (danielSplit > 0) {
                finishChatItem(item.name);
                continue;
              }
              bigListBackupRunning.current = true;
              try {
                const fileResponse = await fetch(`${chatInboxBase}/file?name=${encodeURIComponent(item.name)}`);
                if (!fileResponse.ok) return;
                await loadXlsx();
                const result = await presplitBigList({
                  buffer: new Uint8Array(await fileResponse.arrayBuffer()), XLSX,
                  profile: paramountLatest.profile || {}, laneRates,
                  getMiles: load => getGoogleRoadMiles(load),
                  getDatRate: async load => (await fetch('/api/dat-rate', {
                    method: 'POST', headers: await signedInJsonHeaders(),
                    body: JSON.stringify({ origin: { city: load.origCity, state: load.origSt, zip: load.origZip }, destination: { city: load.destCity, state: load.destSt, zip: load.destZip }, equipment: load.eCode })
                  })).json(),
                  readSnb: async () => paramountLatest.map?.[BIG_LIST_SNB] || [],
                  writeSnb: async next => { setCustomerOrdersMap(prev => ({ ...prev, [BIG_LIST_SNB]: next })); }
                });
                finishChatItem(item.name);
                pushNotice(`🛟 Big list backup: Daniel's computer did not split it, so this TMS did. ${result.snb} load(s) for ${BIG_LIST_SNB}, ${result.added} new.`, 'auto');
              } catch (error) {
                console.error('Big list backup failed:', error);
                pushNotice(`🛟 Big list backup failed: ${error.message}. It tries again in a minute.`, 'warn');
              } finally {
                bigListBackupRunning.current = false;
              }
              return;
            }
            if (isOtherAgentsRxoList(item.label, brokers)) {
              finishChatItem(item.name);
              continue;
            }
          }
          const paraAccount = getParaChatAccount(item, brokers);
          const needsYou = item.type !== 'load' && item.type !== 'spreadsheet' && !paraAccount;
          if (asking && needsYou) continue;
          const known = item.type === 'spreadsheet' ? knownAccount(item) : '';
          const fileResponse = await fetch(`${chatInboxBase}/file?name=${encodeURIComponent(item.name)}`);
          if (!fileResponse.ok || cancelled) return;
          const blob = await fileResponse.blob();
          const file = new File([blob], item.fileName || item.name, { type: blob.type });
          const from = [item.chat, item.sender].filter(Boolean).join(' · ');
          if (item.type === 'load') {
            finishChatItem(item.name);
            await addChatSingleLoad(await blob.text(), item);
            return;
          }
          if (paraAccount) {
            // Para chat list: straight into Para HAZ, no question (Daniel 2026-12-02).
            finishChatItem(item.name);
            pushNotice(`💬 Para list from Google Chat${item.sender ? ` (${item.sender})` : ''} imported into ${paraAccount}.`, 'auto');
            if (paraAccount !== selectedBroker) autoSwitchBroker(paraAccount);
            if (item.type === 'spreadsheet') setPendingChatSheet({ file, customer: paraAccount, snbList: snbListOf(''), panelList: panelListOf(''), label: item.label || item.sender || 'Para chat' });
            // Only the chat's small preview: it adds loads but removes none (rows may be unread).
            else await importScreenshotFile(file, 'ai', paraAccount, { addOnly: Boolean(item.preview) });
            return;
          }
          if (item.type === 'spreadsheet' && !known && await readOrderExportRows(file).catch(() => null)) {
            // Other agents' bookings (an order export): hot lanes, never loads, no account to pick.
            finishChatItem(item.name);
            importHotLanes(await readOrderExportRows(file), file);
            return;
          }
          // One RXO file with two lists in it ("reefr/fb", Daniel 2026-12-14: "Yes, split it"): reefers into the
          // Reefer list, the rest into Flat, each as that list's new full list, one after the other.
          const mixed = item.type === 'spreadsheet' && item.kind === 'rxo' ? mixedListKinds(item.label) : null;
          const reeferAccount = mixed ? findListedAccount(mixed.reefer, brokers) : '';
          const flatAccount = mixed ? findListedAccount(mixed.flat, brokers) : '';
          if (mixed && brokers.includes(reeferAccount) && brokers.includes(flatAccount)) {
            await loadXlsx();
            const parts = splitSheetFile(XLSX, new Uint8Array(await blob.arrayBuffer()), item.fileName || item.name);
            if (parts && (parts.reefer || parts.flat)) {
              finishChatItem(item.name);
              const jobs = [[reeferAccount, parts.reefer], [flatAccount, parts.flat]].filter(([, part]) => part)
                .map(([customer, part]) => ({ file: part, customer, snbList: snbListOf(''), panelList: panelListOf(''), label: item.label || '' }));
              pushNotice(`💬 "${item.label}" from Google Chat has two lists in one file: ${parts.reeferCount} reefer load(s) into ${reeferAccount}, ${parts.flatCount} other(s) into ${flatAccount}.`, 'auto');
              splitChatQueue.current.push(...jobs.slice(1));
              if (jobs[0].customer !== selectedBroker) autoSwitchBroker(jobs[0].customer);
              setPendingChatSheet(jobs[0]);
              return;
            }
          }
          if (item.type === 'spreadsheet' && known) {
            finishChatItem(item.name);
            pushNotice(`💬 "${item.label}" list from Google Chat${item.chat ? ` (${item.chat})` : ''} imported into ${known}.`, 'auto');
            if (known !== selectedBroker) autoSwitchBroker(known);
            setPendingChatSheet({ file, customer: known, snbList: snbListOf(item.label), panelList: panelListOf(item.label), label: item.label || '' });
            return;
          }
          // Needs you: ask, unless a question is already open (then it waits its turn).
          if (asking) continue;
          if (item.type === 'spreadsheet') setChatSheet({ item: { ...item, from }, file });
          else {
            setChatItem({ ...item, from });
            setPastedImage(file);
          }
          return;
        }
      } catch {
        // The TMS server has no chat inbox (or it is not reachable): try again later.
      }
    };
    void check();
    const timer = setInterval(check, chatInboxPollMs);
    return () => { cancelled = true; clearInterval(timer); };
  }, [pastedImage, chatItem, chatSheet, pendingChatSheet, isImportingScreenshot, brokers, selectedBroker]);
  paramountLatest.map = customerOrdersMap;
  paramountLatest.sharedCustomers = sharedCustomers;
  paramountLatest.brokers = brokers;
  paramountLatest.phone = profile.phone;
  paramountLatest.postingCode = profile.postingCode;
  paramountLatest.drafts = paramountDrafts;
  paramountLatest.selectedBroker = selectedBroker;

  const patchParamountLoad = (customer, id, change) => {
    setCustomerOrdersMap(prev => {
      const loads = prev[customer];
      if (!Array.isArray(loads) || !loads.some(load => String(load.id) === String(id))) return prev;
      return { ...prev, [customer]: loads.map(load => (String(load.id) === String(id) ? change(load) : load)) };
    });
    setSelectedOrder(current => (current && paramountLatest.selectedBroker === customer && String(current.id) === String(id)
      ? change(current) : current));
  };

  // 💬 Driver offer (src/app/OfferBox.jsx): saved on the load (status OFFER) and, for RXO and Para,
  // handed to the chat bot, which posts it in the customer's Google Chat (bot/chat-outbox.js).
  const sendDriverOffer = async (customer, load, offer) => {
    const at = Date.now();
    const key = `offer|${customer}|${load.id}|${at}`;
    const local = canStartBotHere();
    // From the phone (TMS website, Daniel): the message waits in team_data 'chatOutbox' and his
    // computer hands it to the chat bot within 30 seconds (bot/phone-control.js).
    const viaPhone = !local && Boolean(supabase) && isTmsOwner(userId);
    // A teammate (Ivan, SNB; Daniel 2026-11-30: "when he sends an offer it is not sending to the
    // chat"): the chat bot runs on Daniel's computer, so the offer waits on the shared load as
    // 'relay' and Daniel's TMS hands it to his chat bot (relayOffers below).
    const teammate = Boolean(userId) && !isTmsOwner(userId);
    // 📧 A customer that takes offers by email (Coolmore -> Kevin, src/lib/offers.js), sent from Daniel's
    // Gmail on his own TMS computer. A teammate's offer on it is only saved (it would go out under Daniel's name).
    const emailTarget = !offer.kind && !teammate && local ? offerEmailTarget(customer) : null;
    // A teammate with their own chat bot (AHP, ANP, SNB, ATK; Daniel 2026-12-16): their RXO offer goes out from THEIR Google
    // account through their own bot (bot/chat-inbox.js teamOfferChat), with no "SNB (Ivan Lopez):" in front. Tried first; when
    // their chat bot is not running, it goes through Daniel's chat bot as before.
    let ownChat = false;
    if (teammate && offer.kind === 'rxo') {
      try {
        const reply = await fetch('http://127.0.0.1:47615/chat-outbox', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: offer.kind, text: offer.text, key, loadId: String(load.id) }), signal: AbortSignal.timeout(8000)
        });
        ownChat = reply.ok;
      } catch { ownChat = false; }
    }
    const sendState = emailTarget ? 'queued' : !offer.kind ? 'saved' : ownChat ? 'queued' : teammate ? 'relay' : (local || viaPhone) ? 'queued' : 'saved';
    // A teammate's offer goes out from Daniel's chat account, so it says who sent it (Daniel
    // 2026-11-30: "it is sent to the chat like it was me, not him"): "SNB (Ivan Lopez): Offer on ...".
    let teammateText = offer.text;
    // Who sent the offer, so RXO's counter email finds its way back to them (Daniel 2026-12-04,
    // src/lib/rxoCounters.js).
    let senderEmail = '';
    try { senderEmail = (await supabase?.auth?.getSession?.())?.data?.session?.user?.email || ''; } catch { /* unknown */ }
    const person = senderEmail.split('@')[0].split(/[._-]+/).filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join(' ');
    const by = userId ? { userId, email: senderEmail, name: person } : null;
    if (teammate && offer.kind && !ownChat) {
      const code = String(profile.postingCode || '').trim().toUpperCase();
      const label = [code, person && (code ? `(${person})` : person)].filter(Boolean).join(' ');
      if (label) teammateText = `${label}: ${offer.text}`;
    }
    patchParamountLoad(customer, load.id, current => ({
      ...current, status: 'OFFER', tag: 'OFFER',
      offer: { driverRate: offer.driverRate, margin: offer.margin, rate: offer.rate, eta: offer.eta, notes: offer.notes, at, key, sendState, ...(by ? { by } : {}), ...(teammate ? { kind: offer.kind, text: teammateText } : {}) }
    }));
    if (emailTarget) {
      const email = buildOfferEmail(load, { rate: offer.rate, eta: offer.eta, empty: offerDetails(load).empty, name: emailTarget.name, signature: CARRIER_OFFER_SIGNATURE });
      try {
        await callParamountEmail({ action: 'offerEmailSend', to: emailTarget.to, subject: email.subject, text: email.text });
        patchParamountLoad(customer, load.id, current => (current.offer?.key === key ? { ...current, offer: { ...current.offer, sendState: 'sent', emailedTo: emailTarget.to } } : current));
        pushNotice(`📧 Offer on load ${load.id} ($${offer.rate}) emailed to ${emailTarget.name} (${emailTarget.to}).`, 'auto');
      } catch (error) {
        patchParamountLoad(customer, load.id, current => (current.offer?.key === key ? { ...current, offer: { ...current.offer, sendState: 'failed' } } : current));
        pushNotice(`📧 Offer on load ${load.id} was saved but the email to ${emailTarget.name} was not sent: ${error.message}`, 'warn');
      }
      return;
    }
    if (!offer.kind) { pushNotice(`💬 Offer saved on load ${load.id} ($${offer.rate}); ${customer} has no watched chat.`, 'info'); return; }
    if (ownChat) { pushNotice(`💬 Offer on load ${load.id} ($${offer.rate}) goes to the chat from your own Google account within a few seconds.`, 'auto'); return; }
    if (teammate) {
      // A load Daniel's TMS cannot see (the teammate's own account, not shared with them by Daniel):
      // the website's server puts the offer in his chat queue (Daniel 2026-12-07: Olga's ANP offers
      // never reached the chat; the 'relay' state only works on loads Daniel shares).
      const shareInfo = sharedCustomers?.[customer];
      const sharedByDaniel = Boolean(shareInfo) && !shareInfo.isOwner && shareInfo.ownerId === TMS_OWNER_ID;
      if (!sharedByDaniel) {
        try {
          const response = await fetch('/api/team-key', {
            method: 'POST', headers: await signedInJsonHeaders(),
            body: JSON.stringify({ action: 'offer', kind: offer.kind, text: teammateText, key }), signal: AbortSignal.timeout(15000)
          });
          const reply = await response.json().catch(() => ({}));
          if (!response.ok || !reply.ok) throw new Error(reply.error || `HTTP ${response.status}`);
          patchParamountLoad(customer, load.id, current => (current.offer?.key === key ? { ...current, offer: { ...current.offer, sendState: 'queued' } } : current));
        } catch (error) {
          patchParamountLoad(customer, load.id, current => (current.offer?.key === key ? { ...current, offer: { ...current.offer, sendState: 'failed' } } : current));
          pushNotice(`💬 Offer on load ${load.id} was saved but not sent to the chat: ${error.message}`, 'warn');
          return;
        }
      }
      pushNotice(`💬 Offer on load ${load.id} ($${offer.rate}) saved; Daniel's computer posts it in the chat within a minute.`, 'auto');
      return;
    }
    if (viaPhone) {
      try {
        const { data } = await supabase.from('team_data').select('value').eq('key', 'chatOutbox').maybeSingle();
        let list = [];
        try { list = JSON.parse(data?.value || '[]'); } catch { list = []; }
        const next = [...(Array.isArray(list) ? list : []), { kind: offer.kind, text: offer.text, key, at, by: userId }].slice(-30);
        const { error } = await supabase.from('team_data').upsert({ key: 'chatOutbox', value: JSON.stringify(next), updated_at: new Date().toISOString() }, { onConflict: 'key' });
        if (error) throw error;
        pushNotice(`💬 Offer on load ${load.id} ($${offer.rate}) sent to your computer; the chat bot posts it within a minute.`, 'auto');
      } catch (error) {
        patchParamountLoad(customer, load.id, current => ({ ...current, offer: { ...current.offer, sendState: 'failed' } }));
        pushNotice(`💬 Offer on load ${load.id} was saved but not sent: ${error.message}`, 'warn');
      }
      return;
    }
    if (!local) { pushNotice(`💬 Offer saved on load ${load.id}. Messages go out from Daniel's computer.`, 'warn'); return; }
    try {
      const response = await fetch('/api/chat-outbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: offer.kind, text: offer.text, key, by: userId }) });
      const reply = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(reply.error || `HTTP ${response.status}`);
      pushNotice(reply.duplicate
        ? `💬 The same offer on load ${load.id} ($${offer.rate}) already went to the chat a moment ago; not posted again.`
        : `💬 Offer on load ${load.id} ($${offer.rate}) goes to the chat in a few seconds.`, reply.duplicate ? 'info' : 'auto');
    } catch (error) {
      patchParamountLoad(customer, load.id, current => ({ ...current, offer: { ...current.offer, sendState: 'failed' } }));
      pushNotice(`💬 Offer on load ${load.id} was saved but not sent: ${error.message}`, 'warn');
    }
  };

  // 📞 Calls -> offer (Daniel 2026-11-30): the caller's name, cell, truck and empty spot go in the
  // load's empty Driver and equipment boxes, so they are not typed twice.
  const fillDriverFromCall = (customer, load, call, offer) => {
    if (!call) return load;
    const filled = driverFromCall(load, call, offer);
    if (['driver', 'driverPhone', 'truck', 'emptyLocation'].every(field => filled[field] === load[field])) return load;
    patchParamountLoad(customer, load.id, current => {
      const next = driverFromCall(current, call, offer);
      return next.driverPhone !== current.driverPhone ? moveToOfferWithDriverPhone(next) : next;
    });
    return filled.driverPhone !== load.driverPhone ? moveToOfferWithDriverPhone(filled) : filled;
  };

  const findParamountLoad = (customer, id) => (paramountLatest.map?.[customer] || []).find(load => String(load.id) === String(id));

  // The driver wrote that the paperwork is sent (often to Landstar's app) or mailed it under another
  // subject: no more paperwork reminders (Daniel 2026-12-07). Nothing is forwarded to the customer.
  const markPaperworkSaidSent = (customer, load) => {
    patchParamountLoad(customer, load.id, current => (current.paperworkSaidSentAt ? current : {
      ...current,
      paperworkSaidSentAt: new Date().toISOString(),
      notes: [current.notes, 'Driver says the paperwork is sent: no more paperwork reminders.'].filter(Boolean).join('\n')
    }));
  };

  const recordDriverPaperwork = (customer, load, files) => {
    if (files.length) {
      patchParamountLoad(customer, load.id, current => ({
        ...current,
        paperworkReceivedAt: current.paperworkReceivedAt || files[files.length - 1].at,
        paperworkFiles: files.map(file => file.filename),
        paperworkSince: getPaperworkSince(current),
        paperworkDone: current.paperworkDone || !getPaperworkTarget(customer)
      }));
    }
    setParamountDrafts(current => current.filter(item => !(item.kind === 'driver'
      && ['pod', 'podReminder'].includes(item.driverKind)
      && item.customer === customer && item.loadId === String(load.id))));
  };

  // Sends one draft (reply-all on the rate confirmation thread) and records it on the load.
  // Tracking drafts of the same load still waiting for Send that the update just recorded has
  // replaced (e.g. "arrived at the receiver" once "delivered" went out).
  const dropReplacedTrackingDrafts = (sentDraft, markedLoad) => {
    setParamountDrafts(current => current.filter(item => item.id === sentDraft.id || item.sending
      || !(item.customer === sentDraft.customer && item.loadId === sentDraft.loadId
        && trackingEmailOrder.includes(item.kind) && isTrackingDraftStale(markedLoad, item.kind))));
  };

  const sendParamountDraft = async (draft, { auto = false } = {}) => {
    // AMERI gets no tracking emails of any kind (Daniel 2026-12-11: "Only one that doesn't get tracking
    // is AMERI"); emails to the DRIVER of an AMERI load still go. Until now only the load-number format
    // kept the daily update, check-call, driver-status and update-request emails off an AMERI
    // conversation, and AMERI's DAT loads now have 7-digit numbers like everyone else's.
    if (!sendsCustomerEmail(draft)) {
      setParamountDrafts(current => current.filter(item => item.id !== draft.id));
      return;
    }
    setParamountDrafts(current => current.map(item => (item.id === draft.id ? { ...item, sending: true, error: '', retryNote: '' } : item)));
    // Every send carries its draft id: the email record (bot/email-record.js) refuses an
    // email that was already sent, skipped, or is being sent by another sender.
    // Gmail's per-minute limit: wait a minute and try again (shown on the card) instead of failing.
    const showGmailWait = seconds => {
      const retryNote = `Gmail busy (too many requests this minute) — retrying in ${seconds} s`;
      setParamountDrafts(current => (current.some(item => item.id === draft.id)
        ? current.map(item => (item.id === draft.id ? { ...item, sending: true, error: '', retryNote } : item))
        : [...current, { ...draft, sending: true, error: '', retryNote }]));
    };
    const sendEmail = body => withGmailQuotaRetry(
      () => spacedEmailSend(() => callParamountEmail({ ...body, emailKey: draft.id, emailMeta: emailRecordMeta(draft) })),
      { onWait: showGmailWait }
    );
    const isRxo = draft.kind === 'rxo';
    const isDriver = draft.kind === 'driver';
    const isPaperwork = draft.kind === 'paperwork';
    try {
      const currentLoad = findParamountLoad(draft.customer, draft.loadId);
      // Coolmore: its email conversation is found by the load's lane (lib trackingThreadParams).
      const laneParams = ['coolm', 'ntg'].includes(getTrackingEmailBroker(draft.customer)) ? trackingThreadParams(draft.customer, currentLoad) : {};
      const initialDriverConfirmation = isDriver && draft.driverKind === 'dispatch';
      if (initialDriverConfirmation && (!currentLoad
        || String(currentLoad.paramountTracking?.freightBill) !== String(draft.freightBill)
        || !getDueDriverEmails(currentLoad, currentLoad.paramountTracking || {}).includes('dispatch'))) {
        throw new Error('The load, freight bill, or initial confirmation changed. Driver email was not sent.');
      }
      if (!['initial', 'paperwork', 'customerUpdate', 'manualUpdate', 'carrierOffer', 'ameriAvailability'].includes(draft.kind) && !initialDriverConfirmation && (!currentLoad || !hasPickupDayStarted(currentLoad))) {
        throw new Error('Tracking emails start on pickup day. This email was not sent.');
      }
      const postingCode = draft.kind === 'rxoForward'
        ? getRxoEmailPostingCodes(paramountLatest.map, paramountLatest.postingCode)[draft.loadId] || ''
        : currentLoad ? getEmailPostingCode(currentLoad, paramountLatest.postingCode) : '';
      if (draft.kind === 'rxoForward' && postingCode !== 'SNB') {
        throw new Error('This load is not confirmed as SNB. Nothing forwarded to Ivan.');
      }
      if (isPaperwork) {
        const sent = await sendEmail({
          action: 'sendPaperwork', freightBill: draft.freightBill, since: draft.since,
          orderNumber: draft.loadId, target: draft.target, text: draft.text, postingCode, ...laneParams,
          ...(currentLoad?.paperworkToken ? { uploadToken: currentLoad.paperworkToken } : {})
        });
        patchParamountLoad(draft.customer, draft.loadId, load => ({
          ...load, paperworkDone: true, paperworkSentAt: new Date().toISOString(),
          notes: [load.notes, `Paperwork sent to ${draft.target === 'rxo' ? 'RXO' : draft.target === 'coolm' ? 'Coolmore' : draft.target === 'ntg' ? 'Nolan' : 'Paramount'}: ${(sent.files || draft.files || []).join(', ')}`].filter(Boolean).join('\n')
        }));
      } else if (draft.kind === 'driverStatus') {
        const load = findParamountLoad(draft.customer, draft.loadId);
        if (!load || String(load.paramountTracking?.freightBill) !== draft.freightBill) {
          throw new Error('The load or assigned freight bill changed. Driver update was not sent.');
        }
        if (Date.parse(draft.reportedAt) < Date.parse(load.customerStatusReportedAt)) {
          throw new Error('A newer driver status has already been sent. This older update was not sent.');
        }
        await sendEmail({
          action: 'driverStatusSend', customer: draft.customer, orderNumber: draft.loadId,
          freightBill: draft.freightBill, messageId: draft.messageId, since: draft.since, postingCode, ...laneParams
        });
        patchParamountLoad(draft.customer, draft.loadId, current => {
          const noted = {
            ...current,
            customerStatusReplyIds: [...new Set([...(current.customerStatusReplyIds || []), draft.messageId])].slice(-100),
            customerStatusReportedAt: draft.reportedAt,
            notes: [current.notes, `Customer emailed driver report: ${draft.status} (${draft.reportedAt})`].filter(Boolean).join('\n')
          };
          // The driver wrote that he delivered and the customer has just been told: the load is
          // delivered, and the automatic delivered email doesn't repeat it (2026-12-08).
          if (draft.status !== 'delivered') return noted;
          return confirmDelivered(getTrackingEmailBroker(draft.customer) && !noted.paramountTracking?.emails?.delivered
            ? markParamountEmail(noted, 'delivered', { skipped: true, ...trackingNoteName(draft.customer) }) : noted, draft.reportedAt);
        });
        if (draft.status === 'delivered') dropReplacedTrackingDrafts(draft, markParamountEmail(load, 'delivered', { skipped: true }));
      } else if (draft.kind === 'dailyCustomer') {
        const load = findParamountLoad(draft.customer, draft.loadId);
        if (!load || !isDailyCustomerUpdateDue(load, freshTracking(draft.customer, load))) {
          setParamountDrafts(current => current.filter(item => item.id !== draft.id));
          return;
        }
        await sendEmail({
          action: 'dailyCustomerSend', customer: draft.customer, orderNumber: draft.loadId,
          day: draft.day, text: draft.text, postingCode, ...laneParams
        });
        patchParamountLoad(draft.customer, draft.loadId, load => markParamountEmail(load, 'location', trackingNoteName(draft.customer)));
      } else if (draft.kind === 'manualUpdate') {
        // Same customer-thread send as a check call (Paramount rate con, RXO threads, or the
        // customer's own chain); a fresh time makes each update its own email.
        await sendEmail({
          action: 'checkCallSend', customer: draft.customer, orderNumber: draft.loadId,
          checkCallAt: new Date(Number(draft.id.split('|').pop()) || Date.now()).toISOString(), text: draft.text, postingCode, ...laneParams
        });
        const label = (manualUpdateKinds.find(([value]) => value === draft.updateKind) || [])[1] || 'Update';
        patchParamountLoad(draft.customer, draft.loadId, load => {
          const noted = { ...load, notes: [load.notes, `Customer update sent by hand: ${label}${draft.updateTime ? ` (${draft.updateTime})` : ''}`].filter(Boolean).join('\n') };
          // Sent by hand: the automatic email for the same step doesn't go out again.
          return ['arrived', 'departed', 'arrivedDelivery', 'delivered'].includes(draft.updateKind) && getTrackingEmailBroker(draft.customer)
            ? markParamountEmail(noted, draft.updateKind, trackingNoteName(draft.customer)) : noted;
        });
        if (currentLoad && ['arrived', 'departed', 'arrivedDelivery', 'delivered'].includes(draft.updateKind) && getTrackingEmailBroker(draft.customer)) {
          dropReplacedTrackingDrafts(draft, markParamountEmail(currentLoad, draft.updateKind));
        }
      } else if (draft.kind === 'checkCall') {
        await sendEmail({
          action: 'checkCallSend', customer: draft.customer, orderNumber: draft.loadId,
          checkCallAt: draft.checkCallAt, text: draft.text, postingCode, ...laneParams
        });
        patchParamountLoad(draft.customer, draft.loadId, load => ({
          ...load, checkCalls: (load.checkCalls || []).map(call => call.at === draft.checkCallAt
            ? { ...call, customerEmailPending: false, customerEmailedAt: new Date().toISOString() } : call)
        }));
      } else if (isDriver) {
        if (['pod', 'podReminder'].includes(draft.driverKind)) {
          const load = findParamountLoad(draft.customer, draft.loadId);
          if (!load) throw new Error('Load no longer available. POD request was not sent.');
          const paperwork = await checkBeforePodRequest(load, { ...load.paramountTracking, freightBill: draft.freightBill });
          if (paperwork.received) {
            recordDriverPaperwork(draft.customer, load, paperwork.files);
            return;
          }
          if (paperwork.saidSent) {
            markPaperworkSaidSent(draft.customer, load);
            return;
          }
        }
        const text = draft.text
          .replace(/(\*\*\* IMPORTANT: PLEASE TURN ON [^\r\n]*?) NOW \*\*\*/g, '$1 ON THE DAY OF PICKUP ***')
          .replace('Please open the Trucker Tools app and start tracking for this load now.',
            'Please open the Trucker Tools app and start tracking for this load on the day of pickup.');
        await sendEmail({ action: 'driverSend', freightBill: draft.freightBill, text, postingCode });
        patchParamountLoad(draft.customer, draft.loadId, load => markDriverEmail(load, draft.driverKind));
        // 📎 With the first POD request the same link goes to the driver's cell by text (once per load).
        if (draft.driverKind === 'pod') void textPaperworkLink(draft.customer, draft.loadId);
      } else if (draft.kind === 'rxoForward') {
        throw new Error('Separate forwards to Ivan are disabled. Use reply-all on the customer request.');
      } else if (draft.kind === 'customerUpdate') {
        await sendEmail({
          action: 'customerSend', threadId: draft.threadId, messageId: draft.messageId,
          orderNumber: draft.loadId, text: draft.text, postingCode
        });
        markCustomerHandled(draft.messageId);
        patchParamountLoad(draft.customer, draft.loadId, load => ({ ...load, notes: [load.notes, 'Customer update request answered'].filter(Boolean).join('\n') }));
      } else if (draft.kind === 'ameriAvailability') {
        if (!draft.mcConfirmed) throw new Error('Check the carrier\'s MC number first, then tick the box and Send.');
        await sendEmail({ action: 'ameriAvailabilitySend', contact: draft.contact, subject: draft.subject, text: draft.text });
        markCarrierHandled(draft.id);
        patchParamountLoad(draft.customer, draft.loadId, load => ({
          ...load, notes: [load.notes, `Asked ${AMERI_CONTACTS[draft.contact]?.name || 'AMERICO'} if the load is still available (carrier MC ${draft.mc || 'checked'})`].filter(Boolean).join('\n')
        }));
      } else if (draft.kind === 'carrierOffer') {
        if (currentLoad && (currentLoad.status === 'BOOKED' || currentLoad.coveredAt)) {
          throw new Error('This AMERI load is already covered. Click Don\'t send.');
        }
        await sendEmail({ action: 'carrierOfferSend', threadId: draft.threadId, text: draft.text });
        markCarrierHandled(draft.id);
        patchParamountLoad(draft.customer, draft.loadId, load => ({
          ...load, notes: [load.notes, `Offered $${draft.offer} (78%) to ${String(draft.carrier || 'a carrier').replace(/<[^>]*>/, '').trim()} by email`].filter(Boolean).join('\n')
        }));
      } else if (isRxo) {
        const text = auto && postingCode === 'SNB' && currentLoad
          ? buildRxoUpdateEmail(currentLoad, currentLoad.paramountTracking || {}, { phone: paramountLatest.phone, availableOnly: true }).text
          : draft.text;
        await sendEmail({ action: 'rxoSend', threadId: draft.threadId, text, postingCode });
        markRxoHandled(draft.messageId);
        patchParamountLoad(draft.customer, draft.loadId, load => ({ ...load, notes: [load.notes, 'RXO update request answered'].filter(Boolean).join('\n') }));
      } else if (draft.kind === 'driverEta') {
        await sendEmail({ action: 'send', orderNumber: draft.loadId, text: draft.text, postingCode, ...trackingThreadParams(draft.customer, currentLoad) });
        patchParamountLoad(draft.customer, draft.loadId, load => ({ ...load, notes: [load.notes, `${trackingNoteName(draft.customer)} email sent: driver ETA`].filter(Boolean).join('\n') }));
      } else {
        // An update that a later one has replaced since it was drafted is not sent (2026-12-08:
        // an "arrived at the shipper" draft went out 22 minutes after "left the shipper").
        const latest = { ...freshTracking(draft.customer, currentLoad), ok: true };
        if (trackingEmailOrder.includes(draft.kind) && currentLoad
          && isTrackingDraftStale(currentLoad, draft.kind, getDueParamountEmails(currentLoad, latest), latest)) {
          throw new Error('Out of date: a later update for this load is due or already went out. Click Don\'t send to clear it.');
        }
        await sendEmail({
          action: 'send', orderNumber: draft.loadId, text: draft.text, postingCode,
          ...trackingThreadParams(draft.customer, currentLoad)
        });
        patchParamountLoad(draft.customer, draft.loadId, load => markParamountEmail(load, draft.kind, trackingNoteName(draft.customer)));
        if (currentLoad) dropReplacedTrackingDrafts(draft, markParamountEmail(currentLoad, draft.kind));
      }
      if (!auto && draft.kind !== 'manualUpdate' && draft.kind !== 'ameriAvailability') {
        const key = draft.kind === 'carrierOffer' ? carrierOfferApprovedKey : isPaperwork ? paperworkApprovedKey : isDriver ? driverApprovedKey : isRxo || draft.kind === 'customerUpdate' ? rxoApprovedKey : trackingApprovedKey(draft.customer);
        try { localStorage.setItem(key, String(readApprovedCount(key) + 1)); } catch { /* counts again next time */ }
      }
      setParamountDrafts(current => current.filter(item => item.id !== draft.id));
    } catch (error) {
      // The email record says this email already went out (or Daniel chose "Don't send"):
      // settle the draft on the load so it isn't drafted again, and say why in the notes.
      if (error.emailRecord === 'sent' || error.emailRecord === 'skipped') {
        settleDraftOnLoad(draft);
        patchParamountLoad(draft.customer, draft.loadId, load => ({ ...load, notes: [load.notes, error.message].filter(Boolean).join('\n') }));
        return;
      }
      // Shown in the panel so nothing goes missing silently.
      setParamountDrafts(current => (current.some(item => item.id === draft.id)
        ? current.map(item => (item.id === draft.id ? { ...item, sending: false, retryNote: '', error: error.message } : item))
        : [...current, { ...draft, sending: false, retryNote: '', error: error.message }]));
      if (auto) throw error;
    }
  };

  // "✉ Customer update" on a booked load: an email Daniel writes himself (with the real time),
  // sent reply-all on the customer's thread. Only one open at a time per load.
  const composeCustomerUpdate = (customer, load) => {
    setParamountDrafts(current => {
      if (current.some(item => item.kind === 'manualUpdate' && item.customer === customer && item.loadId === String(load.id))) return current;
      const updateKind = 'departed';
      return [...current, {
        id: `manual|${customer}|${load.id}|${Date.now()}`, kind: 'manualUpdate', customer, loadId: String(load.id),
        updateKind, updateTime: '', text: buildManualUpdateEmail(updateKind, load, { phone: paramountLatest.phone })
      }];
    });
  };

  const skipParamountDraft = draft => {
    if (draft.kind === 'manualUpdate') {
      setParamountDrafts(current => current.filter(item => item.id !== draft.id));
      return;
    }
    // "Is the truck unloaded?" answered with Don't send: not yet. The delivered email stays for
    // later: asked again in a couple of hours, or sent once something confirms the delivery.
    if (draft.kind === 'delivered') {
      const load = findParamountLoad(draft.customer, draft.loadId);
      if (load && !isDeliveryConfirmed(load)) {
        patchParamountLoad(draft.customer, draft.loadId, current => snoozeDeliveryQuestion(current));
        paramountBusy.delete(draft.id);
        setParamountDrafts(current => current.filter(item => item.id !== draft.id));
        return;
      }
    }
    recordSkippedEmail(draft);
    settleDraftOnLoad(draft);
  };

  // Marks a draft as handled on its load (not sent) and removes it from the list.
  const settleDraftOnLoad = draft => {
    if (draft.kind === 'rxo') markRxoHandled(draft.messageId);
    else if (draft.kind === 'carrierOffer' || draft.kind === 'ameriAvailability') markCarrierHandled(draft.id);
    else if (draft.kind === 'customerUpdate') markCustomerHandled(draft.messageId);
    else if (draft.kind === 'checkCall') patchParamountLoad(draft.customer, draft.loadId, load => ({
      ...load, checkCalls: (load.checkCalls || []).map(call => call.at === draft.checkCallAt
        ? { ...call, customerEmailPending: false, customerEmailSkipped: true } : call)
    }));
    else if (draft.kind === 'driverEta' || draft.kind === 'driverStatus' || draft.kind === 'rxoForward') { /* nothing to record */ }
    else if (draft.kind === 'paperwork') patchParamountLoad(draft.customer, draft.loadId, load => ({ ...load, paperworkDone: true, notes: [load.notes, 'Paperwork not sent to the customer (skipped)'].filter(Boolean).join('\n') }));
    else if (draft.kind === 'driver') patchParamountLoad(draft.customer, draft.loadId, load => markDriverEmail(load, draft.driverKind, { skipped: true }));
    // Today's daily location update skipped: tomorrow's still goes out.
    else if (draft.kind === 'dailyCustomer') patchParamountLoad(draft.customer, draft.loadId, load => markParamountEmail(load, 'location', { skipped: true, ...trackingNoteName(draft.customer) }));
    // A draft whose update is already on record (a later email covered it) is only cleared.
    else patchParamountLoad(draft.customer, draft.loadId, load => (load.paramountTracking?.emails?.[draft.kind] ? load : markParamountEmail(load, draft.kind, { skipped: true, ...trackingNoteName(draft.customer) })));
    setParamountDrafts(current => current.filter(item => item.id !== draft.id));
  };

  // Booked Loads: bring the first card matching the search into view.
  useEffect(() => {
    if (view !== 'booked' || !searchQuery.trim() || typeof document === 'undefined') return undefined;
    const timer = setTimeout(() => {
      document.querySelector('[data-search-match="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 150);
    return () => clearTimeout(timer);
  }, [view, searchQuery]);

  // Paramount tracking emails: tells the bot which booked Paramount loads to read in
  // Clarity, turns its results into emails (approved by hand for the first few, then sent
  // automatically) and checks the email threads for Paramount's replies.
  // Keep this the last effect: tests address earlier effects by position.
  useEffect(() => {
    let cancelled = false;
    let emailWorker;
    let teammateWatchTimer = null;
    let teammateEmailTimer = null;
    let maintenanceError = '';
    let maintenanceFailures = 0;
    const syncPostingMaintenance = async () => {
      if (!canStartBotHere()) return;
      try {
        const response = await fetch('http://127.0.0.1:47615/posting-maintenance', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ loads: getPostingMaintenanceLoads(paramountLatest.map) }),
          signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error(`posting bot returned HTTP ${response.status}; restart it to load the posting protections and refresh worker`);
        maintenanceError = '';
        maintenanceFailures = 0;
      } catch (error) {
        // One slow answer while the bot is busy uploading is normal (Daniel 2026-11-27: "signal
        // timed out" while lists imported): warn only after 3 failures in a row (30 seconds).
        maintenanceFailures += 1;
        if (maintenanceFailures < 3) return;
        const message = `Posting protection / important-load refresh is not connected: ${error.message}`;
        if (!cancelled && message !== maintenanceError) pushNotice(message);
        maintenanceError = message;
        console.error(message);
      }
    };
    void syncPostingMaintenance();
    const maintenanceTimer = setInterval(syncPostingMaintenance, 10000);
    // Another agent's posting (12/14, src/lib/boardPostings.js): this computer's bot says nothing about
    // it. With its code on the posting: any code that is not this computer's. Without one (exported
    // before 12/14): in the owner's TMS, the shared accounts a teammate's TMS exports by itself (SNB,
    // AHP, the Coolmore vans); in a teammate's TMS, the shared accounts it does not export by itself.
    let boardCodes = [];
    const myTeamExportAccounts = () => getTeamAutoExportAccounts({
      userId, ownerId: TMS_OWNER_ID, sharedCustomers: paramountLatest.sharedCustomers || {}, brokers: paramountLatest.brokers || [],
      ownerExports: isDanielsChatAccount, postingCode: paramountLatest.postingCode
    }).map(item => item.account);
    // One check per pass over the loads: the codes and each account's answer are worked out once.
    const foreignCheck = () => {
      const ownCodes = snapshotCodes({ codes: boardCodes }, paramountLatest.postingCode);
      const owner = isTmsOwner(userId);
      const mine = owner ? null : new Set(myTeamExportAccounts());
      const byAccount = new Map();
      const othersExport = customer => {
        if (!byAccount.has(customer)) {
          const shared = (paramountLatest.sharedCustomers || {})[customer];
          byAccount.set(customer, !shared ? false
            : owner ? Boolean(shared.isOwner) && isTeammateAutoExported(customer, { ownerExports: isDanielsChatAccount })
              : !shared.isOwner && !mine.has(customer));
        }
        return byAccount.get(customer);
      };
      return (customer, load) => isForeignPosting(load, ownCodes, othersExport(customer));
    };
    // Uploads Landstar confirmed (the bot's upload ledger): loads sent to the bot turn Posted.
    const syncPostedConfirmations = async () => {
      if (!canStartBotHere()) return;
      try {
        const response = await fetch(`http://127.0.0.1:47615/posted?since=${postedConfirmations.since}`, { signal: AbortSignal.timeout(15000) });
        if (response.status === 404) { postedConfirmations.supported = false; return; }
        if (!response.ok) return;
        const { signatures = [] } = await response.json();
        postedConfirmations.supported = true;
        for (const [key, at] of signatures) {
          postedConfirmations.keys.set(key, at);
          if (Number(at) > postedConfirmations.since) postedConfirmations.since = Number(at);
        }
        const confirmedAt = new Date().toISOString();
        const isForeignHere = foreignCheck();
        for (const [customer, loads] of Object.entries(paramountLatest.map || {})) {
          for (const load of loads || []) {
            if (!load.landstarExportedAt || load.landstarConfirmedAt || !load.landstarPosting) continue;
            // A teammate's posting is confirmed by the teammate's own bot, never by this one's uploads
            // (12/14: 145 of AHP's loads showed as posted because the same lanes were in Daniel's ledger).
            if (isForeignHere(customer, load)) continue;
            if (postedConfirmations.keys.has(landstarPostingKey(load.landstarPosting))) {
              patchParamountLoad(customer, load.id, current => (current.landstarConfirmedAt ? current : { ...current, landstarConfirmedAt: confirmedAt }));
            }
          }
        }
      } catch {
        // The bot is not answering: try again next time.
      }
    };
    // Loads still NOT CONFIRMED 3+ hours after export go to the bot, so the alert email can tell
    // Daniel (bot/alerts.js; Daniel 2026-11-27). Sent every few minutes, an empty list included.
    let unconfirmedSentAt = 0;
    const reportUnconfirmed = async () => {
      if (!canStartBotHere() || !postedConfirmations.supported || Date.now() - unconfirmedSentAt < 3 * 60 * 1000) return;
      unconfirmedSentAt = Date.now();
      const loads = [];
      for (const [customer, list] of Object.entries(paramountLatest.map || {})) {
        for (const load of list || []) {
          // Only loads that still need posting (Daniel 2026-12-01: the alert listed covered AMERI
          // loads and a Square load picked up a week ago): open, pickup not past.
          if (getPostingState(load) === 'error' && load.landstarExportedAt && !load.landstarConfirmedAt
            && !hasOpenLandstarError(load) && !load.exportError
            && String(load.status || '').toUpperCase() === 'OPEN' && !hasPastPickupDate(load)) {
            loads.push({ customer, id: String(load.id), exportedAt: load.landstarExportedAt, route: [`${load.origCity || ''}, ${load.origSt || ''}`, `${load.destCity || ''}, ${load.destSt || ''}`].join(' -> ') });
          }
        }
      }
      try {
        await fetch('http://127.0.0.1:47615/unconfirmed', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ loads }), signal: AbortSignal.timeout(10000)
        });
      } catch {
        // The bot is not answering: try again next time.
      }
    };
    // What is live on Landstar (bot/board-snapshot.js): posted = on the board now, with its Landstar #.
    let boardSnapshotAt = 0;
    // 🔎 Once an hour (src/lib/exportGuard.js, Daniel 2026-12-16): loads the TMS thinks are up that Landstar does not show, and
    // postings no load claims. Only the owner's TMS on the bot computer says it, only when something is off.
    let mismatchCheckedAt = 0;
    // Also on the website (Daniel 2026-11-30): teammates use the website, and the board copy from
    // their own bot is how their TMS learns the Landstar # and posted rate of each load.
    const syncBoardPostings = async () => {
      try {
        const response = await fetch('http://127.0.0.1:47615/board-postings', { signal: AbortSignal.timeout(15000) });
        if (!response.ok) return;
        const snapshot = await response.json();
        if (!snapshot?.at || snapshot.at === boardSnapshotAt) return;
        boardSnapshotAt = snapshot.at;
        // Daniel's own board copy has only his codes: it never touches Ivan's shared SNB account.
        const skip = customer => isTmsOwner(userId) && accountKey(customer) === SNB_ACCOUNT_KEY;
        // ...nor any other agent's posting in a list they share (12/14: Daniel's copy marked Ivan's 15
        // live Coolmore vans off the board, Ivan's marked Daniel's flatbeds, back and forth).
        boardCodes = snapshotCodes(snapshot);
        const foreign = foreignCheck();
        const keyOf = load => landstarPostingKey(load.landstarPosting);
        // Covered (ENT) loads still live on Landstar go to the removal bot (audit 2026-11-30: ~55
        // covered loads had stayed posted). The bot itself never removes a hand-posted load.
        // AMERI posts its contract rate: the board never changes it (Daniel 2026-12-09).
        const fixedRate = customer => isAmeriCustomer(customer);
        const { strays } = applyBoardSnapshot(paramountLatest.map || {}, snapshot, keyOf, Date.now(), { skip, fixedRate, foreign });
        if (canStartBotHere() && isTmsOwner(userId) && Date.now() - mismatchCheckedAt >= 60 * 60 * 1000) {
          mismatchCheckedAt = Date.now();
          const text = describeMismatches(boardMismatches(paramountLatest.map || {}, snapshot, keyOf, { skip, foreign }));
          if (text) pushNotice(text, 'warn');
        }
        if (strays.length) {
          addToUnpostQueue(strays);
          void sendUnpostQueueToBot();
        }
        const strayKeys = new Set(strays.map(item => `${item.customer}|${item.loadId}`));
        setCustomerOrdersMap(prev => {
          const { orders } = applyBoardSnapshot(prev, snapshot, keyOf, Date.now(), { skip, fixedRate, foreign });
          if (!strayKeys.size) return orders;
          return Object.fromEntries(Object.entries(orders).map(([customer, loads]) => [customer,
            (loads || []).map(load => (strayKeys.has(`${customer}|${load?.id}`) ? markRemovalQueued(load, 'covered') : load))]));
        });
      } catch {
        // The bot is not answering: try again next time.
      }
    };
    // Loads that fell off Landstar (Daniel 2026-11-28): the removal bot asks Landstar why; canceled or
    // expired ones are exported again (only those loads), booked ones are flagged for Daniel.
    let repostAskedAt = 0;
    const syncReposts = async () => {
      if (!canStartBotHere()) return;
      try {
        const status = await fetch(BOT_STATUS_URL, { cache: 'no-store', signal: AbortSignal.timeout(10000) }).then(r => r.json());
        // Truck and driver from Landstar Clarity for loads booked on the Landstar website (2026-11-30).
        if (status?.clarityFreight) {
          const clarityFilled = fillFromClarity(paramountLatest.map || {}, status.clarityFreight);
          if (clarityFilled.filled.length) {
            setCustomerOrdersMap(prev => fillFromClarity(prev, status.clarityFreight).orders);
            for (const item of clarityFilled.filled) pushNotice(`🚚 Load ${item.id} (${item.customer}): truck ${item.truck || '-'}${item.driver ? `, ${item.driver}` : ''} filled from Landstar Clarity (FB ${item.freightBill}).`, 'auto');
          }
        }
        // 💬 RXO counters (bot/rxo-counters.js): onto the offer of the load, with a notice. A teammate's
        // (SNB) load is shared, so the counter shows in their TMS too; the bot already emailed them.
        if (status?.rxoCounters?.length) {
          const counted = applyCounters(paramountLatest.map || {}, status.rxoCounters);
          if (counted.applied.length) {
            setCustomerOrdersMap(prev => applyCounters(prev, status.rxoCounters).orders);
            for (const item of counted.applied) {
              const amount = `$${Number(item.record.counter || 0).toLocaleString('en-US')}`;
              const rep = item.record.salesRep ? `, sales rep ${item.record.salesRep}` : '';
              pushNotice(item.teammate
                ? `💬 RXO countered ${item.who || 'a teammate'}'s offer on order ${item.id} (${item.customer}): ${amount} vs $${item.offerRate.toLocaleString('en-US')}${rep}.${item.record.forwardedTo?.length ? ` Emailed to ${item.record.forwardedTo.join(', ')}.` : ' ! Not emailed: no address.'}`
                : `💬 RXO countered your offer on order ${item.id} (${item.customer}): ${amount} (you offered $${item.offerRate.toLocaleString('en-US')})${rep}.`,
              item.teammate ? 'info' : 'warn');
            }
          }
        }
        const results = status?.repostResults || {};
        // Only accounts that may repost: never Ivan's SNB, a paused account or stopped RXO, even when
        // one of their loads shares a Landstar # with a load that may (2026-11-30).
        // RXO lists Daniel exports himself (VAN, UPS, Reefer, Flat) never repost by themselves either
        // (Daniel 2026-12-04: only Panels and Haz auto export).
        // Not at night (7 PM - 6 AM) except AMERI and Para (Daniel 2026-12-16: the 7 PM removal cancels the postings, and this
        // check was posting them right back as 'fell off Landstar').
        const mayRepost = customer => !(inNightHold() && !isAmeriCustomer(customer) && !/^\s*para\b/i.test(String(customer)))
          && accountKey(customer) !== SNB_ACCOUNT_KEY && !(rxoPostingLatest.stopped && isDanielsChatAccount(customer))
          && !(isDanielsChatAccount(customer) && !isChatAutoExportAccount(customer))
          // AMERI never exports or reposts by itself (Daniel 2026-12-04).
          && !isAmeriCustomer(customer)
          && !(rxoPostingLatest.paused || []).includes(customer);
        const applied = applyRepostResults(paramountLatest.map || {}, results, Date.now(), { mayRepost });
        if (applied.orders !== paramountLatest.map) {
          setCustomerOrdersMap(prev => applyRepostResults(prev, results, Date.now(), { mayRepost }).orders);
          for (const item of applied.booked) {
            pushNotice(`✅ Load ${item.id} (${item.customer}) was booked on Landstar (Landstar #${item.landstarLoadId}${item.freightBill ? `, FB ${item.freightBill}` : ''}): marked BOOKED. Add the truck and driver.`, 'auto');
          }
          for (const [account, allIds] of Object.entries(applied.toExport)) {
            // A load that already went out 3 times today is not sent again by itself (a loop; src/lib/exportGuard.js).
            const capped = allIds.filter(id => overExportLimit((applied.orders[account] || []).find(load => String(load.id) === String(id))));
            const ids = allIds.filter(id => !capped.includes(id));
            if (capped.length) pushNotice(`🔁 ${capped.length} load(s) in ${account} fell off Landstar again after ${MAX_EXPORTS_PER_DAY} exports today (${capped.slice(0, 5).join(', ')}): not posted again by itself. Check ${capped.length === 1 ? 'it' : 'them'} on Landstar.`, 'warn');
            if (!ids.length) continue;
            pushNotice(`🔁 ${ids.length} load(s) in ${account} fell off Landstar (canceled or expired) and are being posted again.`, 'auto');
            queueAutoExport(account, { force: true, ids });
          }
        }
        if (Date.now() - repostAskedAt < 2 * 60 * 1000) return;
        repostAskedAt = Date.now();
        const loads = repostCandidates(paramountLatest.map || {}, { mayRepost }).filter(item => !results[item.landstarLoadId]);
        if (loads.length) {
          await fetch('http://127.0.0.1:47615/repost-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ loads }), signal: AbortSignal.timeout(10000) });
        }
      } catch {
        // The bot is not answering: try again next time.
      }
    };
    const syncAndReport = async () => { await syncPostedConfirmations(); await syncBoardPostings(); await syncReposts(); await reportUnconfirmed(); };
    void syncAndReport();
    const confirmationsTimer = setInterval(syncAndReport, 20000);
    const onRefreshIssue = event => {
      if (event.detail?.message) pushNotice(event.detail.message);
    };
    window.addEventListener('landstar-refresh-issue', onRefreshIssue);
    const pendingTrackingEmails = new Map();
    const emailIssue = (message, error) => {
      const detail = error ? `${message}: ${error.message}` : message;
      console.warn(detail);
      if (emailWorker?.reportIssue(detail)) throw new Error(detail);
    };
    const pushWatchList = async () => {
      if (!canStartBotHere()) return;
      // Freight bills from the BCO Load Detail emails, read again every 5 minutes: the bot opens
      // them in Clarity when a booked truck isn't in Clarity's freight list yet.
      if (Date.now() - bcoBillsCache.at > 5 * 60 * 1000) {
        try {
          bcoBillsCache.bills = (await callParamountEmail({ action: 'bcoBills' })).bills || [];
          bcoBillsCache.at = Date.now();
        } catch (error) {
          emailIssue('Could not refresh BCO freight bills', error);
        }
      }
      // Approved carriers' freight bills (Landstar's Carrier Rate Confirmation emails, every 10 minutes):
      // each goes on its booked load, so Clarity follows it without a truck number (12/12).
      if (Date.now() - carrierBillsCache.at > 10 * 60 * 1000) {
        try {
          carrierBillsCache.bills = (await callParamountEmail({ action: 'carrierBills' })).bills || [];
          carrierBillsCache.at = Date.now();
        } catch (error) {
          emailIssue('Could not read the carrier rate confirmations', error);
        }
      }
      for (const { customer, loadId, freightBill: bill } of matchCarrierBills(getBookedLoads(paramountLatest.map), carrierBillsCache.bills)) {
        patchParamountLoad(customer, loadId, current => (current.paramountTracking?.freightBill ? current
          : { ...current, paramountTracking: { ...(current.paramountTracking || {}), freightBill: bill } }));
      }
      try {
        const response = await fetch(BOT_TRACKING_URL, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ loads: getTrackingWatchList(paramountLatest.map), candidateBills: bcoBillsCache.bills }),
          signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error(`Tracking worker returned HTTP ${response.status}`);
      } catch (error) {
        emailIssue('Tracking feed unavailable; driver-reply checks still run', error);
      }
    };
    const prepare = async (customer, load, kind, info) => {
      // The daily location email has one id per day, so tomorrow's isn't blocked by today's.
      // A tracking link offered again after "Don't send" (✉ Send tracking link, 12/11) is a new email:
      // the email record refuses the skipped one's id.
      const offers = kind === 'initial' ? Number(load.paramountTracking?.linkOffers) || 0 : 0;
      const id = `${trackingEmailId(customer, load.id, kind)}${offers ? `|again${offers}` : ''}`;
      // Loaded: automatic, except a short stop at the shipper. Any check-in / check-out with
      // the truck more than 10 miles from the stop waits for Daniel's Send too, and so does
      // "delivered" while nothing confirms the truck is unloaded.
      const warning = getTrackingEmailWarning(kind, info, load);
      // Coolmore: nothing goes out by itself until its first emails were approved with Send.
      const sendsItself = !warning && (isLaneTrackingAccount(customer) ? trackingMaySendItself(kind, customer, info) : (kind === 'departed' || paramountMaySendItself(kind, info)));
      // Already drafted and waiting for Send: kept in step with the latest Clarity result, so it
      // never goes out with old text. A draft that waited because of a question Clarity has
      // answered since (e.g. the real delivery time came in), or whose automatic send failed,
      // sends itself; one that waits for an approval still waits (2026-12-08). Text Daniel
      // edited stays as he wrote it.
      const waiting = (paramountLatest.drafts || []).find(item => item.id === id);
      if (waiting) {
        if (waiting.sending) return;
        const text = waiting.edited ? waiting.text
          : buildParamountEmail(kind, load, info, { greetingName: waiting.greetingName || '', phone: paramountLatest.phone });
        const { warning: oldWarning = '', ...kept } = waiting;
        if (text !== waiting.text || oldWarning !== warning) {
          setParamountDrafts(current => current.map(item => {
            if (item.id !== id || item.sending) return item;
            const { warning: replaced, ...rest } = item;
            return { ...rest, text: item.edited ? item.text : text, ...(warning ? { warning } : {}) };
          }));
        }
        // "Arrived at the shipper" that waited for the truck's GPS goes once a ping shows it there.
        if (sendsItself && !waiting.edited && (oldWarning || waiting.error || waiting.awaitsGps)) {
          try {
            await sendParamountDraft({ ...kept, text }, { auto: true });
          } catch (error) {
            emailIssue(`Broker email for order ${load.id} not sent`, error);
          }
        }
        return;
      }
      if (paramountBusy.has(id)) return;
      paramountBusy.add(id);
      try {
        const thread = await callParamountEmail({
          action: 'thread', orderNumber: String(load.id), ...trackingThreadParams(customer, load),
          ...(getTrackingEmailBroker(customer) === 'rxo' ? { postingCode: getEmailPostingCode(load, paramountLatest.postingCode) } : {})
        });
        if (cancelled) return;
        const greetingName = greetingNameFrom(thread.to?.[0]);
        const text = buildParamountEmail(kind, load, info, { greetingName, phone: paramountLatest.phone });
        const draft = {
          id, customer, loadId: String(load.id), kind, text, greetingName, to: thread.to || [], cc: thread.cc || [],
          // Coolmore: which email conversation it goes on, shown on the card before Send.
          ...(isLaneTrackingAccount(customer) && thread.subject ? { threadSubject: thread.subject } : {}), ...(warning ? { warning } : {}),
          ...(kind === 'arrived' && !sendsItself && !warning ? { awaitsGps: true } : {})
        };
        if (sendsItself) {
          await sendParamountDraft(draft, { auto: true });
        } else {
          setParamountDrafts(current => (current.some(item => item.id === id) ? current : [...current, draft]));
        }
      } catch (error) {
        // Usually the rate confirmation email isn't in Gmail yet: try again with the next result.
        emailIssue(`Broker email for order ${load.id} not ready`, error);
        paramountBusy.delete(id);
      }
    };
    const onTrackingResult = event => {
      // A delivery time before the receiver check-in is Clarity's appointment, not the real one.
      const info = cleanTrackingInfo(event.detail || {});
      const load = findParamountLoad(info.customer, info.loadId);
      if (!load || !info.ok) return;
      // Tracking of another shipment of the same truck is not a check of this load.
      if (isTrackingForLoad(load, info)) trackingCheckedAt.set(`${info.customer}|${info.loadId}`, Number(info.at) || Date.now());
      const updated = applyParamountTrackingInfo(load, info);
      const { checkedAt: oldChecked, ...before } = load.paramountTracking || {};
      const { checkedAt: newChecked, ...after } = updated.paramountTracking || {};
      if (JSON.stringify(before) !== JSON.stringify(after) || updated.trackingStage !== load.trackingStage) {
        patchParamountLoad(info.customer, info.loadId, current => applyParamountTrackingInfo(current, info));
      }
      if (!getTrackingEmailBroker(info.customer)) return; // Paramount and RXO send tracking emails
      pendingTrackingEmails.set(`${info.customer}|${info.loadId}`, info);
      if (!emailWorker?.isOwner()) return;
      // MercuryGate: once the freight bill is known (and again after pickup for the PDF).
      queueMercuryGateJobs();
      emailWorker.request('tracking-emails');
    };
    const checkTrackingEmails = async () => {
      for (const [key, info] of pendingTrackingEmails) {
        if (cancelled) return;
        pendingTrackingEmails.delete(key);
        const load = findParamountLoad(info.customer, info.loadId);
        if (!load || load.status !== 'BOOKED') continue;
        const updated = applyParamountTrackingInfo(load, info);
        const due = getDueParamountEmails(updated, info).filter(kind => kind !== 'location');
        // Drafts of this load that a later update has replaced (e.g. "arrived at the shipper"
        // once the truck left) are taken away, so they can't be sent out of order (2026-12-08).
        const stale = (paramountLatest.drafts || []).filter(item => item.customer === info.customer && item.loadId === String(load.id)
          && !item.sending && trackingEmailOrder.includes(item.kind) && isTrackingDraftStale(updated, item.kind, due, info));
        if (stale.length) {
          stale.forEach(item => paramountBusy.delete(item.id));
          setParamountDrafts(current => current.filter(item => item.sending || !stale.some(old => old.id === item.id)));
        }
        for (const kind of due) {
          if (cancelled) return;
          await prepare(info.customer, updated, kind, info);
        }
      }
    };
    // MercuryGate jobs for booked Paramount loads: as soon as the truck is assigned on Landstar
    // (or the freight bill is known), and the PDF upload after pickup. Checked every minute.
    const queueMercuryGateJobs = () => {
      if (!canStartBotHere()) return;
      // A freight bill two booked loads point to (Daniel 2026-12-16: Para 2298548 and 2298550 both read as 7742381 from Clarity;
      // 2298550 is really 7742366): neither is filled in MercuryGate, so one load's details never go on the other's freight bill.
      const billCounts = new Map();
      for (const { load } of getBookedLoads(paramountLatest.map)) {
        const bill = String(getMercuryGateSearchNumber(load, load.paramountTracking || {}) || '');
        if (bill) billCounts.set(bill, (billCounts.get(bill) || 0) + 1);
      }
      const sharedBill = load => (billCounts.get(String(getMercuryGateSearchNumber(load, load.paramountTracking || {}) || '')) || 0) > 1;
      // 🧾 The Customer Reference Number on the freight bill (src/app/mercuryGate.js getDueRxoReference): RXO and Para, and since
      // 12/17 every customer of Daniel's own (not a teammate's shared account: their freight bills are theirs).
      const sharedAccounts = sharing?.getSharedCustomers() || {};
      for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
        const para = isParamountTrackingCustomer(customer);
        const rxoOwn = isRxoOwnSection(customer);
        const ownOther = !para && !rxoOwn && !(customer in sharedAccounts) && !isRxoAccount(customer);
        if (sharedBill(load)) continue;
        const due = getDueRxoReference(load, load.paramountTracking || {}, { isRxo: rxoOwn || para || ownOther, mode: automationPolicy.rxoReference, ...(para ? { from: PARA_MERCURYGATE_FROM } : ownOther ? { from: ALL_MERCURYGATE_REFERENCE_FROM } : {}) });
        if (!due) continue;
        const id = `mg|${customer}|${load.id}|${due.key}`;
        if (paramountBusy.has(id)) continue;
        paramountBusy.add(id);
        fetch(BOT_MERCURYGATE_URL, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobs: [{ customer, loadId: String(load.id), freightBill: getMercuryGateSearchNumber(load, load.paramountTracking || {}), step: 'reference', mode: due.mode }] })
        }).then(response => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          patchParamountLoad(customer, load.id, current => ({ ...current, mercurygate: { ...(current.mercurygate || {}), [due.key]: new Date().toISOString() } }));
        }).catch(() => paramountBusy.delete(id));
      }
      // 💲 Accessorials (Daniel 12/17): the charges picked on the load go on MercuryGate's Customer Rate once it is booked.
      for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
        if (customer in sharedAccounts || sharedBill(load)) continue;
        const freightBill = getMercuryGateSearchNumber(load, load.paramountTracking || {});
        const due = getDueAccessorials(load, freightBill);
        if (!due) continue;
        const id = `mg|${customer}|${load.id}|${due.key}`;
        if (paramountBusy.has(id)) continue;
        paramountBusy.add(id);
        fetch(BOT_MERCURYGATE_URL, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobs: [{ customer, loadId: String(load.id), freightBill, step: 'accessorials', charges: due.charges }] })
        }).then(response => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          patchParamountLoad(customer, load.id, current => ({ ...current, mercurygate: { ...(current.mercurygate || {}), [due.key]: new Date().toISOString() } }));
        }).catch(() => paramountBusy.delete(id));
      }
      // 🔁 Freight bill sync (Daniel 12/17): a change to a booked load's times or rate goes onto the Landstar freight bill. A change is
      // sent once it has stayed the same for a minute (no half-typed rate), and only changes made from now on.
      if (automationPolicy.freightBillSync === 'save' || automationPolicy.freightBillSync === 'practice') {
        for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
          if (customer in sharedAccounts || sharedBill(load)) continue;
          const freightBill = getMercuryGateSearchNumber(load, load.paramountTracking || {});
          const sync = getFreightBillSync(load, freightBill);
          if (!sync) continue;
          if (sync.baseline) {
            patchParamountLoad(customer, load.id, current => (current.freightBillSync ? current : { ...current, freightBillSync: sync.baseline }));
            continue;
          }
          for (const job of sync.jobs) {
            const id = `mg|${customer}|${load.id}|sync|${job.key}`;
            const seenKey = `${customer}|${load.id}|${job.step}`;
            const seen = freightBillSyncSeen.get(seenKey);
            if (!seen || seen.key !== job.key) { freightBillSyncSeen.set(seenKey, { key: job.key, at: Date.now() }); continue; }
            if (Date.now() - seen.at < 60 * 1000 || paramountBusy.has(id)) continue;
            paramountBusy.add(id);
            const { key, pickupTime, deliveryTime, ...sent } = job;
            fetch(BOT_MERCURYGATE_URL, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jobs: [{ customer, loadId: String(load.id), freightBill, mode: 'save', ...sent }] })
            }).then(response => {
              if (!response.ok) throw new Error(`HTTP ${response.status}`);
              patchParamountLoad(customer, load.id, current => ({ ...current, freightBillSync: { ...(current.freightBillSync || {}), pending: { ...(current.freightBillSync?.pending || {}), [job.step]: key, ...(job.step === 'times' ? { pickupTime, deliveryTime } : {}) } } }));
            }).catch(() => paramountBusy.delete(id));
          }
        }
      }
      // 🧾 RXO: the delivery stop's name, street and appointment from RXO's full rate confirmation (12/15).
      for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
        const para = isParamountTrackingCustomer(customer);
        // AMERI too (12/17): its rate confirmation reads like Para's. Loads booked from 11:10 AM on.
        const ameri = /^\s*AMERI/i.test(String(customer || '')) && !(customer in sharedAccounts);
        if (sharedBill(load)) continue;
        const due = getDueRxoDelivery(load, load.paramountTracking || {}, { isRxo: isRxoOwnSection(customer) || para || ameri, mode: automationPolicy.rxoDelivery, ...(para ? { from: PARA_MERCURYGATE_FROM } : ameri ? { from: ALL_MERCURYGATE_REFERENCE_FROM } : {}) });
        if (!due) continue;
        const id = `mg|${customer}|${load.id}|${due.key}`;
        if (paramountBusy.has(id)) continue;
        paramountBusy.add(id);
        fetch(BOT_MERCURYGATE_URL, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobs: [{ customer, loadId: String(load.id), freightBill: getMercuryGateSearchNumber(load, load.paramountTracking || {}), step: 'delivery', mode: due.mode }] })
        }).then(response => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          patchParamountLoad(customer, load.id, current => ({ ...current, mercurygate: { ...(current.mercurygate || {}), [due.key]: new Date().toISOString() } }));
        }).catch(() => {}).finally(() => paramountBusy.delete(id));
      }
      if (!automationPolicy.automaticDispatchEnabled) return;
      for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
        if (!isParamountTrackingCustomer(customer)) continue;
        const tracking = load.paramountTracking || {};
        const step = getDueMercuryGateStep(load, tracking);
        if (!step) continue;
        const id = `mg|${customer}|${load.id}|${step}`;
        if (paramountBusy.has(id)) continue;
        paramountBusy.add(id);
        fetch(BOT_MERCURYGATE_URL, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobs: [{ customer, loadId: String(load.id), freightBill: getMercuryGateSearchNumber(load, tracking), step, mode: 'save' }] })
        }).then(response => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          patchParamountLoad(customer, load.id, current => ({ ...current, mercurygate: { ...(current.mercurygate || {}), [step]: new Date().toISOString() } }));
        }).catch(() => paramountBusy.delete(id));
      }
    };
    const checkReplies = async () => {
      if (!canStartBotHere()) return;
      const coolmWatch = getBookedLoads(paramountLatest.map)
        .filter(({ customer, load }) => isLaneTrackingAccount(customer) && isTrackedBookedLoad(load))
        .map(({ customer, load }) => ({ customer, loadId: String(load.id) }));
      for (const entry of [...getParamountWatchList(paramountLatest.map), ...coolmWatch]) {
        const load = findParamountLoad(entry.customer, entry.loadId);
        const tracking = load?.paramountTracking;
        const firstSent = Object.values(tracking?.emails || {}).filter(item => !item.skipped).map(item => item.at).sort()[0];
        if (!firstSent) continue;
        try {
          const result = await callParamountEmail({ action: 'thread', orderNumber: entry.loadId, since: tracking.repliesSeenAt || firstSent, ...trackingThreadParams(entry.customer, load) });
          const replies = (result.replies || []).filter(reply => !(tracking.replyIds || []).includes(reply.id));
          if (cancelled || !replies.length) continue;
          setParamountReplies(current => [...current, ...replies
            .filter(reply => !current.some(item => item.id === reply.id))
            .map(reply => ({ ...reply, customer: entry.customer, loadId: entry.loadId, threadId: result.threadId }))]);
          patchParamountLoad(entry.customer, entry.loadId, current => {
            const lines = replies.map(reply => `${isLaneTrackingAccount(entry.customer) ? laneTrackingName(entry.customer) : 'Paramount'} reply from ${reply.from.replace(/<[^>]*>/, '').trim()}: ${reply.snippet}`);
            const seen = current.paramountTracking || {};
            return {
              ...current,
              paramountTracking: {
                ...seen,
                repliesSeenAt: replies.map(reply => reply.at).sort().pop(),
                replyIds: [...(seen.replyIds || []), ...replies.map(reply => reply.id)].slice(-30)
              },
              notes: [current.notes, ...lines].filter(Boolean).join('\n')
            };
          });
        } catch (error) {
          emailIssue(`Could not check broker replies for order ${entry.loadId}`, error);
        }
      }
    };
    // AMERI carriers emailing about a DAT posting: answer with the load info and 78% of the
    // posted rate (first 3 wait for Send); when a carrier answers, tell Daniel their number.
    const checkCarrierEmails = async () => {
      // Daniel's TMS computer, or a teammate allowed to (Olga, from her own Gmail and signature).
      let signature;
      if (!canStartBotHere()) {
        const email = (await supabase?.auth?.getSession?.().catch(() => null))?.data?.session?.user?.email || '';
        if (!isTeammate || !carrierEmailsForTeammate(email)) return;
        signature = buildAgentSignature({ email, phone: paramountLatest.phone });
      }
      let threads = [];
      try {
        // The AMERI load numbers go along, so an email whose subject is only the load number is found
        // too (12/10: Habeck Trucking's "1214BEA1" got no answer).
        const loadIds = Object.entries(paramountLatest.map || {}).filter(([name]) => isAmeriCustomer(name))
          .flatMap(([, loads]) => (loads || []).map(load => String(load?.id || '').toUpperCase())).filter(isAmeriLoadNumber).slice(0, 150);
        threads = (await callParamountEmail({ action: 'carrierInquiries', loadIds })).threads || [];
      } catch (error) {
        emailIssue('Could not check AMERI carrier emails', error);
        return;
      }
      const handled = new Set(readCarrierHandled());
      // FMCSA carrier check of the MC the carrier gave (authority, out-of-service, insurance).
      const checkMc = async mc => {
        if (!mc) return null;
        try { return await callParamountEmail({ action: 'carrierCheck', mc }); } catch (error) { return { error: error.message }; }
      };
      // One answer per carrier per load (12/14: NFOX Trucking asked twice in two emails, Mike Wilson
      // three times in two minutes): only their newest question is answered, and not the ones they
      // sent before the answer went out. A question after the answer is answered as before.
      const repeats = repeatedInquiryThreads(threads.map(thread => {
        const found = findAmeriLoadForInquiry(paramountLatest.map, thread.inquiry);
        return found ? {
          threadId: thread.threadId, carrier: thread.carrier, loadKey: found.customer + '|' + found.load.id,
          replied: thread.replied, askedAt: thread.askedAt, repliedAt: thread.repliedAt
        } : null;
      }).filter(Boolean));
      for (const thread of threads) {
        if (cancelled) return;
        const match = findAmeriLoadForInquiry(paramountLatest.map, thread.inquiry);
        if (!match) continue;
        const { customer, load } = match;
        const pickupDay = thread.inquiry.month ? thread.inquiry.month + '/' + thread.inquiry.day : String(load.pickupTime || '').match(/\d{1,2}\/\d{1,2}/)?.[0] || '';
        // The lane as the carrier wrote it; an email that names only the load number: the load's own lane.
        const said = thread.inquiry.origCity ? thread.inquiry : { origCity: load.origCity, origSt: load.origSt, destCity: load.destCity, destSt: load.destSt };
        const lane = said.origCity + ', ' + said.origSt + ' \u2192 ' + said.destCity + ', ' + said.destSt + (pickupDay ? ' (' + pickupDay + ')' : '');
        const offer = getTruckPay(customer, load)?.carrierLow || 0;
        if (!thread.replied) {
          const id = `carrierOffer|${thread.firstMessageId}`;
          if (handled.has(id) || paramountBusy.has(id) || load.status === 'BOOKED' || load.coveredAt) continue;
          if (repeats.has(thread.threadId)) {
            markCarrierHandled(id);
            continue;
          }
          // A question more than a day old gets no automatic answer (12/14: after the replies were stuck
          // since Friday, Saturday's questions would have been answered two days late): answer it by hand.
          const askedAt = Date.parse(thread.askedAt || '');
          if (Number.isFinite(askedAt) && askedAt > 0 && Date.now() - askedAt > CARRIER_REPLY_MAX_AGE_MS) {
            markCarrierHandled(id);
            pushNotice(`A carrier's email about AMERI ${lane} is more than a day old and was not answered by itself. Answer it by hand if the load is still open.`, 'info');
            continue;
          }
          // A load with no rate yet: the email waits and is answered as soon as the rate is typed (Daniel 12/16, "Why wasn't
          // there an email response": Ex World asked about 1216HOP1 at 3:11 PM, its $3,200 went in at 3:43 PM, and the email was
          // dropped for good with one "answer it by hand" notice). Said once; the day-old limit above still applies.
          if (!offer) {
            const noRateId = `carrierNoRate|${thread.firstMessageId}`;
            if (!handled.has(noRateId)) {
              markCarrierHandled(noRateId);
              pushNotice(`A carrier emailed about AMERI ${lane}, but that load has no rate yet. Type its rate and the TMS answers the carrier by itself.`, 'warn');
            }
            continue;
          }
          paramountBusy.add(id);
          const check = await checkMc(thread.mc);
          const draft = {
            carrierCheck: describeCarrierCheck(check), carrierCheckLevel: check?.level || '',
            id, kind: 'carrierOffer', customer, loadId: String(load.id), threadId: thread.threadId,
            messageId: thread.latestMessageId, carrier: thread.carrier, lane, offer, mc: thread.mc,
            request: thread.inquiryText, text: buildCarrierOfferEmail(load, offer, { mc: thread.mc, ...(signature ? { signature } : {}) }),
            complete: true, to: thread.to || [], cc: thread.cc || []
          };
          if (readApprovedCount(carrierOfferApprovedKey) >= PARAMOUNT_AUTO_SEND_AFTER) await sendParamountDraft(draft, { auto: true });
          else setParamountDrafts(current => (current.some(item => item.id === id) ? current : [...current, draft]));
          continue;
        }
        for (const answer of thread.answers || []) {
          const key = `carrierAnswer|${answer.id}`;
          if (handled.has(key) || Date.now() - Date.parse(answer.at) > 86400000) continue;
          markCarrierHandled(key);
          const line = describeCarrierAnswer({ carrier: answer.from, rate: answer.rate, mc: answer.mc || thread.mc, offer });
          const check = await checkMc(answer.mc || thread.mc);
          const checkLine = describeCarrierCheck(check);
          setCarrierAnswers(current => (current.some(item => item.id === answer.id) ? current : [...current, {
            id: answer.id, threadId: thread.threadId, customer, loadId: String(load.id), lane, line,
            text: answer.text, at: answer.at, rate: answer.rate, mc: answer.mc || thread.mc, offer,
            carrierCheck: checkLine, carrierCheckLevel: check?.level || ''
          }]));
          alertDriverReply(`🚚 AMERI carrier answered: ${lane}`, [line, checkLine].filter(Boolean).join('\n'), thread.threadId, '🚚 CARRIER OFFER');
          // Ask the AMERICO contact who sent this list if the load is still available (once per
          // load). Waits for Send, which stays locked until Daniel confirms the carrier's MC.
          const availId = `ameriAvail|${customer}|${load.id}`;
          const contact = ameriContactKey(load.ameriContact) || readAmeriListContact();
          if (!handled.has(availId) && !paramountBusy.has(availId) && load.status !== 'BOOKED' && !load.coveredAt) {
            paramountBusy.add(availId);
            const email = buildAmeriAvailabilityEmail(load, contact, new Date(), signature ? { signature } : {});
            if (!email) {
              pushNotice(`AMERI ${lane}: pick Teresa or Tego with the "List from" buttons so the TMS can ask if the load is still available.`, 'warn');
            } else {
              const draft = {
                id: availId, kind: 'ameriAvailability', customer, loadId: String(load.id), contact,
                contactGuessed: !ameriContactKey(load.ameriContact), subject: email.subject, text: email.text,
                to: [email.to], cc: [], mc: answer.mc || thread.mc || '', mcConfirmed: false, complete: true,
                carrierCheck: checkLine, carrierCheckLevel: check?.level || '',
                request: `${line}${!ameriContactKey(load.ameriContact) ? ` · list contact not recorded on this load, using ${email.contactName}` : ''}`
              };
              setParamountDrafts(current => (current.some(item => item.id === availId) ? current : [...current, draft]));
            }
          }
          patchParamountLoad(customer, load.id, current => ({ ...current, notes: [current.notes, `Carrier email: ${line}`].filter(Boolean).join('\n') }));
        }
      }
    };
    // RXO "Update Request - Order #" emails about booked RXO loads: draft (or send) a reply.
    const checkRxoRequests = async () => {
      if (!canStartBotHere()) return;
      let requests = [];
      try {
        const result = await callParamountEmail({
          action: 'rxoRequests', postingCodes: getRxoEmailPostingCodes(paramountLatest.map, paramountLatest.postingCode)
        });
        requests = result.requests || [];
      } catch (error) {
        emailIssue('Could not check RXO update requests', error);
        return;
      }
      const handled = new Set(readRxoHandled());
      for (const request of requests) {
        const id = `rxo|${request.messageId}`;
        if (cancelled || handled.has(request.messageId) || paramountBusy.has(id)) continue;
        const match = findRxoLoadForRequest(paramountLatest.map, request.orderNumber);
        if (!match) {
          emailIssue(`RXO order ${request.orderNumber}: no matching booked load; broker update was not sent.`);
          const warningId = `rxoMissing|${request.messageId}`;
          if (!paramountBusy.has(warningId)) {
            paramountBusy.add(warningId);
            pushNotice(`RXO order ${request.orderNumber}: no matching booked load in this TMS. Customer update was not sent. Only confirmed SNB loads are copied to Ivan.`);
          }
          continue;
        }
        if (!hasPickupDayStarted(match.load)) continue;
        paramountBusy.add(id);
        const snb = getEmailPostingCode(match.load, paramountLatest.postingCode) === 'SNB';
        const { text, complete } = buildRxoUpdateEmail(match.load, match.load.paramountTracking || {}, {
          phone: paramountLatest.phone, availableOnly: snb
        });
        const draft = {
          id, kind: 'rxo', customer: match.customer, loadId: String(match.load.id), threadId: request.threadId,
          messageId: request.messageId, request: request.snippet, text, complete, to: request.to || [], cc: request.cc || []
        };
        if (snb || (complete && readApprovedCount(rxoApprovedKey) >= PARAMOUNT_AUTO_SEND_AFTER)) {
          await sendParamountDraft(draft, { auto: true });
        } else {
          setParamountDrafts(current => (current.some(item => item.id === id) ? current : [...current, draft]));
        }
      }
    };
    // Any customer emailing about a booked load number asking for an update gets the Clarity
    // update on that thread (Daniel's rule, 2026-11-20). Sent automatically once the RXO update
    // replies have been approved 3 times and nothing in the update is blank; else it waits as a draft.
    const checkCustomerRequests = async () => {
      if (!canStartBotHere()) return;
      const postingCodes = getCustomerRequestOrders(paramountLatest.map, paramountLatest.postingCode);
      if (!Object.keys(postingCodes).length) return;
      let requests = [];
      try {
        requests = (await callParamountEmail({ action: 'customerRequests', postingCodes })).requests || [];
      } catch (error) {
        emailIssue('Could not check customer update requests', error);
        return;
      }
      const handled = new Set(readCustomerHandled());
      for (const request of requests) {
        const id = `customer|${request.messageId}`;
        if (cancelled || handled.has(request.messageId) || paramountBusy.has(id)) continue;
        const match = getBookedLoads(paramountLatest.map).find(({ load }) => String(load.id) === request.orderNumber);
        if (!match) continue;
        paramountBusy.add(id);
        const snb = getEmailPostingCode(match.load, paramountLatest.postingCode) === 'SNB';
        const { text, complete } = buildRxoUpdateEmail(match.load, match.load.paramountTracking || {}, {
          phone: paramountLatest.phone, availableOnly: snb
        });
        const draft = {
          id, kind: 'customerUpdate', customer: match.customer, loadId: String(match.load.id), threadId: request.threadId,
          messageId: request.messageId, request: request.snippet, text, complete, to: request.to || [], cc: request.cc || []
        };
        try {
          if (complete && hasPickupDayStarted(match.load) && readApprovedCount(rxoApprovedKey) >= PARAMOUNT_AUTO_SEND_AFTER) {
            await sendParamountDraft(draft, { auto: true });
          } else {
            setParamountDrafts(current => (current.some(item => item.id === id) ? current : [...current, draft]));
          }
        } catch (error) {
          emailIssue(`Could not answer the update request for load ${match.load.id}`, error);
        }
      }
    };
    // Driver emails for every booked load the bot found in Clarity (morning checks, picked up,
    // delivered). Runs every few minutes, so a 7:00 AM email goes out on the first check after 7.
    const checkDriverEmails = async () => {
      if (!canStartBotHere()) return;
      const now = Date.now();
      // Paramount loads still waiting on the Trucker Tools "tracking started" email: look in Gmail
      // (every 5 minutes) and mark the ones that started, so their reminders stop.
      const waitingTracking = getBookedLoads(paramountLatest.map)
        .filter(({ customer, load }) => isParamountTrackingCustomer(customer) && !load.trackingStartedAt && load.trackingStage !== 'Delivered');
      if (waitingTracking.length && now - truckerToolsCache.at > 5 * 60 * 1000) {
        truckerToolsCache.at = now;
        try {
          truckerToolsCache.starts = (await callParamountEmail({ action: 'truckerToolsStarts' })).starts || [];
          truckerToolsCache.okAt = Date.now();
        } catch (error) {
          emailIssue('Could not check the Trucker Tools emails', error);
        }
      }
      const startedNow = new Set();
      for (const { customer, load } of waitingTracking) {
        const startedAt = findTruckerToolsStart(load, truckerToolsCache.starts);
        if (!startedAt) continue;
        startedNow.add(`${customer}|${load.id}`);
        patchParamountLoad(customer, load.id, current => (current.trackingStartedAt ? current : markTrackingStarted(current, startedAt)));
        setParamountDrafts(current => current.filter(item => !(item.driverKind === 'trackingReminder' && item.customer === customer && item.loadId === String(load.id))));
      }
      // Reminders only go out when the Gmail check worked lately (never on a stale "not started").
      const trackingCheckFresh = Date.now() - (truckerToolsCache.okAt || 0) < 15 * 60 * 1000;
      for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
        const tracking = load.paramountTracking || {};
        // A customer with no tracking emails (AMERI; Daniel 2026-12-11: "the drivers that are doing loads for
        // AMERI need to still be tracked and make sure they send the pods"): for the others the "delivered"
        // email to the customer is where "is the truck unloaded?" gets answered. Here nobody is asked, the
        // load stayed At Delivery for good and its driver was never asked for the POD. So a truck that has
        // been at the receiver long enough counts as delivered, and the POD request and its daily
        // reminders start like on any other load.
        if (countsAsDeliveredWithoutCustomerEmail(customer, load, tracking, now)) {
          patchParamountLoad(customer, load.id, current => (current.trackingStage === 'Delivered' ? current : confirmDelivered(current)));
          continue;
        }
        let dueKinds = getDueDriverEmails(load, tracking, now);
        if (!dueKinds.length && trackingCheckFresh && !startedNow.has(`${customer}|${load.id}`) && isTrackingReminderDue(load, customer, tracking, now)) {
          dueKinds = ['trackingReminder'];
        }
        for (const driverKind of dueKinds) {
          // One id per real email: tracking reminders are numbered, POD reminders dated.
          const id = driverEmailId(customer, load, driverKind, now);
          if (cancelled || paramountBusy.has(id)) continue;
          paramountBusy.add(id);
          try {
            if (['pod', 'podReminder'].includes(driverKind)) {
              const paperwork = await checkBeforePodRequest(load, tracking);
              if (cancelled) return;
              if (paperwork.received) {
                recordDriverPaperwork(customer, load, paperwork.files);
                paramountBusy.delete(id);
                continue;
              }
              if (paperwork.saidSent) {
                markPaperworkSaidSent(customer, load);
                paramountBusy.delete(id);
                continue;
              }
            }
            const thread = await callParamountEmail({ action: 'driverThread', freightBill: tracking.freightBill });
            // 📎 POD requests carry the load's own upload link (made once; without the cloud the email goes without it).
            let uploadLink = '';
            if (['pod', 'podReminder'].includes(driverKind)) {
              try { uploadLink = await ensurePaperworkLink(customer, load, tracking); } catch (error) { console.error('Paperwork link not made:', error); }
            }
            const draft = {
              id, kind: 'driver', driverKind, customer, loadId: String(load.id), freightBill: tracking.freightBill,
              text: buildDriverEmail(driverKind, load, tracking, { phone: paramountLatest.phone, customer, uploadLink }),
              to: thread.to || [], cc: thread.cc || []
            };
            if (readApprovedCount(driverApprovedKey) >= PARAMOUNT_AUTO_SEND_AFTER) {
              await sendParamountDraft(draft, { auto: true });
            } else {
              setParamountDrafts(current => (current.some(item => item.id === id) ? current : [...current, draft]));
            }
          } catch (error) {
            // Usually no BCO Load Detail email for that freight bill: try again next time.
            emailIssue(`Driver email for load ${load.id} not ready`, error);
            paramountBusy.delete(id);
          }
        }
      }
    };
    // Delivered loads still waiting on paperwork: when the driver's reply has the POD attached,
    // the load is marked "paperwork received" and (Paramount / RXO) the files are forwarded on
    // the existing customer's tracking email thread automatically.
    const checkPaperwork = async () => {
      if (!canStartBotHere()) return;
      for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
        const tracking = load.paramountTracking || {};
        const deliveredAt = getDeliveredAt(load, tracking);
        // Already sent to the customer once: never again (even if the load is put back on the list).
        if (!deliveredAt || load.paperworkDone || load.paperworkSentAt || !tracking.freightBill) continue;
        if (Date.now() - deliveredAt > (PAPERWORK_REMINDER_DAYS + 3) * 86400000) continue;
        const id = `paperwork|${customer}|${load.id}`;
        if (cancelled || paramountBusy.has(id)) continue;
        paramountBusy.add(id);
        try {
          // From a day before delivery (scheduled or actual, whichever is earlier): drivers often send
          // the POD before the load is marked delivered.
          const since = getPaperworkSince(load, tracking);
          let names = Array.isArray(load.paperworkFiles) ? load.paperworkFiles : [];
          const target = getPaperworkTarget(customer);
          // Received but not sent yet (e.g. the tab reloaded before the Send click):
          // skip straight to rebuilding the waiting email below.
          if (!load.paperworkReceivedAt) {
            const { files = [] } = await callParamountEmail({ action: 'driverPaperwork', freightBill: tracking.freightBill, since, ...(load.paperworkToken ? { uploadToken: load.paperworkToken } : {}) });
            if (cancelled || !files.length) { paramountBusy.delete(id); continue; }
            const receivedAt = files[files.length - 1].at;
            names = files.map(file => file.filename);
            patchParamountLoad(customer, load.id, current => ({
              ...current,
              paperworkReceivedAt: receivedAt,
              paperworkFiles: names,
              paperworkSince: since,
              paperworkDone: !target,
              notes: [current.notes, `Paperwork received from the driver: ${names.join(', ')}${target ? '' : ' (no customer tracking email to send it to)'}`].filter(Boolean).join('\n')
            }));
            recordDriverPaperwork(customer, load, files);
            alertDriverReply(`Paperwork received · load #${load.id}`, `${names.join(', ')}${target ? ' · ready to send to the customer' : ''}`);
          }
          if (!target || cancelled) continue;
          let greetingName = '';
          if (target === 'paramount' || target === 'coolm' || target === 'ntg') {
            const thread = await callParamountEmail({ action: 'thread', orderNumber: String(load.id), ...trackingThreadParams(customer, load) }).catch(() => ({}));
            greetingName = greetingNameFrom(thread.to?.[0]);
          }
          const draft = {
            id, kind: 'paperwork', target, customer, loadId: String(load.id), freightBill: tracking.freightBill, since,
            files: names, text: buildPaperworkEmail(load, tracking, { greetingName, phone: paramountLatest.phone })
          };
          await sendParamountDraft(draft, { auto: true });
        } catch (error) {
          emailIssue(`Paperwork check for load ${load.id}`, error);
          paramountBusy.delete(id);
        }
      }
    };
    // Driver replies in the BCO Load Detail threads: badge on the load, a note, and a pop-up.
    let checkingDriverReplies = false;
    const checkDriverReplies = async () => {
      if (!canStartBotHere() || checkingDriverReplies) return;
      checkingDriverReplies = true;
      try {
      for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
        if (cancelled) return;
        if (!hasPickupDayStarted(load)) continue;
        const freightBill = load.paramountTracking?.freightBill;
        // From the first driver email the TMS sent, or from booking when Daniel emails the driver himself.
        const firstSent = Object.values(load.driverEmails || {}).filter(item => !item.skipped).map(item => item.at).sort()[0] || load.bookedAt;
        if (!freightBill || !firstSent) continue;
        try {
          const result = await callParamountEmail({ action: 'driverThread', freightBill, since: firstSent });
          if (cancelled) continue;
          const statusReply = getPendingDriverStatusReply(load, result.replies);
          if (statusReply) {
            const id = `driverStatus|${customer}|${load.id}|${statusReply.id}`;
            if (!paramountBusy.has(id)) {
              paramountBusy.add(id);
              try {
                await sendParamountDraft({
                  id, kind: 'driverStatus', customer, loadId: String(load.id), freightBill: String(freightBill),
                  messageId: statusReply.id, since: firstSent, status: statusReply.status, reportedAt: statusReply.at,
                  text: `Driver reports ${statusReply.status} for order ${load.id}. Received ${statusReply.at}.`,
                  request: statusReply.snippet
                }, { auto: true });
              } finally {
                paramountBusy.delete(id);
              }
            }
          }
          const replies = (result.replies || []).filter(reply => !(load.driverReplyIds || []).includes(reply.id));
          // ETAs: every driver reply not used yet (also ones already shown before this was added).
          const etaReplies = (result.replies || []).filter(reply => !(load.etaReplyIds || []).includes(reply.id));
          if (replies.length) {
          setParamountReplies(current => [...current, ...replies
            .filter(reply => !current.some(item => item.id === reply.id))
            .map(reply => ({ ...reply, customer, loadId: String(load.id), threadId: result.threadId, driver: true }))]);
          patchParamountLoad(customer, load.id, current => ({
            ...current,
            driverRepliesSeenAt: replies.map(reply => reply.at).sort().pop(),
            driverReplyIds: [...(current.driverReplyIds || []), ...replies.map(reply => reply.id)].slice(-30),
            notes: [current.notes, ...replies.map(reply => `Driver reply from ${reply.from.replace(/<[^>]*>/, '').trim()}: ${reply.snippet}`)].filter(Boolean).join('\n')
          }));
          replies.forEach(reply => alertDriverReply(`Driver replied · load #${load.id}`, `${reply.from.replace(/<[^>]*>/, '').trim()}: ${reply.snippet}`, result.threadId));
          }
          // An ETA in the driver's reply goes to the customer's email thread: Paramount, Coolmore, Nolan, and
          // RXO too since 12/13 (never AMERI: getsDriverEtaEmail).
          if (getsDriverEtaEmail(customer)) {
            for (const reply of etaReplies) {
              const found = findDriverEta(reply.snippet);
              if (!found) continue;
              const etaPatch = driverEtaPatch(load, load.paramountTracking || {}, found, Date.now(), reply.snippet);
              const eta = etaPatch.deliveryEta || etaPatch.pickupEta || found;
              const id = `eta|${reply.id}`;
              if (paramountBusy.has(id)) continue;
              paramountBusy.add(id);
              // The driver's ETA is kept on the load (Pickup ETA, or Delivery ETA once loaded): the only ETA a customer email uses.
              patchParamountLoad(customer, load.id, current => ({ ...current, ...driverEtaPatch(current, current.paramountTracking || {}, found, Date.now(), reply.snippet), etaReplyIds: [...(current.etaReplyIds || []), reply.id].slice(-30) }));
              try {
                const thread = await callParamountEmail({ action: 'thread', orderNumber: String(load.id), ...trackingThreadParams(customer, load) });
                const draft = {
                  id, kind: 'driverEta', customer, loadId: String(load.id), request: reply.snippet,
                  text: buildParamountEtaEmail(load, load.paramountTracking || {}, eta, { greetingName: greetingNameFrom(thread.to?.[0]), phone: paramountLatest.phone }),
                  to: thread.to || [], cc: thread.cc || []
                };
                if (readApprovedCount(trackingApprovedKey(customer)) >= PARAMOUNT_AUTO_SEND_AFTER) await sendParamountDraft(draft, { auto: true });
                else setParamountDrafts(current => (current.some(item => item.id === id) ? current : [...current, draft]));
              } catch (error) {
                emailIssue(`Could not prepare the ETA email for order ${load.id}`, error);
                paramountBusy.delete(id);
              }
            }
          }
        } catch (error) {
          emailIssue(`Could not check driver replies for load ${load.id}`, error);
        }
      }
      } finally {
        checkingDriverReplies = false;
      }
    };
    // Driver replies on every BCO Load Detail email Daniel sent lately, also for loads that aren't
    // booked in the TMS (no load card): one pop-up, and a list at the top of Booked Loads.
    const checkOtherDriverReplies = async () => {
      if (!canStartBotHere()) return;
      if (!bcoBillsCache.bills.length) {
        try {
          bcoBillsCache.bills = (await callParamountEmail({ action: 'bcoBills' })).bills || [];
          bcoBillsCache.at = Date.now();
        } catch (error) {
          emailIssue('Could not list the BCO Load Detail emails', error);
          return;
        }
      }
      const bookedBills = new Set(getBookedLoads(paramountLatest.map).map(({ load }) => String(load.paramountTracking?.freightBill || '')).filter(Boolean));
      const seen = new Set(readSeenDriverReplies());
      const fresh = [];
      for (const bill of bcoBillsCache.bills.filter(item => !bookedBills.has(String(item)))) {
        try {
          const result = await callParamountEmail({ action: 'driverThread', freightBill: bill, since: new Date(Date.now() - 36 * 3600000).toISOString() });
          (result.replies || []).filter(reply => !seen.has(reply.id)).forEach(reply => fresh.push({ ...reply, freightBill: String(bill), threadId: result.threadId }));
        } catch (error) {
          emailIssue(`Could not check driver replies on freight bill ${bill}`, error);
        }
        if (cancelled) return;
      }
      if (!fresh.length) return;
      markSeenDriverReplies(fresh.map(reply => reply.id));
      setParamountReplies(current => [...current, ...fresh
        .filter(reply => !current.some(item => item.id === reply.id))
        .map(reply => ({ ...reply, customer: '', loadId: '', driver: true }))]);
      fresh.forEach(reply => alertDriverReply(`Driver replied · freight bill ${reply.freightBill}`, `${reply.from.replace(/<[^>]*>/, '').trim()}: ${reply.snippet}`, reply.threadId));
    };
    // The weekly fuel surcharge email: checked shortly after opening and every hour.
    const checkFuelEmail = async () => {
      if (!canStartBotHere()) return;
      try {
        const found = await callParamountEmail({ action: 'fuelRates' });
        if (!cancelled) applyFuelSurchargeEmail(found);
      } catch (error) {
        emailIssue('Could not check the fuel surcharge email', error);
      }
    };
    const checkDailyCustomerUpdates = async () => {
      if (!canStartBotHere()) return;
      const now = Date.now();
      const date = new Date(now);
      const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
        if (cancelled) return;
        const tracking = freshTracking(customer, load);
        // The customer's email chain is found by the order number: loads entered by hand under
        // another id (e.g. MANUAL-...) have none to reply on.
        // Coolmore and Nolan find their conversation by the lane (or NTG's load #), not the order number:
        // they get the daily update too (12/11: "We need to get better at in the tracking section").
        if (!(/^\d{4,}$/.test(String(load.id)) || isLaneTrackingAccount(customer)) || !isDailyCustomerUpdateDue(load, tracking, now)) continue;
        const id = dailyCustomerEmailId(customer, load.id, now);
        if (paramountBusy.has(id) || dailyRetryAt.get(id) > now) continue;
        paramountBusy.add(id);
        try {
          const daily = {
            id, kind: 'dailyCustomer', customer, loadId: String(load.id), day,
            text: buildParamountEmail('location', load, tracking, { phone: paramountLatest.phone })
          };
          // Coolmore / Nolan: new for them (12/11), so each one waits for Send like their other first emails.
          if (isLaneTrackingAccount(customer)) setParamountDrafts(current => (current.some(item => item.id === id) ? current : [...current, daily]));
          else await sendParamountDraft(daily, { auto: true });
        } catch (error) {
          // One load that can't be sent (no customer email chain yet) must not stop the loads
          // after it: it is shown on its card and tried again later (2026-12-08).
          dailyRetryAt.set(id, Date.now() + DAILY_RETRY_MS);
          emailIssue(`Daily update for order ${load.id} not sent`, error);
        } finally {
          paramountBusy.delete(id);
        }
      }
    };
    const checkCallEmails = async () => {
      if (!canStartBotHere()) return;
      for (const { customer, load } of getBookedLoads(paramountLatest.map)) {
        for (const call of load.checkCalls || []) {
          if (cancelled) return;
          if (!call.customerEmailPending || !hasPickupDayStarted(load)) continue;
          const id = `checkCall|${customer}|${load.id}|${call.at}`;
          if (paramountBusy.has(id)) continue;
          paramountBusy.add(id);
          try {
            await sendParamountDraft({
              id, kind: 'checkCall', customer, loadId: String(load.id), checkCallAt: call.at,
              text: `Hello team,\n\nCheck call update for order #${load.id}:\n\n${call.note}\n\nReported stage: ${call.stage}\nCheck call logged: ${formatCheckTime(call.at)}.\n\nThank you!\n\n${paramountSignature(paramountLatest.phone)}`
            }, { auto: true });
          } finally {
            paramountBusy.delete(id);
          }
        }
      }
    };
    // VIP customers (Heather): any new email from them, on any thread, right away.
    const checkVipMessages = async () => {
      if (!canStartBotHere()) return;
      try {
        const seen = JSON.parse(localStorage.getItem(vipSeenKey) || '{}');
        // First run: only mail from the last 2 hours (not the whole history).
        const fallback = Date.now() - 2 * 60 * 60 * 1000;
        const since = new Date(Math.min(...VIP_CONTACTS.map(vip => Date.parse(seen[vip.email]) || fallback))).toISOString();
        const { replies } = await callParamountEmail({ action: 'prospectReplies', addresses: VIP_CONTACTS.map(vip => vip.email), since });
        if (cancelled) return;
        for (const reply of replies || []) {
          const contact = VIP_CONTACTS.find(vip => vip.email === reply.from);
          if (!contact || Date.parse(reply.at) <= (Date.parse(seen[reply.from]) || fallback)) continue;
          seen[reply.from] = reply.at;
          try { localStorage.setItem(vipSeenKey, JSON.stringify(seen)); } catch { /* shown again next time */ }
          setVipMessages(current => (current.some(item => item.id === reply.id) ? current : [...current, { ...reply, name: contact.name }]));
          alertDriverReply(`⭐ ${contact.name} emailed you`, reply.snippet, reply.threadId);
        }
      } catch (error) {
        emailIssue('Could not check VIP emails', error);
      }
    };
    if (canStartBotHere()) {
      emailWorker = createEmailWorker({
        locks: navigator.locks,
        onStatus: emailWorkerStatusStore.set,
        tasks: [
          { id: 'driver-replies', label: 'Checking driver replies', delay: 15000, every: 120000, run: checkDriverReplies },
          { id: 'rxo-requests', label: 'Checking RXO broker requests', delay: 20000, every: 120000, run: checkRxoRequests },
          { id: 'carrier-emails', label: 'Checking AMERI carrier emails', delay: 25000, every: 120000, run: checkCarrierEmails },
          { id: 'customer-requests', label: 'Checking customer update requests', delay: 30000, every: 180000, run: checkCustomerRequests },
          { id: 'tracking-feed', label: 'Updating tracking watch list', every: 60000, run: async () => { await pushWatchList(); queueMercuryGateJobs(); } },
          { id: 'tracking-emails', label: 'Preparing tracking updates', delay: 15000, every: 120000, run: checkTrackingEmails },
          { id: 'check-call-emails', label: 'Sending logged check calls to customers', delay: 5000, every: 15000, run: checkCallEmails },
          { id: 'daily-updates', label: 'Checking daily broker updates', delay: 30000, every: 300000, run: checkDailyCustomerUpdates },
          { id: 'driver-emails', label: 'Checking driver follow-ups', delay: 15000, every: 120000, run: checkDriverEmails },
          { id: 'broker-replies', label: 'Checking broker replies', delay: 15000, every: 120000, run: checkReplies },
          { id: 'other-drivers', label: 'Checking other BCO replies', delay: 15000, every: 120000, run: checkOtherDriverReplies },
          { id: 'paperwork', label: 'Checking driver paperwork', delay: 15000, every: 120000, run: checkPaperwork },
          { id: 'vip', label: 'Checking priority broker emails', delay: 25000, every: 120000, run: checkVipMessages },
          { id: 'fuel', label: 'Checking fuel surcharge email', delay: 15000, every: 3600000, run: checkFuelEmail }
        ]
      });
      emailWorker.start();
    } else {
      emailWorkerStatusStore.set({ state: 'view-only', message: 'Email worker: local TMS only', issues: [] });
      // A teammate's TMS on the website (tracking step 1, Daniel 2026-12-08): their booked loads go to
      // their own bot through the cloud, which looks them up in Clarity under their Landstar sign-in;
      // the results come back with its report and update the load cards. No emails yet.
      if (isTeammate) {
        const pushTeammateWatchList = async () => {
          const loads = getTrackingWatchList(paramountLatest.map);
          const listed = JSON.stringify(loads);
          // Only when the list changed, or every 30 minutes (the bot keeps the last list).
          if (listed === teammateWatch.sent && Date.now() - teammateWatch.at < 30 * 60 * 1000) return;
          if (await sendJobThroughCloud('tracking', { loads })) Object.assign(teammateWatch, { sent: listed, at: Date.now() });
        };
        const teammateWatch = { sent: '', at: 0 };
        teammateWatchTimer = setInterval(() => { void pushTeammateWatchList(); }, 5 * 60 * 1000);
        // Tracking emails (step 4): the same drafts and rules as Daniel's (first ones wait for Send,
        // pickup ETA only typed), sent from the teammate's own Gmail. Paramount and RXO loads only.
        teammateEmailTimer = setInterval(() => {
          if (cancelled) return;
          void checkTrackingEmails();
          // AMERI carrier emails (Olga, 2026-12-09); checkCarrierEmails returns at once for anyone else.
          void checkCarrierEmails();
        }, 2 * 60 * 1000);
        setTimeout(() => { if (!cancelled) void pushTeammateWatchList(); }, 20000);
      }
    }
    window.addEventListener('landstar-tracking-result', onTrackingResult);
    const onMercuryGateResult = event => {
      const result = event.detail || {};
      // 🧾 RXO's full rate confirmation is not out yet: no note, the delivery stop is asked about again in an hour.
      if (result.step === 'delivery' && result.waiting) {
        patchParamountLoad(result.customer, result.loadId, current => rxoDeliveryWaiting(current, result.mode));
        return;
      }
      // 📝 A Para rate confirmation the bot accepted (or could not) after Daniel's click (bot/para-accept.js).
      if (result.step === 'paraAccept') {
        patchParamountLoad(result.customer, result.loadId, current => ({ ...current, paraRateCon: { ...(current.paraRateCon || {}), ...(result.ok ? { confirmation: result.confirmation, acceptedAt: new Date().toISOString() } : { error: String(result.message || '').slice(0, 200) }) } }));
        pushNotice(result.ok ? `📝 ${result.message}` : `📝 ${result.message}`, result.ok ? 'auto' : 'warn');
        return;
      }
      // ⏰ The tender's times differ from the load's (12/17): a warning that stays until closed, once per difference.
      if (result.tender) {
        const before = (paramountLatest.map?.[result.customer] || []).find(load => String(load?.id) === String(result.loadId));
        const mismatch = before ? tenderTimeMismatches(before, result.tender) : [];
        const key = mismatch.map(item => `${item.stop}|${item.tender}`).join(';');
        if (mismatch.length && before.tenderTimeMismatch?.key !== key) pushNotice(describeTenderMismatch(before, mismatch), 'warn');
      }
      patchParamountLoad(result.customer, result.loadId, current => applyMercuryGateResult(current, result));
      // 🔁 Freight bill sync: a saved change is the load's new remembered value; one that failed is said (change it again to retry).
      if (result.step === 'times' || result.step === 'rate') {
        patchParamountLoad(result.customer, result.loadId, current => applyFreightBillSyncResult(current, result));
        const what = result.step === 'times' ? 'times' : 'rate';
        if (result.ok) pushNotice(`🔁 Freight bill ${result.freightBill} (order #${result.loadId}): ${(result.results || []).map(item => item.message).join('; ') || `${what} updated`}.`, 'auto');
        else if (!result.retrying) pushNotice(`🔁 The ${what} change on order #${result.loadId} did NOT reach freight bill ${result.freightBill}: ${String(result.message || '').split('\n')[0]}. Change it in MercuryGate by hand.`, 'warn');
        return;
      }
      // 🧾 A practice run of the RXO reference or delivery stop: what the bot would have typed, and its picture.
      if ((result.step === 'reference' || result.step === 'delivery') && result.mode !== 'save') {
        const shot = (result.results || []).map(item => item.shot).find(Boolean);
        pushNotice(`🧾 Practice on freight bill ${result.freightBill} (RXO ${result.loadId}): ${result.ok ? (result.results || []).map(item => item.message).join('; ') : `did not work - ${String(result.message || '').split('\n')[0]}`}. Nothing was saved.${shot ? ` Picture: http://127.0.0.1:47615/shots/${shot}` : ''}`, result.ok ? 'info' : 'warn');
        return;
      }
      // Only when the bot has given up (no pop-up for each retry while MercuryGate is down).
      if (!result.ok && !result.retrying) pushNotice(`MercuryGate: order #${result.loadId} was NOT fully filled in. ${String(result.message || '').split('\n')[0]} Please finish it by hand in MercuryGate.`);
    };
    window.addEventListener('landstar-mercurygate-result', onMercuryGateResult);
    const onDuplicateBill = event => {
      const duplicate = event.detail || {};
      pushNotice(`MercuryGate has ${duplicate.routes} routes for freight bill ${duplicate.bill}. Delete the extra route so the BCO is not tendered twice.`);
    };
    window.addEventListener('landstar-duplicate-bill', onDuplicateBill);
    return () => {
      window.removeEventListener('landstar-duplicate-bill', onDuplicateBill);
      window.removeEventListener('landstar-mercurygate-result', onMercuryGateResult);
      cancelled = true;
      emailWorker?.stop();
      clearInterval(maintenanceTimer);
      clearInterval(confirmationsTimer);
      clearInterval(teammateWatchTimer);
      clearInterval(teammateEmailTimer);
      window.removeEventListener('landstar-refresh-issue', onRefreshIssue);
      window.removeEventListener('landstar-tracking-result', onTrackingResult);
    };
  }, []);

  // Queues a full-list import's dropped loads for removal from Landstar. If an import
  // would drop more than half of a customer's posted loads, ask first: the file may be
  // cut off or misread.
  const queueDroppedPostings = (replacement, existingLoads, { interactive = true } = {}) => {
    const dropped = replacement?.droppedPostings || [];
    if (!dropped.length) return 0;
    const posted = (existingLoads || []).filter(load => load.landstarPosting).length;
    // Full customer lists queue missing postings automatically, with a large-drop safeguard.
    if (dropped.length > LARGE_DROP_MIN && dropped.length > posted / 2) {
      if (!interactive) {
        // Automatic imports cannot ask (Daniel 2026-12-16, clean imports): the loads stay on Landstar and he is told.
        pushNotice(`⚠ A new ${dropped[0].customer} list would take ${dropped.length} of its ${posted} posted loads off Landstar. That is unusually many (the file may be cut off), so they were left up. Import the list again or remove them by hand if they are really gone.`, 'warn');
        return 0;
      }
      const ok = interactive && window.confirm(
        `This import would remove ${dropped.length} of ${posted} ${dropped[0].customer} loads posted on Landstar `
        + '(they are not on the new list).\n\nThat is unusually many. The file may be cut off or the wrong list.\n\n'
        + 'Remove them from Landstar? Choose Cancel to leave them posted.'
      );
      if (!ok) return 0;
    }
    addToUnpostQueue(dropped);
    void sendUnpostQueueToBot();
    return dropped.length;
  };

  const unseenInquiryCount = inquiries.filter(inquiry => !inquiry.seen).length;

  const markInquirySeen = async inquiry => {
    setInquiries(current => current.map(item => (item.id === inquiry.id ? { ...item, seen: true } : item)));
    if (!supabase) return;
    const { error } = await supabase.from('load_inquiries').update({ seen: true }).eq('id', inquiry.id);
    if (error) console.error('Could not mark the inquiry as seen:', error);
  };

  const openInquiryLoad = inquiry => {
    const loads = customerOrdersMap[inquiry.customer] || [];
    const target = loads.find(o => String(o.id) === String(inquiry.load_id));
    if (!target) {
      notify(`Load #${inquiry.load_id} is no longer in ${inquiry.customer}.`);
      return;
    }
    if (inquiry.customer !== selectedBroker) handleSelectBroker(inquiry.customer);
    setFilter('ALL');
    setSelectedOrder(target);
    setView('loads');
    setShowInquiries(false);
    if (!inquiry.seen) void markInquirySeen(inquiry);
  };

  // Creates or refreshes the public driver links for these loads (one per load,
  // reused across exports) and returns Map(loadId -> token). Throws if unavailable.
  const ensureInquiryLinks = async (customer, loads) => {
    if (!supabase) throw new Error('Driver links need the cloud account. Sign in to the TMS with cloud sync turned on.');
    const { data: userData } = await supabase.auth.getUser();
    const user = userData?.user;
    if (!user) throw new Error('Sign in again to create driver links.');
    const loadIds = loads.map(load => String(load.id));
    const { data: existing, error: findError } = await supabase
      .from('load_inquiry_links').select('token, load_id')
      .eq('owner_id', user.id).eq('customer', customer).in('load_id', loadIds);
    if (findError) throw findError;
    const tokens = new Map((existing || []).map(row => [String(row.load_id), row.token]));
    const now = new Date().toISOString();
    const rows = loads.map(load => {
      const loadId = String(load.id);
      if (!tokens.has(loadId)) tokens.set(loadId, createInquiryToken());
      return {
        token: tokens.get(loadId), owner_id: user.id, owner_email: user.email || null, customer, load_id: loadId,
        details: buildInquiryDetails(load, profile), active: true, updated_at: now
      };
    });
    const { error: saveError } = await supabase.from('load_inquiry_links').upsert(rows, { onConflict: 'token' });
    if (saveError) throw saveError;
    return tokens;
  };

  // 📎 The load's paperwork upload link for the driver (api/_lib/paperworkUpload.js, public/paperwork.html):
  // made once per load (table paperwork_links) and kept on the load. -> the link, or '' without the cloud.
  const ensurePaperworkLink = async (customer, load, tracking = {}) => {
    const bill = String(tracking.freightBill || load.paramountTracking?.freightBill || '').trim();
    if (!supabase || !userId || !/^\d{5,}$/.test(bill)) return '';
    const token = load.paperworkToken || createInquiryToken();
    const place = (city, state) => [String(city || '').trim(), String(state || '').trim()].filter(Boolean).join(', ');
    const { error } = await supabase.from('paperwork_links').upsert({
      token, owner_id: userId, customer, load_id: String(load.id), freight_bill: bill,
      details: { origin: place(load.origCity, load.origSt), destination: place(load.destCity, load.destSt), driver: String(load.driver || '').trim() },
      driver_phone: String(load.driverPhone || '').trim(), active: true, updated_at: new Date().toISOString()
    }, { onConflict: 'token' });
    if (error) throw error;
    if (load.paperworkToken !== token) patchParamountLoad(customer, load.id, current => (current.paperworkToken ? current : { ...current, paperworkToken: token }));
    return `${publicSiteUrl.replace(/\/$/, '')}/p/${token}`;
  };
  // The same link by text from the phone line, once per load (the website sends it and remembers).
  const textPaperworkLink = async (customer, loadId) => {
    try {
      const load = findParamountLoad(customer, loadId);
      if (!load?.paperworkToken || load.paperworkLinkTextedAt || !String(load.driverPhone || '').trim()) return;
      const response = await fetch(`${publicSiteUrl}/api/voice?mode=podlink`, {
        method: 'POST', headers: await signedInJsonHeaders(), body: JSON.stringify({ token: load.paperworkToken }), signal: AbortSignal.timeout(20000)
      });
      const reply = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(reply.error || `HTTP ${response.status}`);
      if (reply.sent || reply.already) {
        patchParamountLoad(customer, loadId, current => ({
          ...current, paperworkLinkTextedAt: new Date().toISOString(),
          notes: reply.sent ? [current.notes, 'Paperwork upload link texted to the driver'].filter(Boolean).join('\n') : current.notes
        }));
      } else if (reply.note) {
        pushNotice(`📎 Load ${loadId}: the paperwork link was not texted (${reply.note}). It is in the POD email.`, 'info');
      }
    } catch (error) {
      pushNotice(`📎 Load ${loadId}: the paperwork link was not texted (${error.message}). It is in the POD email.`, 'warn');
    }
  };

  const describeLinkError = error => (/does not exist|schema cache/i.test(error?.message || '')
    ? 'Driver links are not set up yet: run supabase/load-inquiries.sql in Supabase first.'
    : error?.message || 'Try again.');

  // Creates (or refreshes) this load's driver link, shows it under the comment box, and copies it.
  const handleCopyDriverLink = async () => {
    if (!selectedOrder) return;
    try {
      const token = (await ensureInquiryLinks(selectedBroker, [selectedOrder])).get(String(selectedOrder.id));
      if (selectedOrder.inquiryToken !== token) saveLoad({ ...selectedOrder, inquiryToken: token });
      const url = getInquiryUrl(token);
      await copyToClipboard(url, 'Driver link');
      notify(`Driver link copied for load #${selectedOrder.id}:\n${url}\n\nPaste it into the load's BCO Posting Comments on Landstar, or text it to drivers. You'll get an email when a driver inquires.`);
    } catch (error) {
      console.error('Could not create the driver link:', error);
      notify(`Could not create the driver link: ${describeLinkError(error)}`);
    }
  };

  // DAT load board: the local server keeps the list of live DAT postings and reposts them
  // (api/_lib/datPosting.js). The TMS reads that list every minute and takes a posting down
  // when its load is booked, covered (🚫) or no longer on the customer's list.
  const [datPostings, setDatPostings] = useState([]);
  const [datAvailable, setDatAvailable] = useState(true);
  const [datBusy, setDatBusy] = useState(false);
  const datPostingFor = (customer, load) => datPostings.find(posting =>
    posting.customer === String(customer || '') && posting.referenceId === String(load?.id || ''));
  const callDat = async body => {
    const response = await fetch('/api/dat-post', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `DAT request failed (${response.status})`);
    return result.results || [];
  };
  const loadDatPostings = async () => {
    try {
      const response = await fetch('/api/dat-post', { cache: 'no-store' });
      if (!response.ok) { setDatAvailable(false); return null; }
      const result = await response.json();
      const postings = Array.isArray(result.postings) ? result.postings : [];
      setDatAvailable(true);
      setDatPostings(postings);
      return postings;
    } catch {
      setDatAvailable(false);
      return null;
    }
  };
  const customerOrdersMapRef = useRef(customerOrdersMap);
  customerOrdersMapRef.current = customerOrdersMap;
  useEffect(() => {
    let stopped = false;
    const sync = async () => {
      const postings = await loadDatPostings();
      if (stopped || !postings?.length) return;
      const ordersMap = customerOrdersMapRef.current || {};
      const stale = postings.filter(posting => {
        const list = ordersMap[posting.customer];
        // An account that isn't loaded here is left alone.
        if (!Array.isArray(list) || !list.length) return false;
        const load = list.find(order => String(order.id) === posting.referenceId);
        return !load || load.status === 'BOOKED' || Boolean(load.landstarRemoval);
      });
      if (!stale.length) return;
      try {
        await callDat({ action: 'remove', postingIds: stale.map(posting => posting.postingId) });
      } catch (error) {
        console.error('Could not take booked or dropped loads off DAT:', error);
      }
      if (!stopped) await loadDatPostings();
    };
    sync();
    const timer = setInterval(sync, 60_000);
    return () => { stopped = true; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const postLoadsToDat = async loads => {
    if (datBusy) return;
    const built = loads.map(load => ({ load, ...buildDatPosting(selectedBroker, load) }));
    const problems = built.filter(entry => entry.error).map(entry => `${entry.load.id}: ${entry.error}`);
    const postings = built.filter(entry => entry.posting).map(entry => entry.posting);
    if (!postings.length) {
      notify(`Nothing was posted to DAT.\n\n${problems.slice(0, 10).join('\n')}`);
      return;
    }
    setDatBusy(true);
    try {
      const results = await callDat({ action: 'post', postings });
      results.filter(result => !result.ok).forEach(result => problems.push(`${result.referenceId}: ${result.error}`));
      const posted = results.filter(result => result.ok).length;
      notify(`📡 Posted ${posted} load${posted === 1 ? '' : 's'} to DAT. They are reposted every 5 minutes while the TMS server runs.${problems.length ? `\n\nNot posted (${problems.length}):\n${problems.slice(0, 10).join('\n')}${problems.length > 10 ? `\n…and ${problems.length - 10} more` : ''}` : ''}`);
    } catch (error) {
      notify(`Could not post to DAT: ${error.message}`);
    } finally {
      setDatBusy(false);
      loadDatPostings();
    }
  };

  // Same loads the Landstar export would take: selected (or shown), not booked, not covered,
  // not Mexico, not intermodal/oversized.
  const handlePostToDat = () => {
    const candidates = (selectedIds.length > 0
      ? orders.filter(o => selectedIds.includes(selectionKey(selectedBroker, o.id)))
      : filteredOrders)
      .filter(o => !o.landstarRemoval && o.status !== 'BOOKED' && !isMexicoLoad(o) && !isSkippableEquipment(o.eCode));
    if (!candidates.length) { notify('No loads to post to DAT.'); return; }
    if (!window.confirm(`Post ${candidates.length} load${candidates.length === 1 ? '' : 's'} from ${selectedBroker} to the DAT load board?`)) return;
    postLoadsToDat(candidates);
  };

  const handleRemoveFromDat = async load => {
    const posting = datPostingFor(selectedBroker, load);
    if (!posting || datBusy) return;
    setDatBusy(true);
    try {
      const [result] = await callDat({ action: 'remove', postingIds: [posting.postingId] });
      if (result && !result.ok) notify(`DAT would not remove load ${load.id}: ${result.error}`);
    } catch (error) {
      notify(`Could not remove from DAT: ${error.message}`);
    } finally {
      setDatBusy(false);
      loadDatPostings();
    }
  };

  // 🧹 Remove all from DAT (Daniel 2026-12-08: "a mass unpost button for DAT"): every live DAT posting,
  // all accounts, comes off the DAT board. Removed postings are not reposted; Post to DAT puts loads
  // back. Landstar postings are not touched.
  const handleRemoveAllFromDat = async () => {
    if (datBusy) return;
    const ids = datPostings.map(posting => posting.postingId).filter(Boolean);
    if (!ids.length) { notify('Nothing is on DAT right now.'); return; }
    if (!window.confirm(`Take ALL ${ids.length} load(s) off the DAT load board?\n\nThey stop reposting. Your Landstar postings are not touched. Use Post to DAT to put loads back.`)) return;
    setDatBusy(true);
    let removed = 0;
    const failed = [];
    try {
      for (let start = 0; start < ids.length; start += 25) {
        // eslint-disable-next-line no-await-in-loop
        const results = await callDat({ action: 'remove', postingIds: ids.slice(start, start + 25) });
        results.forEach(result => { if (result.ok) removed += 1; else failed.push(`${result.postingId}: ${result.error}`); });
      }
      pushNotice(`🧹 Removed ${removed} of ${ids.length} load(s) from DAT.${failed.length ? ` Not removed: ${failed.slice(0, 3).join(' · ')}${failed.length > 3 ? ' …' : ''}` : ''}`, failed.length ? 'warn' : 'auto');
    } catch (error) {
      notify(`Could not remove from DAT: ${error.message}`);
    } finally {
      setDatBusy(false);
      loadDatPostings();
    }
  };

  // Export button: a second click while an export is running is ignored, and another export
  // within 15 seconds asks first (2026-11-23: a double click exported RXO ATZ V twice, 34+34 files).
  const handleExportToLandstar = async () => {
    if (exportGuard.running) return;
    if (Date.now() - exportGuard.finishedAt < EXPORT_REPEAT_MS
      && !window.confirm('You just exported. Export again? The bot would post these loads a second time.')) return;
    exportGuard.running = true;
    try {
      await runExportToLandstar();
    } finally {
      exportGuard.running = false;
      exportGuard.finishedAt = Date.now();
    }
  };

  // A Google Chat list for an auto-export account was just imported: export its loads (the
  // import selected them). No "export again?" question and no pop-ups; the upload bot then
  // posts them with its usual checks (ATZ already posted, rates on the board).
  // 🧹 Mass unpost RXO (Daniel 2026-11-28): every RXO posting under this computer's codes comes off
  // the Landstar board, hand-posted too (protected loads stay); waiting RXO exports are set aside.
  // The removal bot does it (bot/mass-unpost.js) and the result shows as a notice.
  const [massUnpostBusy, setMassUnpostBusy] = useState(false);
  // (Mass unpost VAN was removed 2026-12-08: the 🚪 Leaving office button replaced it.)

  // 🧹 Remove all from Landstar, AMERI accounts (Daniel 2026-12-04: "a Remove all button for ATZ
  // Americo"): every posted load of the account goes to this computer's bot, which finds each
  // posting by its details and takes it down. The loads stay in the TMS (not posted any more).
  // Works on the website too: a teammate's TMS hands the list to the bot on their own computer.
  const handleRemoveAllFromLandstar = async account => {
    const posted = (customerOrdersMap[account] || []).filter(load => load?.landstarPosting?.originZip && String(load.status || '').toUpperCase() !== 'BOOKED');
    if (!window.confirm(`Take EVERY AMERI posting under your posting code off the Landstar board?\n\nThat includes AMERI postings the TMS no longer keeps track of (old ones with a rate on DAT). Waiting AMERI export files are set aside so nothing reposts. The loads stay in the TMS; export them again to repost. Booked loads stay. This cannot be undone.`)) return;
    if (posted.length) {
      addToUnpostQueue(posted.map(load => ({ customer: account, loadId: String(load.id), posting: load.landstarPosting })));
      void sendUnpostQueueToBot();
      setCustomerOrdersMap(prev => clearPostedMarks(prev, name => name === account).orders);
    }
    // The bot also clears AMERI postings the TMS no longer tracks (bot/mass-unpost.js, customer 18347;
    // Daniel 2026-12-04: Jorge's old AMERI postings kept their rates on DAT).
    let started = false;
    try {
      const response = await fetch('http://127.0.0.1:47615/mass-unpost', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customer: 'AMERI' }), signal: AbortSignal.timeout(5000)
      });
      started = Boolean((await response.json().catch(() => ({})))?.ok);
    } catch { /* bot not reachable from this page */ }
    // Not reachable from the website (Jorge's Chrome): through the cloud; the bot picks it up within a minute.
    const throughCloud = !started && await sendJobThroughCloud('mass-unpost', { customer: 'AMERI' });
    pushNotice(started
      ? `🧹 Removing every AMERI posting under your code from Landstar. The Landstar bot does it in a few minutes; the loads stay here.`
      : throughCloud
        ? `🧹 Remove all sent to your Landstar bot through the cloud: it starts within a minute and takes every AMERI posting under your code off Landstar. The loads stay here.`
        : `🧹 The Landstar bot is not running, so nothing came off yet. Start it (Start Landstar Bot), then press Remove all again.`, 'warn');
  };

  // 🚪 Leaving office / Back in office (Daniel 2026-12-08: "a button I can push when I leave the office
  // and when I come back"). Leaving: every account except Para (stays up) and SNB (Ivan's, his own code)
  // comes off the Landstar board and is paused; the loads that were up are remembered (awayRepost).
  // Back: those accounts resume and the remembered loads still OPEN export again.
  const [officeBusy, setOfficeBusy] = useState(false);
  const runBotMassUnpost = async customer => {
    // The bot runs one mass unpost at a time: wait for a running one, then for this one's result.
    for (let check = 0; check < 160; check += 1) {
      const reply = await fetch('http://127.0.0.1:47615/mass-unpost', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customer }), signal: AbortSignal.timeout(5000)
      }).then(r => r.json()).catch(() => null);
      if (!reply?.ok && !reply?.queued && !reply?.pending) return { error: 'the Landstar bot is not running' };
      if (reply.queued) {
        for (let wait = 0; wait < 120; wait += 1) {
          await new Promise(resolve => setTimeout(resolve, 15000));
          const status = await fetch(BOT_STATUS_URL, { cache: 'no-store' }).then(r => r.json()).catch(() => null);
          const result = status?.massUnpost?.result;
          if (result && Number(result.requestedAt) === Number(reply.job?.requestedAt)) return result;
        }
        return { error: 'no result after 30 minutes' };
      }
      await new Promise(resolve => setTimeout(resolve, 15000));
    }
    return { error: 'another removal kept the bot busy' };
  };
  const handleLeaveOffice = async () => {
    if (officeBusy) return;
    const accounts = officeAwayAccounts(brokers);
    const posted = officePostedLoads(customerOrdersMap, accounts);
    if (!window.confirm(`🚪 Leaving the office?\n\nEvery load comes off the Landstar board except Para (${posted.length} tracked posting(s), plus any other RXO or AMERI posting under your codes). Those accounts are paused, so nothing exports or reposts by itself. SNB keeps going to Ivan.\n\nPress Back in office when you return: the same loads post again.`)) return;
    setOfficeBusy(true);
    try {
      const nextProfile = { ...profile, rxoPostingStopped: true, awayFromOffice: { at: new Date().toISOString(), accounts },
        pausedPostingAccounts: [...new Set([...pausedPostingAccounts, ...accounts])] };
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
      if (posted.length) {
        addToUnpostQueue(posted);
        void sendUnpostQueueToBot();
      }
      setCustomerOrdersMap(prev => markAwayRepost(prev, accounts).orders);
      pushNotice(`🚪 Leaving the office: ${posted.length} load(s) are coming off Landstar (Para stays up). The bot also clears any other RXO and AMERI posting under your codes.`, 'auto');
      // Postings the TMS does not track (hand-posted, older ones) come off too.
      const results = [];
      for (const customer of ['RXO', 'AMERI']) results.push([customer, await runBotMassUnpost(customer)]);
      pushNotice(`🚪 Leaving the office, cleanup done: ${results.map(([customer, result]) => result.error ? `${customer}: ${result.error}` : `${customer} ${result.removed} removed${result.stillUp ? `, ${result.stillUp} still up` : ''}`).join(' · ')}.`, results.some(([, result]) => result.error || result.stillUp) ? 'warn' : 'auto');
    } catch (error) {
      pushNotice(`🚪 Leaving the office did not finish: ${error.message}`, 'warn');
    } finally {
      setOfficeBusy(false);
    }
  };
  // auto: the time set when leaving has come (profile.awayFromOffice.until, 12/12): no question.
  const handleBackInOffice = (auto = false) => {
    const away = profile.awayFromOffice;
    const accounts = away?.accounts?.length ? away.accounts.filter(name => brokers.includes(name)) : officeAwayAccounts(brokers);
    const ids = backInOfficeIds(customerOrdersMap, accounts);
    const total = Object.values(ids).reduce((sum, list) => sum + list.length, 0);
    if (!auto && !window.confirm(`🏢 Back in the office?\n\n${Object.entries(ids).map(([account, list]) => `${account}: ${list.length} load(s)`).join('\n') || 'No loads to post again.'}\n\nThese ${total} load(s) were up when you left and post again now, one list at a time. Posting turns back on for every paused account.`)) return;
    const nextProfile = { ...profile, rxoPostingStopped: false, pausedPostingAccounts: pausedPostingAccounts.filter(name => !accounts.includes(name)) };
    delete nextProfile.awayFromOffice;
    // 🆕 Start fresh (Daniel 2026-12-12: "Don't post the loads that were up, start fresh from every load and
    // account and DAT on Sunday night"): the old loads nobody is working are cleared out instead of posted
    // again (booked, offered, with a driver, added by hand or flagged needs capacity stay), the accounts
    // resume, and DAT is read fresh; new lists from the customers come in as usual.
    if (away?.fresh) {
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
      // freshAccounts: the accounts whose old loads are cleared (a teammate's own; never shared ones of others).
      const keep = new Set(Array.isArray(away.freshAccounts) ? away.freshAccounts : accounts);
      let cleared = 0;
      setCustomerOrdersMap(prev => Object.fromEntries(Object.entries(prev).map(([account, loads]) => {
        if (!keep.has(account) || !Array.isArray(loads)) return [account, loads];
        const left = loads.filter(load => {
          const old = ['OPEN', 'ON HOLD', 'ENT'].includes(String(load?.status || '').toUpperCase()) && !isDatLoadWorked(load);
          if (old) cleared += 1;
          return !old;
        });
        return [account, left];
      })));
      setTimeout(() => void autoDatRef.current?.(), 5000);
      setTimeout(() => pushNotice(`🆕 Starting fresh: ${cleared} old load(s) cleared from ${accounts.length} account(s), nothing old reposted. DAT is being read again; new customer lists come in as usual.`, 'auto'), 100);
      return;
    }
    if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
    setCustomerOrdersMap(prev => clearAwayRepost(prev, ids));
    Object.entries(ids).forEach(([account, list]) => queueAutoExport(account, { force: true, ids: list }));
    pushNotice(`🏢 Back in the office: ${total} load(s) in ${Object.keys(ids).length} account(s) are posting again.`, 'auto');
  };

  // ⏰ Back by itself at the time set when leaving (Daniel 2026-12-12: "stop all my exports from right now.
  // We could start again tomorrow night at 8:00 PM"): profile.awayFromOffice.until. Only the computer
  // that runs the bots does it, once.
  const backInOfficeRef = useRef(handleBackInOffice);
  backInOfficeRef.current = handleBackInOffice;
  const awayUntil = profile.awayFromOffice?.until || '';
  useEffect(() => {
    if (!awayUntil) return undefined;
    const check = () => {
      // A teammate's TMS is the website (no local bot page): it goes back by itself there too (12/12, Ivan).
      if (Date.now() >= Date.parse(awayUntil) && (canStartBotHere() || !isTmsOwner(userId))) backInOfficeRef.current(true);
    };
    check();
    const timer = setInterval(check, 60 * 1000);
    return () => clearInterval(timer);
  }, [awayUntil]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleMassUnpostRxo = async () => {
    if (massUnpostBusy) return;
    if (!window.confirm('Take ALL your RXO loads off the Landstar board?\n\nHand-posted RXO loads come off too; protected loads stay. Waiting RXO export files are set aside so nothing reposts. This cannot be undone.')) return;
    setMassUnpostBusy(true);
    try {
      const response = await fetch('http://127.0.0.1:47615/mass-unpost', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customer: 'RXO' })
      });
      const reply = await response.json();
      if (!response.ok) throw new Error(reply.error || 'the bot refused');
      const job = reply.job || reply.pending;
      pushNotice(`🧹 Mass unpost RXO ${reply.queued ? 'started' : 'is already running'}: the removal bot takes the loads down in a few minutes.`, 'auto');
      // Wait for the removal bot's result (up to 30 minutes).
      for (let check = 0; check < 120; check += 1) {
        await new Promise(resolve => setTimeout(resolve, 15000));
        const status = await fetch(BOT_STATUS_URL, { cache: 'no-store' }).then(r => r.json()).catch(() => null);
        const result = status?.massUnpost?.result;
        if (result && job && Number(result.requestedAt) === Number(job.requestedAt)) {
          if (!result.error) {
            // Nothing RXO is on the board now: RXO stops posting and its loads lose their posted marks.
            saveRxoPostingStopped(true);
            setCustomerOrdersMap(prev => clearPostedMarks(prev, isDanielsChatAccount).orders);
          }
          pushNotice(result.error
            ? `🧹 Mass unpost RXO failed: ${result.error}`
            : `🧹 Mass unpost RXO done: ${result.removed} of ${result.found} posting(s) removed; still on the board: ${result.stillUp}${result.held ? `; ${result.held} waiting export file(s) set aside in Downloads\landstar-held-rxo` : ''}.`, result.error || result.stillUp ? 'warn' : 'auto');
          return;
        }
      }
      pushNotice('🧹 Mass unpost RXO: no result after 30 minutes. Check that the removal bot is running.', 'warn');
    } catch (error) {
      pushNotice(`🧹 Mass unpost RXO could not start: ${error.message}. Is the Landstar bot running?`, 'warn');
    } finally {
      setMassUnpostBusy(false);
    }
  };

  // ▶ Resume RXO (Daniel 2026-11-28): RXO posts again. The open loads of the RXO lists that export
  // by themselves (Flat, Reefer, Haz, Panels; VAN stays yours to export) go out one list at a time.
  // Their posted marks are cleared first: after a mass unpost none of them is on Landstar.
  const handleResumeRxo = () => {
    const accounts = brokers.filter(name => isChatAutoExportAccount(name));
    const counts = countOpenLoads(customerOrdersMap, accounts);
    const total = counts.reduce((sum, item) => sum + item.open, 0);
    if (!window.confirm(`Start posting RXO again?\n\n${counts.map(item => `${item.account}: ${item.open} open load(s)`).join('\n')}\n\n${total} load(s) export now, one list at a time; new RXO lists from Google Chat post by themselves again. RXO VAN stays yours to export. The files set aside earlier (Downloads\\landstar-held-rxo) are not used: fresh files are made from today's lists.`)) return;
    saveRxoPostingStopped(false);
    setCustomerOrdersMap(prev => clearPostedMarks(prev, isDanielsChatAccount).orders);
    setFilter('OPEN');
    accounts.forEach(account => queueAutoExport(account, { force: true }));
    pushNotice(`▶ RXO posting is back on: exporting ${accounts.length} RXO list(s) (${total} open loads), one at a time.`, 'auto');
  };

  const handleAutoExport = async () => {
    if (exportGuard.running) return false;
    exportGuard.running = true;
    try {
      await runExportToLandstar({ quiet: true });
      return true;
    } finally {
      exportGuard.running = false;
      exportGuard.finishedAt = Date.now();
    }
  };

  // options.quiet (automatic exports of Google Chat lists, Daniel 2026-11-27): messages show as
  // TMS notices instead of pop-ups, so the export never waits for a click.
  // options.booking ({ customer, load, messages, beforeSave }; Daniel 2026-12-10: "Make Book Load post
  // the load first when it isn't on Landstar"): posts that one BOOKED load, whatever account, filter or
  // check marks are on screen, like a load checked and exported by hand. What it would say goes into
  // booking.messages (the reason when the load cannot be posted) instead of pop-ups. beforeSave(posting)
  // hands the booking to the bot before the file is sent. Returns { ok: true, posting } once the file
  // went to the bot.
  const runExportToLandstar = async (options = {}) => {
    const booking = options.booking || null;
    const exportBroker = booking ? booking.customer : selectedBroker;
    const brokerOrders = booking ? [booking.load] : orders;
    const checkedIds = booking ? [selectionKey(exportBroker, booking.load.id)] : selectedIds;
    const say = message => {
      if (booking) booking.messages.push(String(message).replace(/\s*\n+\s*/g, ' ').trim());
      else if (options.quiet) pushNotice(`🚀 Auto-export: ${String(message).replace(/\s*\n+\s*/g, ' ')}`, noticeLevel(message) === 'warn' ? 'warn' : 'auto');
      else notify(message);
    };
    try {
      await loadXlsx();
    } catch (error) {
      say(`The spreadsheet part of the TMS could not load (${error.message}). Check the connection and export again.`);
      return;
    }
    if (!booking) setExportErrorIds([]);
    const exportPhone = profile.phone.replace(/\D/g, '');
    // UPS never posts (Daniel 2026-12-03: "do not export any UPS loads"). The list still imports.
    if (isUpsAccount(normalizeCustomerName(exportBroker))) {
      say('UPS loads are not exported to Landstar (turned off by Daniel on 12/03). The list still imports.');
      return;
    }
    const exportVisibilityGroup = profile.visibilityGroup.trim().toUpperCase();
    if (exportPhone.length !== 10 || !profile.postingCode.trim() || !exportVisibilityGroup) {
      say('Open ⚙ My Settings and enter your 10-digit phone number, posting code and visibility group before exporting.');
      if (!booking) openProfileSettings();
      return;
    }
    // Export everything on the current list, including loads already exported
    // (ENT) — re-posting the same loads to Landstar is allowed. Loads not on
    // the list are untouched; exported loads are (re)marked ENT below.
    // Loads taken off Landstar (🚫 Covered) are never posted again.
    // Posted loads now stay OPEN (Daniel 2026-11-27), so with nothing checked only loads not
    // posted yet go out; checked loads export even when already posted (a deliberate repost).
    // An automatic export (options.quiet) sends the whole account, whatever filter is on screen
    // (Daniel 2026-12-02: the Today filter was on, so a UPS re-export sent 3 of 130 loads).
    const exportScope = options.quiet ? brokerOrders : filteredOrders;
    // A checked load that was removed from Landstar (removal finished) is posted again on purpose;
    // one still waiting on the removal bot stays out.
    const checkedLoads = checkedIds.length > 0 ? brokerOrders.filter(o => checkedIds.includes(selectionKey(exportBroker, o.id))) : [];
    const removalPendingCount = checkedLoads.filter(o => o.landstarRemoval && !isRemovalFinished(o.landstarRemoval)).length;
    const candidateLoads = (checkedIds.length > 0
      ? checkedLoads.filter(o => !o.landstarRemoval || isRemovalFinished(o.landstarRemoval))
      // Exported loads that are off the board again (taken down by a mass unpost, Daniel 2026-12-02:
      // "Why is it just not exporting all my loads when I removed all my RXO loads") count as not posted.
      : exportScope.filter(o => (!o.landstarExportedAt || o.landstarOffBoardAt) && !o.landstarRemoval));
    // Booked loads already have a truck; never post them to the Landstar board. (Only Book Load
    // itself posts one, so that its truck can be assigned: options.booking.)
    const unbookedLoads = booking ? candidateLoads : candidateLoads.filter(o => o.status !== 'BOOKED');
    const skippedBookedCount = candidateLoads.length - unbookedLoads.length;
    // RXO ATZ van loads picking up in skipped states are never posted.
    const notRxoSkipped = unbookedLoads.filter(o => !isRxoSkippedVanLoad(exportBroker, o));
    const skippedRxoVanCount = unbookedLoads.length - notRxoSkipped.length;
    // RXO ATZ loads that pick up and deliver in the same city are never posted.
    const notSameCity = notRxoSkipped.filter(o => !isRxoSameCityLoad(exportBroker, o));
    const skippedSameCityCount = notRxoSkipped.length - notSameCity.length;
    // Loads to or from Mexico are never posted.
    const notMexicoOnly = notSameCity.filter(o => !isMexicoLoad(o));
    const skippedMexicoCount = notSameCity.length - notMexicoOnly.length;
    // Hazmat out of New Philadelphia, OH is never posted, by anyone (Daniel 2026-12-15; src/app/importRules.js).
    const notMexico = notMexicoOnly.filter(o => !isBlockedHazmatOrigin(o, exportBroker));
    if (notMexicoOnly.length > notMexico.length) pushNotice(`${notMexicoOnly.length - notMexico.length} hazmat load(s) out of New Philadelphia, OH were left out: Landstar does not allow posting them.`, 'warn');
    // Intermodal ("INT") and oversized equipment is never posted.
    // RXO power-only loads are UPS loads and never post (Daniel 2026-12-03 "do not export any UPS
    // loads"; 2026-12-07: a chat file labeled "panels" held 59 power-only loads and the Panels list
    // auto-exported them), whichever RXO list they landed in.
    const rxoAccount = /^RXO2429200/.test(accountKey(exportBroker));
    const isRxoPowerOnly = o => rxoAccount && getLandstarEquipmentCode(o.eCode) === 'POWR';
    const notPowerOnly = notMexico.filter(o => !isRxoPowerOnly(o));
    const skippedPowerOnlyCount = notMexico.length - notPowerOnly.length;
    const notSkippableEquipment = notPowerOnly.filter(o => !isSkippableEquipment(o.eCode));
    const skippedEquipmentExportCount = notPowerOnly.length - notSkippableEquipment.length;
    // AMERI (Daniel 2026-12-04): a lane not on the rate sheet stays at $0 and only goes out when you
    // check it and export it by hand. With nothing checked, $0 AMERI loads are left out.
    const ameriAccount = isAmeriCustomer(exportBroker);
    // A DAT rate on an AMERI load counts as no rate (Daniel 2026-12-07: #1214BAT1 Colony -> Baton Rouge
    // was imported with a $5,963 DAT rate minutes before the $0 rule and posted at it).
    const ameriUnpriced = load => ameriAccount && (isAmeriDatRate(load) || !(Number(String(load.rateInput ?? '').replace(/[$,]/g, '')) > 0));
    // Nolan (Daniel 2026-12-09): a load with no rate on DAT stays at $0 and is never exported until you type a rate.
    const nolanUnpriced = load => isNolanAccount(exportBroker) && !(Number(String(load.rateInput ?? '').replace(/[$,]/g, '')) > 0);
    // RXO (Daniel 2026-12-10): DAT loads with no reference ID (RXO order number) are never exported.
    const withReference = notSkippableEquipment.filter(o => !(rxoAccount && isDatLoadWithoutReference(o)));
    const skippedNoReferenceCount = notSkippableEquipment.length - withReference.length;
    const pricedLoads = withReference.filter(o => !nolanUnpriced(o));
    const skippedNolanNoRateCount = withReference.length - pricedLoads.length;
    const loadsToExport = checkedIds.length > 0 ? pricedLoads : pricedLoads.filter(o => !ameriUnpriced(o));
    const skippedAmeriNoRateCount = pricedLoads.length - loadsToExport.length;
    if (skippedNolanNoRateCount) pushNotice(`${skippedNolanNoRateCount} Nolan load(s) with no rate were left out: type a rate to export them.`, 'info');

    if (loadsToExport.length === 0 && checkedIds.length === 0 && exportScope.some(o => o.landstarExportedAt && !o.landstarOffBoardAt)) {
      pushNotice('Nothing new to export: every open load on this list is already posted on Landstar. Check loads to post them again.', 'auto');
      return;
    }
    if (loadsToExport.length === 0) {
      say(skippedNolanNoRateCount && !skippedBookedCount ? `Nothing to export: ${skippedNolanNoRateCount} Nolan load(s) have no rate. Type a rate to export them.` : removalPendingCount || skippedNoReferenceCount || skippedBookedCount || skippedRxoVanCount || skippedSameCityCount || skippedMexicoCount || skippedEquipmentExportCount || skippedAmeriNoRateCount || skippedPowerOnlyCount
        ? `Nothing to export: ${[
          removalPendingCount && `${removalPendingCount} load(s) still being removed from Landstar by the bot`,
          skippedPowerOnlyCount && `${skippedPowerOnlyCount} RXO power-only (UPS) load(s)`,
          skippedNoReferenceCount && `${skippedNoReferenceCount} RXO DAT load(s) with no reference ID`,
          skippedBookedCount && `${skippedBookedCount} booked load(s)`,
          skippedRxoVanCount && `${skippedRxoVanCount} RXO van load(s) picking up in WI, IN, OH, MI, MN, SD, ND, UT or ID`,
          skippedSameCityCount && `${skippedSameCityCount} RXO load(s) picking up and delivering in the same city`,
          skippedMexicoCount && `${skippedMexicoCount} load(s) to or from Mexico`,
          skippedEquipmentExportCount && `${skippedEquipmentExportCount} intermodal (INT) or oversized load(s)`,
          skippedAmeriNoRateCount && `${skippedAmeriNoRateCount} AMERI load(s) with no rate (lane not on the rate sheet: check them and export to post at $0)`
        ].filter(Boolean).join(' and ')} are not exported to Landstar.`
        : 'No loads selected for export!');
      return;
    }

    // Make sure each exported load has a driver inquiry link (shown under its comment box,
    // for texting or pasting into BCO Posting Comments). It is NOT sent in column AA:
    // Landstar rejects any non-standard comment there. A failure never blocks the export.
    let inquiryTokens = new Map();
    let inquiryLinkError = '';
    try {
      // A booked load needs no driver link.
      inquiryTokens = booking ? new Map() : await ensureInquiryLinks(exportBroker, loadsToExport);
    } catch (error) {
      console.error('Could not create driver links for the export:', error);
      inquiryLinkError = describeLinkError(error);
    }
    const reExportCount = loadsToExport.filter(o => o.status === 'ENT').length;

    const normalizedBroker = normalizeCustomerName(exportBroker).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const customerIdVal = normalizedBroker.includes('593772')
      ? '593772'
      : normalizedBroker.includes('1522166')
        ? '1522166'
        : isRxoCustomer(exportBroker)
          ? '2429200'
          : (String(exportBroker).match(/\b\d{5,8}\b/)?.[0] || '9999999');
    const isChCustomer = isCh593772Customer(exportBroker);
    const allowMissingMiles = isChCustomer;
    let zipModule = null;
    try {
      zipModule = await import('./lib/zipcodesLite.js');
    } catch (error) {
      console.error('Could not load offline ZIP location data for the Landstar export:', error);
      say('Could not load the offline ZIP location data needed for the Landstar export.');
      return;
    }
    const zipData = zipModule.default || zipModule;
    const lookupZip = zip => zipData.codes?.[zip] || null;
    const lookupCityState = makeCityStateLookup(zipData);
    let representativeZipCount = 0;
    const representativeZipExamples = [];

    const validationErrors = [];
    const exportEntries = [];
    const earliestPickupSerial = getEarliestPickupSerial();
    const movedPickupStarts = [];
    const movedDeliveryEnds = [];
    loadsToExport.forEach(ord => {
      const rowErrors = [];
      const originState = String(ord.origSt || '').trim().toUpperCase();
      const destinationState = String(ord.destSt || '').trim().toUpperCase();
      const fuelSurchargeRate = getFuelSurchargeRate(profile.fuelSurcharge, originState);
      const originCountry = getCountryForRegion(originState);
      const destinationCountry = getCountryForRegion(destinationState);
      // A ZIP that lost its leading zero in an Excel list ("1581" for Westboro, MA 01581) gets it back
      // when that ZIP is in the load's state (src/lib/usZip.js; Daniel 2026-12-10). Before, such a load
      // was posted with a ZIP guessed from its city: often another ZIP of that city, and for Westboro
      // one Landstar rejects.
      const usZip = (value, state) => toExportUsZip(value, state, lookupZip);
      const enteredOriginZip = originCountry === 'CA'
        ? (isAirportName(ord.origCity) ? '' : normalizeCanadianPostalCode(ord.origZip))
        : usZip(ord.origZip, originState);
      const enteredDestinationZip = destinationCountry === 'CA'
        ? (isAirportName(ord.destCity) ? '' : normalizeCanadianPostalCode(ord.destZip))
        : usZip(ord.destZip, destinationState);
      const enteredOriginLocation = originCountry === 'US' && enteredOriginZip.length === 5
        ? lookupZip(enteredOriginZip)
        : null;
      const enteredDestinationLocation = destinationCountry === 'US' && enteredDestinationZip.length === 5
        ? lookupZip(enteredDestinationZip)
        : null;
      const originLocation = enteredOriginLocation || (originCountry === 'US' ? lookupCityState(ord.origCity, originState) : null);
      const destinationLocation = enteredDestinationLocation || (destinationCountry === 'US' ? lookupCityState(ord.destCity, destinationState) : null);
      const originZip = originCountry === 'CA'
        ? enteredOriginZip || lookupCanadianPostalCode(withoutAirport(ord.origCity), originState)
        : toLandstarZip(originLocation?.zip || (enteredOriginLocation ? enteredOriginZip : ''));
      const destinationZip = destinationCountry === 'CA'
        ? enteredDestinationZip || lookupCanadianPostalCode(withoutAirport(ord.destCity), destinationState)
        : toLandstarZip(destinationLocation?.zip || (enteredDestinationLocation ? enteredDestinationZip : ''));
      // A ZIP found from the city name means the postal spelling matched, so send that spelling to Landstar.
      // When a ZIP was entered directly, still correct the city to the ZIP's postal spelling when it is
      // clearly the same place (spacing/punctuation only, e.g. "McCordsville" -> "Mc Cordsville");
      // otherwise flag the mismatch below so Landstar's city/ZIP lookup does not reject the posting.
      const normalizeCityName = name => String(name || '').toUpperCase()
        .replace(/\bST\b\.?/g, 'SAINT').replace(/\bMT\b\.?/g, 'MOUNT').replace(/\bFT\b\.?/g, 'FORT')
        .replace(/[^A-Z0-9]/g, '');
      const cityMatchesPostalCity = (city, location) =>
        Boolean(location?.city) && normalizeCityName(city) === normalizeCityName(location.city);
      // An entered ZIP always wins: export its postal city and state (see getExportPlace).
      const originPlace = getExportPlace(ord.origCity, originState, enteredOriginLocation);
      const destinationPlace = getExportPlace(ord.destCity, destinationState, enteredDestinationLocation);
      // Canada: the full city name the postal lookup matched ("BURLINGT" -> "BURLINGTON").
      const originCanadaCity = originCountry === 'CA' && !enteredOriginZip ? findCanadianPlace(withoutAirport(ord.origCity), originState)?.city : '';
      const destinationCanadaCity = destinationCountry === 'CA' && !enteredDestinationZip ? findCanadianPlace(withoutAirport(ord.destCity), destinationState)?.city : '';
      const originCity = toLandstarCity(
        originCanadaCity || (originPlace.fromZip
          ? originPlace.city
          : originLocation?.city || cityMatchesPostalCity(ord.origCity, originLocation)
            ? originLocation.city
            : getLandstarCity(ord.origCity, originLocation))
      );
      const destinationCity = toLandstarCity(
        destinationCanadaCity || (destinationPlace.fromZip
          ? destinationPlace.city
          : destinationLocation?.city || cityMatchesPostalCity(ord.destCity, destinationLocation)
            ? destinationLocation.city
            : getLandstarCity(ord.destCity, destinationLocation))
      );
      const originStateMatchesZip = originPlace.fromZip || !ord.origSt || !originLocation || originState === originLocation.state;
      const destinationStateMatchesZip = destinationPlace.fromZip || !ord.destSt || !destinationLocation || destinationState === destinationLocation.state;
      const originZipWasResolved = !enteredOriginLocation && Boolean(originLocation);
      const destinationZipWasResolved = !enteredDestinationLocation && Boolean(destinationLocation);
      if (originZipWasResolved) representativeZipCount += 1;
      if (destinationZipWasResolved) representativeZipCount += 1;
      if ((originZipWasResolved || destinationZipWasResolved) && representativeZipExamples.length < 5) {
        representativeZipExamples.push(
          `${ord.id}: ${originZipWasResolved ? `${originCity}, ${originState} ${originZip}` : ''}${originZipWasResolved && destinationZipWasResolved ? ' → ' : ''}${destinationZipWasResolved ? `${destinationCity}, ${destinationState} ${destinationZip}` : ''}`
        );
      }
      const puParts = splitScheduleRange(ord.pickupTime);
      const delParts = splitScheduleRange(ord.deliveryTime);
      // UPS: fixed windows, pickup 00:00-23:00 and delivery 01:00-23:59 (src/app/upsRules.js).
      const upsAccount = isUpsAccount(normalizeCustomerName(exportBroker));
      let upsTimes = upsAccount ? upsSchedule(toExcelDateTime(puParts[0]), toExcelDateTime(delParts[0])) : null;
      let pickupThru = upsTimes ? upsTimes.pickupThru : toExcelDateTime(puParts[1] || puParts[0], puParts[0]);
      const pickupWindow = adjustPickupWindow(upsTimes ? upsTimes.pickupFrom : toExcelDateTime(puParts[0]), pickupThru, earliestPickupSerial);
      const pickupFrom = pickupWindow.from;
      // A single pickup time (no range) makes start == end, a zero-width window Landstar
      // rejects. Widen it by one minute so the posting is accepted (was one hour; Daniel 2026-12-08:
      // "every time you assign a driver Landstar always adds an hour to the appointment time").
      if (pickupFrom !== null && pickupThru !== null && pickupThru <= pickupFrom) {
        pickupThru = oneMinuteAfter(pickupFrom);
      }
      if (pickupWindow.moved) movedPickupStarts.push(ord.id);
      upsTimes = upsDeliveryAfterPickup(upsTimes, pickupFrom);
      let deliveryFrom = upsTimes ? upsTimes.deliveryFrom : toExcelDateTime(delParts[0]);
      let deliveryThru = upsTimes ? upsTimes.deliveryThru : toExcelDateTime(delParts[1] || delParts[0], delParts[0]);
      const sameTimeDelivery = upsTimes ? { moved: false } : adjustSameTimeDelivery(toExcelDateTime(puParts[0]), pickupThru, deliveryFrom, deliveryThru, normalizeMilesValue(ord.miles));
      if (sameTimeDelivery.moved) { deliveryFrom = sameTimeDelivery.from; deliveryThru = sameTimeDelivery.thru; movedDeliveryEnds.push(ord.id); }
      // Same zero-width guard on the delivery side (one minute: the appointment time stays as is).
      if (deliveryFrom !== null && deliveryThru !== null && deliveryThru <= deliveryFrom) {
        deliveryThru = oneMinuteAfter(deliveryFrom);
      }
      // Landstar needs the delivery to end after the pickup ends (2026-11-27 rejected load).
      const deliveryEnd = adjustDeliveryEnd(pickupThru, deliveryThru);
      if (deliveryEnd.moved) { deliveryThru = deliveryEnd.thru; movedDeliveryEnds.push(ord.id); }
      const equipment = getLandstarEquipmentCode(ord.eCode);
      const commodity = getLoadCommodity(ord);
      const miles = Number(normalizeMilesValue(ord.miles));
      // UPS loads all post at 42,000 lbs (Daniel 2026-12-02); the list shows 2 lbs on many.
      const weight = upsAccount ? UPS_WEIGHT : parseWeightPounds(ord.weight);
      const quotedRate = ameriAccount && isAmeriDatRate(ord) ? 0 : rateNumber(ord.rateInput);
      // RXO ATZ van loads priced from DAT post under the DAT rate (see getRxoAtzDatVanDiscount).
      const rate = quotedRate - getRxoAtzDatVanDiscount(exportBroker, ord, quotedRate);
      const postingCode = String(ord.postingCode || profile.postingCode).trim().toUpperCase();
      const visibilityCode = exportVisibilityGroup;
      const brokerable = getLandstarBrokerable(exportBroker, ord);
      const today = new Date();
      const todaySerial = (Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) - Date.UTC(1899, 11, 30)) / 86400000;

      if (!isValidPostingCode(postingCode)) rowErrors.push('posting code must be 1 to 10 characters (check this load or My Settings)');
      if (!ord.origCity && !originPlace.fromZip) rowErrors.push('origin city');
      if (!originPlace.fromZip && (!originState || !stateCodes.has(originState))) rowErrors.push('origin state/province');
      if (originCountry === 'CA' && !originZip) rowErrors.push('valid Canadian origin postal code');
      if (!originStateMatchesZip) rowErrors.push(`origin state must match ZIP ${originZip} (${originLocation.state})`);
      if (!ord.destCity && !destinationPlace.fromZip) rowErrors.push('destination city');
      if (!destinationPlace.fromZip && (!destinationState || !stateCodes.has(destinationState))) rowErrors.push('destination state/province');
      if (destinationCountry === 'CA' && !destinationZip) rowErrors.push('valid Canadian destination postal code');
      if (!destinationStateMatchesZip) rowErrors.push(`destination state must match ZIP ${destinationZip} (${destinationLocation.state})`);
      if (pickupFrom === null || pickupThru === null) {
        rowErrors.push(`pickup date/time (current value "${ord.pickupTime || ''}" — use MM/DD/YYYY HHMM - HHMM)`);
      }
      else if (pickupWindow.ended) rowErrors.push('pickup window has already ended (Landstar only accepts a pickup that is still open)');
      else if (pickupThru < pickupFrom) rowErrors.push('pickup end must be after pickup start');
      if (deliveryFrom === null || deliveryThru === null) rowErrors.push('delivery date and time');
      else if (deliveryThru < todaySerial) rowErrors.push('delivery end date cannot be in the past');
      else if (deliveryThru < deliveryFrom) rowErrors.push('delivery end must be after delivery start');
      if (pickupFrom !== null && deliveryFrom !== null && deliveryFrom <= pickupFrom) {
        rowErrors.push('delivery start must be later than pickup start');
      }
      if (!equipment) rowErrors.push('valid equipment');
      const equipment2 = getLandstarExportEquipment2(exportBroker, ord, profile.postingCode, getCustomerRules(profile.customerRules, exportBroker));
      const equipmentChoices = [equipment, equipment2, ord.equipment3].filter(Boolean);
      if (new Set(equipmentChoices).size !== equipmentChoices.length) rowErrors.push('distinct equipment choices (remove duplicate alternates)');
      if (equipment === 'D-LG' && equipmentChoices.includes('D-ST')) rowErrors.push('liftgate-required loads cannot offer D-ST as an alternate');
      if (!['CGAPP', 'HAZMAT', 'CHEM'].includes(commodity)) rowErrors.push('valid commodity');
      if (!allowMissingMiles && !(miles > 0)) rowErrors.push('miles');
      if (weight === null || weight > 999999) {
        rowErrors.push('weight (enter whole pounds from 1 to 999,999)');
      }
      // CH's bin rate and a Circle list rate post as they are, $0 included.
      const isChBinRate = ((isChCustomer && ord.rateSource === 'customer-bin') || ord.rateSource === 'customer-list')
        && String(ord.rateInput ?? '').trim() !== '' && Number.isFinite(rate) && rate >= 0;
      // An AMERI load checked and exported by hand with no rate posts at $0 (Daniel 2026-12-04).
      const isAmeriZeroByHand = ameriAccount && checkedIds.length > 0 && !(rate > 0);
      if (!isChBinRate && !isAmeriZeroByHand && (!(rate > 0) || !['user-entered', 'dat-screenshot', 'dat-api'].includes(ord.rateSource))) {
        rowErrors.push('rate (enter a current DAT quote or import one via DAT API/screenshot)');
      }

      if (rowErrors.length) {
        validationErrors.push(`Order ${ord.id}: ${rowErrors.join(', ')}`);
        return;
      }

      // Fuel goes on the posting as its own flat amount and the Rate is the linehaul, so the total
      // stays the same (Daniel 2026-12-05: $1,106 = $657.78 linehaul + $448.22 fuel). Fuel = the
      // origin region's $/mile (My Settings) x the load's miles. Carrier Amt stays the total.
      const fuelAmount = fuelSurchargeRate > 0 && miles > 0 && rate > 0
        ? Math.round(fuelSurchargeRate * miles * 100) / 100 : 0;
      // AMERI posts its whole amount as the Rate, no fuel (Daniel 12/17: an approved carrier booked on it is paid its own amount
      // with no fuel, so there is no fuel to take off when he assigns one).
      const postsFuel = !ameriAccount && fuelAmount > 0 && rate - fuelAmount >= 1;
      const linehaulRate = postsFuel ? Math.round((rate - fuelAmount) * 100) / 100 : rate;

      exportEntries.push({ ord, record: {
        "Customer ID(Required)": customerIdVal,
        // A customer's own call-back phone (customer rules, 12/13: NOLAN with AHP's phone), else My Settings.
        "Posting Call Back 10 Digits Phone Number": getCustomerRules(profile.customerRules, exportBroker).callbackPhone || exportPhone,
        "Origin City": originCity,
        "Origin Zipcode(Required)": originZip,
        "Origin State": originPlace.state,
        "Origin Country(Required)": originCountry,
        "Destination City": destinationCity,
        "Destination Zipcode(Required)": destinationZip,
        "Destination State": destinationPlace.state,
        "Destination Country(Required)": destinationCountry,
        "Pickup Date (From)(Required)": pickupFrom,
        "Pickup Date (Thru)(Required)": pickupThru,
        "Delivery Date (From)(Required)": deliveryFrom,
        "Delivery Date (Thru)(Required)": deliveryThru,
        "Load Posting Code": postingCode,
        "Visibility Code": visibilityCode,
        "Bill as Miles": allowMissingMiles && !(miles > 0) ? '' : miles,
        "Equipment 1(Required)": equipment,
        "Equipment 2": equipment2,
        "Equipment 3": ord.equipment3 || "",
        "Weight(Required)": weight ?? '',
        "Rate Type(Required)": "Flat Rate",
        "Rate(Required)": linehaulRate,
        "Commodity": getLandstarCommodityValue(commodity),
        "Brokerable": brokerable,
        "Carrier Amt": getLandstarCarrierAmount(exportBroker, rate),
        "Carrier Load Alerts": getLandstarCarrierLoadAlerts(exportBroker),
        // The Landstar template has no Team column; team is set through this attribute.
        "Load Attributes": [isHazmatLoad(ord) && 'Hazmat', isTeamLoad(ord) && 'Team Required'].filter(Boolean).join(', '),
        "Comments": getLandstarExportComment(ord),
        "Fuel Surcharge Rate Type": postsFuel ? 'Flat Rate' : '',
        "Fuel Surcharge": postsFuel ? fuelAmount : '',
        "Team": isTeamLoad(ord) ? 'true' : 'false'
      } });
    });

    const failedIds = validationErrors
      .map(error => error.match(/^Order\s+([^:]+):/)?.[1])
      .filter(Boolean);
    if (failedIds.length && !booking) {
      setExportErrorIds(failedIds);
      const firstFailedOrder = loadsToExport.find(order => failedIds.includes(String(order.id)));
      if (firstFailedOrder) setSelectedOrder(firstFailedOrder);
    }

    const hasAllZips = record => Boolean(record['Origin Zipcode(Required)'] && record['Destination Zipcode(Required)']);
    const missingZipEntries = exportEntries.filter(({ record }) => !hasAllZips(record));
    const readyEntries = exportEntries.filter(({ record }) => hasAllZips(record));
    // New loads first (Daniel 2026-12-10, "make my exports go faster"): loads not on Landstar yet fill
    // the first files, which the posting bot sends first; loads already live there (a refresh) follow.
    // At 11:17 that day 536 of 721 REEFER loads were already posted, and the 170 new ones were spread
    // through all 29 files.
    readyEntries.sort((a, b) => Number(isLiveOnLandstar(a.ord)) - Number(isLiveOnLandstar(b.ord)));
    // Export errors stay on the load until it exports (they used to vanish on reload).
    const exportErrorsById = new Map();
    validationErrors.forEach(error => {
      const id = error.match(/^Order\s+([^:]+):/)?.[1];
      if (id) exportErrorsById.set(String(id).trim(), error.replace(/^Order\s+[^:]+:\s*/, ''));
    });
    missingZipEntries.forEach(({ ord }) => exportErrorsById.set(String(ord.id), 'No ZIP code found. Enter the origin or destination ZIP.'));
    const exportErrorAt = new Date().toISOString();
    const withExportErrors = loads => loads.map(load => (exportErrorsById.has(String(load.id))
      ? { ...load, exportError: { message: exportErrorsById.get(String(load.id)), at: exportErrorAt } }
      : load));

    if (!readyEntries.length) {
      const problems = [];
      if (validationErrors.length) {
        const visibleErrors = validationErrors.slice(0, 10).join('\n');
        const additionalCount = validationErrors.length - 10;
        problems.push(`Landstar-required load data needs correction:\n\n${visibleErrors}${additionalCount > 0 ? `\n…and ${additionalCount} more load(s).` : ''}`);
      }
      if (missingZipEntries.length) {
        problems.push(`No ZIP code could be found for ${missingZipEntries.length} load${missingZipEntries.length === 1 ? '' : 's'}, and Landstar needs a ZIP to fill in the state. Enter the ZIP in the load's Origin or Destination ZIP field, then export again:\n\n${missingZipEntries.slice(0, 10).map(({ record }) => `${record['Origin City'] || ''} → ${record['Destination City'] || ''}`).join('\n')}`);
      }
      say(`No loads could be exported.\n\n${problems.join('\n\n')}`);
      if (exportErrorsById.size) {
        const latestOrders = paramountLatest.map || customerOrdersMap;
        const withErrors = { ...latestOrders, [exportBroker]: withExportErrors(latestOrders[exportBroker] || brokerOrders) };
        persistAppData(brokers, withErrors);
        setCustomerOrdersMap(prev => ({ ...prev, [exportBroker]: withExportErrors(prev[exportBroker] || []) }));
      }
      return;
    }

    const exportData = readyEntries.map(({ record }) => record);
    const exportedIds = new Set(readyEntries.map(({ ord }) => String(ord.id)));
    const exportBlobs = [];
    try {
      const templateResponse = await fetch(`${import.meta.env.BASE_URL}landstar-bulk-template.xlsx`);
      if (!templateResponse.ok) {
        throw new Error(`Template download returned HTTP ${templateResponse.status}.`);
      }
      const templateBytes = await templateResponse.arrayBuffer();
      // Same-ZIP loads go in a file by themselves (src/app/exportChunks.js).
      for (const chunkData of landstarExportChunks(exportData, landstarExportChunkSize)) {
      const workbook = XLSX.read(templateBytes, { type: 'array' });
      const worksheet = workbook.Sheets.Loads;
      if (!worksheet) throw new Error('The Landstar template does not contain its required Loads sheet.');

      const range = XLSX.utils.decode_range(worksheet['!ref']);
      const headers = Array.from({ length: range.e.c + 1 }, (_, column) =>
        worksheet[XLSX.utils.encode_cell({ r: 0, c: column })]?.v
      );
      const normalizeHeader = header => String(header || '').replace(/[\r\n]/g, '').trim().toLowerCase();
      ['Origin State', 'Destination State'].forEach(header => {
        if (!headers.some(existing => normalizeHeader(existing) === normalizeHeader(header))) {
          headers.push(header);
        }
      });
      if (!headers.some(existing => normalizeHeader(existing) === 'team')) {
        headers.push('Team');
      }
      range.e.c = headers.length - 1;
      const headerIndexes = new Map(headers.map((header, index) => [normalizeHeader(header), index]));
      const requiredHeaders = ['Customer ID(Required)', 'Origin City', 'Load Posting Code', 'Commodity'];
      const missingHeaders = requiredHeaders.filter(header => !headerIndexes.has(normalizeHeader(header)));
      if (missingHeaders.length) {
        throw new Error(`The supplied Landstar template is missing required columns: ${missingHeaders.join(', ')}.`);
      }

      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(templateBytes);
      const mainNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
      const documentRelationshipsNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
      const packageRelationshipsNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
      const parser = new DOMParser();
      const serializer = new XMLSerializer();
      const parseXml = (xml, partName) => {
        const document = parser.parseFromString(xml, 'application/xml');
        if (document.getElementsByTagName('parsererror').length) {
          throw new Error(`The Landstar template contains invalid XML in ${partName}.`);
        }
        return document;
      };
      const workbookDocument = parseXml(
        await zip.file('xl/workbook.xml').async('string'),
        'xl/workbook.xml'
      );
      const relationshipsDocument = parseXml(
        await zip.file('xl/_rels/workbook.xml.rels').async('string'),
        'xl/_rels/workbook.xml.rels'
      );
      const loadsSheet = Array.from(workbookDocument.getElementsByTagNameNS(mainNamespace, 'sheet'))
        .find(sheet => sheet.getAttribute('name') === 'Loads');
      const relationshipId = loadsSheet?.getAttributeNS(documentRelationshipsNamespace, 'id');
      const loadsRelationship = Array.from(
        relationshipsDocument.getElementsByTagNameNS(packageRelationshipsNamespace, 'Relationship')
      ).find(relationship => relationship.getAttribute('Id') === relationshipId);
      if (!loadsRelationship) throw new Error('Could not locate the Loads worksheet in the Landstar template.');

      const worksheetTarget = loadsRelationship.getAttribute('Target');
      const worksheetPath = worksheetTarget.startsWith('/')
        ? worksheetTarget.slice(1)
        : `xl/${worksheetTarget}`;
      const worksheetFile = zip.file(worksheetPath);
      const sharedStringsFile = zip.file('xl/sharedStrings.xml');
      if (!worksheetFile || !sharedStringsFile) {
        throw new Error('The Landstar template is missing its Loads worksheet or shared-string table.');
      }

      const worksheetDocument = parseXml(await worksheetFile.async('string'), worksheetPath);
      const sharedStringsDocument = parseXml(
        await sharedStringsFile.async('string'),
        'xl/sharedStrings.xml'
      );
      const sheetData = worksheetDocument.getElementsByTagNameNS(mainNamespace, 'sheetData')[0];
      const sharedStrings = sharedStringsDocument.getElementsByTagNameNS(mainNamespace, 'sst')[0];
      if (!sheetData || !sharedStrings) {
        throw new Error('The Landstar template has an invalid Loads worksheet or shared-string table.');
      }

      const sharedItems = () => Array.from(sharedStrings.getElementsByTagNameNS(mainNamespace, 'si'));
      const getSharedStringText = item =>
        Array.from(item.getElementsByTagNameNS(mainNamespace, 't'))
          .map(text => text.textContent || '')
          .join('');
      const sharedStringIndexes = new Map(sharedItems().map((item, index) => [getSharedStringText(item), index]));
      let sharedStringReferenceDelta = 0;
      const getSharedStringIndex = value => {
        if (sharedStringIndexes.has(value)) return sharedStringIndexes.get(value);
        const item = sharedStringsDocument.createElementNS(mainNamespace, 'si');
        const text = sharedStringsDocument.createElementNS(mainNamespace, 't');
        if (value !== value.trim()) {
          text.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
        }
        text.textContent = value;
        item.appendChild(text);
        const index = sharedItems().length;
        sharedStrings.appendChild(item);
        sharedStringIndexes.set(value, index);
        return index;
      };

      const rows = Array.from(sheetData.getElementsByTagNameNS(mainNamespace, 'row'));
      const rowByNumber = new Map(rows.map(row => [Number(row.getAttribute('r')), row]));
      const templateRow = rowByNumber.get(2);
      if (!templateRow) throw new Error('The Landstar template does not include its first load row.');
      const getOrCreateRow = rowNumber => {
        if (rowByNumber.has(rowNumber)) return rowByNumber.get(rowNumber);
        const newRow = templateRow.cloneNode(true);
        newRow.setAttribute('r', String(rowNumber));
        Array.from(newRow.getElementsByTagNameNS(mainNamespace, 'c')).forEach(cell => {
          cell.setAttribute('r', cell.getAttribute('r').replace(/\d+$/, String(rowNumber)));
        });
        const nextRow = Array.from(sheetData.getElementsByTagNameNS(mainNamespace, 'row'))
          .find(row => Number(row.getAttribute('r')) > rowNumber);
        sheetData.insertBefore(newRow, nextRow || null);
        rowByNumber.set(rowNumber, newRow);
        return newRow;
      };
      const getOrCreateCell = (row, rowNumber, column) => {
        const address = XLSX.utils.encode_cell({ r: rowNumber - 1, c: column });
        const existingCell = Array.from(row.getElementsByTagNameNS(mainNamespace, 'c'))
          .find(cell => cell.getAttribute('r') === address);
        if (existingCell) return existingCell;

        const cell = worksheetDocument.createElementNS(mainNamespace, 'c');
        cell.setAttribute('r', address);
        const nextCell = Array.from(row.getElementsByTagNameNS(mainNamespace, 'c'))
          .find(candidate => XLSX.utils.decode_cell(candidate.getAttribute('r')).c > column);
        row.insertBefore(cell, nextCell || null);
        return cell;
      };
      const setCellValue = (cell, value) => {
        const previousType = cell.getAttribute('t');
        if (previousType === 's') sharedStringReferenceDelta -= 1;
        Array.from(cell.children)
          .filter(child => ['f', 'v', 'is'].includes(child.localName))
          .forEach(child => cell.removeChild(child));

        if (value === '' || value == null) {
          cell.removeAttribute('t');
          return;
        }

        const valueElement = worksheetDocument.createElementNS(mainNamespace, 'v');
        if (typeof value === 'number') {
          cell.removeAttribute('t');
          valueElement.textContent = String(value);
        } else {
          cell.setAttribute('t', 's');
          valueElement.textContent = String(getSharedStringIndex(String(value)));
          sharedStringReferenceDelta += 1;
        }
        cell.appendChild(valueElement);
      };

      const headerRow = getOrCreateRow(1);
      headers.forEach((header, column) => {
        setCellValue(getOrCreateCell(headerRow, 1, column), header);
      });

      for (let rowNumber = 2; rowNumber <= range.e.r + 1; rowNumber += 1) {
        const row = rowByNumber.get(rowNumber);
        if (!row) continue;
        Array.from(row.getElementsByTagNameNS(mainNamespace, 'c'))
          .forEach(cell => setCellValue(cell, ''));
      }

      chunkData.forEach((record, recordIndex) => {
        const rowNumber = recordIndex + 2;
        const row = getOrCreateRow(rowNumber);
        const recordValues = new Map(
          Object.entries(record).map(([header, value]) => [normalizeHeader(header), value])
        );
        headers.forEach((header, column) => {
          const value = recordValues.get(normalizeHeader(header)) ?? '';
          setCellValue(getOrCreateCell(row, rowNumber, column), value);
        });
      });

      const lastDataRow = chunkData.length + 1;
      const dimensions = worksheetDocument.getElementsByTagNameNS(mainNamespace, 'dimension');
      if (dimensions.length) {
        dimensions[0].setAttribute(
          'ref',
          `A1:${XLSX.utils.encode_col(range.e.c)}${Math.max(lastDataRow, range.e.r + 1)}`
        );
      }
      if (lastDataRow > 26) {
        Array.from(worksheetDocument.getElementsByTagNameNS(mainNamespace, 'dataValidation'))
          .forEach(validation => {
            validation.setAttribute(
              'sqref',
              validation.getAttribute('sqref').replace(/T2:T26/g, `T2:T${lastDataRow}`)
            );
          });
      }

      const sharedStringCount = Number(sharedStrings.getAttribute('count'));
      sharedStrings.setAttribute(
        'count',
        String((Number.isFinite(sharedStringCount) ? sharedStringCount : 0) + sharedStringReferenceDelta)
      );
      sharedStrings.setAttribute('uniqueCount', String(sharedItems().length));
      zip.file(worksheetPath, serializer.serializeToString(worksheetDocument));
      zip.file('xl/sharedStrings.xml', serializer.serializeToString(sharedStringsDocument));
      exportBlobs.push(await zip.generateAsync({
        type: 'blob',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
      }));
      }
    } catch (error) {
      console.error('Could not prepare the official Landstar bulk template:', error);
      say(`Could not create a spreadsheet from the official Landstar template: ${error.message || 'Please try again.'}`);
      return;
    }

    // Book Load posting a load first: the bot takes the booking before it gets the file, so it knows
    // the load is booked when it checks the file's rates (bot/booking-posts.js: never raised). Without
    // the bot's yes nothing is sent.
    let bookingPosting = null;
    if (booking) {
      bookingPosting = buildLandstarPosting(readyEntries[0].record);
      let taken = false;
      try { taken = await booking.beforeSave(bookingPosting); } catch { taken = false; }
      if (!taken) {
        say('this TMS could not hand the booking to the bot on this computer (the bot is off, cannot be reached from here, or still needs its update)');
        return;
      }
    }

    try {
      const brokerSlug = exportBroker.replace(/[^a-zA-Z0-9]/g, '_');
      // Bots on another computer (Daniel 2026-12-04): the TMS server saves the file straight into
      // that computer's Downloads for its posting bot. If that fails, it downloads here as before.
      const toServer = await getServerExportMode();
      for (let index = 0; index < exportBlobs.length; index += 1) {
        const fileName = exportBlobs.length > 1
          ? `Landstar_Bulk_${brokerSlug}_${index + 1}of${exportBlobs.length}.xlsx`
          : `Landstar_Bulk_${brokerSlug}.xlsx`;
        if (toServer) {
          try {
            await saveExportOnServer(exportBlobs[index], fileName, { manual: !options.quiet });
            continue;
          } catch (error) {
            console.error('Could not send the export to the bot computer:', error);
            // A booked load's file is never left on a computer where no bot posts it.
            if (booking) {
              say(`its export file could not be sent to the bot computer (${error.message})`);
              return;
            }
            say(`⚠ ${fileName} could not be sent to the bot computer (${error.message}); it was downloaded on this computer instead, where no bot posts it.`);
          }
        }
        const downloadUrl = URL.createObjectURL(exportBlobs[index]);
        const downloadLink = document.createElement('a');
        downloadLink.href = downloadUrl;
        downloadLink.download = fileName;
        document.body.appendChild(downloadLink);
        downloadLink.click();
        downloadLink.remove();
        setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
        // Browsers may drop rapid consecutive downloads; space them out slightly.
        if (index < exportBlobs.length - 1) await new Promise(resolve => setTimeout(resolve, 400));
      }
      if (!booking) playExportSound();
      if (exportBlobs.length > 1) {
        say(`${exportBlobs.length} spreadsheets were created (up to ${landstarExportChunkSize} loads each). If your browser asks, allow multiple downloads for this site.`);
      }
      if (skippedBookedCount) {
        say(`${skippedBookedCount} booked load${skippedBookedCount === 1 ? ' was' : 's were'} left out of the Landstar export.`);
      }
      if (inquiryLinkError) console.error(`Driver links were not created: ${inquiryLinkError}`);
    } catch (error) {
      console.error('Could not create the Landstar bulk spreadsheet:', error);
      say('The Landstar bulk spreadsheet could not be created. Please try again.');
      return;
    }

    const exportedAt = new Date().toISOString();
    const registryKey = normalizeCustomerName(exportBroker);
    const latestRegistry = getLatestExportedRegistry();
    const previousRecords = getExportedRecordsForCustomer(latestRegistry, exportBroker);
    const nextExportedRecords = {
      ids: Array.from(new Set([
        ...previousRecords.ids,
        ...readyEntries.map(({ ord }) => normalizeLoadId(ord.id))
      ])),
      laneDays: Array.from(new Set([
        ...(previousRecords.laneDays || []),
        ...readyEntries.map(({ ord }) => createLaneDayKey(ord)).filter(Boolean)
      ]))
    };
    const nextExportedRegistry = { ...latestRegistry, [registryKey]: nextExportedRecords };
    let exportedRegistrySaved = true;
    try {
      writeSyncedKey('landstar_exportedLoads', JSON.stringify(nextExportedRegistry));
      setExportedLoadRegistry(nextExportedRegistry);
    } catch (error) {
      exportedRegistrySaved = false;
      console.error('Could not save exported load records:', error);
    }
    // Remember exactly what was posted, so the bot can find and remove the posting
    // later if the load drops off the customer's list.
    const postingsById = new Map(readyEntries.map(({ ord, record }) => [String(ord.id), buildLandstarPosting(record)]));
    const markExported = list => withExportErrors(markLoadsExported(list, exportedIds, exportedAt)).map(load => {
      const posting = postingsById.get(String(load.id));
      const withPosting = posting ? {
        ...load, landstarPosting: { ...posting, refreshDetails: getPostingRefreshDetails(load) }
      } : load;
      return inquiryTokens.has(String(load.id)) ? { ...withPosting, inquiryToken: inquiryTokens.get(String(load.id)) } : withPosting;
    });
    // From the current accounts, not the copy from when this export started (review 2026-11-30: an
    // export takes seconds; a chat list, board sync or driver typed meanwhile was saved over with the
    // older copy, and the posting links of other loads were lost).
    const latestOrders = paramountLatest.map || customerOrdersMap;
    const nextOrders = { ...latestOrders, [exportBroker]: markExported(latestOrders[exportBroker] || brokerOrders) };
    const saved = persistAppData(brokers, nextOrders);
    setRateHistory(recordExportedRates(exportBroker, readyEntries.map(({ ord }) => ord)));
    setCustomerOrdersMap(prev => ({ ...prev, [exportBroker]: markExported(prev[exportBroker] || []) }));
    if (booking) {
      // Only the booked load changes: the list, the check marks and the load on screen stay as they are.
      setSelectedOrder(current => (current && paramountLatest.selectedBroker === exportBroker && exportedIds.has(String(current.id))
        ? markExported([current])[0] : current));
    } else {
      setExportErrorIds(failedIds);
      setSelectedIds(prev => prev.filter(id => !exportedIds.has(String(id))));
      setSelectedOrder(
        selectedOrder && exportedIds.has(String(selectedOrder.id))
          ? nextOrders[exportBroker].find(order => String(order.id) === String(selectedOrder.id)) || selectedOrder
          : selectedOrder || nextOrders[exportBroker][0] || null
      );
    }

    const skippedNotes = [];
    if (skippedRxoVanCount) {
      skippedNotes.push(`Left out ${skippedRxoVanCount} RXO van load(s) picking up in WI, IN, OH, MI, MN, SD, ND, UT or ID (not posted for RXO).`);
    }
    if (skippedSameCityCount) {
      skippedNotes.push(`Left out ${skippedSameCityCount} RXO load(s) picking up and delivering in the same city (not posted for RXO).`);
    }
    if (skippedMexicoCount) {
      skippedNotes.push(`Left out ${skippedMexicoCount} load(s) to or from Mexico (never posted).`);
    }
    if (skippedAmeriNoRateCount) {
      skippedNotes.push(`Left out ${skippedAmeriNoRateCount} AMERI load(s) with no rate (lane not on the rate sheet). Check them and export to post them at $0.`);
    }
    if (skippedEquipmentExportCount) {
      skippedNotes.push(`Left out ${skippedEquipmentExportCount} intermodal (INT) or oversized load(s) (never posted).`);
    }
    if (skippedNoReferenceCount) {
      skippedNotes.push(`Left out ${skippedNoReferenceCount} RXO DAT load(s) with no reference ID (only DAT loads with RXO's order number are posted).`);
    }
    if (skippedPowerOnlyCount) {
      skippedNotes.push(`Left out ${skippedPowerOnlyCount} RXO power-only (UPS) load(s): UPS loads are never posted.`);
    }
    if (movedDeliveryEnds.length) {
      skippedNotes.push(`Moved the delivery end to 2 hours after the pickup end for ${movedDeliveryEnds.length} load(s) whose delivery ended no later than the pickup (Landstar rejects that).`);
    }
    if (movedPickupStarts.length) {
      skippedNotes.push(`Moved the pickup start to now for ${movedPickupStarts.length} load(s) whose pickup window had already started (Landstar rejects a past pickup start). The pickup end time is unchanged.`);
    }
    if (reExportCount > 0) {
      skippedNotes.push(`Re-exported ${reExportCount} load(s) that were already posted to Landstar (ENT). They stay ENT.`);
    }
    if (validationErrors.length) {
      const visibleErrors = validationErrors.slice(0, 10).join('\n');
      const additionalCount = validationErrors.length - 10;
      skippedNotes.push(`Skipped ${validationErrors.length} load(s) that need correction (they stay open and selected):\n\n${visibleErrors}${additionalCount > 0 ? `\n…and ${additionalCount} more load(s).` : ''}`);
    }
    if (missingZipEntries.length) {
      skippedNotes.push(`Skipped ${missingZipEntries.length} load(s) with no ZIP code (enter the Origin/Destination ZIP and export again):\n\n${missingZipEntries.slice(0, 10).map(({ record }) => `${record['Origin City'] || ''} → ${record['Destination City'] || ''}`).join('\n')}`);
    }
    const exportWarnings = [
      ...skippedNotes,
      saved ? '' : 'Browser storage could not be updated, so the archive may not persist after refresh.',
      exportedRegistrySaved ? '' : 'Warning: exported-load history could not be saved, so duplicate imports may occur after refresh.'
    ].filter(Boolean).join('\n\n');
    if (exportWarnings) say(exportWarnings);
    if (booking) return { ok: true, posting: bookingPosting };
  };

  // Book Load on a load that is not on Landstar (Daniel 2026-12-10: order #45 was booked after its
  // posting had left the board, and nothing showed on the Landstar side). The bot says so (notPosted,
  // bot/assign.js judgeMissingPosting). The TMS then posts that one load - booked, at its own rate -
  // and hands the booking to the bot again, which assigns the truck as soon as the posting shows.
  // Once per booking (mayPostFirst). Whatever stops it is shown like any other failed assignment.
  const runPostFirst = async (customer, loadId, result) => {
    const capacity = result.carrierMc ? `carrier MC ${result.carrierMc}` : `truck ${result.truck}`;
    const fail = reason => window.dispatchEvent(new CustomEvent('landstar-assign-result', {
      detail: { ...result, ok: false, notPosted: false, message: `it is not posted on Landstar and the TMS could not post it (${reason})`, at: Date.now() }
    }));
    // One export at a time (the Export button and the automatic exports use the same guard).
    for (let waited = 0; exportGuard.running && waited < 180; waited += 1) await new Promise(resolve => setTimeout(resolve, 1000));
    if (exportGuard.running) { fail('another export was still running after 3 minutes'); return; }
    exportGuard.running = true;
    try {
      const load = (paramountLatest.map?.[customer] || []).find(item => String(item.id) === loadId);
      // Un-booked or given another truck while it waited: that booking gets its own answer.
      if (!mayPostFirst(load, result)) return;
      const booking = {
        customer, load, messages: [],
        beforeSave: posting => {
          const request = buildAssignRequest(customer, { ...load, landstarPosting: posting });
          if (!request.item) return false;
          const { askToPost, ...item } = request.item;
          return sendAssignToBotNow({ ...item, waitForPosting: true });
        }
      };
      const outcome = await runExportToLandstar({ booking });
      if (!outcome?.ok) {
        fail((booking.messages.join(' ').replace(/[\s.]+$/, '') || 'the export did not finish').slice(0, 500));
        return;
      }
      const line = `Landstar: it was not posted - posted now for this booking; ${capacity} is assigned as soon as it shows on Landstar.`;
      patchParamountLoad(customer, loadId, current => ({
        ...current,
        landstarPostFirst: { at: new Date().toISOString(), truck: result.truck || '', ...(result.carrierMc ? { carrierMc: result.carrierMc } : {}) },
        notes: current.notes ? `${current.notes}\n${line}` : line
      }));
      pushNotice(`📦 Load #${loadId} (${customer}) was not on Landstar. It is being posted now, and ${capacity} is assigned as soon as it shows there (a few minutes).`, 'auto');
    } catch (error) {
      console.error('Could not post the booked load first:', error);
      fail(error.message || 'the export failed');
    } finally {
      exportGuard.running = false;
    }
  };
  const startPostFirst = result => {
    const customer = String(result.customer || '');
    const load = (paramountLatest.map?.[customer] || []).find(item => String(item.id) === String(result.loadId));
    if (!mayPostFirst(load, result)) return false;
    void runPostFirst(customer, String(load.id), result);
    return true;
  };
  bookingPostLatest.start = startPostFirst;


  const isGlobalSearch = Boolean(searchQuery.trim());
  // A state-to-state filter looks across every customer (Daniel 2026-12-16: "when I use the state to state filters I want that
  // to search for every customer not just the customer I'm on").
  const isStateSearch = Boolean(loadFilters.pickupState || loadFilters.deliveryState);
  const isAllCustomersView = isGlobalSearch || filter === 'OFFER' || isStateSearch;
  // An offer is this agent's when they made it; one with no name on it counts on their own lists (for
  // Daniel: not Ivan's SNB or AHP's list).
  const isOwnOffer = (customer, load) => {
    const by = String(load?.offer?.by?.userId || '');
    if (by) return !userId || by === userId;
    return !(isTmsOwner(userId) && isTeammateAccount(customer));
  };
  const handleGlobalSearch = value => {
    setSearchQuery(value);
    if (value.trim()) setView('loads');
  };
  // The load list is filtered and sorted only when the loads or the filters change, not on
  // every screen update (bot status, timers, typing in other boxes).
  // Typing stays instant: the list catches up with the search box a moment later (Daniel 2026-12-12:
  // Ivan's search box took up to 2 seconds per key with 2,700 SNB loads).
  const listSearchQuery = useDeferredValue(searchQuery);
  const { rateCountOrders, withRateCount, noRateCount, visibleOrderEntries, postingCounts, pickupDayCounts } = useMemo(() => {
  // ⏱ "build list" in the speed log: how long finding, filtering and sorting the list takes (12/15).
  const listBuilt = speedTimer('build list');
  const statusOrderEntries = getLoadSearchEntries(customerOrdersMap, selectedBroker, listSearchQuery, filter === 'OFFER' || isStateSearch)
    .filter(({ order: ord }) => isGlobalSearch || filter === 'ALL' || ord.status === filter)
    // The Offer tab: only this agent's own offers (Daniel 2026-12-14: "I only want to see my offers").
    .filter(({ customer, order: ord }) => isGlobalSearch || filter !== 'OFFER' || isOwnOffer(customer, ord));
  const rateCountOrders = statusOrderEntries.filter(({ customer }) => isAllCustomersView || customer === selectedBroker).map(({ order }) => order);
  const withRateCount = rateCountOrders.filter(hasLoadRate).length;
  const noRateCount = rateCountOrders.length - withRateCount;
  const minMilesFilter = Number(loadFilters.minMiles);
  const maxMilesFilter = Number(loadFilters.maxMiles);
  const hasMinMiles = loadFilters.minMiles !== '' && Number.isFinite(minMilesFilter);
  const hasMaxMiles = loadFilters.maxMiles !== '' && Number.isFinite(maxMilesFilter);
  // 📅 How many loads pick up on each day with every other filter on (src/app/PickupCalendar.jsx shows it on
  // the days), counted in the same pass as the list.
  const pickupDayCounts = {};
  const filteredOrderEntries = statusOrderEntries.filter(({ order: ord }) => {
    // A truck, trailer, load # or freight bill typed in full always shows (src/app/search.js).
    if (isGlobalSearch && isExactNumberMatch(ord, listSearchQuery)) return true;
    if (loadFilters.posting && getPostingState(ord) !== loadFilters.posting) return false;
    // Searching all customers still honors the state, rate and miles filters (Daniel 2026-11-27:
    // "searching Chicago, the Texas drop-down doesn't work").
    if (loadFilters.pickupState && String(ord.origSt || '').trim().toUpperCase() !== loadFilters.pickupState) return false;
    if (loadFilters.deliveryState && String(ord.destSt || '').trim().toUpperCase() !== loadFilters.deliveryState) return false;
    if (loadFilters.rate === 'with' && !hasLoadRate(ord)) return false;
    if (loadFilters.rate === 'without' && hasLoadRate(ord)) return false;
    if (hasMinMiles || hasMaxMiles) {
      const miles = Number(normalizeMilesValue(ord.miles));
      if (hasMinMiles && !(miles >= minMilesFilter)) return false;
      if (hasMaxMiles && !(miles <= maxMilesFilter)) return false;
    }
    // The day filter last: a load that passes everything else counts on its day in the calendar.
    const pickupDay = getPickupDay(ord);
    if (pickupDay) pickupDayCounts[pickupDay] = (pickupDayCounts[pickupDay] || 0) + 1;
    if (loadFilters.pickupDate && pickupDay !== loadFilters.pickupDate) return false;
    return true;
  });
  // Needs capacity, 🔥 hot lanes and the big list's priority lanes first, then the chosen sort: worked out
  // once per load instead of inside every comparison (src/app/listSort.js, 12/15: same order, ~20x faster).
  const visibleOrderEntries = sortLoadEntries(filteredOrderEntries, { laneSort, hotLanes });
  const postingCounts = { posted: 0, sent: 0, unposted: 0, error: 0 };
  rateCountOrders.forEach(order => { const state = getPostingState(order); if (state) postingCounts[state] += 1; });
  listBuilt();
  return { rateCountOrders, withRateCount, noRateCount, visibleOrderEntries, postingCounts, pickupDayCounts };
  }, [customerOrdersMap, selectedBroker, listSearchQuery, filter, loadFilters, laneSort, isGlobalSearch, hotLanes]);
  // Load cards are drawn a page at a time; more appear as you scroll to the bottom.
  const [listLimit, setListLimit] = useState(LOAD_LIST_PAGE);
  const listEndRef = useRef(null);
  useEffect(() => { setListLimit(LOAD_LIST_PAGE); }, [selectedBroker, searchQuery, filter, loadFilters, laneSort]);
  // The filters that are on, as tags under the day row (tap one to turn it off).
  const activeFilterTags = [
    loadFilters.pickupDate && { key: 'date', label: `Pickup ${pickupDayLabel(loadFilters.pickupDate) || loadFilters.pickupDate.slice(5).replace('-', '/')}`, clear: () => setLoadFilters(prev => ({ ...prev, pickupDate: '' })) },
    (loadFilters.pickupState || loadFilters.deliveryState) && { key: 'states', label: `${loadFilters.pickupState || 'Any'} → ${loadFilters.deliveryState || 'Any'}`, clear: () => setLoadFilters(prev => ({ ...prev, pickupState: '', deliveryState: '' })) },
    loadFilters.rate && { key: 'rate', label: loadFilters.rate === 'with' ? 'With rate' : 'No rate', clear: () => setLoadFilters(prev => ({ ...prev, rate: '' })) },
    (loadFilters.minMiles || loadFilters.maxMiles) && { key: 'miles', label: `${loadFilters.minMiles || 0}–${loadFilters.maxMiles || '∞'} mi`, clear: () => setLoadFilters(prev => ({ ...prev, minMiles: '', maxMiles: '' })) },
    loadFilters.posting && { key: 'posting', label: { posted: 'Posted', sent: 'Sent to bot', unposted: 'Not posted', error: 'Errors' }[loadFilters.posting], clear: () => setLoadFilters(prev => ({ ...prev, posting: '' })) },
    laneSort && laneSort !== 'pickup-asc' && { key: 'sort', label: (LANE_SORT_CHOICES.find(([value]) => value === laneSort) || [, 'Sorted'])[1], clear: () => setLaneSort('') }
  ].filter(Boolean);
  const selectedCardIndex = selectedOrder
    ? visibleOrderEntries.findIndex(({ customer, order }) => customer === selectedBroker && order.id === selectedOrder.id)
    : -1;
  // The selected load is always drawn, even if it is further down the list.
  // A load opened from a search, the Assistant, Calls or Billing is always on the list, at the top when the filters would
  // hide it (Daniel 2026-12-16: "when you click on the load it doesn't show the load card on the left side").
  const selectedHidden = Boolean(selectedOrder) && selectedCardIndex < 0 && openedLoad.current === `${selectedBroker}|${selectedOrder.id}`
    && (customerOrdersMap[selectedBroker] || []).some(load => String(load.id) === String(selectedOrder.id));
  const shownOrderEntries = [
    ...(selectedHidden ? [{ customer: selectedBroker, order: (customerOrdersMap[selectedBroker] || []).find(load => String(load.id) === String(selectedOrder.id)) }] : []),
    ...visibleOrderEntries.slice(0, Math.max(listLimit, selectedCardIndex + 1))
  ];
  const hiddenLoadCount = visibleOrderEntries.length - shownOrderEntries.length;
  useEffect(() => {
    const end = listEndRef.current;
    if (!end || hiddenLoadCount <= 0 || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setListLimit(limit => limit + LOAD_LIST_PAGE);
    }, { rootMargin: '600px' });
    observer.observe(end);
    return () => observer.disconnect();
  }, [hiddenLoadCount, shownOrderEntries.length]);
  const filteredOrders = visibleOrderEntries
    .filter(({ customer }) => customer === selectedBroker)
    .map(({ order }) => order);

  const handleSelectSearchResult = (customer, order) => {
    openedLoad.current = `${customer}|${order?.id}`;
    if (customer !== selectedBroker) {
      // Opening one load: its customer's saved filters are not put back (they could hide it).
      filterMemory.current.skipRestore = true;
      setSelectedBroker(customer);
      setSelectedIds([]);
      setExportErrorIds([]);
    }
    setSelectedOrder(order);
    // From Billing (Booked loads / Bookings report): clicking a load opens it (Daniel 2026-11-27).
    if (view !== 'loads') setView('loads');
    // Phone: the load details sit under the list, so jump down to them.
    if (isPhoneScreen()) {
      setTimeout(() => document.querySelector('.tms-workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    }
  };

  // ⚙ Rules for the open customer (src/app/CustomerRulesPanel.jsx), saved in My Settings.
  const [showRules, setShowRules] = useState(false);
  // Saves this load's truck (with its driver) and carrier in My Settings, so typing the truck #
  // or MC # again brings them back (Daniel 2026-11-27).
  const rememberCapacity = load => {
    if (!load) return;
    const truckBook = rememberTruck(profile.truckBook, load);
    const carrierBook = rememberCarrier(profile.carrierBook, load);
    if (JSON.stringify(truckBook) === JSON.stringify(profile.truckBook || {})
      && JSON.stringify(carrierBook) === JSON.stringify(profile.carrierBook || {})) return;
    const nextProfile = { ...profile, truckBook, carrierBook };
    try {
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
    } catch (error) {
      console.error('Could not save the truck or carrier:', error);
    }
  };

  const saveCustomerRules = rules => {
    const nextRules = { ...(profile.customerRules || {}) };
    if (hasCustomerRules(rules)) nextRules[selectedBroker] = rules;
    else delete nextRules[selectedBroker];
    const nextProfile = { ...profile, customerRules: nextRules };
    try {
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
      else notify('Your settings were changed on another device; open ⚙ Rules again and save once more.');
    } catch (error) {
      notify(`Could not save the rules: ${error.message}`);
      return;
    }
    setShowRules(false);
  };

  // 🤝 Shared customers bring their rules (Daniel 2026-12-09; src/app/sharedRules.js): Daniel's TMS
  // publishes the ⚙ Rules of the customers he shares (team_data 'sharedCustomerRules'); a teammate's
  // TMS takes them for the customers shared with them, now and every 5 minutes.
  const publishedRulesRef = useRef('');
  const ownedSharedRules = JSON.stringify(userId && isTmsOwner(userId) ? ownerSharedRules(profile.customerRules, sharedCustomers) : {});
  useEffect(() => {
    if (!supabase || !userId || !isTmsOwner(userId) || ownedSharedRules === '{}' || ownedSharedRules === publishedRulesRef.current) return;
    publishedRulesRef.current = ownedSharedRules;
    supabase.from('team_data').upsert({ key: 'sharedCustomerRules', value: ownedSharedRules, updated_at: new Date().toISOString() }, { onConflict: 'key' })
      .then(({ error }) => { if (error) { publishedRulesRef.current = ''; console.error('Could not share the customer rules:', error.message); } });
  }, [ownedSharedRules, userId]);
  const sharedWithMe = Object.values(sharedCustomers || {}).some(info => info && !info.isOwner);
  useEffect(() => {
    if (!supabase || !userId || isTmsOwner(userId) || !sharedWithMe) return undefined;
    let cancelled = false;
    const pull = async () => {
      const { data, error } = await supabase.from('team_data').select('value').eq('key', 'sharedCustomerRules').maybeSingle();
      if (cancelled || error || !data?.value) return;
      let published = {};
      try { published = JSON.parse(data.value) || {}; } catch { return; }
      const current = getUserProfile();
      const { rules, changed } = applySharedRules(current.customerRules, published, sharing?.getSharedCustomers() || {});
      if (!changed.length) return;
      const nextProfile = { ...current, customerRules: rules };
      try {
        if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
      } catch (writeError) {
        console.error('Could not take the shared customer rules:', writeError);
      }
    };
    void pull();
    const timer = setInterval(pull, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [userId, sharedWithMe]);

  const [listView, setListView] = useState(readListView);
  useEffect(() => {
    if (typeof document !== 'undefined') document.body.classList.toggle('tms-table-view', listView === 'table');
    try { localStorage.setItem(listViewKey, listView); } catch { /* remembered for this visit */ }
  }, [listView]);

  // ⌨ Keyboard shortcuts (Daniel 2026-11-27). Ignored while typing in a box or with a window
  // open; the two that send something to Landstar need Shift so a stray key never does.
  const [showShortcuts, setShowShortcuts] = useState(false);
  // ⋯ menu on a customer row, and the Import list (kept last: tests read state by position).
  const [customerMenu, setCustomerMenu] = useState(null);
  const [showImportMenu, setShowImportMenu] = useState(false);
  const [showDataMenu, setShowDataMenu] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  // 📅 The pickup-day calendar under the day row (src/app/PickupCalendar.jsx).
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showPostingDetails, setShowPostingDetails] = useState(false);
  const [openSchedulePickers, setOpenSchedulePickers] = useState({});
  const [chatWaitingCount, setChatWaitingCount] = useState(0);
  const shortcutActions = useRef({});
  shortcutActions.current = {
    move(step) {
      if (!visibleOrderEntries.length) return;
      const from = selectedCardIndex < 0 ? (step > 0 ? -1 : visibleOrderEntries.length) : selectedCardIndex;
      const next = visibleOrderEntries[Math.min(visibleOrderEntries.length - 1, Math.max(0, from + step))];
      if (!next) return;
      handleSelectSearchResult(next.customer, next.order);
      setTimeout(() => document.getElementById(`load-card-${next.order.id}`)?.scrollIntoView({ block: 'nearest' }), 30);
    },
    toggle() {
      if (selectedOrder) handleToggleSelect(selectedOrder.id, { stopPropagation() {} }, selectedBroker);
    },
    copy() {
      if (!selectedOrder) return;
      void copyToClipboard(getLoadCopyText(selectedOrder), 'Load number, route and dates');
      notify(`📋 Copied ${selectedOrder.id} ${getLoadCardRoute(selectedOrder)}`, 'info');
    },
    search() {
      const box = document.querySelector('input[aria-label="Search loads across all customers"]');
      box?.focus();
      box?.select?.();
    },
    exportLoads() { void handleExportToLandstar(); },
    book() { if (selectedOrder) handleBookLoad(); },
    // 🎤 F2: talk to the TMS from anywhere (Daniel 2026-12-11, fewer taps); listening starts at once.
    talk() {
      if (!(canSeeCalls || isTeammate)) return;
      setAssistantAutoListen(true);
      setShowAssistant(true);
    }
  };
  useEffect(() => {
    const onKey = event => {
      const target = event.target;
      const typing = target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || '');
      if (event.key === 'Escape') { setShowShortcuts(false); return; }
      // F2 works everywhere, also in a text box. With the panel open it starts and stops listening there.
      if (event.key === 'F2' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (document.querySelector('[role="dialog"][aria-label="Talk to the TMS"]')) return;
        event.preventDefault();
        shortcutActions.current.talk();
        return;
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === '?') { event.preventDefault(); setShowShortcuts(open => !open); return; }
      // Another window (an import question, CH Offers, Today...) is open: leave its keys alone.
      if (document.querySelector('[role="dialog"]')) return;
      const act = shortcutActions.current;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const run = action => { event.preventDefault(); action(); };
      if (key === 'ArrowDown' || (key === 'j' && !event.shiftKey)) run(() => act.move(1));
      else if (key === 'ArrowUp' || (key === 'k' && !event.shiftKey)) run(() => act.move(-1));
      else if (key === 'x' && !event.shiftKey) run(act.toggle);
      else if (key === 'c' && !event.shiftKey) run(act.copy);
      else if (key === '/') run(act.search);
      else if (key === 'e' && event.shiftKey) run(act.exportLoads);
      else if (key === 'b' && event.shiftKey) run(act.book);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Teammates' TMS (Daniel 2026-11-27: "can this just happen for all my teammates?", also their
  // own accounts): new loads in an account Daniel shares with them (Ivan: R X O 2429200 - SNB,
  // filled by Daniel's chat imports) or in their own accounts (their imports) export by
  // themselves once they have sat unchanged for TEAM_EXPORT_SETTLE_MS, so the teammate's bot
  // posts them under the teammate's own code. One account per export. Never in Daniel's TMS.
  const teamExportTried = useRef(new Map());
  const triedIn = account => {
    if (!teamExportTried.current.has(account)) teamExportTried.current.set(account, new Set());
    return teamExportTried.current.get(account);
  };
  const teamExport = getTeamAutoExportAccounts({
    userId, ownerId: TMS_OWNER_ID, sharedCustomers, brokers, ownerExports: isDanielsChatAccount,
    postingCode: getUserProfile().postingCode
  }).map(({ account, own }) => ({
    account,
    // SNB: every load exports, whatever list it came from (Daniel 2026-11-30: "all SNB loads
    // imported and exported automatically, any load coming from RXO no matter what it is").
    loads: getLoadsToAutoExport(customerOrdersMap[account] || [], triedIn(account), { skipHandAdded: own })
  }))
    .find(entry => entry.loads.length);
  const teamExportKey = teamExport ? `${teamExport.account}\n${teamExport.loads.map(load => load.id).join(',')}` : '';
  useEffect(() => {
    if (!teamExport) return undefined;
    let timer = null;
    const attempt = () => {
      if (exportGuard.running || autoExportFor || pendingChatSheet) return;
      const { account, loads } = teamExport;
      // The bot on this computer is not running: the loads wait as they are (not marked exported) and
      // go out by themselves once it runs (src/lib/teamAutoExport.js holdTeamExport, 12/14).
      if (holdTeamExport(teamBotSeen)) {
        if (!teamBotSeen.told) {
          teamBotSeen.told = true;
          pushNotice(`⏸ Your Landstar bot is not running, so ${loads.length} new load${loads.length === 1 ? '' : 's'} in ${account} wait${loads.length === 1 ? 's' : ''}. Start the bot (Start Landstar Bot) and they export by themselves.`, 'warn');
        }
        timer = setTimeout(attempt, 15000);
        return;
      }
      // Daniel is working: tried again in 10 seconds.
      if (account !== selectedBroker && userIsBusy()) { timer = setTimeout(attempt, 10000); return; }
      teamBotSeen.told = false;
      loads.forEach(load => triedIn(account).add(String(load.id)));
      autoSwitchBroker(account);
      setSelectedIds(loads.map(load => selectionKey(account, load.id)));
      pushNotice(`🚀 ${loads.length} new load${loads.length === 1 ? '' : 's'} in ${account}: exporting to Landstar for your bot...`, 'auto');
      queueAutoExport(account);
    };
    timer = setTimeout(attempt, TEAM_EXPORT_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [teamExportKey, autoExportFor, pendingChatSheet]);

  // Lists Daniel posts for a teammate (AHP until his code works on Landstar, 12/14): from the TMS on his
  // computer only, under his code, with the list's call-back phone. Same 90-second settle as above.
  // Since 12/16 every account exports by itself from here (src/lib/teamAutoExport.js ownerAutoExportAccounts): only its loads
  // not up under his code and with a rate; not UPS, not a teammate's list, not while away, not 7 PM - 6 AM (AMERI excepted).
  const ownerIsHere = canStartBotHere() && isTmsOwner(userId);
  const ownerAutoAccounts = ownerIsHere ? ownerAutoExportAccounts(brokers, {
    isUps: account => isUpsAccount(normalizeCustomerName(account)), postedByOthers: massPostedByOthers,
    paused: pausedPostingAccounts, away: Boolean(profile.awayFromOffice), isAmeri: isAmeriCustomer
  }) : [];
  const ownerPost = ownerIsHere
    ? [...new Set([...OWNER_POSTS_FOR.map(name => findListedAccount(name, brokers)).filter(Boolean), ...ownerAutoAccounts])]
      .map(account => ({ account, loads: ownerAutoExportLoads(customerOrdersMap[account] || [], [profile.postingCode], triedIn(account)) }))
      .find(entry => entry.loads.length)
    : null;
  // AMERI loads with no rate (12/16): they go on DAT but wait for a rate before Landstar. Told once per load.
  const ameriNoRateTold = useRef(null);
  if (ameriNoRateTold.current === null) {
    try { ameriNoRateTold.current = new Set(JSON.parse(localStorage.getItem('landstar_ameriNoRateTold') || '[]')); } catch { ameriNoRateTold.current = new Set(); }
  }
  const ameriNoRate = ownerIsHere ? ameriLoadsWithoutRate(customerOrdersMap, ameriNoRateTold.current) : [];
  const ameriNoRateKey = ameriNoRate.map(item => `${item.customer}|${item.load.id}`).join(',');
  useEffect(() => {
    if (!ameriNoRate.length) return;
    ameriNoRate.forEach(item => ameriNoRateTold.current.add(`${item.customer}|${item.load.id}`));
    try { localStorage.setItem('landstar_ameriNoRateTold', JSON.stringify([...ameriNoRateTold.current].slice(-2000))); } catch { /* full */ }
    const lanes = ameriNoRate.slice(0, 5).map(({ load }) => `${load.id} ${load.origCity || ''}, ${load.origSt || ''} → ${load.destCity || ''}, ${load.destSt || ''}`).join('; ');
    pushNotice(`💲 ${ameriNoRate.length} AMERI load${ameriNoRate.length === 1 ? ' has' : 's have'} no rate: ${lanes}${ameriNoRate.length > 5 ? '; ...' : ''}. ${ameriNoRate.length === 1 ? 'It goes' : 'They go'} on DAT, but not on Landstar until you type a rate.`, 'warn');
  }, [ameriNoRateKey]);
  const ownerPostKey = ownerPost ? `${ownerPost.account}\n${ownerPost.loads.map(load => load.id).join(',')}` : '';
  useEffect(() => {
    if (!ownerPost) return undefined;
    const timer = setTimeout(() => {
      if (exportGuard.running || autoExportFor || pendingChatSheet) return;
      const { account, loads } = ownerPost;
      loads.forEach(load => triedIn(account).add(String(load.id)));
      pushNotice(`🚀 ${loads.length} new load${loads.length === 1 ? '' : 's'} in ${account}: exporting to Landstar...`, 'auto');
      // force: the RXO on/off switch no longer stops it (every account exports, 12/16); UPS, paused and away were left out above.
      queueAutoExport(account, { force: true, ids: loads.map(load => String(load.id)) });
    }, TEAM_EXPORT_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [ownerPostKey, autoExportFor, pendingChatSheet]);

  // Loads whose pickup day has passed are deleted (Daniel 2026-11-27), checked whenever the
  // loads change and every 30 minutes (a new day). Booked loads and loads with a truck stay.
  const [pastPickupTick, setPastPickupTick] = useState(0);
  // Export history trimmed when the TMS starts and every 30 minutes (lib/exportHistory.js, Daniel
  // 2026-12-04: browser storage full): only accounts still here, their loads, today on.
  useEffect(() => {
    const orders = paramountLatest.map || customerOrdersMap;
    if (!orders || !Object.keys(orders).length) return;
    const registry = getLatestExportedRegistry();
    const pruned = pruneExportedRegistry(registry, orders, Date.now(), normalizeCustomerName);
    if (pruned === registry) return;
    try {
      if (writeSyncedKey('landstar_exportedLoads', JSON.stringify(pruned))) setExportedLoadRegistry(pruned);
    } catch (error) {
      console.error('Could not trim the export history:', error);
    }
  }, [pastPickupTick, brokers.length]);
  useEffect(() => {
    const timer = setInterval(() => setPastPickupTick(tick => tick + 1), 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  // ☀️ Morning report (src/lib/exportGuard.js, Daniel 2026-12-16): after 7:30 AM, once a day, on the bot computer's TMS.
  const [morningTick, setMorningTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setMorningTick(tick => tick + 1), 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!canStartBotHere() || !isTmsOwner(userId)) return;
    const now = new Date();
    if (now.getHours() * 60 + now.getMinutes() < 7 * 60 + 30) return;
    const today = now.toDateString();
    try { if (localStorage.getItem('landstar_morningReport') === today) return; localStorage.setItem('landstar_morningReport', today); } catch { return; }
    void (async () => {
      const signIn = [];
      try {
        const status = await fetch(BOT_STATUS_URL, { cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(r => r.json());
        if (status?.state === 'signing-in') signIn.push('posting bot');
        for (const [name, part] of Object.entries(status || {})) if (part && typeof part === 'object' && part.state === 'signing-in') signIn.push(`${name} bot`);
      } catch { signIn.push('the bots are not answering'); }
      pushNotice(morningReport(paramountLatest.map || {}, { skip: account => isUpsAccount(normalizeCustomerName(account)), botsNeedingSignIn: signIn }), 'warn');
    })();
  }, [morningTick, userId]);
  // Counted when the loads change and at each 30-minute tick (a day ending), not on every redraw (12/15).
  const pastPickupCount = useMemo(() => Object.values(customerOrdersMap || {}).reduce((sum, loads) => sum + (loads || []).filter(load => shouldDeleteLoad(load)).length, 0), [customerOrdersMap, pastPickupTick]);
  useEffect(() => {
    if (!pastPickupCount) return;
    const { removed } = removePastPickupLoads(customerOrdersMap);
    setCustomerOrdersMap(prev => removePastPickupLoads(prev).orders);
    setSelectedOrder(current => (current && shouldDeleteLoad(current) ? null : current));
    const summary = Object.entries(removed).map(([customer, count]) => `${customer} ${count}`).join(', ');
    // Past pickup, off its list 48 hours, covered 48 hours, or booked with paperwork in 30 days ago (src/lib/pastPickupCleanup.js, 12/16).
    if (summary) pushNotice(`🗑 Deleted ${pastPickupCount} old load${pastPickupCount === 1 ? '' : 's'} (${summary}).`, 'auto');
  }, [pastPickupCount, pastPickupTick]);

  // Every TMS, Daniel's included, reports to Daniel's Team status panel every 2 minutes: its upload
  // bot, its Google Chat bot and its last export (team_status table, src/lib/teamStatus.js).
  const teamStatusOrders = useRef(customerOrdersMap);
  teamStatusOrders.current = customerOrdersMap;
  useEffect(() => {
    if (!supabase || !userId) return undefined;
    let cancelled = false;
    const readLocal = async url => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        return response.ok ? await response.json() : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };
    const report = async () => {
      try {
        // The bot on this computer, or (when the website cannot reach it) its report through the cloud.
        const bot = await readLocal(BOT_STATUS_URL) || await readCloudBotStatus();
        const chat = (await readLocal('http://127.0.0.1:47615/chat-config'))?.bot || null;
        const email = (await supabase.auth.getSession())?.data?.session?.user?.email || '';
        if (cancelled) return;
        const row = buildTeamStatusRow({
          userId, name: email.split('@')[0], postingCode: profile.postingCode,
          bot, chat, lastExportAt: lastExportTime(teamStatusOrders.current)
        });
        await supabase.from('team_status').upsert(row, { onConflict: 'user_id' });
      } catch {
        // No table yet or offline: tried again in 2 minutes.
      }
    };
    report();
    const timer = setInterval(report, TEAM_STATUS_EVERY_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [userId, profile.postingCode]);

  // 💬 Teammates' offers (sendState 'relay' on a shared load, from sendDriverOffer): Daniel's TMS on
  // his computer hands each to his chat bot (the outbox ignores a key it already has), then marks it
  // 'queued' so the check below follows it to 'sent'. The shared load carries the state back to the
  // teammate's TMS.
  const relayOffers = canStartBotHere() && isTmsOwner(userId)
    ? Object.entries(customerOrdersMap || {}).flatMap(([customer, loads]) => (loads || [])
      .filter(load => load?.offer?.sendState === 'relay' && load.offer.kind && load.offer.text && load.offer.key)
      .map(load => ({ customer, id: String(load.id), kind: load.offer.kind, text: load.offer.text, key: load.offer.key, by: load.offer.by?.userId || '' })))
    : [];
  const relayKey = relayOffers.map(item => item.key).join('|');
  useEffect(() => {
    if (!relayOffers.length) return undefined;
    let cancelled = false;
    (async () => {
      for (const item of relayOffers) {
        try {
          const response = await fetch('/api/chat-outbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: item.kind, text: item.text, key: item.key, ...(item.by ? { by: item.by } : {}) }) });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const reply = await response.json().catch(() => ({}));
          if (cancelled) return;
          patchParamountLoad(item.customer, item.id, current => (current.offer?.key === item.key ? { ...current, offer: { ...current.offer, sendState: 'queued' } } : current));
          // A teammate's second click on the same offer (12/15: Ivan's 32324375 went in twice) is not posted again.
          pushNotice(reply.duplicate ? `💬 A teammate sent the same offer on load ${item.id} again; it already went to the chat, so it was not posted twice.`
            : `💬 A teammate's offer on load ${item.id} goes to the chat: ${item.text}`, 'auto');
        } catch (error) {
          console.error(`Teammate offer on ${item.id} not handed to the chat bot yet:`, error);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [relayKey]);

  // 💬 Driver offers waiting for the chat bot: every 20 seconds the load shows whether the message
  // went out (sent / check the chat / not sent). This computer's TMS only.
  const offersWaiting = useMemo(() => Object.values(customerOrdersMap || {}).some(loads => (loads || []).some(load => load?.offer?.sendState === 'queued')), [customerOrdersMap]);
  useEffect(() => {
    const local = canStartBotHere();
    // A teammate: their offers' states come back through table chat_offers (bot/phone-control.js).
    const teammateStates = Boolean(supabase && userId && !isTmsOwner(userId));
    if (!offersWaiting || (!local && !teammateStates && !(supabase && isTmsOwner(userId)))) return undefined;
    let cancelled = false;
    // This computer asks the chat bot's outbox; the phone reads what the computer reported.
    const readStates = async () => {
      if (teammateStates) {
        const { data } = await supabase.from('chat_offers').select('item').eq('user_id', userId).order('at', { ascending: false }).limit(200);
        return (data || []).map(row => [row.item?.key, offerSendState(row.item || {})]);
      }
      if (local) {
        const { items = [] } = await fetch('/api/chat-outbox').then(response => response.json());
        return items.map(item => [item.key, offerSendState(item)]);
      }
      const { data } = await supabase.from('team_data').select('value').eq('key', 'chatOutboxState').maybeSingle();
      let states = {};
      try { states = JSON.parse(data?.value || '{}') || {}; } catch { states = {}; }
      return Object.entries(states);
    };
    const check = async () => {
      try {
        const entries = await readStates();
        if (cancelled) return;
        const stateByKey = new Map(entries.filter(([, state]) => state && state !== 'queued'));
        if (!stateByKey.size) return;
        setCustomerOrdersMap(prev => {
          let changed = false;
          const next = Object.fromEntries(Object.entries(prev).map(([customer, loads]) => [customer, (loads || []).map(load => {
            const state = load?.offer?.sendState === 'queued' ? stateByKey.get(load.offer.key) : undefined;
            if (!state) return load;
            changed = true;
            return { ...load, offer: { ...load.offer, sendState: state } };
          })]));
          return changed ? next : prev;
        });
      } catch { /* tried again in 20 seconds */ }
    };
    check();
    const timer = setInterval(check, 20000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [offersWaiting]);

  // 📞 Calls the AI phone helper answered (src/app/CallsPanel.jsx), Daniel only: the button shows
  // how many are new, checked every minute.
  const [showCalls, setShowCalls] = useState(false);
  // 💬 Chat offers and the chat's replies to them (src/app/ChatOffersPanel.jsx; Daniel 2026-12-14). The chat
  // bot's outbox on this computer, read every 30 seconds; reply keys already looked at are kept in this browser.
  const [showChatOffers, setShowChatOffers] = useState(false);
  const [chatOutbox, setChatOutbox] = useState({ items: null, error: '' });
  const [chatReplySeen, setChatReplySeen] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem('landstar_chatReplySeen') || '[]')); } catch { return new Set(); }
  });
  const [newCallCount, setNewCallCount] = useState(0);
  // ⚙ Status menu: how many things the system check says to fix (a red count on the menu).
  const [systemProblems, setSystemProblems] = useState(0);
  // 📞 Calls -> Prepare offer: this load's offer box opens with the driver's rate filled in.
  const [offerPrefill, setOfferPrefill] = useState(null);
  const canSeeCalls = Boolean(supabase && userId && isTmsOwner(userId));
  // Each agent sees only their own offers (Daniel 2026-12-14): Daniel from the chat bot on this computer, a
  // teammate from table chat_offers, which the bot PC fills with their offers and replies (bot/phone-control.js).
  const teammateChatOffers = Boolean(supabase && userId && !isTmsOwner(userId));
  const chatOffersHere = (canSeeCalls && canStartBotHere()) || teammateChatOffers;
  const readChatOutbox = async () => {
    try {
      if (teammateChatOffers) {
        const { data, error } = await supabase.from('chat_offers').select('item').eq('user_id', userId).order('at', { ascending: false }).limit(200);
        if (error) throw error;
        setChatOutbox({ items: ownOffers((data || []).map(row => ({ ...row.item, by: userId })), userId), error: '' });
        return;
      }
      const response = await fetch('/api/chat-outbox', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      const reply = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(reply.error || `HTTP ${response.status}`);
      setChatOutbox({ items: ownOffers(reply.items || [], userId), error: '' });
    } catch (error) {
      setChatOutbox(current => ({ items: current.items, error: `Could not read the chat bot's offers: ${error.message}` }));
    }
  };
  useEffect(() => {
    if (!chatOffersHere) return undefined;
    void readChatOutbox();
    const timer = setInterval(readChatOutbox, showChatOffers ? 10000 : 30000);
    return () => clearInterval(timer);
  }, [chatOffersHere, showChatOffers]);
  const newChatReplies = unreadReplyCount(chatOutbox.items, chatReplySeen);
  // Opening the panel marks every reply seen (the newest 500 keys are kept).
  useEffect(() => {
    if (!showChatOffers || !newChatReplies) return;
    const next = new Set([...chatReplySeen, ...replyKeys(chatOutbox.items)]);
    setChatReplySeen(next);
    try { localStorage.setItem('landstar_chatReplySeen', JSON.stringify([...next].slice(-500))); } catch { /* this browser only */ }
  }, [showChatOffers, newChatReplies]);
  const findLoadById = id => {
    const wanted = String(id || '').replace(/\D/g, '');
    if (!wanted) return null;
    for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
      const load = (loads || []).find(item => String(item?.id || '').replace(/-ALT[A-Z]+$/i, '') === wanted);
      if (load) return { customer, load };
    }
    return null;
  };
  // The load an offer in the list is about: named in the offer's own key (so a DAT load without a number is
  // found too), else looked up by its load number (src/lib/chatReplies.js offerTarget).
  const findOfferLoad = item => {
    const named = offerTarget(item);
    if (named) {
      const load = (customerOrdersMap?.[named.customer] || []).find(entry => String(entry?.id) === named.loadId);
      if (load) return { customer: named.customer, load };
    }
    return item?.loadId ? findLoadById(item.loadId) : null;
  };
  // 🚫 Covered in the chat takes the load off Landstar by itself (Daniel 2026-12-15, "you can do one through
  // 4"): the same as the load's 🚫 Covered button, for an open load still posted whose offer the customer
  // answered "covered" (src/lib/chatReplies.js coveredRemovals). Only on his own computer, never a
  // teammate's list, each load once.
  const coveredHandledRef = useRef(new Set());
  useEffect(() => {
    if (!canSeeCalls || !canStartBotHere() || !Array.isArray(chatOutbox.items)) return;
    const due = coveredRemovals(chatOutbox.items, findOfferLoad, { skip: account => isTeammateAccount(account) })
      .filter(({ customer, load }) => !coveredHandledRef.current.has(`${customer}|${load.id}`));
    if (!due.length) return;
    for (const { customer, load } of due) coveredHandledRef.current.add(`${customer}|${load.id}`);
    addToUnpostQueue(due.map(({ customer, load }) => ({ customer, loadId: String(load.id), posting: load.landstarPosting, landstarLoadId: String(load.landstarLoadId || '') })));
    void sendUnpostQueueToBot();
    for (const { customer, load, reply } of due) {
      patchParamountLoad(customer, load.id, current => ({
        ...markRemovalQueued(current, 'covered'),
        notes: [current.notes, `Covered in the chat (${reply.from || 'customer'}: "${reply.text}"): sent to the removal bot`].filter(Boolean).join('\n')
      }));
    }
  }, [chatOutbox.items]);
  // 🚫 Hazmat out of New Philadelphia, OH already on the board comes off it (Daniel 2026-12-15: "make sure no agent
  // is posting loads out at this location"): the same as the 🚫 Covered button, on this TMS's computer.
  // 🔄 One-time van reset (src/app/vanReset.js, Daniel 2026-12-16): the RXO VAN, SNB, AHP and Para VAN loads that are
  // not booked come off Landstar and out of the lists, then this morning's big list is imported again with the van cut.
  // Only Daniel's TMS on the bot computer runs it, once (saved on this computer).
  // 🔁 Bookings that could not go to the bot for want of ZIPs (12/16: #CH-PerhamMNVanBurenTownship) are sent again once
  // the ZIPs are found from the cities (src/app/bookingZips.js). Only the TMS that runs the bots does it.
  const bookingRetryTried = useRef(new Set());
  useEffect(() => {
    if (!canStartBotHere()) return;
    const due = [];
    for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
      for (const load of loads || []) {
        const key = `${customer}|${load?.id}`;
        if (needsBookingRetry(load) && !bookingRetryTried.current.has(key)) { bookingRetryTried.current.add(key); due.push({ customer, load }); }
        // 💲 Carrier pay typed after the bot said "no carrier pay" (Daniel 12/17, 2555744): sent to the bot again once
        // the pay has not changed for a minute, once per amount.
        const pay = payToRetry(load);
        const payKey = pay ? payRetryKey(customer, load, pay) : '';
        if (payKey && !payRetries.has(payKey)) {
          payRetries.set(payKey, 'waiting');
          setTimeout(() => {
            const current = (paramountLatest.map?.[customer] || []).find(item => String(item?.id) === String(load.id));
            if (!current || payToRetry(current) !== pay) { payRetries.delete(payKey); return; }
            const request = buildAssignRequest(customer, current);
            if (!request.item) return;
            payRetries.set(payKey, 'sent');
            addToAssignQueue(request.item);
            void sendAssignQueueToBot();
          }, PAY_SETTLE_MS);
        }
      }
    }
    if (!due.length) return;
    void (async () => {
      for (const { customer, load } of due) {
        const filled = await fillBookingZips(load);
        const request = buildAssignRequest(customer, filled);
        if (!request.item) continue;
        const notes = String(filled.notes || '').split('\n').filter(line => !line.includes(MISSING_POSTING_NOTE)).join('\n');
        patchParamountLoad(customer, load.id, current => ({ ...current, origZip: filled.origZip, destZip: filled.destZip, notes }));
        addToAssignQueue(request.item);
        void sendAssignQueueToBot();
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerOrdersMap]);
  const vanResetIdle = useRef(0);
  useEffect(() => {
    if (!canStartBotHere() || !isTmsOwner(userId) || !chatInboxBase) return undefined;
    const storeKey = `landstar_vanReset_${VAN_RESET_ID}`;
    const read = () => { try { return JSON.parse(localStorage.getItem(storeKey) || 'null'); } catch { return null; } };
    const save = value => { try { localStorage.setItem(storeKey, JSON.stringify(value)); } catch { /* next check */ } };
    const tick = async () => {
      const state = read();
      let removalIdle = false;
      if (state?.phase === 'removing') {
        try {
          const status = await (await fetch('http://127.0.0.1:47615/status', { signal: AbortSignal.timeout(8000) })).json();
          removalIdle = /Waiting for queued removals/i.test(String(status?.removal?.message || ''));
        } catch { removalIdle = false; }
        vanResetIdle.current = removalIdle ? vanResetIdle.current + 1 : 0;
      }
      const step = nextVanResetStep(state, { removalIdle, idleChecks: vanResetIdle.current });
      if (step === 'start') {
        const map = paramountLatest.map || customerOrdersMap;
        // Only once every list is loaded (an empty list on a fresh start must not count as done).
        if (!VAN_RESET_LISTS.every(name => Array.isArray(map?.[name]) && map[name].length)) return;
        const plan = planVanReset(map);
        if (plan.unpost.length) {
          addToUnpostQueue(plan.unpost.map(({ customer, load }) => ({ customer, loadId: String(load.id), posting: load.landstarPosting, landstarLoadId: String(load.landstarLoadId || '') })));
          void sendUnpostQueueToBot();
        }
        setCustomerOrdersMap(prev => Object.fromEntries(Object.entries(prev).map(([customer, loads]) => [customer,
          plan.remove[customer] && Array.isArray(loads) ? loads.filter(load => !plan.remove[customer].has(String(load.id))) : loads])));
        save({ phase: 'removing', at: Date.now(), removed: plan.removed, unposted: plan.unpost.length, kept: plan.kept });
        console.info(`🔄 Van reset: ${plan.removed} load(s) removed, ${plan.unpost.length} sent to the removal bot, ${plan.kept} booked kept.`);
      } else if (step === 'reimport') {
        try {
          const reply = await (await fetch(`${chatInboxBase}/redo-big-list`, { method: 'POST' })).json();
          save({ ...state, phase: 'reimported', reimportedAt: Date.now(), name: reply?.name || '' });
          if (!reply?.name) pushNotice('🔄 Van reset: the removals are done, but this morning\'s big list was not found to import again. Import it by hand.', 'warn');
        } catch (error) {
          pushNotice(`🔄 Van reset: the big list could not be put back for import (${error.message}). It tries again in a minute.`, 'warn');
        }
      }
    };
    void tick();
    const timer = setInterval(() => { void tick(); }, 60 * 1000);
    return () => clearInterval(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, chatInboxBase, Boolean((paramountLatest.map || customerOrdersMap)?.[VAN_RESET_LISTS[0]]?.length)]);
  const blockedHandledRef = useRef(new Set());
  useEffect(() => {
    if (!canStartBotHere()) return;
    const due = [];
    for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
      for (const load of loads || []) {
        if (!load?.landstarPosting || load.landstarRemoval?.state || String(load.status).toUpperCase() === 'BOOKED') continue;
        if (!isBlockedHazmatOrigin(load, customer) || blockedHandledRef.current.has(`${customer}|${load.id}`)) continue;
        due.push({ customer, load });
      }
    }
    if (!due.length) return;
    due.forEach(({ customer, load }) => blockedHandledRef.current.add(`${customer}|${load.id}`));
    addToUnpostQueue(due.map(({ customer, load }) => ({ customer, loadId: String(load.id), posting: load.landstarPosting, landstarLoadId: String(load.landstarLoadId || '') })));
    void sendUnpostQueueToBot();
    for (const { customer, load } of due) {
      patchParamountLoad(customer, load.id, current => ({
        ...markRemovalQueued(current, 'blocked origin'),
        notes: [current.notes, 'Hazmat out of New Philadelphia, OH: Landstar does not allow posting it; sent to the removal bot'].filter(Boolean).join('\n')
      }));
    }
    pushNotice(`🚫 ${due.length} hazmat load(s) out of New Philadelphia, OH were posted: sent to the removal bot to take them off Landstar.`, 'warn');
  }, [customerOrdersMap]);
  // ✕ Remove on an offer in the list: hidden on this computer (the newest 500 are kept).
  const [hiddenOffers, setHiddenOffers] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem('landstar_hiddenOffers') || '[]')); } catch { return new Set(); }
  });
  const hideOffer = id => {
    if (!id) return;
    setHiddenOffers(current => {
      const next = new Set([...current, id]);
      try { localStorage.setItem('landstar_hiddenOffers', JSON.stringify([...next].slice(-500))); } catch { /* this browser only */ }
      return next;
    });
  };
  const postChatOutbox = async body => {
    const response = await fetch('/api/chat-outbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const reply = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(reply.error || `HTTP ${response.status}`);
    return reply;
  };
  // The panel's Add an offer: a load in the TMS goes through the normal offer (saved on the load, OFFER); any
  // other load number is posted as a plain offer message.
  // A teammate's offer that is not on a load: through the website's server to Daniel's chat bot, with who sent
  // it in front ("ANP (Olga Castro): ..."), like sendDriverOffer.
  const sendTeammateChatOffer = async body => {
    let email = '';
    try { email = (await supabase?.auth?.getSession?.())?.data?.session?.user?.email || ''; } catch { /* unknown */ }
    const person = email.split('@')[0].split(/[._-]+/).filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join(' ');
    const code = String(profile.postingCode || '').trim().toUpperCase();
    const label = [code, person && (code ? `(${person})` : person)].filter(Boolean).join(' ');
    const response = await fetch('/api/team-key', {
      method: 'POST', headers: await signedInJsonHeaders(),
      body: JSON.stringify({ action: 'offer', ...body, text: label ? `${label}: ${body.text}` : body.text }), signal: AbortSignal.timeout(15000)
    });
    const reply = await response.json().catch(() => ({}));
    if (!response.ok || !reply.ok) throw new Error(reply.error || `HTTP ${response.status}`);
  };
  const sendManualOffer = async ({ kind, loadId, rate, note, found }) => {
    if (found) {
      const text = `${buildOfferMessage(found.load, { rate })}${note ? ` ${note.replace(/\.?$/, '.')}` : ''}`;
      await sendDriverOffer(found.customer, found.load, { driverRate: rate, margin: 0, rate, eta: '', notes: note, text, kind });
    } else if (teammateChatOffers) {
      await sendTeammateChatOffer({ kind, text: manualOfferText(loadId, rate, note), key: `manual|${kind}|${loadId}|${Date.now()}`, loadId });
      pushNotice(`💬 Offer on load ${loadId} ($${rate.toLocaleString('en-US')}) saved; Daniel's computer posts it in the chat within a minute.`, 'auto');
    } else {
      await postChatOutbox({ kind, text: manualOfferText(loadId, rate, note), key: `manual|${kind}|${loadId}|${Date.now()}`, loadId, by: userId });
      pushNotice(`💬 Offer on load ${loadId} ($${rate.toLocaleString('en-US')}) goes to the chat in a few seconds.`, 'auto');
    }
    setTimeout(readChatOutbox, 1500);
    return '';
  };
  // Save only: an offer already made in the chat by hand; written down (and on the load), never posted.
  const saveManualOffer = async ({ kind, loadId, rate, note, found }) => {
    const at = Date.now();
    const key = `manual|${kind}|${loadId}|${at}`;
    const text = found ? buildOfferMessage(found.load, { rate }) : manualOfferText(loadId, rate, note);
    if (teammateChatOffers) await sendTeammateChatOffer({ kind, text, key, loadId, manual: true });
    else await postChatOutbox({ kind, text, key, loadId, manual: true, by: userId });
    if (found) {
      patchParamountLoad(found.customer, found.load.id, current => ({
        ...current, status: 'OFFER', tag: 'OFFER',
        offer: { driverRate: rate, margin: 0, rate, eta: '', notes: note, at, key, sendState: 'manual' }
      }));
    }
    void readChatOutbox();
    return '';
  };

  // A load with the driver's cell that is now an offer (typing the phone moves it to OFFER): that
  // driver's calls come off 📞 Calls (Daniel 2026-11-30). Each load and number is handled once.
  const offerPhoneDone = useRef(new Set());
  const offerPhone = selectedOrder && String(selectedOrder.status || '').toUpperCase() === 'OFFER'
    ? String(selectedOrder.driverPhone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') : '';
  const offerPhoneKey = offerPhone.length === 10 ? `${selectedBroker}|${selectedOrder?.id}|${offerPhone}` : '';
  useEffect(() => {
    if (!canSeeCalls || !offerPhoneKey || offerPhoneDone.current.has(offerPhoneKey)) return undefined;
    const timer = setTimeout(() => {
      offerPhoneDone.current.add(offerPhoneKey);
      dismissCallsFromPhone(supabase, offerPhone)
        .then(removed => { if (removed) setNewCallCount(count => Math.max(0, count - removed)); })
        .catch(error => console.error('Could not take the call off the list:', error));
    }, 2000); // the number is finished being typed
    return () => clearTimeout(timer);
  }, [offerPhoneKey, canSeeCalls]);
  useEffect(() => {
    if (!canSeeCalls) return undefined;
    let cancelled = false;
    const count = async () => {
      // The same calls the 📞 Calls list shows as new (src/app/CallsPanel.jsx countNewCalls).
      const [{ data, error }, removed] = await Promise.all([
        supabase.from('call_leads').select('call_sid, seen, status').eq('seen', false).limit(200),
        supabase.from('team_data').select('value').eq('key', CALLS_DISMISSED_KEY).maybeSingle()
      ]);
      if (!cancelled && !error) setNewCallCount(countNewCalls(data, new Set(readDismissedCalls(removed?.data?.value))));
    };
    // Driver issue calls: a note on that load (once per call), so the problem stays with the load.
    const noteIssues = async () => {
      const { data, error } = await supabase.from('call_leads').select('*').in('call_type', ['issue', 'text']).eq('noted', false).eq('status', 'done').limit(20);
      if (cancelled || error) return;
      for (const call of data || []) {
        const found = findOfferedLoad(call.issue?.loadId || call.known_load?.loadId, paramountLatest.map);
        // 📱 A driver's text with an ETA goes to the customer's tracking email (Daniel 2026-12-13: "if the
        // driver responds to the text message with an ETA, respond to the customer email giving them that,
        // except for customer AMERICO"): the same "driver ETA" email as a reply by email, from the computer
        // that runs the bots (another one leaves the text for it).
        const textEta = call.call_type === 'text' && found ? findDriverEta(call.summary) : '';
        const etaEmail = Boolean(textEta) && getsDriverEtaEmail(found.customer);
        if (etaEmail && !canStartBotHere()) continue;
        if (etaEmail) {
          const { customer, load } = found;
          const id = `eta|text|${call.call_sid}`;
          patchParamountLoad(customer, load.id, current => ({ ...current, ...driverEtaPatch(current, current.paramountTracking || {}, textEta, Date.now(), call.summary) }));
          try {
            const thread = await callParamountEmail({ action: 'thread', orderNumber: String(load.id), ...trackingThreadParams(customer, load) });
            const draft = {
              id, kind: 'driverEta', customer, loadId: String(load.id), request: call.summary,
              text: buildParamountEtaEmail(load, load.paramountTracking || {}, textEta, { greetingName: greetingNameFrom(thread.to?.[0]), phone: paramountLatest.phone }),
              to: thread.to || [], cc: thread.cc || []
            };
            if (readApprovedCount(trackingApprovedKey(customer)) >= PARAMOUNT_AUTO_SEND_AFTER) await sendParamountDraft(draft, { auto: true });
            else setParamountDrafts(current => (current.some(item => item.id === id) ? current : [...current, draft]));
          } catch (error) {
            console.warn(`Could not prepare the ETA email for order ${load.id}: ${error.message}`);
          }
        }
        if (found) {
          const note = call.call_type === 'text'
            ? `📱 ${new Date(call.created_at).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} driver texted: ${call.summary}`
            : issueNote(call);
          patchParamountLoad(found.customer, found.load.id, load => ({ ...load, notes: [load.notes, note].filter(Boolean).join('\n') }));
        }
        await supabase.from('call_leads').update({ noted: true }).eq('call_sid', call.call_sid);
      }
    };
    const run = () => { count(); noteIssues(); };
    run();
    const timer = setInterval(run, 60000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [canSeeCalls]);

  // 📱 New-load texts to approved regular drivers (Daniel 2026-11-28): every 10 minutes the website
  // (api/voice.js ?mode=notify) texts them live Landstar loads on lanes they hauled, each load once,
  // never a rate. Daniel approves a driver on a load's lane history (src/app/LaneHistoryNote.jsx).
  const laneTextDriversRef = useRef({});
  laneTextDriversRef.current = profile.laneTextDrivers || {};
  // 🎤 Talk to the TMS (src/app/AssistantPanel.jsx), Daniel only.
  const [showAssistant, setShowAssistant] = useState(false);
  // true when F2 opened it: listening starts without a tap on 🎤 Talk.
  const [assistantAutoListen, setAssistantAutoListen] = useState(false);
  // 💵 Settlement check (Billing tab, src/app/SettlementPage.jsx): the TMS on this computer reads
  // Jorge's settlement emails from Gmail every 3 hours, keeps the last 6 in My Settings (so the phone
  // sees them), marks paid loads and learns freight bills of unpaid trips (src/lib/settlement.js).
  const [settlementChecking, setSettlementChecking] = useState(false);
  const [settlementError, setSettlementError] = useState('');
  const profileNowRef = useRef(profile);
  profileNowRef.current = profile;
  const checkSettlementsNow = async () => {
    setSettlementChecking(true);
    setSettlementError('');
    try {
      const found = (await callParamountEmail({ action: 'settlements' })).settlements || [];
      const current = profileNowRef.current;
      const known = new Set((current.settlements || []).map(item => item.date));
      const merged = [...found, ...(current.settlements || []).filter(item => !found.some(next => next.date === item.date))]
        .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 6);
      const nextProfile = { ...current, settlements: merged };
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
      setCustomerOrdersMap(prev => merged.reduce((map, item) => applySettlement(map, checkSettlement(item, map)), prev));
      // Paid history (Daniel 2026-11-28: loads paid on older settlements showed unpaid): once a week,
      // the last ~4 months of settlements mark every load they paid.
      if (Date.now() - (Date.parse(current.settlementHistoryAt || '') || 0) > 7 * 86400000) {
        const history = (await callParamountEmail({ action: 'settlements', days: 130, max: 20 })).settlements || [];
        if (history.length) {
          setCustomerOrdersMap(prev => history.reduce((map, item) => applySettlement(map, checkSettlement(item, map)), prev));
          const latest = profileNowRef.current;
          const withStamp = { ...latest, settlementHistoryAt: new Date().toISOString() };
          if (writeSyncedKey('landstar_profile', JSON.stringify(withStamp))) setProfile(withStamp);
        }
      }
      // Each agent's unpaid trips (no money) for their own TMS (src/app/SettlementPage.jsx AgentUnpaidPage).
      if (supabase && merged[0]) {
        try {
          await supabase.from('team_data').upsert({ key: 'settlementUnpaid', value: JSON.stringify(unpaidReport(merged)), updated_at: new Date().toISOString() }, { onConflict: 'key' });
        } catch (error) {
          console.warn('Could not share the unpaid loads with the team:', error);
        }
      }
      for (const item of found.filter(next => !known.has(next.date))) {
        const check = checkSettlement(item, paramountLatest.map || {});
        const flagged = check.waiting.filter(line => line.flag).length + check.missing.length;
        pushNotice(`💵 Settlement ${item.date.slice(5).replace('-', '/')} from Jorge: ${check.paid.length} paid, your pay $${settlementPay(item).total.toFixed(2)}${flagged ? `, ${flagged} to check` : ''}. See Billing → Settlement${item.totals?.SNB ? " (Ivan's settlement is ready for you to review)" : ''}.`, 'auto');
      }
    } catch (error) {
      setSettlementError(error.message || 'Could not read the settlement emails.');
    } finally {
      setSettlementChecking(false);
    }
  };
  // The email bot reads the settlements now (bot/settlement-worker.js), even with this page closed;
  // the TMS only reads Gmail when Daniel taps Check Gmail now.
  useEffect(() => undefined, [canSeeCalls]);
  // 📧 Ivan's settlement: Daniel's tap (here or on the phone) saves it as approved in My Settings;
  // this computer sends it within a minute, once (email record key settlement-ivan-<date>).
  const saveSettlementEmail = (date, patch) => {
    const current = profileNowRef.current;
    const emails = { ...(current.settlementEmails || {}) };
    emails[date] = { ...(emails[date] || {}), ...patch };
    const nextProfile = { ...current, settlementEmails: emails };
    try {
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
    } catch (error) {
      console.error("Could not save Ivan's settlement:", error);
    }
  };
  // What Daniel saw in the preview is exactly what is sent (subject, plain text and HTML statement).
  const approveIvanSettlement = (date, { subject, text, html }) => saveSettlementEmail(date, { subject, text, html, approvedAt: new Date().toISOString(), error: '' });
  useEffect(() => {
    if (!canSeeCalls || !canStartBotHere()) return undefined;
    let busy = false;
    const sendApproved = async () => {
      if (busy) return;
      busy = true;
      try {
        for (const [date, email] of Object.entries(profileNowRef.current.settlementEmails || {})) {
          if (!email?.approvedAt || email.sentAt) continue;
          try {
            await callParamountEmail({ action: 'settlementSend', subject: email.subject, text: email.text, html: email.html, emailKey: `settlement-ivan-${date}`, emailMeta: { kind: 'settlement', to: 'Ivan' } });
            saveSettlementEmail(date, { sentAt: new Date().toISOString(), error: '' });
            pushNotice(`📧 Sent Ivan his settlement for ${date.slice(5).replace('-', '/')}.`, 'auto');
          } catch (error) {
            if (error.emailRecord === 'sent') saveSettlementEmail(date, { sentAt: new Date().toISOString(), error: '' });
            else saveSettlementEmail(date, { error: error.message || 'Could not send.' });
          }
        }
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => { void sendApproved(); }, 60000);
    void sendApproved();
    return () => clearInterval(timer);
  }, [canSeeCalls]);
  // 📋 Teammates: their own loads not paid yet, from the settlement Daniel's TMS shared (team_data).
  const isTeammate = Boolean(supabase && userId && !isTmsOwner(userId));
  const [teamUnpaid, setTeamUnpaid] = useState(null);
  // Their own part of Daniel's settlements, written by his email bot (bot/settlement-worker.js
  // 'settlement_shared': { code, settlements, weeks }); for teammates with no Gmail (2026-11-29).
  const [sharedSettlement, setSharedSettlement] = useState(null);
  useEffect(() => {
    if (!isTeammate) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const { data } = await supabase.from('team_data').select('value').eq('key', 'settlementUnpaid').maybeSingle();
        if (!cancelled && data?.value) setTeamUnpaid(JSON.parse(data.value));
      } catch { /* try again later */ }
      try {
        const { data } = await supabase.from('app_data').select('value').eq('user_id', userId).eq('key', 'settlement_shared').maybeSingle();
        if (!cancelled && data?.value) {
          const shared = JSON.parse(data.value);
          setSharedSettlement(shared);
          // No Gmail settlements of their own: mark their loads paid from these (oldest first).
          const current = profileNowRef.current;
          if (!(current.settlements || []).length && (shared.settlements || []).length) {
            const rules = rulesFor(current.settlementRules, current.postingCode);
            const oldestFirst = [...shared.settlements].sort((a, b) => String(a.date).localeCompare(String(b.date)));
            setCustomerOrdersMap(prev => oldestFirst.reduce((map, item) => applySettlement(map, checkSettlement(item, map, rules)), prev));
          }
        }
      } catch { /* try again later */ }
    };
    void load();
    const timer = setInterval(load, 30 * 60 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [isTeammate]);
  // 💵 What the email bot found (bot/settlement-worker.js): settlements, paid history, weekly pay and
  // Ivan's emails it sent. Daniel's own private row (app_data 'settlement_state').
  const [settlementState, setSettlementState] = useState(null);
  useEffect(() => {
    if (!canSeeCalls) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const { data } = await supabase.from('app_data').select('value').eq('user_id', userId).eq('key', 'settlement_state').maybeSingle();
        if (!cancelled && data?.value) setSettlementState(JSON.parse(data.value));
      } catch { /* try again later */ }
    };
    void load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [canSeeCalls]);
  useEffect(() => {
    if (settlementState?.paid) setCustomerOrdersMap(prev => applyPaidIndex(prev, settlementState.paid));
  }, [settlementState]);
  // 💵 Teammates' own settlements (Daniel 2026-11-28): the "Settlement" emails Jorge sends THEM, read
  // from their own Gmail by the website (api/prospect-email.js 'settlements') every 3 hours while
  // their TMS is open. Kept in their own My Settings (private), with their own pay rules
  // (settlementRules, set on the Settlement tab). Nothing is sent to anyone.
  const [mySettlementCheck, setMySettlementCheck] = useState({ busy: false, error: '', needsGmail: false });
  const myRules = rulesFor(profile.settlementRules, profile.postingCode);
  // A teammate's pay history (up to 60 weeks) with their own rules, like Daniel's weeks from the email bot.
  // A teammate's settlements: from their own Gmail, else their part of Daniel's (sharedSettlement).
  const mySettlements = (profile.settlements || []).length ? profile.settlements : (sharedSettlement?.settlements || []);
  const myPayWeeks = (() => {
    if (!isTeammate) return [];
    const byDate = new Map((sharedSettlement?.weeks || []).map(week => [week.date, week]));
    for (const week of profile.settlementWeeks || []) byDate.set(week.date, week);
    for (const item of mySettlements) byDate.set(item.date, { date: item.date, totals: item.totals || {}, paidCount: (item.paid || []).length });
    return [...byDate.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .map(week => ({ ...week, ...settlementPay(week, myRules) }));
  })();
  const saveMyRules = rules => {
    const nextProfile = { ...profileNowRef.current, settlementRules: rules };
    try {
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
    } catch (error) {
      console.error('Could not save your pay rules:', error);
    }
  };
  const callMyGmail = async body => {
    const token = (await supabase?.auth?.getSession?.())?.data?.session?.access_token;
    if (!token) throw new Error('Sign in to the TMS first.');
    const response = await fetch(`${publicSiteUrl}/api/prospect-email`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `The website answered HTTP ${response.status}.`);
    return result;
  };
  const checkMySettlements = async () => {
    setMySettlementCheck(current => ({ ...current, busy: true, error: '' }));
    try {
      // Daniel 2026-11-29: teammates get the same settlement page he has. Once a day the last ~4 months
      // (up to 20 settlements, like his email bot) for the pay history and loads paid on older weeks.
      const wantHistory = Date.now() - (Date.parse(profileNowRef.current.settlementHistoryAt || '') || 0) > 24 * 60 * 60 * 1000;
      let found;
      let gotHistory = false;
      try {
        found = (await callMyGmail(wantHistory ? { action: 'settlements', days: 130, max: 20 } : { action: 'settlements', max: 6 })).settlements || [];
        gotHistory = wantHistory;
      } catch (error) {
        // 20 weeks can be slow for the website: the newest 6 still come in; the history tries again next time.
        if (!wantHistory || /connect your gmail/i.test(error.message || '')) throw error;
        found = (await callMyGmail({ action: 'settlements', max: 6 })).settlements || [];
      }
      const current = profileNowRef.current;
      const merged = [...found, ...(current.settlements || []).filter(item => !found.some(next => next.date === item.date))]
        .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 6);
      const weekOf = item => ({ date: item.date, totals: item.totals || {}, paidCount: (item.paid || []).length });
      const weeks = [...found.map(weekOf), ...(current.settlementWeeks || []).filter(week => !found.some(item => item.date === week.date))]
        .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 60);
      const nextProfile = { ...current, settlements: merged, settlementWeeks: weeks, ...(gotHistory ? { settlementHistoryAt: new Date().toISOString() } : {}) };
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
      const rules = rulesFor(current.settlementRules, current.postingCode);
      // Oldest first, so the newest settlement has the last word on each load.
      const toApply = [...found].sort((a, b) => String(a.date).localeCompare(String(b.date)));
      setCustomerOrdersMap(prev => toApply.reduce((map, item) => applySettlement(map, checkSettlement(item, map, rules)), prev));
      setMySettlementCheck({ busy: false, error: found.length ? '' : 'No “Settlement” emails from Jorge in your Gmail in the last 60 days.', needsGmail: false });
    } catch (error) {
      const needsGmail = /connect your gmail/i.test(error.message || '');
      setMySettlementCheck({ busy: false, error: needsGmail ? '' : error.message, needsGmail });
    }
  };
  const connectMyGmail = async () => {
    try {
      const { url } = await callMyGmail({ action: 'connectUrl' });
      window.location.assign(url);
    } catch (error) {
      setMySettlementCheck(current => ({ ...current, error: `Could not start the Gmail connection: ${error.message}` }));
    }
  };
  useEffect(() => {
    if (!isTeammate) return undefined;
    const first = setTimeout(() => { void checkMySettlements(); }, 20000);
    const timer = setInterval(() => { void checkMySettlements(); }, 3 * 60 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [isTeammate]);
  const saveLaneTextDriver = (phone, name, on) => {
    const drivers = { ...(profile.laneTextDrivers || {}) };
    if (on) drivers[phone] = name || ''; else delete drivers[phone];
    const nextProfile = { ...profile, laneTextDrivers: drivers };
    try {
      if (writeSyncedKey('landstar_profile', JSON.stringify(nextProfile))) setProfile(nextProfile);
    } catch (error) {
      console.error('Could not save the lane text drivers:', error);
    }
  };
  useEffect(() => {
    if (!canSeeCalls) return undefined;
    let cancelled = false;
    const send = async () => {
      const approved = laneTextDriversRef.current;
      if (!Object.keys(approved).length) return;
      try {
        const token = (await supabase.auth.getSession())?.data?.session?.access_token;
        if (!token || cancelled) return;
        const response = await fetch(`${publicSiteUrl}/api/voice?mode=notify`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ approved })
        });
        const result = await response.json().catch(() => ({}));
        for (const item of result.texted || []) {
          if (!cancelled) pushNotice(`📱 Texted ${item.name || 'a driver'} new loads on their lanes: Landstar #${item.loads.join(', #')}.`, 'auto');
        }
      } catch (error) {
        console.warn('Lane texts did not go out this time:', error);
      }
    };
    const first = setTimeout(send, 30000);
    const timer = setInterval(send, 10 * 60000);
    return () => { cancelled = true; clearTimeout(first); clearInterval(timer); };
  }, [canSeeCalls]);

  // 📱 Did the driver texts reach the phones? (Daniel 2026-12-15: "add delivery tracking for the driver
  // texts"; src/lib/textDelivery.js.) A text was only ever known as "the texting service took it". Every
  // 10 minutes the website asks that service what became of today's texts (api/voice.js ?mode=textstatus;
  // nothing is sent): each booked load on the Tracking page shows its driver's text, and once a morning a
  // notice says how the 7 AM check-in texts did and which drivers did not get theirs.
  const [textDelivery, setTextDelivery] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('landstar_textDelivery'));
      // Yesterday's texts are not today's.
      return saved && Number(saved.since) >= new Date().setHours(0, 0, 0, 0) ? saved : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!canSeeCalls) return undefined;
    let cancelled = false;
    const check = async () => {
      try {
        const token = (await supabase.auth.getSession())?.data?.session?.access_token;
        if (!token || cancelled) return;
        const since = new Date().setHours(0, 0, 0, 0);
        const response = await fetch(`${publicSiteUrl}/api/voice?mode=textstatus`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ since }), signal: AbortSignal.timeout(20000)
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result || !Array.isArray(result.messages) || cancelled) return;
        const delivery = { since, checkedAt: Date.now(), messages: result.messages, refused: Array.isArray(result.refused) ? result.refused : [] };
        setTextDelivery(delivery);
        try { localStorage.setItem('landstar_textDelivery', JSON.stringify(delivery)); } catch { /* shown all the same */ }
        // The morning notice: once a day on this computer, when the texts have had time to arrive.
        const report = morningTextReport(delivery, getBookedLoads(customerOrdersMapRef.current || {}));
        if (report && localStorage.getItem('landstar_textDeliveryTold') !== report.day) {
          try { localStorage.setItem('landstar_textDeliveryTold', report.day); } catch { /* told again next time */ }
          pushNotice(report.text, report.tone);
        }
      } catch (error) {
        console.warn('The text deliveries were not read this time:', error);
      }
    };
    const first = setTimeout(check, 45000);
    const timer = setInterval(check, 10 * 60000);
    return () => { cancelled = true; clearTimeout(first); clearInterval(timer); };
  }, [canSeeCalls]);

  const handleFieldChange = (field, value) => {
    handleInputChange(field, value);
  };

  const handleRateKeyDown = event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const rate = Number(String(selectedOrder?.rateInput || '').replace(/[$,]/g, ''));
    if (!(rate > 0) || !Number.isFinite(rate)) return;

    const currentIndex = filteredOrders.findIndex(order => order.id === selectedOrder.id);
    const nextOrder = currentIndex >= 0 ? filteredOrders[currentIndex + 1] : null;
    if (nextOrder) setSelectedOrder(nextOrder);
  };

  const entCount = orders.filter(o => o.status === 'ENT').length;
  const bookedCount = orders.filter(o => o.status === 'BOOKED').length;
  // Counts and the driver list over every load: worked out when the loads change, not on every redraw
  // (Daniel 2026-12-15, "1 through 5": each redraw scanned all 14,600 loads five times).
  const offerCount = useMemo(() => Object.entries(customerOrdersMap || {}).reduce((sum, [account, loads]) => sum + (loads || []).filter(o => o?.status === 'OFFER' && isOwnOffer(account, o)).length, 0), [customerOrdersMap, userId]);
  // Daniel sees only his own booked loads on Booked Loads (12/11: Ivan's SNB loads hidden); Ivan still sees his.
  const ownBookedMap = useMemo(() => (isTmsOwner(userId) ? Object.fromEntries(Object.entries(customerOrdersMap || {}).filter(([account]) => !isTeammateAccount(account))) : customerOrdersMap), [customerOrdersMap, userId]);
  const allBookedCount = useMemo(() => Object.values(ownBookedMap || {}).reduce((sum, loads) => sum + (loads || []).filter(o => o?.status === 'BOOKED').length, 0), [ownBookedMap]);
  const driverDirectory = useMemo(() => buildDriverDirectory(customerOrdersMap), [customerOrdersMap]);

  const handleBackupExport = () => {
    flushPendingSave(); // the backup includes what was typed a moment ago
    const data = {};
    Object.keys(localStorage)
      .filter(key => key.startsWith('landstar_') && key !== 'landstar_gmailClientId')
      .forEach(key => { data[key] = localStorage.getItem(key); });
    const blob = new Blob([JSON.stringify({ app: 'landstar-tms-reader', savedAt: new Date().toISOString(), data })], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `landstar-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Replaces the whole load list with a saved copy from History; customers in the copy
  // are added back to the customer list. Returns false when it could not be saved.
  const restoreLoadListSnapshot = snapshotValue => {
    let parsed;
    try {
      parsed = JSON.parse(snapshotValue);
    } catch (error) {
      return false;
    }
    // Never fall back to the sample loads for a damaged copy.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const nextOrders = removeExpiredExportedLoads(normalizeCustomerOrders(parsed));
    const nextBrokers = normalizeBrokerList([...brokers, ...Object.keys(nextOrders)]);
    const saved = persistAppData(nextBrokers, nextOrders);
    if (!saved) return false;
    setBrokers(nextBrokers);
    setCustomerOrdersMap(nextOrders);
    setSelectedOrder((nextOrders[selectedBroker] || [])[0] || null);
    return true;
  };

  const handleBackupImport = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      const entries = Object.entries(backup?.data || {})
        .filter(([key, value]) => key.startsWith('landstar_') && typeof value === 'string');
      if (backup?.app !== 'landstar-tms-reader' || entries.length === 0) {
        throw new Error('This is not a Landstar TMS backup file.');
      }
      if (!window.confirm(`Restore this backup (${new Date(backup.savedAt).toLocaleString()})? It will replace the customers, loads, rates and exported-load history in this browser.`)) return;
      entries.forEach(([key, value]) => localStorage.setItem(key, value));
      // Bump restored keys so other tabs and devices adopt the backup instead of
      // treating it as a regression from an outdated app version.
      const versions = readDataVersions();
      entries.forEach(([key]) => {
        if (syncedDataKeys.includes(key)) versions[key] = (versions[key] || 0) + 1;
      });
      localStorage.setItem(dataVersionKey, JSON.stringify(versions));
      window.location.reload();
    } catch (error) {
      notify(`Could not restore the backup: ${error.message}`);
    }
  };

  // A tab that is hidden or closed saves typing that is still waiting (scheduleSave). Kept last
  // among the hooks: tests address the earlier effects by position.
  // A teammate's Book Load reaches their bot through the cloud when their browser cannot reach it
  // (Daniel 2026-12-07: Jorge's bookings were never assigned on Landstar). Not for Daniel: his bot
  // takes no cloud jobs, so his phone's bookings wait for his computer as before.
  useEffect(() => {
    setAssignCloudSender(userId && !isTmsOwner(userId) ? queue => sendJobThroughCloud('assign', { bookings: queue }) : null);
    return () => setAssignCloudSender(null);
  }, [userId]);

  // AMERI loads never keep a DAT rate (Daniel 2026-12-07: #1214BAT1 kept the $5,963 DAT rate it got
  // minutes before the 12/04 "$0 off the rate sheet" rule). The rate goes blank for him to type.
  useEffect(() => {
    const stale = Object.entries(customerOrdersMap)
      .filter(([customer, list]) => isAmeriCustomer(customer) && Array.isArray(list) && list.some(isAmeriDatRate))
      .map(([customer]) => customer);
    if (!stale.length) return;
    const clear = load => (isAmeriDatRate(load) ? { ...load, rateInput: '', rateSource: undefined } : load);
    setCustomerOrdersMap(prev => {
      const next = { ...prev };
      stale.forEach(customer => { next[customer] = (prev[customer] || []).map(clear); });
      return next;
    });
    if (isAmeriCustomer(selectedBroker)) setSelectedOrder(current => (current ? clear(current) : current));
  }, [customerOrdersMap, selectedBroker]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
    const onHidden = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'hidden') flushPendingSave();
    };
    window.addEventListener('pagehide', flushPendingSave);
    if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onHidden);
    return () => {
      window.removeEventListener?.('pagehide', flushPendingSave);
      if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onHidden);
    };
  }, []);

  return (
    <div className="tms-shell flex flex-col md:flex-row min-h-screen md:h-screen text-white overflow-x-hidden md:overflow-hidden font-sans">
      <ProblemBanner problems={today?.problems || []} />
      {showRules && selectedBroker && (
        <CustomerRulesPanel
          customer={selectedBroker}
          rules={getCustomerRules(profile.customerRules, selectedBroker)}
          onSave={saveCustomerRules}
          onClose={() => setShowRules(false)}
        />
      )}
      <TruckLights />
      {/* 📱 Phone menu bar (src/app/PhoneNav.jsx; hidden on computers). */}
      <PhoneNav view={view} hasOpenLoad={Boolean(selectedOrder)} onLoads={() => setView('loads')} onBilling={() => setView('booked')} onSettings={openProfileSettings}
        onCalls={canSeeCalls ? () => setShowCalls(true) : null} callCount={newCallCount}
        onTalk={canSeeCalls || isTeammate ? () => { setAssistantAutoListen(false); setShowAssistant(true); } : null} />
      {/* Left Sidebar - Order List */}
      <div className="tms-sidebar w-full md:w-96 border-b md:border-b-0 md:border-r border-[#1c2541] flex flex-col">
        <div className="tms-sidebar-header p-3 border-b border-[#1c2541]">
          {/* 📱 On the website (phone): turn the bots on Daniel's computer on or off, first thing on the
              page (src/app/PhoneBotSwitch.jsx; Daniel 2026-11-28: it was hidden at the end of the button row). */}
          {supabase && userId && isTmsOwner(userId) && !canStartBotHere() && (
            <div className="mb-2 p-2 rounded border border-[#1c2541] bg-[#0b132b]">
              <PhoneBotSwitch supabase={supabase} />
            </div>
          )}
          {/* 🔎 Type part of a customer name to open it (12/16). */}
          <CustomerJump customers={brokers} selected={selectedBroker} onPick={name => { handleSelectBroker(name); setView('loads'); }} />
          <ToolsDrawer selected={selectedBroker} count={brokers.length}>
          <div className="tms-top-controls flex flex-col items-start gap-2 mb-2">
            <button
              type="button"
              onClick={() => setShowTools(open => !open)}
              aria-expanded={showTools}
              className="text-[10px] font-bold text-gray-300 hover:text-white self-start"
            >
              {showTools ? '▾ Hide tools' : '▸ Show tools'}
            </button>
            {showTools && (
            <div className="tms-toolbox">
              {/* Import and Data: two menus side by side (Daniel 2026-11-27: slim, professional). The
                  choices stay on the page while closed (only hidden), so a file picked from the list
                  is still read and a Data window that is open stays open. */}
              <div className="tms-menu-pair">
                <button
                  type="button"
                  onClick={() => { setShowImportMenu(open => !open); setShowDataMenu(false); }}
                  aria-expanded={showImportMenu}
                  className="tms-slim-btn tms-menu-toggle"
                  data-active={showImportMenu}
                  data-tone="emerald"
                >
                  <span>{isImportingScreenshot ? (screenshotImportProgress || 'Importing…') : 'Import'}</span>
                  <span className="tms-caret" aria-hidden="true">▾</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setShowDataMenu(open => !open); setShowImportMenu(false); }}
                  aria-expanded={showDataMenu}
                  className="tms-slim-btn tms-menu-toggle"
                  data-active={showDataMenu}
                  data-tone="violet"
                >
                  <span>Data</span>
                  <span className="tms-caret" aria-hidden="true">▾</span>
                </button>
              </div>
                <div
                  className={`tms-import-menu${showImportMenu ? '' : ' hidden'}`}
                  onClick={event => { if (event.target?.closest?.('button, label')) setShowImportMenu(false); }}
                >
                  <button
                    type="button"
                    onClick={handleAddManualLoad}
                    className="tms-tool"
                    data-accent="emerald"
                    title="Add one load by hand to the selected customer and fill it in. It stays until you delete it: importing the customer's list never removes it."
                  >
                    ＋ Add Load
                  </button>
                  {/* 📄 One pre-booked load from the customer's rate confirmation (src/app/rateConImport.js, 12/17). */}
                  <label
                    className={`tms-tool cursor-pointer ${isImportingScreenshot ? 'opacity-60 cursor-wait' : ''}`}
                    data-accent="emerald"
                    title="Choose (or drop here) the customer's rate confirmation, PDF or picture. The AI reads it and adds that one load to the selected customer, marked ⭐ Needs capacity, at the rate on the confirmation. Nothing is removed and nothing is exported: check it, then export it."
                    onDragOver={event => event.preventDefault()}
                    onDrop={event => {
                      event.preventDefault();
                      const file = event.dataTransfer?.files?.[0];
                      if (file && !isImportingScreenshot) void importScreenshotFile([file], 'ai', selectedBroker, { rateCon: true, addOnly: true });
                    }}
                  >
                    📄 Load from rate con
                    <input
                      type="file"
                      accept={RATE_CON_FILE_TYPES}
                      className="hidden"
                      disabled={isImportingScreenshot}
                      onChange={event => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) void importScreenshotFile([file], 'ai', selectedBroker, { rateCon: true, addOnly: true });
                      }}
                    />
                  </label>
                  {/* Only on a section that takes loads from DAT (RXO: only its Haz section, 12/10). */}
                  {getCustomerRules(profile.customerRules, selectedBroker).datCompany && datGroupsFor(selectedBroker, datAccounts()).length > 0 && (
                    <button
                      type="button"
                      onClick={handleGetFromDat}
                      disabled={isImportingScreenshot}
                      className="tms-tool"
                      data-accent="sky"
                      title={`Bring in every load ${getCustomerRules(profile.customerRules, selectedBroker).datCompany} has on DAT (postings of the last 24 hours, one load per lane and pickup day), into this section and the customer's other sections, each with its own equipment. It also runs by itself every 15 minutes; loads gone from DAT come off.`}
                    >
                      📡 Get from DAT
                    </button>
                  )}
                  <label className={`tms-tool cursor-pointer ${isImportingScreenshot ? 'opacity-60 cursor-wait' : ''}`} data-accent="emerald" title="Import the customer's list from one or more screenshots. Pick several pictures at once (Ctrl+click) when the list is longer than one screen; they are imported together as one list.">
                    <span>{isImportingScreenshot && screenshotImportMode === 'ai' ? screenshotImportProgress : 'Customer Screenshot'}</span>
                    <input type="file" accept="image/*" multiple onChange={handleScreenshotImport} className="hidden" disabled={isImportingScreenshot} />
                  </label>
                  {/* Paste NTG / Paste DAT Screenshot buttons removed (Daniel 2026-12-09): Ctrl+V does both. */}
                  <label
                    className="tms-tool cursor-pointer"
                    data-accent="sky"
                    title={`Import an Excel or OpenOffice (.ods) spreadsheet. An RXO order export (orderSearch_Export) of loads other agents booked becomes 🔥 hot lanes instead${hotLanes?.lanes ? ` (now ${Object.keys(hotLanes.lanes).length} from ${hotLanes.file || 'an order export'}, ${new Date(hotLanes.importedAt).toLocaleDateString('en-US')})` : ''}.`}
                  >
                    <span>Import Excel</span>
                    <input type="file" accept=".xlsx, .xls, .ods, .csv" multiple onChange={handleExcelImport} className="hidden" />
                  </label>
                  {/* 🧹 Clear export files (12/16): the spreadsheets the bot is done with, deleted now instead of after a day. */}
                  <button type="button" onClick={handleClearExportFiles} className="tms-tool" data-accent="amber" title="Delete the Landstar export spreadsheets the bot already posted or skipped (Downloads). Files still waiting to post are kept.">
                    🧹 Clear export files
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsGmailImportOpen(open => !open)}
                    className="tms-tool"
                    data-accent="rose"
                    title="Search Gmail for loads"
                  >
                    Import Gmail
                  </button>
                  <button
                    type="button"
                    onClick={() => setTextImport(current => (current === null ? '' : null))}
                    className="tms-tool"
                    data-accent="rose"
                    title="Paste a load list written as text (like Ryan's Square list in Google Chat): City, ST ZIP → City, ST ZIP, then the details"
                  >
                    Paste Text List
                  </button>
                </div>
                <div
                  className={`tms-data-menu${showDataMenu ? '' : ' is-closed'}`}
                  onClick={event => { if (!event.target?.closest?.('[role="dialog"]') && event.target?.closest?.('button, label')) setShowDataMenu(false); }}
                >
                  {/* Backup / Restore removed (Daniel 2026-12-09): everything is saved in the cloud. */}
                  <LoadListHistory onRestore={restoreLoadListSnapshot} />
                  <Prospects />
                  <ChOffers onAddToTms={handleAddChOffersToTms} newLanes={chOffersNewLanes} inTmsKeys={chOffersInTmsKeys} onOpenLoad={openChOffersLoad} />
                </div>
            </div>
            )}
          </div>

          {textImport !== null && (
            <div className="mb-3 rounded border border-rose-700/60 bg-[#0b132b] p-2.5">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-white">Paste Text List → {selectedBroker || 'pick a customer first'}</span>
                <button type="button" onClick={() => setTextImport(null)} className="text-gray-400 hover:text-white text-xs cursor-pointer" aria-label="Close text import">✕</button>
              </div>
              <p className="text-[10px] text-gray-400 mb-1">
                Copy the whole message (each load starts with "City, ST ZIP → City, ST ZIP") and paste it here. The pickup day is estimated from the delivery date and miles; it's written in each load's notes so you can confirm it.
              </p>
              <textarea
                value={textImport}
                onChange={event => setTextImport(event.target.value)}
                rows={8}
                placeholder={'Charlotte, NC 28273 → Cincinnati, OH 45246\nHAZMAT · UN2796 SULFURIC ACID · Van · 43,504 lbs · 491 mi · Ref 31474-08698 · PU 06:00–14:00 · DEL Tue 11/24'}
                className="w-full bg-[#161f36] border border-[#1c2541] rounded p-1.5 text-xs text-white placeholder-gray-500 mb-2 font-mono"
              />
              <button
                type="button"
                disabled={!selectedBroker || !textImport.trim()}
                onClick={handleTextImport}
                className="bg-rose-700 hover:bg-rose-600 disabled:opacity-50 px-3 py-1 text-xs font-bold rounded text-white cursor-pointer"
              >
                Import into {selectedBroker || '…'}
              </button>
            </div>
          )}
          {isGmailImportOpen && (
            <div className="mb-3 rounded border border-red-700/60 bg-[#0b132b] p-2.5">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-white">Gmail Load Import</span>
                <button
                  type="button"
                  onClick={() => setIsGmailImportOpen(false)}
                  className="text-xs text-gray-400 hover:text-white"
                  aria-label="Close Gmail import"
                >
                  Close
                </button>
              </div>
              <p className="text-[10px] leading-relaxed text-gray-400 mb-2">
                Setup required once: in Google Cloud Console, create a project, enable Gmail API, configure the OAuth consent screen and create an OAuth Client ID for a Web application. Add this app’s origin (localhost:5173 and your deployed origin) to Authorized JavaScript origins. Do not enter a client secret here.
              </p>
              <label className="block text-[10px] text-gray-400 mb-1" htmlFor="gmail-client-id">Google OAuth Web client ID</label>
              <input
                id="gmail-client-id"
                type="text"
                value={gmailClientId}
                onChange={event => setGmailClientId(event.target.value)}
                placeholder="...apps.googleusercontent.com"
                className="w-full bg-[#161f36] border border-[#1c2541] rounded p-1.5 text-xs text-white placeholder-gray-500 mb-2"
              />
              <label className="block text-[10px] text-gray-400 mb-1" htmlFor="gmail-search-query">Gmail search query</label>
              <input
                id="gmail-search-query"
                type="text"
                value={gmailQuery}
                onChange={event => setGmailQuery(event.target.value)}
                placeholder="newer_than:7d or from:sender@example.com"
                className="w-full bg-[#161f36] border border-[#1c2541] rounded p-1.5 text-xs text-white placeholder-gray-500 mb-2"
              />
              <p className="text-[10px] text-gray-500 mb-2">
                Imports only the newest email matching this query. Only requests Gmail read-only access after you authorize Google. Pickup date comes from date headings; delivery dates are left blank if absent.
              </p>
              <p className="text-[10px] text-amber-300 mb-2">
                Every import calculates driving miles with Google Routes for all customers, replacing the miles on the import. Enable the Routes API and configure GOOGLE_MAPS_API_KEY on the server (or in your local .env file); never put the key in browser code.
              </p>
              {gmailImportProgress && <p role="status" className="text-[10px] text-amber-300 mb-2">{gmailImportProgress}</p>}
              <button
                type="button"
                onClick={handleGmailImport}
                disabled={!gmailAuthReady || gmailImportProgress.startsWith('Searching') || gmailImportProgress.startsWith('Reading') || gmailImportProgress.startsWith('Calculating')}
                className="w-full bg-red-700 hover:bg-red-600 disabled:opacity-50 disabled:cursor-wait px-2 py-1.5 text-xs font-bold rounded text-white"
              >
                {gmailImportProgress && gmailImportProgress.startsWith('Reading')
                  ? gmailImportProgress
                  : gmailAuthReady ? 'Authorize Gmail & Import Matching Loads' : 'Loading Google Authorization...'}
              </button>
            </div>
          )}

          {/* Customer / Broker Buttons */}
          <div className="tms-customers-section flex flex-col gap-1.5 my-2">
            <button
              type="button"
              onClick={() => setShowCustomers(open => !open)}
              aria-expanded={showCustomers}
              className="text-[11px] text-gray-400 font-bold uppercase tracking-wider hover:text-white text-left"
            >
              {showCustomers ? '▾' : '▸'} Customers / Brokers ({brokers.length})
            </button>
            {showCustomers && groupCustomers(brokers).map(row => {
              // One line per account (Daniel 2026-11-27): the short name, a tab per account
              // (VAN, REEFER, ...), and ⋯ for Share / Edit / Delete.
              const names = row.members.map(member => member.name);
              const isGroup = names.length > 1;
              const menuOpen = customerMenu === row.key;
              const editing = names.includes(editingBroker) ? editingBroker : null;
              const single = splitCustomerName(names[0]);
              return (
                <div
                  key={row.key}
                  draggable={!editing}
                  title="Drag to change the order"
                  onDragStart={event => {
                    event.dataTransfer.setData(customerDragType, JSON.stringify(names));
                    event.dataTransfer.effectAllowed = 'move';
                    event.currentTarget.classList.add('is-dragging');
                  }}
                  onDragEnd={event => event.currentTarget.classList.remove('is-dragging')}
                  onDragOver={event => {
                    if (![...event.dataTransfer.types].includes(customerDragType)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    event.currentTarget.classList.add('is-drop-target');
                  }}
                  onDragLeave={event => event.currentTarget.classList.remove('is-drop-target')}
                  onDrop={event => {
                    event.preventDefault();
                    event.currentTarget.classList.remove('is-drop-target');
                    const raw = event.dataTransfer.getData(customerDragType);
                    let dragged;
                    try { dragged = JSON.parse(raw); } catch { dragged = [raw]; }
                    if (!Array.isArray(dragged)) dragged = [raw];
                    setBrokers(current => moveCustomers(current, dragged, names[0]));
                  }}
                  className="tms-account-row"
                  data-selected={names.includes(selectedBroker)}
                >
                  <div className="tms-account-line">
                    <span className="tms-drag-handle" aria-hidden="true">⠿</span>
                    {isGroup ? (
                      <>
                        <span className="tms-account-name" title={row.base}>{shortAccountName(row.base)}</span>
                        <span className="tms-account-tabs">
                          {row.members.map(member => (
                            <button
                              key={member.name}
                              type="button"
                              data-close-drawer
                              onClick={() => handleSelectBroker(member.name)}
                              aria-pressed={selectedBroker === member.name}
                              title={sharedCustomers[member.name] ? `${member.name} (shared with teammates)` : member.name}
                              className="tms-account-tab"
                              data-kind={accountTagKind(member.tag)}
                              // Drag a tab onto another tab in the same row to change their order
                              // (Daniel 2026-11-27: "make it organizable").
                              draggable
                              onDragStart={event => {
                                event.stopPropagation();
                                event.dataTransfer.setData(accountTabDragType, member.name);
                                event.dataTransfer.effectAllowed = 'move';
                                event.currentTarget.classList.add('is-dragging');
                              }}
                              onDragEnd={event => event.currentTarget.classList.remove('is-dragging')}
                              onDragOver={event => {
                                if (![...event.dataTransfer.types].includes(accountTabDragType)) return;
                                event.preventDefault();
                                event.stopPropagation();
                                event.currentTarget.classList.add('is-drop-target');
                              }}
                              onDragLeave={event => event.currentTarget.classList.remove('is-drop-target')}
                              onDrop={event => {
                                if (![...event.dataTransfer.types].includes(accountTabDragType)) return;
                                event.preventDefault();
                                event.stopPropagation();
                                event.currentTarget.classList.remove('is-drop-target');
                                const dragged = event.dataTransfer.getData(accountTabDragType);
                                if (dragged && dragged !== member.name && names.includes(dragged)) {
                                  setBrokers(current => moveCustomer(current, dragged, member.name));
                                }
                              }}
                            >
                              {member.tag}{sharedCustomers[member.name] && <span className="tms-shared-dot" aria-label="shared" />}
                            </button>
                          ))}
                        </span>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="tms-account-single"
                        data-close-drawer
                        aria-pressed={selectedBroker === names[0]}
                        onClick={() => handleSelectBroker(names[0])}
                        title={sharedCustomers[names[0]] ? `${names[0]} (shared with teammates)` : names[0]}
                      >
                        <span className="truncate">{single.tag ? single.base : names[0]}</span>
                        {single.tag && <span className="tms-account-tag">{single.tag}</span>}
                        {sharedCustomers[names[0]] && <span className="tms-shared-dot" aria-label="shared" />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCustomerMenu(menuOpen ? null : row.key)}
                      aria-expanded={menuOpen}
                      aria-label={`Share, edit or delete ${row.base}`}
                      title="Share, edit or delete"
                      className="tms-account-more"
                    >
                      ⋯
                    </button>
                  </div>
                  {menuOpen && (
                    <div className="tms-account-menu">
                      {row.members.map(member => (
                        <div key={member.name} className="tms-account-menu-line">
                          <span className="tms-account-menu-name">{member.name}</span>
                          {sharing && (
                            <button type="button" onClick={() => { setCustomerMenu(null); openShareDialog(member.name); }} title="Share this customer with teammates" className="tms-slim-btn" data-tone="emerald">
                              Share
                            </button>
                          )}
                          <button type="button" onClick={() => { setCustomerMenu(null); setEditingBroker(member.name); setEditBrokerInput(member.name); }} title="Edit Customer" className="tms-slim-btn" data-tone="blue">
                            Rename
                          </button>
                          <button type="button" onClick={event => { setCustomerMenu(null); handleDeleteBroker(member.name, event); }} title="Delete Customer" className="tms-slim-btn tms-danger" data-tone="red">
                            Delete
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {editing && (
                    <form onSubmit={event => handleSaveEditBroker(editing, event)} className="tms-account-menu-line mt-2">
                      <input
                        type="text"
                        value={editBrokerInput}
                        onChange={event => setEditBrokerInput(event.target.value)}
                        autoFocus
                        aria-label="Customer name"
                        className="tms-slim-input flex-1 min-w-[10rem]"
                      />
                      <button type="submit" className="tms-slim-btn tms-primary">Save</button>
                      <button type="button" onClick={() => setEditingBroker(null)} className="tms-slim-btn">Cancel</button>
                    </form>
                  )}
                </div>
              );
            })}

            {showCustomers && (isAddingBroker ? (
              <form onSubmit={handleAddBroker} className="flex items-center space-x-1 mt-1 w-full">
                <input
                  type="text"
                  placeholder="Customer ID / Name..."
                  value={newBrokerInput}
                  onChange={(e) => setNewBrokerInput(e.target.value)}
                  autoFocus
                  className="tms-slim-input flex-1"
                />
                <button type="submit" className="tms-slim-btn tms-primary">Add</button>
                <button type="button" onClick={() => setIsAddingBroker(false)} className="tms-slim-btn">Cancel</button>
              </form>
            ) : (
              <button
                onClick={() => setIsAddingBroker(true)}
                className="tms-slim-btn tms-add-customer"
              >
                + Add Customer
              </button>
            ))}
          </div>

          </ToolsDrawer>

          <div className="relative mb-2">
            <DraftInput
              type="text"
              placeholder="🔍 Search all customers: load #, truck #, city, state..."
              aria-label="Search loads across all customers"
              value={searchQuery}
              delay={200}
              onChange={(e) => handleGlobalSearch(e.target.value)}
              className="w-full bg-[#0b132b] border-2 border-blue-500/60 rounded-lg px-3 py-2.5 text-sm text-white placeholder-gray-400 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/40"
            />
          </div>
          {isGlobalSearch && (
            <p className="mb-2 text-[10px] text-gray-400">
              All customers · All folders and load statuses · Filters narrow the search too. Click a result to open its customer.
              Bulk selection and export apply to the selected customer only.
            </p>
          )}

          <div className="flex items-center justify-between text-[11px] text-gray-400 mb-2">
            <span>{isAllCustomersView ? `${visibleOrderEntries.length} ${isGlobalSearch || isStateSearch ? 'matches' : 'offers'} · All customers` : `${filteredOrders.length} shown · ${orders.length} loads · ${entCount} ENT · ${bookedCount} booked`}</span>
            <span className={storageError ? 'text-amber-400' : 'text-emerald-400'} title={storageError || 'Loads are saved in this browser.'}>
              {storageError || '🔒 Saved in this browser'}
            </span>
          </div>

          {/* Slim filter area (Daniel 2026-11-27: "futuristic and classic ... professional"): one
              status bar, one day row with a Filters button, the active filters as tags. */}
          <div className="tms-status-bar" role="group" aria-label="Load status">
            {['ALL', 'OPEN', 'ON HOLD', 'OFFER', 'ENT', 'BOOKED'].map(tab => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  // BOOKED opens its page; OFFER filters this list across all customers.
                  if (tab === 'BOOKED') {
                    setView('booked');
                  } else {
                    setFilter(tab);
                    setView('loads');
                  }
                }}
                title={tab === 'BOOKED' ? 'Billing: booked loads (every load with a driver, all customers) and the bookings report' : tab === 'OFFER' ? 'Show offers across all customers' : undefined}
                aria-pressed={tab === 'BOOKED' ? view === 'booked' || view === 'report' : view === 'loads' && filter === tab}
                data-status={tab.replace(' ', '-')}
                className="tms-status-tab"
              >
                {tab === 'BOOKED' ? `BOOKED (${allBookedCount})` : tab === 'OFFER' ? `OFFER (${offerCount})` : tab}
              </button>
            ))}
          </div>

          {/* 🎛 One slim filter bar (Daniel 2026-12-16: "make this easier for our workflow ... more professional and corporate";
              the day row, Landstar row, states row and Filters box took half the panel and AHP could not reach his loads).
              Each filter is a list to pick from; what is on shows as tags below, each with ✕. More: states, miles, sort. */}
          {(() => {
            const today = pickupDayFromToday(0);
            const tomorrow = pickupDayFromToday(1);
            const dayValue = !loadFilters.pickupDate ? '' : loadFilters.pickupDate === today ? 'today' : loadFilters.pickupDate === tomorrow ? 'tomorrow' : 'other';
            const dayCount = day => (pickupDayCounts && pickupDayCounts[day]) || 0;
            const pick = patch => { setLoadFilters(prev => ({ ...prev, ...patch })); setSelectedIds([]); };
            const moreCount = activeFilterTags.filter(tag => ['miles', 'sort'].includes(tag.key)).length;
            return (
              <div className="tms-filter-bar" role="group" aria-label="Filters">
                {/* One click for a day (Daniel 2026-12-16: "I like where I only had to click one button for today or tomorrow"). */}
                <div className="tms-day-buttons" role="group" aria-label="Quick pickup dates">
                  <button type="button" aria-label="Clear pickup date filter" aria-pressed={!dayValue} onClick={() => { setShowDatePicker(false); pick({ pickupDate: '' }); }} className="tms-slim-btn tms-toggle">All days</button>
                  <button type="button" aria-pressed={dayValue === 'today'} onClick={() => { setShowDatePicker(false); pick({ pickupDate: today }); }} className="tms-slim-btn tms-toggle">{`Today (${dayCount(today)})`}</button>
                  <button type="button" aria-pressed={dayValue === 'tomorrow'} onClick={() => { setShowDatePicker(false); pick({ pickupDate: tomorrow }); }} className="tms-slim-btn tms-toggle">{`Tomorrow (${dayCount(tomorrow)})`}</button>
                  <button
                    type="button"
                    aria-label="Open pickup date calendar"
                    aria-controls="pickup-date-filter"
                    aria-expanded={showDatePicker}
                    aria-pressed={dayValue === 'other'}
                    title="Pick a pickup day from the calendar, or type one (Friday, 12/18)"
                    onClick={() => setShowDatePicker(open => !open)}
                    className="tms-slim-btn tms-toggle"
                  >
                    {dayValue === 'other' ? pickupDayLabel(loadFilters.pickupDate) || '📅 Date' : '📅 Date'}
                  </button>
                </div>
                <select
                  aria-label="Landstar posting"
                  value={loadFilters.posting || ''}
                  data-active={Boolean(loadFilters.posting)}
                  onChange={e => pick({ posting: e.target.value })}
                  className="tms-bar-select"
                >
                  <option value="">Landstar: all</option>
                  <option value="posted">{`Posted (${postingCounts.posted})`}</option>
                  {(postingCounts.sent > 0 || loadFilters.posting === 'sent') && <option value="sent">{`Sent to bot (${postingCounts.sent})`}</option>}
                  <option value="unposted">{`Not posted (${postingCounts.unposted})`}</option>
                  <option value="error">{`Errors (${postingCounts.error})`}</option>
                </select>
                <select
                  aria-label="Rate"
                  value={loadFilters.rate || ''}
                  data-active={Boolean(loadFilters.rate)}
                  onChange={e => pick({ rate: e.target.value })}
                  className="tms-bar-select"
                >
                  <option value="">{`Any rate (${rateCountOrders.length})`}</option>
                  <option value="with">{`With rate (${withRateCount})`}</option>
                  <option value="without">{`No rate (${noRateCount})`}</option>
                </select>
                <button
                  type="button"
                  onClick={() => setShowFilters(open => !open)}
                  aria-expanded={showFilters}
                  className="tms-slim-btn tms-filters-toggle"
                  data-active={showFilters || moreCount > 0}
                >
                  {`More${moreCount ? ` · ${moreCount}` : ''}`}
                  <span className="tms-caret" aria-hidden="true">▾</span>
                </button>
              </div>
            );
          })()}
          <PickupCalendar
            id="pickup-date-filter"
            open={showDatePicker}
            value={loadFilters.pickupDate}
            counts={pickupDayCounts}
            today={pickupDayFromToday(0)}
            onChange={e => { setLoadFilters(prev => ({ ...prev, pickupDate: e.target.value })); setSelectedIds([]); }}
            onClose={() => setShowDatePicker(false)}
          />
          <div className="tms-filter-line tms-states-line">
            <span className="tms-filter-label">States</span>
            {/* Always on screen, outside More (Daniel 2026-12-11, again 12/16: "always show the state to state filter"). */}
            <StatePicker label="Pickup" value={loadFilters.pickupState} codes={sortedStateCodes}
              counts={(orders || []).reduce((counts, load) => { const st = String(load?.origSt || '').trim().toUpperCase(); if (st) counts[st] = (counts[st] || 0) + 1; return counts; }, {})}
              onChange={code => { setLoadFilters(prev => ({ ...prev, pickupState: code })); setSelectedIds([]); }} />
            <span className="tms-filter-arrow" aria-hidden="true">→</span>
            <StatePicker label="Delivery" value={loadFilters.deliveryState} codes={sortedStateCodes}
              counts={(orders || []).reduce((counts, load) => { const st = String(load?.destSt || '').trim().toUpperCase(); if (st) counts[st] = (counts[st] || 0) + 1; return counts; }, {})}
              onChange={code => { setLoadFilters(prev => ({ ...prev, deliveryState: code })); setSelectedIds([]); }} />
          </div>
          <div className={`tms-filter-panel${showFilters ? '' : ' hidden'}`}>
            <div className="tms-filter-line">
              <span className="tms-filter-label">Miles</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="Min"
                aria-label="Minimum miles"
                value={loadFilters.minMiles}
                onChange={e => { setLoadFilters(prev => ({ ...prev, minMiles: e.target.value.replace(/[^\d]/g, '') })); setSelectedIds([]); }}
                className="tms-slim-input w-24"
              />
              <span className="tms-filter-arrow" aria-hidden="true">–</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="Max"
                aria-label="Maximum miles"
                value={loadFilters.maxMiles}
                onChange={e => { setLoadFilters(prev => ({ ...prev, maxMiles: e.target.value.replace(/[^\d]/g, '') })); setSelectedIds([]); }}
                className="tms-slim-input w-24"
              />
            </div>
            <div className="tms-filter-line">
              <span className="tms-filter-label">Sort</span>
              <select
                aria-label="Sort loads by city and state"
                value={laneSort === 'pickup-asc' ? '' : laneSort}
                onChange={e => setLaneSort(e.target.value)}
                className="tms-slim-input flex-1"
              >
                {LANE_SORT_CHOICES.map(([value, label]) => <option key={value || 'default'} value={value}>{label}</option>)}
              </select>
            </div>
          </div>
          {(
            <div className="tms-tag-row tms-tag-row-with-clear">
              {activeFilterTags.map(tag => (
                <button key={tag.key} type="button" onClick={() => { tag.clear(); setSelectedIds([]); }} aria-label={`Remove filter ${tag.label}`} className="tms-filter-tag">
                  {tag.label}<span aria-hidden="true">✕</span>
                </button>
              ))}
              {/* Always on screen (Daniel 2026-11-30 and again 12/16: "leave the Clear all Filters button on there"). */}
              <button
                type="button"
                onClick={() => { handleClearAllFilters(); setSelectedIds([]); setShowDatePicker(false); }}
                disabled={!searchQuery.trim() && !activeFilterTags.length}
                title="Clear the search box and all filters and sorting"
                className="tms-slim-btn tms-clear-filters"
                data-tone="amber"
              >
                Clear All Filters
              </button>
            </div>
          )}

          <div className="tms-select-row">
            <label className="tms-select-all">
              <input
                type="checkbox"
                onChange={() => handleSelectAll(filteredOrders)}
                checked={filter === 'OFFER'
                  ? visibleOrderEntries.length > 0 && visibleOrderEntries.every(({ customer, order }) => selectedIds.includes(selectionKey(customer, order.id)))
                  : filteredOrders.length > 0 && filteredOrders.every(o => selectedIds.includes(o.id))}
                className="w-6 h-6 cursor-pointer accent-blue-600"
              />
              <span>{filter === 'OFFER' ? 'Select All (all customers)' : isAllCustomersView ? 'Select All (current customer)' : 'Select All'}</span>
            </label>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => copyToClipboard(
                visibleOrderEntries.filter(({ customer, order }) => (filter === 'OFFER' || customer === selectedBroker) && selectedIds.includes(selectionKey(customer, order.id)))
                  .map(({ order }) => `${order.id} ${order.route || ''}`.trim()).join('\n'),
                'Selected loads'
              )}
              title="Copy load number and pickup/delivery city/state for every checked load"
              className="tms-slim-btn"
              data-tone="blue"
            >
              Copy Selected ({visibleOrderEntries.filter(({ customer, order }) => (filter === 'OFFER' || customer === selectedBroker) && selectedIds.includes(selectionKey(customer, order.id))).length})
            </button>
          </div>
          {selectedIds.length > 0 && (
            <div className="tms-select-row">
              <span className="tms-filter-label">Move to</span>
              {['OPEN', 'ON HOLD', 'OFFER', 'ENT'].map(status => (
                <button
                  key={status}
                  onClick={() => handleMoveSelected(status)}
                  title={`Move ${selectedIds.length} selected load${selectedIds.length === 1 ? '' : 's'} to ${status}`}
                  data-status={status.replace(' ', '-')}
                  className="tms-slim-btn tms-move-btn"
                >
                  {status}
                </button>
              ))}
              <button
                onClick={handleDeleteSelected}
                className="tms-slim-btn tms-danger"
                data-tone="red"
              >
                Delete Selected ({selectedIds.length})
              </button>
            </div>
          )}
        </div>

        <div className="tms-list-bar">
          {/* The Offer tab and a search show every customer's loads (12/14: with "NOLAN" up here, RXO offers looked like they were in Nolan). */}
          <span className="tms-list-bar-title" title={isAllCustomersView ? 'Every customer' : selectedBroker}>{isAllCustomersView ? (isGlobalSearch ? 'All customers · search' : filter === 'OFFER' ? 'All customers · your offers' : 'All customers · state to state') : selectedBroker}</span>
          <button
            type="button"
            onClick={() => setListView(view => (view === 'table' ? 'cards' : 'table'))}
            aria-pressed={listView === 'table'}
            title={listView === 'table' ? 'Show the loads as cards' : 'Show the loads as a table: one row per load, sort by any column'}
            className="tms-list-bar-button"
          >
            {listView === 'table' ? '▤ Cards' : '▦ Table'}
          </button>
          {selectedBroker && !isAllCustomersView && (
            <>
              {/* The whole customer: with more than one account the buttons name it ("⬆ Post all RXO"), Daniel 12/16. */}
              <button type="button" onClick={handlePostAllForCustomer} title={massWholeCustomer ? `Post the open loads of ${massCustomerName} that are not on Landstar yet: all ${massAccountCount} accounts (${massAccountTags})` : `Post the open loads of ${selectedBroker} that are not on Landstar yet`} className="tms-list-bar-button">⬆ Post all{massWholeCustomer ? ` ${massCustomerName}` : ''}</button>
              <button type="button" onClick={handleUnpostAllForCustomer} title={massWholeCustomer ? `Take every posted load of ${massCustomerName} off Landstar: all ${massAccountCount} accounts (${massAccountTags})` : `Take every posted load of ${selectedBroker} off Landstar`} className="tms-list-bar-button">⬇ Unpost all{massWholeCustomer ? ` ${massCustomerName}` : ''}</button>
            </>
          )}
          {selectedBroker && (
            <button
              type="button"
              onClick={() => setShowRules(true)}
              title={`Rules for ${selectedBroker}: equipment, rates, lane rates, Excel columns`}
              className={`tms-list-bar-button${hasCustomerRules(getCustomerRules(profile.customerRules, selectedBroker)) ? ' !text-emerald-300' : ''}`}
            >
              ⚙ Rules
            </button>
          )}
          <ListFocusToggle />
        </div>
        <div className="tms-load-list flex-1 overflow-y-auto p-2 space-y-2">
          {visibleOrderEntries.length === 0 ? (
            <div className="text-center text-gray-500 text-xs py-10">{isAllCustomersView ? 'No matching loads across all customers with the current filters.' : `No loads found for ${selectedBroker}. Click "📂 Import Excel" above!`}</div>
          ) : listView === 'table' ? (
            <LoadTable
              rows={visibleOrderEntries.map(({ customer, order }) => buildLoadTableRow(customer, order, {
                checked: (filter === 'OFFER' || customer === selectedBroker) && selectedIds.includes(selectionKey(customer, order.id)),
                checkDisabled: filter !== 'OFFER' && customer !== selectedBroker,
                isHotLane: Boolean(getHotLane(order, hotLanes))
              }))}
              selectedKey={selectedOrder ? JSON.stringify([selectedBroker, selectedOrder.id]) : ''}
              showCustomer={isAllCustomersView}
              allChecked={filteredOrders.length > 0 && filteredOrders.every(order => selectedIds.includes(selectionKey(selectedBroker, order.id)))}
              onToggleAll={() => handleSelectAll(filteredOrders)}
              onToggle={(row, event) => handleToggleSelect(row.order.id, event, row.customer)}
              onOpen={row => handleSelectSearchResult(row.customer, row.order)}
            />
          ) : (
            shownOrderEntries.map(({ customer, order: ord }) => (
              <div
                key={JSON.stringify([customer, ord.id])}
                id={`load-card-${ord.id}`}
                onClick={() => handleSelectSearchResult(customer, ord)}
                onDoubleClick={(e) => { if (filter === 'OFFER' || customer === selectedBroker) handleToggleSelect(ord.id, e, customer); }}
                title="Double-click to select or unselect"
                className={`tms-load-card p-3 rounded-lg cursor-pointer select-none border transition-all flex items-start space-x-2.5 ${
                  customer === selectedBroker && exportErrorIds.includes(String(ord.id))
                    ? 'bg-red-950/50 border-red-500 shadow-md'
                    : customer === selectedBroker && selectedOrder?.id === ord.id
                      ? `bg-[#2b3d73] border-yellow-300 border-2 ${isHazmatLoad(ord) ? 'border-l-8 border-l-orange-400' : ''} ring-4 ring-yellow-300/70 shadow-lg shadow-yellow-400/30`
                      : isHazmatLoad(ord)
                        ? 'bg-orange-950/40 border-orange-500/70 border-l-4 hover:bg-orange-900/40'
                        : 'bg-[#161f36]/60 border-transparent hover:bg-[#1c2541]/50'
                }${{
                  // Urgency color (getLoadUrgency): the left edge, over the hazmat orange edge.
                  past: ' border-l-4 !border-l-red-500',
                  today: ' border-l-4 !border-l-amber-400',
                  unsent: customer === selectedBroker && selectedOrder?.id === ord.id ? '' : ' border-dashed !border-slate-500/60'
                }[getLoadUrgency(ord)] || ''}`}
              >
                <input
                  type="checkbox"
                  checked={(filter === 'OFFER' || customer === selectedBroker) && selectedIds.includes(selectionKey(customer, ord.id))}
                  disabled={filter !== 'OFFER' && customer !== selectedBroker}
                  title={filter !== 'OFFER' && customer !== selectedBroker ? 'Open this load to select its customer first' : 'Select load'}
                  onChange={(e) => handleToggleSelect(ord.id, e, customer)}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="mt-1 cursor-pointer accent-blue-600"
                />
                <div className="flex-1 min-w-0">
                  {(isAllCustomersView || customer !== selectedBroker || (selectedHidden && selectedOrder?.id === ord.id)) && <div className="tms-card-customer" title="Customer">{customer}{selectedHidden && customer === selectedBroker && selectedOrder?.id === ord.id ? ' · opened (hidden by your filters)' : ''}</div>}
                  {(() => {
                    const facts = getLoadCardFacts(ord);
                    const raise = ord.rateRaise || getTeamRateRaise(ord.id);
                    const hotLane = getHotLane(ord, hotLanes);
                    const pay = getTruckPay(customer, ord);
                    const statusClass = status => (status === 'ENT' ? 'tms-ent' : status === 'ON HOLD' || status === 'HOLD' ? 'bg-red-900/60 text-red-300' : status === 'OPEN' ? 'tms-open' : status === 'BOOKED' ? 'bg-purple-900/60 text-purple-200' : 'bg-blue-900/60 text-blue-300');
                    const badge = 'text-[9px] px-1 py-px rounded font-extrabold whitespace-nowrap';
                    return (
                      <>
                        {/* Line 1: the lane, big, and the rate, big (Daniel 2026-11-27: clearer cards). */}
                        <div className="tms-card-top flex items-center gap-1.5 min-w-0">
                          <div className="flex-1 min-w-0 text-[13px] font-bold text-white truncate" title={getLoadCardRoute(ord)}>{getLoadCardRoute(ord) || <span className="text-gray-500 font-normal">No cities yet</span>}</div>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); copyToClipboard(getLoadCopyText(ord), 'Load number, route and dates'); }}
                            title="Copy load number, pickup/delivery city/state and the pickup and delivery dates"
                            aria-label={`Copy route for load ${ord.id}`}
                            className="shrink-0 bg-slate-700 hover:bg-slate-600 text-white px-1 py-px rounded text-[10px] cursor-pointer"
                          >📋</button>
                          <div aria-label={`Rate for load ${ord.id}`} className={`tms-card-rate shrink-0 text-[13px] font-extrabold ${facts.rateText ? 'text-emerald-300' : 'text-amber-300 text-[11px] font-semibold'}`}>
                            {facts.rateText || 'no rate'}
                          </div>
                        </div>
                        {/* Line 2: dates, miles, $/mile, and the status. */}
                        <div className="tms-card-sub flex items-center gap-1.5 min-w-0 text-[11px] text-gray-400">
                          <span className="tms-card-dates flex-1 min-w-0 truncate">
                            {[getLoadCardDates(ord), facts.milesText, facts.perMileText].filter(Boolean).join(' · ')}
                          </span>
                          {ord.landstarLoadId && !ord.landstarOffBoardAt && (
                            <span title="Landstar load number drivers see on the board" className="shrink-0 bg-sky-900 text-sky-100 text-[9px] px-1 py-px rounded font-bold whitespace-nowrap">LS #{ord.landstarLoadId}</span>
                          )}
                          {getLoadUrgency(ord) === 'past' && (
                            <span title="The pickup day has passed and the load is not booked" className="shrink-0 bg-red-600 text-white text-[9px] px-1 py-px rounded font-extrabold whitespace-nowrap">PU PASSED</span>
                          )}
                          {getLoadUrgency(ord) === 'today' && (
                            <span title="Picks up today and is not booked yet" className="shrink-0 bg-amber-400 text-black text-[9px] px-1 py-px rounded font-extrabold whitespace-nowrap">PU TODAY</span>
                          )}
                          <span className={`shrink-0 text-[10px] px-1.5 py-px rounded font-semibold ${statusClass(ord.status)}`}>{ord.status}</span>
                          {ord.tag && ord.tag !== ord.status && (
                            <span className={`shrink-0 text-[10px] px-1.5 py-px rounded font-bold ${ord.tag === 'HOLD' ? 'bg-red-600 text-white' : statusClass(ord.tag)}`}>{ord.tag}</span>
                          )}
                        </div>
                        {/* Line 3: the order number and small badges. */}
                        <div className="tms-card-badges flex items-center gap-1 flex-wrap mt-0.5 min-w-0">
                          <span className="font-mono text-[10px] text-blue-300" title="Order number">#{displayLoadId(ord)}</span>
                          <span className="bg-blue-900/60 text-blue-300 text-[9px] px-1 py-px rounded font-mono" title={getEquipmentDescription(ord.eCode)}>{getDisplayEquipmentCode(ord.eCode)}</span>
                          {(getPostingState(ord) === 'error' || (customer === selectedBroker && exportErrorIds.includes(String(ord.id)))) && (
                            <span title={getPostingErrorText(ord) || 'This load could not be exported. Open it to see what to fix.'} className="tms-post-badge" data-state="error">
                              ⚠ {hasOpenLandstarError(ord) ? 'LANDSTAR ERROR' : ord.exportError ? 'EXPORT ERROR' : 'NOT CONFIRMED'}
                            </span>
                          )}
                          {getLoadProblems(ord, customer).length > 0 && (
                            // Misread or would be refused at export (src/lib/loadChecks.js): the first problem in words.
                            <span aria-label={`Load ${ord.id} needs a check`} title={`Check this load: ${getLoadProblems(ord, customer).join('; ')}`} className={`bg-amber-500 text-black ${badge}`}>
                              ⚠ CHECK: {getLoadProblems(ord, customer)[0]}{getLoadProblems(ord, customer).length > 1 ? ` +${getLoadProblems(ord, customer).length - 1}` : ''}
                            </span>
                          )}
                          {getRemovalBadge(ord) && (
                            <span title={getRemovalBadge(ord).title} className={`${getRemovalBadge(ord).className} ${badge}`}>{getRemovalBadge(ord).text}</span>
                          )}
                          {isHazmatLoad(ord) && (
                            <span aria-label={`Hazmat load ${ord.id}`} title="Hazmat load" className={`bg-orange-500 text-black ${badge}`}>☢ HAZ</span>
                          )}
                          {isTankerLoad(ord) && (
                            <span aria-label={`Tanker endorsement load ${ord.id}`} title="Tanker (N) Endorsement required" className={`bg-yellow-400 text-black ${badge}`}>🛢 TANKER</span>
                          )}
                          {String(ord.needsCapacity || '').trim() && (
                            <span aria-label={`Load ${ord.id} needs capacity`} title="Important: protected from missing-list removal; refresh requested every 15 minutes" className={`bg-amber-400 text-black ${badge}`}>⭐ IMPORTANT</span>
                          )}
                          {hotLane && (
                            <span aria-label={`Load ${ord.id} is on a hot lane`} title={describeHotLane(hotLane)} className={`bg-red-600 text-white ${badge}`}>🔥 HOT ×{hotLane.count}{hotLaneRate(hotLane) ? ` · ${hotLaneRate(hotLane)}` : ''}</span>
                          )}
                          {raise && (
                            <span
                              title={`${ord.rateRaise ? 'The bot' : "The team's bot"} raised this load on Landstar from ${formatRaiseMoney(raise.from)} to ${formatRaiseMoney(raise.to)}${raise.competitor ? ` because ${raise.competitor} was paying ${formatRaiseMoney(raise.competitorRate)}` : ''}`}
                              className={`bg-amber-400 text-black ${badge}`}
                            >⬆ RAISED {formatRaiseMoney(raise.to)}</span>
                          )}
                          {getPostingState(ord) === 'posted' && (
                            <span title={`Posted on Landstar ${new Date(ord.landstarExportedAt).toLocaleString()}`} className="tms-post-badge" data-state="posted">✓ Posted{facts.exported ? ` ${facts.exported}` : ''}</span>
                          )}
                          {getPostingState(ord) === 'sent' && (
                            <span title="Exported: the bot is uploading it. It turns ✓ Posted when Landstar confirms." className="tms-post-badge" data-state="sent">⏳ Sent to bot</span>
                          )}
                          {getPostingState(ord) === 'unposted' && ord.status === 'OPEN' && (
                            <span title="Not on Landstar yet: Export sends it" className="tms-post-badge" data-state="unposted">Not posted</span>
                          )}
                          {pay && (
                            <span aria-label={`Truck pay for load ${ord.id}`} title="Landstar driver (BCO) gets the full posted rate; an approved carrier gets 78%–85% of it" className="tms-card-pay text-[9px] text-sky-300 font-semibold whitespace-nowrap">
                              BCO {formatDollars(pay.posted)} · Carrier {formatDollars(pay.carrierLow)}–{formatDollars(pay.carrierHigh)}
                            </span>
                          )}
                        </div>
                      </>
                    );
                  })()}
                  {ord.planningComment && <div className="tms-card-comment mt-1 text-[11px] text-amber-300 font-semibold truncate">{ord.planningComment}</div>}
                </div>
              </div>
            ))
          )}
          {hiddenLoadCount > 0 && (
            <div ref={listEndRef} className="text-center py-3">
              <button
                type="button"
                onClick={() => setListLimit(limit => limit + LOAD_LIST_PAGE)}
                className="text-xs text-blue-300 hover:text-blue-200 underline cursor-pointer"
              >
                Showing {shownOrderEntries.length} of {visibleOrderEntries.length} loads · show more
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="tms-workspace flex-1 flex flex-col overflow-y-auto p-3 md:p-6">
        <div className="tms-brand">
          <div className="tms-brand-logos">
              <div className="tms-landstar-mark" role="img" aria-label="Landstar">
                <span className="tms-landstar-word">Landstar</span>
                <svg className="tms-landstar-star" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 1.8l3.05 6.55 7.15.86-5.27 4.93 1.38 7.1L12 17.75l-6.31 3.49 1.38-7.1L1.8 9.21l7.15-.86z" />
                </svg>
              </div>
              <img className="tms-eagles-logo" src={teamLogoSrc(profile.teamLogo)} alt={teamLogoName(profile.teamLogo)} width="474" height="475" onError={(e) => { if (!e.currentTarget.src.endsWith('/eagles-sidebar.png')) e.currentTarget.src = '/eagles-sidebar.png'; }} />
          </div>
          <div className="tms-brand-name">
          <span className="tms-brand-title">Broski Transportation &amp; Logistics</span>
          {profile.phone ? (
            <a className="tms-brand-phone" href={`tel:+1${profile.phone}`}>
              {countryFlags[profile.flag] && (
                <span
                  className="tms-colombia-flag"
                  role="img"
                  aria-label={`${countryFlags[profile.flag].name} flag`}
                  style={{ background: countryFlags[profile.flag].background }}
                />
              )}
              <span>{formatPhone(profile.phone)}</span>
            </a>
          ) : (
            <span className="text-xs text-amber-400">Add your phone in ⚙ My Settings</span>
          )}
          </div>
          <span className="tms-brand-actions inline-flex items-center gap-2">
            {canSeeCalls && (
              <button
                type="button"
                onClick={() => setShowCalls(true)}
                title="Calls the AI phone helper answered: lanes drivers want and their offers"
                className={`text-white text-xs px-2.5 py-1 rounded font-medium cursor-pointer normal-case tracking-normal ${newCallCount ? 'bg-cyan-700 hover:bg-cyan-600' : 'bg-slate-700 hover:bg-slate-600'}`}
              >
                📞 Calls{newCallCount ? ` (${newCallCount} new)` : ''}
              </button>
            )}
            {chatOffersHere && (
              <button
                type="button"
                onClick={() => { setShowChatOffers(true); void readChatOutbox(); }}
                title="Your chat offers, what the chat answered, and a box to add an offer by hand"
                className={`text-white text-xs px-2.5 py-1 rounded font-medium cursor-pointer normal-case tracking-normal ${newChatReplies ? 'bg-amber-600 hover:bg-amber-500' : 'bg-slate-700 hover:bg-slate-600'}`}
              >
                💬 Chat offers{newChatReplies ? ` (${newChatReplies} new)` : ''}
              </button>
            )}
            {showChatOffers && (
              <ChatOffersPanel
                items={chatOutbox.items}
                error={chatOutbox.error}
                seen={chatReplySeen}
                onClose={() => setShowChatOffers(false)}
                findLoad={findLoadById}
                findOfferLoad={findOfferLoad}
                hidden={hiddenOffers}
                onRemove={hideOffer}
                onOpenLoad={(customer, load) => { setShowChatOffers(false); handleSelectSearchResult(customer, load); }}
                onSend={sendManualOffer}
                onSaveOnly={saveManualOffer}
              />
            )}
            {(canSeeCalls || isTeammate) && (
              <button
                type="button"
                onClick={() => { setAssistantAutoListen(false); setShowAssistant(true); }}
                title="Ask the TMS by voice or typing (F2 opens it and starts listening)"
                className="text-white text-xs px-2.5 py-1 rounded font-medium cursor-pointer normal-case tracking-normal bg-violet-700 hover:bg-violet-600"
              >
                🎤 Talk
              </button>
            )}
            {showAssistant && (
              <AssistantPanel
                supabase={supabase}
                siteUrl={publicSiteUrl}
                name={isTeammate && profile.postingCode ? `agent ${profile.postingCode}` : ''}
                customerOrdersMap={customerOrdersMap}
                autoListen={assistantAutoListen}
                onClose={() => { setShowAssistant(false); setAssistantAutoListen(false); }}
                onOpenLoad={(customer, load) => { setShowAssistant(false); handleSelectSearchResult(customer, load); }}
                onAction={runAssistantAction}
                onApply={action => {
                  const result = applyAssistantAction(customerOrdersMap, action);
                  if (result.error) return result.error;
                  setCustomerOrdersMap(prev => applyAssistantAction(prev, action).orders || prev);
                  return '';
                }}
              />
            )}
            {showCalls && (
              <CallsPanel
                supabase={supabase}
                customerOrdersMap={customerOrdersMap}
                onCount={setNewCallCount}
                onClose={() => setShowCalls(false)}
                onOpenLoad={(customer, load) => { setShowCalls(false); handleSelectSearchResult(customer, load); }}
                onPrepareOffer={(customer, load, rate, call, offer) => {
                  // The caller's name, cell, truck and empty spot fill the load's empty driver boxes.
                  const filled = fillDriverFromCall(customer, load, call, offer);
                  setShowCalls(false);
                  setOfferPrefill({ customer, id: String(load.id), rate: String(rate || ''), at: Date.now() });
                  handleSelectSearchResult(customer, filled);
                }}
                margin={profile.offerMargin ?? 200}
                onApproveOffer={async (customer, load, driverRate, call, offer) => {
                  // One tap in 📞 Calls: the same as Send in the load's offer box (driver's rate + margin).
                  const filled = fillDriverFromCall(customer, load, call, offer);
                  const margin = Number(profile.offerMargin ?? 200) || 0;
                  const rate = offerRate(driverRate, margin);
                  await sendDriverOffer(customer, filled, {
                    driverRate: Number(String(driverRate).replace(/[$,]/g, '')), margin, rate, eta: '',
                    notes: [filled.driver, filled.driverPhone, filled.truck && `Truck ${filled.truck}`].filter(Boolean).join(' · ') || 'Offer from a call (📞 Calls)',
                    text: buildOfferMessage(filled, { rate, ...offerDetails(filled) }), kind: offerChatKind(customer)
                  });
                }}
              />
            )}
            <button
              type="button"
              onClick={handleExportToLandstar}
              className="tms-export-button"
              title="Export the selected (or shown) loads to a Landstar bulk file and move them to ENT; the bot uploads it"
            >
              🚀 Export to Landstar
            </button>
            {!isTeammate && (
              <button
                type="button"
                onClick={() => (profile.awayFromOffice ? handleBackInOffice(false) : handleLeaveOffice())}
                disabled={officeBusy}
                title={profile.awayFromOffice
                  ? 'Back in the office: post again the loads that were up when you left, and turn posting back on'
                  : 'Leaving the office: take every load off Landstar except Para, and pause posting (SNB keeps going to Ivan)'}
                className={`${profile.awayFromOffice ? 'bg-emerald-700 hover:bg-emerald-600' : 'bg-slate-700 hover:bg-slate-600'} text-white text-sm px-3 py-1 rounded font-medium cursor-pointer normal-case tracking-normal disabled:opacity-60`}
                style={{ minHeight: 38 }}
              >
                {officeBusy ? '🚪 Taking loads off…' : profile.awayFromOffice ? '🏢 Back in office' : '🚪 Leaving office'}
              </button>
            )}
            {/* 🧹 Unpost RXO (Daniel 2026-12-10: "remove all of my RXO loads off the Landstar board"):
                the RXO-only mass unpost lost its button when Leaving office came in; it is back. */}
            {!isTeammate && (
              <button
                type="button"
                onClick={handleMassUnpostRxo}
                disabled={massUnpostBusy || officeBusy}
                title="Take every RXO posting under your codes off the Landstar board (hand-posted too; protected loads stay) and stop RXO posting by itself"
                className="bg-rose-800 hover:bg-rose-700 text-white text-sm px-3 py-1 rounded font-medium cursor-pointer normal-case tracking-normal disabled:opacity-60"
                style={{ minHeight: 38 }}
              >
                {massUnpostBusy ? '🧹 Taking RXO off…' : '🧹 Unpost RXO'}
              </button>
            )}
            {pausedPostingAccounts.includes(selectedBroker) && (
              <button
                type="button"
                onClick={() => resumePostingAccount(selectedBroker)}
                title="Posting is paused for this account: its loads do not export or repost by themselves. Resume it; then export to post them again."
                className="bg-emerald-700 hover:bg-emerald-600 text-white text-xs px-2.5 py-1 rounded font-medium cursor-pointer normal-case tracking-normal"
                style={{ minHeight: 38 }}
              >
                ⏸ Paused · ▶ Resume posting
              </button>
            )}
            {isAmeriCustomer(selectedBroker) && (
              <span className="inline-flex items-center gap-1 normal-case tracking-normal text-xs text-white" title="Who sent the AMERI list you paste next. Loads from that list remember it, and the TMS asks that person if a load is still available once a carrier answers.">
                <span className="font-semibold">List from:</span>
                {Object.entries(AMERI_CONTACTS).map(([key, person]) => (
                  <button key={key} type="button" onClick={() => setAmeriListContact(key)} aria-pressed={ameriListContact === key}
                    className={`px-3 rounded font-bold cursor-pointer ${ameriListContact === key ? 'bg-emerald-500 text-black' : 'bg-slate-700 hover:bg-slate-600 text-white'}`}
                    style={{ minHeight: 38 }}>
                    {ameriListContact === key ? '✔ ' : ''}{person.name}
                  </button>
                ))}
              </span>
            )}
            {/* Toolbar menus (Daniel 2026-12-09: "so much stuff there"): src/app/ToolbarMenu.jsx. */}
            {(trackingDraftCount > 0 || paramountReplies.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setView('booked');
                  // Already on Booked Loads (or right after the switch): jump to the first waiting email.
                  setTimeout(() => document.querySelector('[data-email-draft]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300);
                }}
                title={[
                  trackingDraftCount ? 'Tracking emails (check calls, ETAs) are ready for you to send.' : '',
                  paramountReplies.length ? `New replies to your tracking emails: ${paramountReplies.map(reply => `${reply.driver ? 'driver on ' : ''}${reply.customer || ''} #${reply.loadId || ''}`.trim()).join(', ')}.` : '',
                  'Click to open them on Booked loads.'
                ].filter(Boolean).join(' ')}
                className="bg-amber-400 hover:bg-amber-300 text-black text-xs px-2.5 py-1 rounded font-bold cursor-pointer normal-case tracking-normal"
              >
                {/* Daniel 2026-11-27: "⚠ 1 reply" did not say what it was. */}
                {[
                  trackingDraftCount ? `✉ ${trackingDraftCount} tracking email${trackingDraftCount === 1 ? '' : 's'} to send` : '',
                  paramountReplies.length ? `💬 ${paramountReplies.length} ${paramountReplies.every(reply => reply.driver) ? 'driver' : paramountReplies.some(reply => reply.driver) ? '' : 'customer'} repl${paramountReplies.length === 1 ? 'y' : 'ies'} to read`.replace('  ', ' ') : ''
                ].filter(Boolean).join(' · ')}
              </button>
            )}
            {(isAmeriCustomer(selectedBroker) || datAvailable) && (
              <ToolbarMenu label={`📋 Boards${datPostings.length ? ` · ${datPostings.length} on DAT` : ''}`} title="Post to DAT, and the Remove all buttons (each asks first)" closeOnClick>
                {isAmeriCustomer(selectedBroker) && (
                  <button
                    type="button"
                    onClick={() => handleRemoveAllFromLandstar(selectedBroker)}
                    title="Take every posted load of this AMERI account off the Landstar board (this computer's Landstar bot does it). The loads stay in the TMS. Asks first."
                    className="bg-red-800 hover:bg-red-700 text-white text-xs px-2.5 py-1 rounded font-medium cursor-pointer normal-case tracking-normal"
                    style={{ minHeight: 38 }}
                  >
                    🧹 Remove all from Landstar
                  </button>
                )}
                {datAvailable && (
                  <button
                    type="button"
                    onClick={handlePostToDat}
                    disabled={datBusy}
                    title="Post the selected (or shown) loads to the DAT load board. The TMS server reposts them every 15 minutes and takes them down when booked, covered or past pickup."
                    className="bg-sky-700 hover:bg-sky-600 disabled:opacity-50 text-white text-xs px-2.5 py-1 rounded font-medium cursor-pointer normal-case tracking-normal"
                  >
                    📡 {datBusy ? 'Posting…' : 'Post to DAT'}{datPostings.length ? ` (${datPostings.length} live)` : ''}
                  </button>
                )}
                {datAvailable && datPostings.length > 0 && (
                  <button
                    type="button"
                    onClick={handleRemoveAllFromDat}
                    disabled={datBusy}
                    title="Take every load off the DAT load board (all accounts). Landstar postings stay. Asks first."
                    className="bg-red-800 hover:bg-red-700 disabled:opacity-50 text-white text-xs px-2.5 py-1 rounded font-medium cursor-pointer normal-case tracking-normal"
                    style={{ minHeight: 38 }}
                  >
                    🧹 Remove all from DAT
                  </button>
                )}
              </ToolbarMenu>
            )}
            <ToolbarMenu label="⚙ Status" alert={systemProblems > 0} badge={systemProblems || ''} title="Today's numbers, the system check, the bot light and keyboard shortcuts">
              <EmailWorkerStatus store={emailWorkerStatusStore} drafts={paramountDrafts} />
              {!sharing && <BotStatusLight />}
              <SpeedLogger userId={userId} loadCount={Object.values(customerOrdersMap).reduce((count, list) => count + (Array.isArray(list) ? list.length : 0), 0)} />
              <LaneRateTidy
                userId={userId}
                brokers={brokers}
                laneRates={laneRates}
                keyOf={name => accountKey(normalizeCustomerName(name))}
                onKeep={(live, moved) => {
                  setLaneRates(live);
                  try { writeSyncedKey('landstar_laneRates', JSON.stringify(live)); } catch (error) { console.error('Could not save lane rates:', error); }
                  console.info(`${moved} saved lane rate(s) of accounts no longer in the customer list were moved to the archive.`);
                }}
              />
              <TodayPanel
                today={today}
                ordersMap={customerOrdersMap}
                importRecords={importRecords}
                isHotLane={load => Boolean(getHotLane(load, hotLanes))}
                onOpenAccount={name => { handleSelectBroker(name); setView('loads'); }}
              />
              {canStartBotHere() && <SystemCheck emailStore={emailWorkerStatusStore} onProblems={setSystemProblems} />}
              <button
                type="button"
                onClick={() => setShowShortcuts(true)}
                title="Keyboard shortcuts (press ? anywhere)"
                aria-label="Keyboard shortcuts"
                className="bg-slate-700 hover:bg-slate-600 text-white text-xs px-2 py-1 rounded font-semibold cursor-pointer normal-case tracking-normal"
              >
                ⌨
              </button>
            </ToolbarMenu>
            {pastedImage && (
              <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 normal-case tracking-normal text-left" role="dialog" aria-label="Which list is this?">
                <div className="bg-[#121829] border border-purple-500 rounded-lg shadow-2xl p-4 w-[24rem] max-w-full">
                  <h2 className="text-sm font-bold text-purple-200 mb-1">{chatItem ? '💬 New list picture from Google Chat' : '📋 Which list did you paste?'}</h2>
                  {chatItem?.from && <p className="text-xs text-purple-200 mb-1">From {chatItem.from}</p>}
                  {/* Only the chat's small preview could be saved (Daniel 2026-12-01): rows are missed, so no old loads are removed. */}
                  {chatItem?.preview && <p role="alert" className="text-sm text-amber-200 bg-amber-900/40 border border-amber-600 rounded p-2 mb-2">⚠ This picture is only the small preview from the chat, too small to read every load, so old loads will NOT be removed. Better: open the picture in Google Chat, copy it (right-click → Copy image), close this and paste it here with Ctrl+V.</p>}
                  {chatItem && chatWaitingCount > 0 && <p className="text-xs text-amber-200 mb-1">{chatWaitingCount} more waiting for you after this one. Lists with a known name keep importing meanwhile.</p>}
                  <p className="text-xs text-gray-300 mb-3">The picture is imported into the account you pick.</p>
                  <div className="flex flex-col gap-2">
                    {(chatItem ? getChatInboxChoices(chatItem, brokers) : [
                      // The customer you have open is always a choice (Daniel 2026-12-09).
                      ...(selectedBroker && !getPasteImportChoices(brokers, { includeAmeri: true }).some(choice => choice.customer === selectedBroker)
                        ? [{ label: `${selectedBroker} · the customer you have open`, customer: selectedBroker, className: 'bg-emerald-700 hover:bg-emerald-600 border border-emerald-400' }]
                        : []),
                      ...getPasteImportChoices(brokers, { includeAmeri: true })
                    ]).map(choice => (
                      <button
                        key={choice.label}
                        type="button"
                        onClick={() => importPastedImage(choice.customer)}
                        className={`${choice.className} text-white text-sm px-3 py-2 rounded font-semibold cursor-pointer text-left`}
                      >
                        {choice.label}
                      </button>
                    ))}
                    <button type="button" onClick={cancelPastedImage} className="text-gray-300 hover:text-white text-xs mt-1 cursor-pointer">{chatItem ? 'Skip this picture' : 'Cancel'}</button>
                  </div>
                </div>
              </div>
            )}
            {chatSheet && !pastedImage && (
              <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 normal-case tracking-normal text-left" role="dialog" aria-label="Which account is this spreadsheet for?">
                <div className="bg-[#121829] border border-emerald-500 rounded-lg shadow-2xl p-4 w-[26rem] max-w-full">
                  <h2 className="text-sm font-bold text-emerald-200 mb-1">💬 New spreadsheet from Google Chat</h2>
                  <p className="text-sm text-white font-bold mb-1">{chatSheet.item.label ? `"${chatSheet.item.label}"` : 'No list name above the file'}</p>
                  <p className="text-[11px] text-gray-400 font-mono break-all mb-1">{chatSheet.item.fileName || chatSheet.item.name}</p>
                  {chatSheet.item.from && <p className="text-xs text-emerald-200 mb-1">From {chatSheet.item.from}</p>}
                  {chatWaitingCount > 0 && <p className="text-xs text-amber-200 mb-1">{chatWaitingCount} more waiting for you after this one. Lists with a known name keep importing meanwhile.</p>}
                  {getSnbChatSheetAccount(chatSheet.item.label) && (
                    <p className="text-xs text-amber-300 mb-1">This is Ivan's list: it goes to {SNB_CHAT_ACCOUNT}, which is not in your customer list yet. Add that customer and share it with Ivan; after that these lists import there by themselves.</p>
                  )}
                  <p className="text-xs text-gray-300 mb-3">{chatSheet.item.label
                    ? `Which account does the "${chatSheet.item.label}" list go to? The TMS remembers: next time a "${chatSheet.item.label}" list comes in, it goes there by itself.`
                    : 'Which account does it go to? (With no list name above it, the TMS asks every time.)'}</p>
                  <div className="flex flex-col gap-2">
                    {getChatInboxChoices(chatSheet.item, brokers).map(choice => (
                      <button
                        key={choice.label}
                        type="button"
                        onClick={() => importChatSheet(choice.customer, { remember: true })}
                        className={`${choice.className} text-white text-sm px-3 py-2 rounded font-semibold cursor-pointer text-left`}
                      >
                        {choice.label}
                      </button>
                    ))}
                    {!getChatInboxChoices(chatSheet.item, brokers).length && (
                      <p className="text-xs text-amber-300">No matching accounts in your customer list yet. Add the account first, then it shows here.</p>
                    )}
                    <button type="button" onClick={() => importChatSheet('')} className="text-gray-300 hover:text-white text-xs mt-1 cursor-pointer">Skip this spreadsheet</button>
                  </div>
                </div>
              </div>
            )}
            {paramountReplies.some(reply => reply.driver) && (
              <div className="fixed left-1/2 -translate-x-1/2 top-2 z-50 w-[46rem] max-w-[calc(100vw-1rem)] bg-red-600 text-white rounded-lg shadow-2xl border-2 border-red-300 p-3 normal-case tracking-normal text-left" role="alert">
                <p className="font-bold text-base">💬 Driver replied - answer right away</p>
                {paramountReplies.filter(reply => reply.driver).map(reply => (
                  <div key={`banner-${reply.id}`} className="mt-2 bg-red-700/60 rounded p-2 text-sm">
                    <p className="font-semibold">{reply.loadId ? `Load #${reply.loadId}` : `Freight bill ${reply.freightBill}`} · {String(reply.from || '').replace(/<[^>]*>/, '').trim()} · {formatCheckTime(reply.at)}</p>
                    <p className="mt-0.5">“{reply.snippet}”</p>
                    <div className="flex gap-2 mt-1">
                      <a href={`https://mail.google.com/mail/u/0/#all/${reply.threadId}`} target="_blank" rel="noreferrer" className="bg-white text-red-700 px-3 py-0.5 rounded font-bold">Open in Gmail</a>
                      <button type="button" onClick={() => setParamountReplies(current => current.filter(item => item.id !== reply.id))} className="bg-red-900 hover:bg-red-950 px-3 py-0.5 rounded font-semibold cursor-pointer">Got it</button>
                    </div>
                  </div>
                ))}
                {typeof Notification !== 'undefined' && Notification.permission === 'default' && (
                  <button type="button" onClick={() => Notification.requestPermission()} className="mt-2 bg-yellow-300 text-black px-3 py-1 rounded font-bold cursor-pointer">Turn on Windows notifications for driver replies</button>
                )}
              </div>
            )}
            {vipMessages.length > 0 && (
              <div className="fixed left-1/2 -translate-x-1/2 top-14 z-50 w-[46rem] max-w-[calc(100vw-1rem)] bg-yellow-400 text-black rounded-lg shadow-2xl border-2 border-yellow-200 p-3 normal-case tracking-normal text-left" role="alert">
                <p className="font-bold text-base">⭐ VIP customer emailed you</p>
                {vipMessages.map(message => (
                  <div key={`vip-${message.id}`} className="mt-2 bg-yellow-300/80 rounded p-2 text-sm">
                    <p className="font-semibold">{message.name} · {formatCheckTime(message.at)}{message.subject ? ` · ${message.subject}` : ''}</p>
                    <p className="mt-0.5">“{message.snippet}”</p>
                    <div className="flex gap-2 mt-1">
                      <a href={`https://mail.google.com/mail/u/0/#all/${message.threadId}`} target="_blank" rel="noreferrer" className="bg-black text-yellow-300 px-3 py-0.5 rounded font-bold">Open in Gmail</a>
                      <button type="button" onClick={() => setVipMessages(current => current.filter(item => item.id !== message.id))} className="bg-yellow-600 hover:bg-yellow-700 text-white px-3 py-0.5 rounded font-semibold cursor-pointer">Got it</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {/* No notices in the bottom-right corner (Daniel 2026-11-27): only problems (⚠) and Undo
                offers show, in a slim strip at the top center; plain news is not shown at all. */}
            {notices.length > 0 && (
              <div className="fixed top-2 left-1/2 -translate-x-1/2 z-[61] w-[40rem] max-w-[calc(100vw-1rem)] space-y-1 normal-case tracking-normal text-left">
                {notices.map(notice => (
                  <div key={notice.id} role="alert" className={`rounded-md shadow-2xl border px-2.5 py-1.5 text-xs flex items-start gap-2 ${notice.level === 'undo' ? 'bg-slate-900/95 border-slate-400 text-slate-100' : notice.level === 'auto' ? 'bg-emerald-950/95 border-emerald-400 text-emerald-100' : 'bg-amber-950/95 border-amber-400 text-amber-100'}`}>
                    <p className="flex-1 whitespace-pre-wrap">{notice.level === 'undo' || notice.level === 'auto' ? '' : '⚠ '}{notice.text}</p>
                    {notice.action && (
                      <button
                        type="button"
                        onClick={() => { setNotices(current => current.filter(item => item.id !== notice.id)); notice.action.run(); }}
                        className="shrink-0 bg-white text-slate-900 hover:bg-slate-200 font-bold px-2 py-0.5 rounded cursor-pointer"
                      >
                        {notice.action.label}
                      </button>
                    )}
                    <button type="button" onClick={() => setNotices(current => current.filter(item => item.id !== notice.id))} className="text-white/70 hover:text-white font-bold px-1 cursor-pointer" aria-label="Dismiss notice">✕</button>
                  </div>
                ))}
              </div>
            )}
            <ParaRateConPanel items={paraRateConCards} onAccept={handleParaAccept} />
            <RaiseApprovalsPanel items={raiseApprovals} onApprove={handleApproveRaise} onDeny={handleDenyRaise} onApproveAll={handleApproveAllRaises} onDenyAll={handleDenyAllRaises} />
            <CarrierOffersPanel
              drafts={paramountDrafts.filter(draft => draft.kind === 'carrierOffer' || draft.kind === 'ameriAvailability')}
              onChangeMcConfirmed={(draft, mcConfirmed) => setParamountDrafts(current => current.map(item => (item.id === draft.id ? { ...item, mcConfirmed } : item)))}
              answers={carrierAnswers}
              onChangeText={(draft, text) => setParamountDrafts(current => current.map(item => (item.id === draft.id ? { ...item, text, edited: true } : item)))}
              onSend={draft => { void sendParamountDraft(draft); }}
              onSkip={skipParamountDraft}
              onDismissAnswer={answer => setCarrierAnswers(current => current.filter(item => item.id !== answer.id))}
              openSignal={carrierOpenSignal}
            />
            {showInquiries && (
              <InquiriesPanel
                inquiries={inquiries}
                onOpen={openInquiryLoad}
                onSeen={markInquirySeen}
                onClose={() => setShowInquiries(false)}
              />
            )}
            {/* Signed in, the bot light and My Settings sit next to Sign out (bottom right);
                local mode keeps them here. */}
            {/* Signed in or not: only the TMS on this PC has bots to check. */}
            {showShortcuts && (
              <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" role="dialog" aria-label="Keyboard shortcuts" onClick={() => setShowShortcuts(false)}>
                <div className="w-[26rem] max-w-full bg-[#121829] border border-slate-500 rounded-lg shadow-2xl p-4 normal-case tracking-normal text-left" onClick={event => event.stopPropagation()}>
                  <div className="flex items-center justify-between mb-2">
                    <h2 className="text-sm font-bold text-white">⌨ Keyboard shortcuts</h2>
                    <button type="button" onClick={() => setShowShortcuts(false)} className="text-gray-300 hover:text-white text-sm px-2 cursor-pointer" aria-label="Close shortcuts">✕</button>
                  </div>
                  <table className="w-full text-xs text-gray-200">
                    <tbody>
                      {[
                        ['↓ or J', 'Next load'],
                        ['↑ or K', 'Previous load'],
                        ['X', 'Check / uncheck the open load (for export)'],
                        ['C', 'Copy the load number and route'],
                        ['/', 'Search loads'],
                        ['Shift + E', 'Export to Landstar (checked loads, or the list shown)'],
                        ['Shift + B', 'Book the open load'],
                        ['F2', '🎤 Talk to the TMS (starts listening)'],
                        ['?', 'Show or hide this card'],
                        ['Esc', 'Close this card']
                      ].map(([keys, action]) => (
                        <tr key={keys} className="border-b border-slate-800">
                          <td className="py-1 pr-3 whitespace-nowrap"><kbd className="bg-slate-700 border border-slate-500 rounded px-1.5 py-0.5 font-mono text-[11px] text-white">{keys}</kbd></td>
                          <td className="py-1">{action}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="text-[11px] text-gray-400 mt-2">Shortcuts don't work while you type in a box or while another window is open. Export and Book need Shift so a stray key never sends anything.</p>
                </div>
              </div>
            )}
            {!sharing && (
            <button
              type="button"
              onClick={openProfileSettings}
              className="bg-slate-700 hover:bg-slate-600 text-white text-xs px-2.5 py-1 rounded font-medium cursor-pointer"
            >
              ⚙ My Settings
            </button>
            )}
          </span>
        </div>
        {profileDraft && (
          // Above the bottom bot bar, scrolls inside the screen, closes with ✕ or a click outside
          // (Daniel 2026-12-04: "not able to click off because of the bot information on the bottom").
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-3" role="dialog" aria-label="My Settings" onClick={() => setProfileDraft(null)}>
            <form onSubmit={handleSaveProfile} onClick={event => event.stopPropagation()} className="w-96 max-w-full max-h-[92vh] overflow-y-auto bg-[#121829] border border-[#1c2541] rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between sticky -top-5 -mx-5 -mt-5 px-5 pt-3 pb-2 bg-[#121829] z-10">
                <h2 className="text-sm font-bold text-gray-100">⚙ My Settings</h2>
                <button type="button" onClick={() => setProfileDraft(null)} aria-label="Close My Settings" className="text-gray-200 hover:text-white bg-slate-700 hover:bg-slate-600 rounded px-3 text-sm cursor-pointer" style={{ minHeight: 38 }}>✕ Close</button>
              </div>
              <p className="text-[11px] text-gray-400">Used on your exports. Each teammate has their own.</p>
              {[
                ['phone', 'Call back phone (10 digits)', '484-555-1234'],
                ['postingCode', 'Posting code', 'ANQ'],
                ['visibilityGroup', 'Visibility group', 'ANQ']
              ].map(([field, label, example]) => (
                <label key={field} className="block text-xs text-gray-400">
                  {label}
                  <input
                    type="text"
                    value={profileDraft[field]}
                    onChange={(e) => setProfileDraft(current => ({ ...current, [field]: e.target.value }))}
                    placeholder={example}
                    className="mt-1 w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white font-mono"
                  />
                </label>
              ))}
              {/* Changes right away and is saved on this computer (not part of Save). */}
              <div className="block text-xs text-gray-400">
                Background brightness
                <div className="mt-1 flex items-center gap-2">
                  <span aria-hidden="true">🌑 Darker</span>
                  <input
                    type="range"
                    min="-100"
                    max="100"
                    step="5"
                    defaultValue={readBackgroundBrightness()}
                    onChange={(e) => applyBackgroundBrightness(e.target.value, true)}
                    aria-label="Background brightness"
                    className="flex-1 accent-cyan-400"
                  />
                  <span aria-hidden="true">Brighter ☀</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      const slider = e.currentTarget.parentElement.querySelector('input[type="range"]');
                      if (slider) slider.value = '0';
                      applyBackgroundBrightness(0, true);
                    }}
                    className="px-2 py-0.5 rounded border border-[#1c2541] text-gray-300 hover:text-white"
                    title="Back to the original background"
                  >
                    Reset
                  </button>
                </div>
              </div>
              {/* Teammates: the Google Chat lists their own bot watches (src/app/TeamChatSettings.jsx). */}
              {sharing && userId && !isTmsOwner(userId) && <TeamChatSettings />}
              {/* Top-bar team logo: Eagles artwork, any NFL team, or an uploaded picture of any team. */}
              <div className="block text-xs text-gray-400">
                Team logo (top bar)
                <div className="mt-1 flex items-center gap-2">
                  <select
                    value={isUploadedLogo(profileDraft.teamLogo) ? 'upload' : normalizeTeamLogo(profileDraft.teamLogo)}
                    onChange={(e) => {
                      if (e.target.value !== 'upload') setProfileDraft(current => ({ ...current, teamLogo: e.target.value }));
                    }}
                    aria-label="Team logo"
                    className="flex-1 min-w-0 bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white"
                  >
                    <option value="">Eagles artwork (original)</option>
                    {nflTeams.map(team => <option key={team.code} value={team.code}>{team.name}</option>)}
                    {isUploadedLogo(profileDraft.teamLogo) && <option value="upload">My uploaded logo</option>}
                  </select>
                  <img src={teamLogoSrc(profileDraft.teamLogo)} alt="" className="w-9 h-9 object-contain rounded" />
                </div>
                <label className="mt-1 inline-block cursor-pointer text-cyan-300 hover:text-cyan-200" title="Any team: college, soccer, high school. Pick a PNG or JPG picture of the logo.">
                  ⬆ Upload another team's logo
                  <input
                    type="file"
                    accept="image/png, image/jpeg, image/webp, image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const url = URL.createObjectURL(file);
                      const picture = new Image();
                      picture.onload = () => {
                        // Shrink to 160px so the logo stays small enough to sync with My Settings.
                        const scale = Math.min(1, 160 / Math.max(picture.width, picture.height));
                        const canvas = document.createElement('canvas');
                        canvas.width = Math.max(1, Math.round(picture.width * scale));
                        canvas.height = Math.max(1, Math.round(picture.height * scale));
                        canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
                        URL.revokeObjectURL(url);
                        const logo = canvas.toDataURL('image/png');
                        if (!isUploadedLogo(logo)) { notify('That picture could not be used as a logo. Try a smaller PNG or JPG.'); return; }
                        setProfileDraft(current => ({ ...current, teamLogo: logo }));
                      };
                      picture.onerror = () => { URL.revokeObjectURL(url); notify('That file is not a picture the TMS can read. Try a PNG or JPG.'); };
                      picture.src = url;
                    }}
                  />
                </label>
              </div>
              <label className="block text-xs text-gray-400">
                Flag next to your phone
                <div className="mt-1 flex items-center gap-2">
                  <select
                    value={profileDraft.flag}
                    onChange={(e) => setProfileDraft(current => ({ ...current, flag: e.target.value }))}
                    className="flex-1 bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white"
                  >
                    {Object.entries(countryFlags)
                      .sort(([, a], [, b]) => a.name.localeCompare(b.name))
                      .map(([code, flag]) => <option key={code} value={code}>{flag.name}</option>)}
                    <option value="NONE">No flag</option>
                  </select>
                  {countryFlags[profileDraft.flag] && (
                    <span className="tms-colombia-flag" aria-hidden="true" style={{ background: countryFlags[profileDraft.flag].background }} />
                  )}
                </div>
              </label>
              <fieldset className="border border-[#1c2541] rounded p-3">
                <legend className="text-xs text-gray-300 px-1">⛽ Fuel surcharge ($/mile, by pickup region)</legend>
                <p className="text-[11px] text-gray-400 mb-2">Exported as a Per Mile surcharge on each load. Updated automatically from the weekly fuel email (East / Midwest / West / New England). Blank regions use the Midwest rate; blank Midwest exports no surcharge.</p>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(fuelSurchargeRegions).map(([key, region]) => (
                    <label key={key} className="block text-xs text-gray-400">
                      {region.label}
                      <input
                        type="text"
                        inputMode="decimal"
                        value={profileDraft.fuelSurcharge?.[key] ?? ''}
                        onChange={(e) => setProfileDraft(current => ({
                          ...current,
                          fuelSurcharge: { ...current.fuelSurcharge, [key]: e.target.value }
                        }))}
                        placeholder="0.00"
                        className="mt-1 w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white font-mono"
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
              {/* Only the TMS owner (Daniel) sees Add teammate; the server refuses anyone else too. */}
              {sharing && isTmsOwner(userId) && <TeamInvite sharing={sharing} />}
              {/* Daniel: each teammate's TMS, upload bot and chat bot (src/app/TeamStatusPanel.jsx). */}
              {sharing && isTmsOwner(userId) && <TeamStatusPanel supabase={supabase} />}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setProfileDraft(null)} className="bg-gray-600 hover:bg-gray-500 text-white px-3 py-1.5 text-xs rounded">Cancel</button>
                <button type="submit" className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 text-xs rounded font-bold">Save</button>
              </div>
            </form>
          </div>
        )}
        {shareCustomerName && (() => {
          const shareInfo = sharedCustomers[shareCustomerName];
          const memberIds = shareInfo?.memberIds || [];
          const choices = teammates.filter(person => person.id !== shareInfo?.ownerId && !memberIds.includes(person.id));
          const closeShareDialog = () => {
            setShareCustomerName(null);
            setShareMessage('');
          };
          const renderChoices = (buttonLabel, onSubmit) => (
            <>
              {choices.length ? choices.map(person => (
                <label key={person.id} className="flex items-center gap-2 text-xs text-gray-200">
                  <input type="checkbox" checked={shareSelection.includes(person.id)} onChange={() => toggleShareSelection(person.id)} />
                  {person.email}
                </label>
              )) : <p className="text-[11px] text-gray-500">No other teammates to add.</p>}
              <button
                type="button"
                disabled={shareBusy || !shareSelection.length}
                onClick={onSubmit}
                className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-3 py-1.5 text-xs rounded font-bold"
              >
                {buttonLabel}
              </button>
            </>
          );
          return (
            <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60" role="dialog" aria-label="Share customer">
              <div className="w-96 max-w-full max-h-[80vh] overflow-y-auto bg-[#121829] border border-[#1c2541] rounded-lg p-5 space-y-3">
                <h2 className="text-sm font-bold text-gray-100">🤝 Share “{shareCustomerName}”</h2>
                {!shareInfo && (
                  <>
                    <p className="text-[11px] text-gray-400">
                      Teammates you pick will see and edit this customer’s loads and lane rates live, together with you.
                      Everyone keeps their own phone, posting code and visibility group.
                    </p>
                    {renderChoices('Share', () => runShareAction(
                      () => sharing.shareCustomer(shareCustomerName, shareSelection),
                      'Shared. Your teammates will see this customer the next time their page updates.'
                    ))}
                  </>
                )}
                {shareInfo && (
                  <>
                    <p className="text-[11px] text-gray-400">
                      {shareInfo.isOwner ? 'You shared this customer.' : `Shared with you by ${teammateEmail(shareInfo.ownerId)}.`}
                    </p>
                    <div className="space-y-1">
                      <span className="text-[11px] font-bold text-gray-300">Shared with:</span>
                      {memberIds.length ? memberIds.map(memberId => (
                        <div key={memberId} className="flex items-center justify-between text-xs text-gray-200">
                          <span>{teammateEmail(memberId)}</span>
                          {shareInfo.isOwner && (
                            <button
                              type="button"
                              disabled={shareBusy}
                              onClick={() => runShareAction(() => sharing.removeSharedMember(shareCustomerName, memberId), 'Teammate removed.')}
                              className="bg-slate-700 hover:bg-red-600 text-white px-1.5 py-0.5 rounded text-[10px]"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      )) : <p className="text-[11px] text-gray-500">Nobody yet.</p>}
                    </div>
                    {shareInfo.isOwner ? (
                      <>
                        <span className="block text-[11px] font-bold text-gray-300">Add teammates:</span>
                        {renderChoices('Add', () => runShareAction(
                          () => sharing.addSharedMembers(shareCustomerName, shareSelection),
                          'Teammates added.'
                        ))}
                        <button
                          type="button"
                          disabled={shareBusy}
                          onClick={async () => {
                            if (!window.confirm(`Stop sharing "${shareCustomerName}"? Teammates lose access. You keep all its loads and lane rates.`)) return;
                            if (await runShareAction(() => sharing.stopSharingCustomer(shareCustomerName), '')) closeShareDialog();
                          }}
                          className="w-full bg-red-700 hover:bg-red-600 disabled:opacity-50 text-white px-3 py-1.5 text-xs rounded font-bold"
                        >
                          Stop sharing
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={shareBusy}
                        onClick={async () => {
                          if (!window.confirm(`Leave "${shareCustomerName}"? It will be removed from your list. The other teammates keep it.`)) return;
                          if (await runShareAction(() => sharing.leaveSharedCustomer(shareCustomerName), '')) closeShareDialog();
                        }}
                        className="w-full bg-red-700 hover:bg-red-600 disabled:opacity-50 text-white px-3 py-1.5 text-xs rounded font-bold"
                      >
                        Leave this customer
                      </button>
                    )}
                  </>
                )}
                {shareMessage && <p role="status" className="text-[11px] text-amber-300">{shareMessage}</p>}
                <button type="button" onClick={closeShareDialog} className="w-full bg-gray-600 hover:bg-gray-500 text-white px-3 py-1.5 text-xs rounded">
                  Close
                </button>
              </div>
            </div>
          );
        })()}
        {/* Billing in one place (Daniel 2026-11-27: "integrate the booked button and the bookings
            report"): BOOKED opens these two tabs. */}
        {(view === 'booked' || view === 'report' || view === 'settlement') && (
          <div className="tms-billing-tabs" role="tablist" aria-label="Billing">
            <span className="tms-filter-label">Billing</span>
            <button type="button" role="tab" aria-selected={view === 'booked'} aria-pressed={view === 'booked'} onClick={() => setView('booked')} className="tms-slim-btn" data-tone="violet">
              Booked loads ({allBookedCount})
            </button>
            <button type="button" role="tab" aria-selected={view === 'report'} aria-pressed={view === 'report'} onClick={() => setView('report')} className="tms-slim-btn" data-tone="sky">
              Bookings report
            </button>
            {(canSeeCalls || isTeammate) && (
              <button type="button" role="tab" aria-selected={view === 'settlement'} aria-pressed={view === 'settlement'} onClick={() => setView('settlement')} className="tms-slim-btn" data-tone="emerald">
                💵 Settlement
              </button>
            )}
          </div>
        )}
        {view === 'settlement' && isTeammate ? (
          <>
            {mySettlementCheck.needsGmail && !sharedSettlement && (
              <div className="m-3 rounded-lg border border-violet-500 bg-violet-950/30 px-3 py-2 text-sm text-gray-100">
                <div className="font-semibold">💵 See your own settlements here</div>
                <p className="text-gray-300 mt-1">Connect your Gmail once and your TMS reads the “Settlement” emails Jorge sends you: your pay, loads not paid yet and pay history. It only reads; it sends nothing.</p>
                <button type="button" onClick={() => { void connectMyGmail(); }} className="mt-2 rounded-lg bg-violet-700 hover:bg-violet-600 px-4 text-white font-semibold" style={{ minHeight: 44 }}>Connect my Gmail</button>
              </div>
            )}
            {mySettlements.length ? (
              <SettlementPage
                settlements={mySettlements}
                customerOrdersMap={customerOrdersMap}
                onOpen={(customer, load) => { setView('loads'); handleSelectSearchResult(customer, load); }}
                onCheckNow={() => { void checkMySettlements(); }}
                checking={mySettlementCheck.busy}
                checkError={mySettlementCheck.error}
                weeks={myPayWeeks}
                rules={myRules}
                isOwner={false}
                onRulesChange={saveMyRules}
              />
            ) : (
              <>
                {!mySettlementCheck.needsGmail && (
                  <div className="mx-3 mt-3 flex flex-wrap items-center gap-2 text-sm text-gray-300">
                    <span className="flex-1">{mySettlementCheck.busy ? 'Looking for your settlements in Gmail…' : mySettlementCheck.error || 'Your settlements from Jorge show here once your TMS finds them in your Gmail.'}</span>
                    <button type="button" onClick={() => { void checkMySettlements(); }} disabled={mySettlementCheck.busy} className="rounded-lg bg-sky-700 hover:bg-sky-600 disabled:opacity-50 px-3 text-white" style={{ minHeight: 38 }}>🔄 Check Gmail now</button>
                  </div>
                )}
                <AgentUnpaidPage
                  report={teamUnpaid}
                  code={profile.postingCode}
                  customerOrdersMap={customerOrdersMap}
                  onOpen={(customer, load) => { setView('loads'); handleSelectSearchResult(customer, load); }}
                />
              </>
            )}
          </>
        ) : view === 'settlement' ? (
          <SettlementPage
            settlements={settlementState?.settlements?.length ? settlementState.settlements : (profile.settlements || [])}
            weeks={settlementState?.weeks || []}
            botCheckedAt={settlementState?.checkedAt || ''}
            customerOrdersMap={customerOrdersMap}
            onOpen={(customer, load) => { setView('loads'); handleSelectSearchResult(customer, load); }}
            onCheckNow={canStartBotHere() ? () => { void checkSettlementsNow(); } : null}
            checking={settlementChecking}
            checkError={settlementError}
            ivanEmails={Object.fromEntries(Object.entries(profile.settlementEmails || {}).map(([date, email]) => [date, settlementState?.sent?.[date] && !email.sentAt ? { ...email, sentAt: settlementState.sent[date] } : email]))}
            onSendIvan={approveIvanSettlement}
          />
        ) : view === 'report' ? (
          <BookingsReportPage onBack={() => setView('loads')} fuelRates={profile.fuelSurcharge} paidIndex={settlementState?.paid || null} loadTeamBookings={isTmsOwner(userId) ? loadTeamBookings : null} />
        ) : view === 'booked' ? (
          <BookedLoadsPage
            entries={getBookedLoads(ownBookedMap)}
            now={clock}
            onBack={() => setView('loads')}
            onOpen={openBookedLoad}
            onUpdate={updateCustomerLoad}
            searchQuery={searchQuery}
            onSearch={handleGlobalSearch}
            textDelivery={textDelivery}
            emails={{
              drafts: paramountDrafts,
              replies: paramountReplies,
              onChangeText: (draft, text) => setParamountDrafts(current => current.map(item => (item.id === draft.id ? { ...item, text, edited: true } : item))),
              onCompose: composeCustomerUpdate,
              onChangeManual: (draft, change) => setParamountDrafts(current => current.map(item => {
                if (item.id !== draft.id) return item;
                const next = { ...item, ...change, error: '' };
                const load = findParamountLoad(item.customer, item.loadId) || { id: item.loadId };
                return { ...next, text: buildManualUpdateEmail(next.updateKind, load, { time: next.updateTime, phone: paramountLatest.phone }) };
              })),
              onSend: draft => { void sendParamountDraft(draft); },
              onSkip: skipParamountDraft,
              onDismissReply: reply => setParamountReplies(current => current.filter(item => item.id !== reply.id))
            }}
            onRemoveCapacity={(customer, id) => {
              const load = (customerOrdersMap[customer] || []).find(o => String(o.id) === String(id));
              if (load && confirmRemoveCapacity(load)) {
                voidInMercuryGate(customer, load);
                dropBookingLogEntry(customer, id);
                updateCustomerLoad(customer, id, removeCapacity(load));
              }
            }}
          />
        ) : selectedOrder ? (
          <div>
            <div className="tms-action-bar flex items-center justify-between bg-[#161f36] px-4 py-3 rounded-lg mb-6 border border-[#1c2541]">
              <div className="flex items-center space-x-3">
                <span className="text-xs font-bold text-gray-400">MOVE TO:</span>
                <button onClick={() => handleStatusChange('OPEN')} className="tms-open px-3 py-1 text-xs font-bold rounded cursor-pointer">OPEN</button>
                <button onClick={() => handleStatusChange('ON HOLD')} className="bg-red-600 hover:bg-red-500 px-3 py-1 text-xs font-bold rounded text-white cursor-pointer">ON HOLD</button>
                <button onClick={() => handleStatusChange('OFFER')} className="bg-blue-600 hover:bg-blue-500 px-3 py-1 text-xs font-bold rounded text-white cursor-pointer">OFFER</button>
                <button onClick={() => handleStatusChange('ENT')} className="tms-ent px-3 py-1 text-xs font-bold rounded cursor-pointer">ENT</button>
              </div>
            </div>

            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center space-x-3">
                <h2 className="text-xl font-bold tracking-wide">{String(selectedOrder.id).startsWith('MANUAL-') ? 'NEW LOAD · ORDER # OPTIONAL' : `ORDER #${displayLoadId(selectedOrder)}`}</h2>
                <button
                  onClick={() => copyToClipboard(formatOrderCopy(selectedOrder), 'Order #')}
                  title={String(selectedOrder.emptyLocation || '').trim() ? 'Copy the order # and previous empty location' : 'Copy the order #'}
                  className="tms-head-btn bg-slate-700 hover:bg-slate-600 text-white cursor-pointer"
                >
                  <span>Copy Order #</span>
                </button>
                {/* Which customer the open load belongs to (12/16: hard to tell after a search or the Assistant). */}
                <span className="tms-order-customer" title="Customer of this load">{selectedBroker}</span>
              </div>
              <div className="flex items-center gap-2">
                {String(selectedOrder.needsCapacity || '').trim() && (
                  <span className="bg-amber-400 text-black text-xs px-2 py-1 rounded font-bold" title="Protected from missing-list removal; local posting refresh requested every 15 minutes">IMPORTANT / NEEDS CAPACITY</span>
                )}
                {getRemovalBadge(selectedOrder) && (
                  <span title={getRemovalBadge(selectedOrder).title} className={`${getRemovalBadge(selectedOrder).className} text-xs px-2.5 py-1 rounded font-extrabold`}>{getRemovalBadge(selectedOrder).text}</span>
                )}
                <span className={`text-xs px-2.5 py-1 rounded font-semibold ${selectedOrder.tag === 'ENT' ? 'tms-ent' : selectedOrder.tag === 'HOLD' ? 'bg-red-600 text-white' : selectedOrder.tag === 'OPEN' ? 'tms-open' : selectedOrder.tag === 'BOOKED' ? 'bg-purple-600 text-white' : 'bg-blue-600 text-white'}`}>{selectedOrder.tag}</span>
                <button
                  type="button"
                  onClick={handleCopyLoad}
                  title="Create a new load with this load's details (route, schedule, weight, miles, rate, comments). The copy starts OPEN with no driver."
                  className="tms-head-btn bg-slate-700 hover:bg-slate-600 text-white cursor-pointer"
                >
                  Copy Load
                </button>
                {selectedOrder.landstarPosting && (
                  <button
                    type="button"
                    onClick={handleCoveredRemove}
                    title="The customer covered this load. The local bot takes its posting off the Landstar board and the load is deleted from the TMS so it is not posted again."
                    className="tms-head-btn bg-orange-600 hover:bg-orange-500 text-white cursor-pointer"
                  >
                    🚫 Covered — Remove from Landstar
                  </button>
                )}
                {datAvailable && (() => {
                  const datPosting = datPostingFor(selectedBroker, selectedOrder);
                  const time = value => value ? new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
                  return datPosting ? (
                    <button
                      type="button"
                      onClick={() => handleRemoveFromDat(selectedOrder)}
                      disabled={datBusy}
                      title={`On DAT since ${time(datPosting.firstPostedAt || datPosting.postedAt)}, last reposted ${time(datPosting.postedAt)}${datPosting.lastError ? `. Last repost failed: ${datPosting.lastError}` : ''}. Click to take it off DAT.`}
                      className={`${datPosting.lastError ? 'bg-amber-600 hover:bg-amber-500' : 'bg-sky-700 hover:bg-sky-600'} disabled:opacity-50 text-white cursor-pointer tms-head-btn`}
                    >
                      📡 On DAT · reposted {time(datPosting.postedAt)} — Remove
                    </button>
                  ) : selectedOrder.status !== 'BOOKED' && (
                    <button
                      type="button"
                      onClick={() => postLoadsToDat([selectedOrder])}
                      disabled={datBusy}
                      title="Post this load to the DAT load board; the TMS server reposts it every 5 minutes."
                      className="tms-head-btn bg-sky-700 hover:bg-sky-600 disabled:opacity-50 text-white cursor-pointer"
                    >
                      Post to DAT
                    </button>
                  );
                })()}
                <button
                  type="button"
                  onClick={handleDelete}
                  className="tms-head-btn tms-head-delete bg-red-600 hover:bg-red-500 text-white cursor-pointer"
                >
                  Delete Load
                </button>
              </div>
            </div>

            <div className="tms-load-details space-y-3 bg-[#161f36]/40 p-4 rounded-xl border border-[#1c2541]">
              {/* Load at a glance (Daniel 2026-11-27: "more efficient for my work"): the lane, day,
                  equipment and the money on one line, so most loads need no scrolling. */}
              {(() => {
                const rate = Number(String(selectedOrder.rateInput || '').replace(/[$,]/g, '')) || 0;
                const rpm = getRatePerMile(rate || '', selectedOrder.miles);
                const fscRate = getFuelSurchargeRate(profile.fuelSurcharge, selectedOrder.origSt);
                const miles = Number(String(selectedOrder.miles || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/)?.[0]) || 0;
                const fsc = fscRate && miles ? fscRate * miles : 0;
                const place = (city, st) => [city, st].filter(Boolean).join(', ') || '—';
                return (
                  <div className="tms-load-summary" aria-label="Load summary">
                    <div className="tms-summary-lane">
                      <span>{place(selectedOrder.origCity, selectedOrder.origSt)}</span>
                      <span className="tms-summary-arrow" aria-hidden="true">→</span>
                      <span>{place(selectedOrder.destCity, selectedOrder.destSt)}</span>
                    </div>
                    <div className="tms-summary-facts">
                      {selectedOrder.miles && <span>{selectedOrder.miles} mi</span>}
                      {selectedOrder.pickupTime && <span>PU {selectedOrder.pickupTime}</span>}
                      {selectedOrder.eCode && <span>{getEquipmentDescription(selectedOrder.eCode) || selectedOrder.eCode}</span>}
                      {selectedOrder.weight && <span>{selectedOrder.weight}</span>}
                    </div>
                    <div className="tms-summary-money">
                      <span className="tms-summary-rate">{rate ? formatDollars(rate) : 'No rate'}</span>
                      {rpm && <span>${rpm}/mi</span>}
                      {rate > 0 && fsc > 0 && <span>Linehaul {formatDollars(rate - fsc)}</span>}
                      {fsc > 0 && <span>Fuel {formatDollars(fsc)}</span>}
                    </div>
                  </div>
                );
              })()}

              {/* Misread or would be refused at export (src/lib/loadChecks.js, Daniel 2026-12-05). */}
              {getLoadProblems(selectedOrder, selectedBroker).length > 0 && (
                <div role="alert" className="mb-2 rounded border-2 border-amber-500 bg-amber-950/60 px-3 py-2 text-sm text-amber-100">
                  <span className="font-extrabold text-amber-300">⚠ Check this load before export: </span>
                  {getLoadProblems(selectedOrder, selectedBroker).join(' · ')}
                </div>
              )}

              {/* Rarely changed posting settings, folded into one line (open it to edit). */}
              <div className="tms-posting-row">
                <button
                  type="button"
                  onClick={() => setShowPostingDetails(open => !open)}
                  aria-expanded={showPostingDetails || String(selectedOrder.id).startsWith('MANUAL-')}
                  className="tms-posting-toggle"
                >
                  <span className="tms-detail-label">Posting</span>
                  <span className="tms-posting-facts">
                    {String(selectedOrder.id).startsWith('MANUAL-') ? 'Order # not set' : `Order ${selectedOrder.id}`}
                    {' · '}Code {selectedOrder.postingCode || profile.postingCode || '—'}
                    {' · '}Group {profile.visibilityGroup || '—'}
                    {' · '}{getLandstarBrokerable(selectedBroker, selectedOrder) === 'Y' ? 'Brokerable' : 'Not brokerable'}
                    {' · '}Alt equipment {[getLandstarExportEquipment2(selectedBroker, selectedOrder, profile.postingCode, getCustomerRules(profile.customerRules, selectedBroker)), selectedOrder.equipment3].filter(Boolean).join(', ') || 'none'}
                  </span>
                  <span className="tms-caret" aria-hidden="true">▾</span>
                </button>
                <div className={showPostingDetails || String(selectedOrder.id).startsWith('MANUAL-') ? 'tms-posting-fields' : 'hidden'}>
                  <div>
                    <button type="button" onClick={() => copyToClipboard(selectedOrder.id, 'Order #')} title="Click to copy the order #" className="tms-copy-label">Order #<span aria-hidden="true">⧉</span></button>
                    <input type="text" value={String(selectedOrder.id).startsWith('MANUAL-') ? '' : selectedOrder.id} placeholder="Optional order number" onChange={(e) => handleFieldChange('id', e.target.value || selectedOrder.id)} className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white outline-none" />
                  </div>
                  <div>
                    <label className="tms-detail-label">Visibility group</label>
                    <input type="text" value={profile.visibilityGroup} placeholder="Set in ⚙ My Settings" readOnly title="Change in ⚙ My Settings" className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white font-mono placeholder-amber-400" />
                  </div>
                  <div>
                    <label className="tms-detail-label">Posting code</label>
                  <input
                    type="text"
                    value={selectedOrder.postingCode || profile.postingCode}
                    placeholder="Set in ⚙ My Settings"
                    onChange={(e) => handleFieldChange('postingCode', e.target.value)}
                    className="w-full bg-[#0b132b] border border-emerald-500/60 rounded p-2 text-sm text-white font-mono"
                  />
                  </div>
                  <div>
                    <span className="tms-detail-label">Brokerable</span>
                    {isAmeriCustomer(selectedBroker) ? (
                      <span className="tms-switch" data-on={AMERI_BROKERABLE === 'Y'} title={`AMERI 18347- ATZ loads always export with Brokerable ${AMERI_BROKERABLE} and no Carrier Amt`}>
                        {AMERI_BROKERABLE === 'Y' ? 'Yes (always for AMERI)' : 'No (always for AMERI)'}
                      </span>
                    ) : (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={String(selectedOrder.brokerable || 'false').trim().toLowerCase() === 'true'}
                        onClick={() => handleFieldChange('brokerable', String(selectedOrder.brokerable || 'false').trim().toLowerCase() === 'true' ? 'false' : 'true')}
                        className="tms-switch"
                        data-on={String(selectedOrder.brokerable || 'false').trim().toLowerCase() === 'true'}
                      >
                        <span className="tms-switch-knob" aria-hidden="true" />
                        {String(selectedOrder.brokerable || 'false').trim().toLowerCase() === 'true' ? 'Yes' : 'No'}
                      </button>
                    )}
                  </div>
                  <div className="tms-posting-alts">
                  {[2, 3].map(slot => {
                    const field = `equipment${slot}`;
                    const value = slot === 2 ? getLandstarExportEquipment2(selectedBroker, selectedOrder, profile.postingCode, getCustomerRules(profile.customerRules, selectedBroker)) : selectedOrder.equipment3 || '';
                    const choices = [...new Map(equipmentOptions.map(([code, label]) => [getLandstarEquipmentCode(code), label])).entries()];
                    return (
                      <div key={field} className="mt-2">
                        <label htmlFor={`load-${field}`} className="text-xs text-gray-400 block mb-1">Alternate equipment {slot - 1}</label>
                        <select id={`load-${field}`} value={value}
                          onChange={event => handleFieldChange(field, event.target.value)}
                          className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white">
                          <option value="">None</option>
                          {value && !choices.some(([code]) => code === value) && <option value={value}>{value}</option>}
                          {choices.filter(([code]) => code && code !== getLandstarEquipmentCode(selectedOrder.eCode)
                            && !(getLandstarEquipmentCode(selectedOrder.eCode) === 'D-LG' && code === 'D-ST')
                            && (slot === 2 || code !== getLandstarExportEquipment2(selectedBroker, selectedOrder, profile.postingCode, getCustomerRules(profile.customerRules, selectedBroker))))
                            .map(([code, label]) => <option key={code} value={code}>{code} - {label}</option>)}
                        </select>
                      </div>
                    );
                  })}
                  </div>
                </div>
              </div>

              {/* Big buttons: call / text the driver, copy the Landstar #, send an offer (src/app/LoadQuickActions.jsx). */}
              <LoadQuickActions
                load={selectedOrder}
                textBody={buildDriverText(selectedOrder, selectedBroker)}
                onTextOnComputer={event => { void openDriverText(event, selectedOrder, selectedBroker); }}
                onOpenOffer={() => {
                  setOfferPrefill({ customer: selectedBroker, id: String(selectedOrder.id), rate: '', open: true, at: Date.now() });
                  setTimeout(() => document.querySelector('[data-kind="offer"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
                }}
              />
              {/* What drivers took on this lane before, with a low-rate warning (src/app/LaneHistoryNote.jsx). */}
              <LaneHistoryNote customerOrdersMap={customerOrdersMap} load={selectedOrder}
                approvedDrivers={canSeeCalls ? (profile.laneTextDrivers || {}) : null} onToggleDriver={saveLaneTextDriver} />
              {/* Pickup, delivery, and rate and equipment side by side */}
              <div className="tms-detail-columns">
                <div className="tms-detail-card" data-kind="pickup">
                  <h3 className="tms-detail-title"><span aria-hidden="true" />Pickup</h3>
                  <div className="tms-stop-time">
                    <label className="tms-detail-label">Pickup time (early - late)</label>
                    <div className="flex gap-1">
                      <input
                        type="text"
                        aria-label="Pickup time (early - late)"
                        value={selectedOrder.pickupTime || ''}
                        onChange={(e) => handleFieldChange('pickupTime', e.target.value)}
                        className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setOpenSchedulePickers(current => ({ ...current, pickupTime: !current.pickupTime }))}
                        aria-expanded={Boolean(openSchedulePickers.pickupTime)}
                        title="Pick the dates and times on a calendar"
                        className="tms-slim-btn shrink-0"
                        data-tone="violet"
                      >
                        Calendar
                      </button>
                    </div>
                    <div className={openSchedulePickers.pickupTime ? '' : 'hidden'}>{renderSchedulePicker('pickupTime')}</div>
                  </div>
                  <div className="grid grid-cols-[1fr_4.5rem_6rem] gap-2">
                    {renderCopyableField('Origin City', 'origCity')}
                    {renderCopyableField('Origin State', 'origSt')}
                    {renderCopyableField('Origin ZIP', 'origZip')}
                  </div>
                  <div>
                    <button type="button" onClick={() => copyToClipboard(selectedOrder.weight, 'Weight')} title="Click to copy the weight" className="tms-copy-label">Weight<span aria-hidden="true">⧉</span></button>
                    <input type="text" value={selectedOrder.weight} onChange={(e) => handleFieldChange('weight', e.target.value)} className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-xs text-white" />
                  </div>
                </div>

                <div className="tms-detail-card" data-kind="delivery">
                  <h3 className="tms-detail-title"><span aria-hidden="true" />Delivery</h3>
                  <div className="tms-stop-time">
                    <label className="tms-detail-label">Delivery time (early - late)</label>
                    <div className="flex gap-1">
                      <input
                        type="text"
                        aria-label="Delivery time (early - late)"
                        value={selectedOrder.deliveryTime || ''}
                      placeholder={isNolanCustomer(selectedBroker) ? 'MM/DD/YY 08:00  MM/DD/YY 16:00' : ''}
                        onChange={(e) => handleFieldChange('deliveryTime', e.target.value)}
                        className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setOpenSchedulePickers(current => ({ ...current, deliveryTime: !current.deliveryTime }))}
                        aria-expanded={Boolean(openSchedulePickers.deliveryTime)}
                        title="Pick the dates and times on a calendar"
                        className="tms-slim-btn shrink-0"
                        data-tone="violet"
                      >
                        Calendar
                      </button>
                    </div>
                    <div className={openSchedulePickers.deliveryTime ? '' : 'hidden'}>{renderSchedulePicker('deliveryTime')}</div>
                  </div>
                  <div className="grid grid-cols-[1fr_4.5rem_6rem] gap-2">
                    {renderCopyableField('Destination City', 'destCity')}
                    {renderCopyableField('Destination State', 'destSt')}
                    {renderCopyableField('Destination ZIP', 'destZip')}
                  </div>
                  <div>
                    <button type="button" onClick={() => copyToClipboard(selectedOrder.miles, 'Miles')} title="Click to copy the miles" className="tms-copy-label">Miles<span aria-hidden="true">⧉</span></button>
                    <input type="text" value={selectedOrder.miles} onChange={(e) => handleFieldChange('miles', e.target.value)} className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-xs text-white" />
                    <p className="text-[10px] text-gray-500 mt-1">Driving miles fill in from the cities; you can type over them.</p>
                  </div>
                  <div>
                    <label htmlFor="landstar-comment" className="text-xs text-gray-400 block mb-1">
                      Landstar Comment <span className="text-[10px] text-gray-500">(exports to column AA)</span>
                    </label>
                    <input
                      id="landstar-comment"
                      type="text"
                      list="landstar-comment-options"
                      autoComplete="off"
                      maxLength={250}
                      value={selectedOrder.landstarComment || ''}
                      onChange={(e) => handleFieldChange('landstarComment', e.target.value)}
                      placeholder="Type a comment or pick a Landstar comment"
                      className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white"
                    />
                    <datalist id="landstar-comment-options">
                      {landstarCommentOptions.map(option => <option key={option} value={option} />)}
                    </datalist>
                    <label htmlFor="dat-comment" className="text-xs text-gray-400 block mt-2 mb-1">
                      DAT Comment <span className="text-[10px] text-gray-500">(shows on the DAT posting, 70 characters; Post to DAT again to update it)</span>
                    </label>
                    <input
                      id="dat-comment"
                      type="text"
                      autoComplete="off"
                      maxLength={70}
                      value={selectedOrder.datComment || ''}
                      onChange={(e) => handleFieldChange('datComment', e.target.value)}
                      placeholder="e.g. Drop trailer available, quick load"
                      className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white"
                      style={{ minHeight: 38 }}
                    />
                    {String(selectedOrder.landstarComment || '').trim() && !getLandstarExportComment(selectedOrder) && (
                      <p className="text-[11px] text-amber-300 mt-1" id="landstar-comment-warning">
                        ⚠ Not a Landstar comment code, so it will not be exported (Landstar rejects the whole posting otherwise). Pick one from the list.
                      </p>
                    )}
                    <p className="text-[11px] text-gray-300 mt-1 break-all" id="landstar-comment-link">
                      {selectedOrder.inquiryToken
                        ? <>🔗 Driver link (paste into BCO Posting Comments or text it): <a href={getInquiryUrl(selectedOrder.inquiryToken)} target="_blank" rel="noreferrer" className="text-purple-300 underline">{getInquiryUrl(selectedOrder.inquiryToken)}</a></>
                        : '🔗 Driver link: created when you export, or use “Copy driver link” above.'}
                    </p>
                  </div>
                </div>

                <div className="tms-detail-card" data-kind="rate">
                  <h3 className="tms-detail-title"><span aria-hidden="true" />Rate and equipment <span className="tms-detail-note">Flat rate</span></h3>
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <button type="button" onClick={() => copyToClipboard(selectedOrder.rateInput || '', 'Rate')} title="Click to copy the rate" className="tms-copy-label text-emerald-400">{selectedOrder.rateSource === 'customer-bin' ? 'Rate ($) - BIN' : 'Rate ($) - DAT quote'}<span aria-hidden="true">⧉</span></button>
                      <span className="text-[10px] bg-emerald-950 text-emerald-300 px-1 py-0.2 rounded font-mono border border-emerald-600/40">
                        {selectedOrder.rateSource === 'customer-bin' ? 'From BIN' : selectedOrder.rateSource === 'dat-screenshot' ? 'From screenshot' : selectedOrder.rateSource === 'dat-api' ? 'From DAT API' : 'Manual'}
                      </span>
                    </div>
                    <div className="flex gap-1">
                      <input
                        type="text"
                        value={['user-entered', 'dat-screenshot', 'dat-api'].includes(selectedOrder.rateSource) ? selectedOrder.rateInput || '' : ''}
                        onChange={(e) => handleFieldChange('rateInput', e.target.value)}
                        onKeyDown={handleRateKeyDown}
                        placeholder="Enter DAT quote"
                        title="Saved automatically for future loads with this customer, lane (city and state) and equipment; the latest rate is reused. After you stop editing for about 5 seconds (or press Enter) it moves to the next load."
                        className="flex-1 basis-0 min-w-0 h-12 bg-[#0b132b] border-2 border-emerald-500 rounded px-3 text-xl text-white font-mono font-extrabold"
                      />
                      {(() => {
                        const shownRate = ['user-entered', 'dat-screenshot', 'dat-api'].includes(selectedOrder.rateSource) ? selectedOrder.rateInput : '';
                        const rpm = getRatePerMile(shownRate, selectedOrder.miles);
                        return (
                          <div aria-label="Rate per mile" title="Rate ÷ miles" className="flex-1 basis-0 min-w-0 h-12 flex items-center justify-center bg-emerald-950 border-2 border-emerald-500 text-emerald-300 px-3 rounded text-xl font-mono font-extrabold whitespace-nowrap">
                            {rpm ? `$${rpm}/mi` : '$/mi'}
                          </div>
                        );
                      })()}
                    </div>
                    {/* 🔒 Keep this rate (Daniel 2026-12-09): the bots never raise it to beat other agents. */}
                    <button
                      type="button"
                      onClick={() => handleFieldChange('rateLocked', !selectedOrder.rateLocked)}
                      aria-pressed={Boolean(selectedOrder.rateLocked)}
                      title="Locked: the rate check and the board rate worker never raise this load to beat other agents. It posts at the rate you typed."
                      className={`mt-2 w-full rounded px-3 text-sm font-bold cursor-pointer border ${selectedOrder.rateLocked ? 'bg-amber-500 text-black border-amber-300' : 'bg-slate-800 text-gray-200 border-slate-600 hover:bg-slate-700'}`}
                      style={{ minHeight: 38 }}
                    >
                      {selectedOrder.rateLocked ? '🔒 Rate locked: never raised to beat other agents' : '🔓 Keep this rate (never raise it)'}
                    </button>
                    {/* DAT's rate card, as DAT shows it (required for DAT production, Daniel 2026-12-07). */}
                    {selectedOrder.rateSource === 'dat-api' && selectedOrder.datRate && <DatRateCard details={selectedOrder.datRate} />}
                    {(() => {
                      const pay = getTruckPay(selectedBroker, selectedOrder);
                      if (!pay) return null;
                      return (
                        <div aria-label="Truck pay" className="mt-2">
                          <div className="bg-violet-950/60 border border-violet-500/50 rounded px-2 py-1" title="Approved carriers get 78% to 85% of the posted rate">
                            <div className="text-[10px] text-violet-300 font-bold uppercase">🤝 Approved carrier (78–85%)</div>
                            <div className="text-sm text-white font-mono font-extrabold">{formatDollars(pay.carrierLow)} – {formatDollars(pay.carrierHigh)}</div>
                          </div>
                        </div>
                      );
                    })()}
                    {(() => {
                      const laneHistory = getLaneRateHistory(rateHistory, selectedBroker, selectedOrder);
                      if (!laneHistory.length) return null;
                      const currentRate = String(Number(String(selectedOrder.rateInput || '').replace(/[$,]/g, '')) || '');
                      const exactKey = createLaneRateKey(selectedBroker, selectedOrder);
                      return (
                        <div className="mt-2" aria-label="Past rates for this lane">
                          <div className="text-[10px] text-gray-500 mb-1">
                            📈 Past rates: {selectedOrder.origCity}, {selectedOrder.origSt} → {selectedOrder.destCity}, {selectedOrder.destSt}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {laneHistory.slice(0, 6).map(entry => {
                              const isCurrent = entry.rate === currentRate;
                              const isExact = Boolean(exactKey) && entry.key === exactKey;
                              const savedDate = entry.savedAt ? new Date(entry.savedAt) : null;
                              const dateLabel = savedDate && !Number.isNaN(savedDate.getTime())
                                ? savedDate.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })
                                : 'saved';
                              const titleParts = [
                                entry.customer,
                                entry.eCode || 'Any equipment',
                                entry.source === 'manual' ? 'Entered' : entry.source === 'saved' ? 'Saved rate' : entry.source === 'exported' ? 'Exported to Landstar' : entry.source,
                                savedDate && !Number.isNaN(savedDate.getTime()) ? savedDate.toLocaleString() : ''
                              ].filter(Boolean);
                              if (!isExact) titleParts.push('different customer/equipment');
                              return (
                                <button
                                  key={`${entry.key}|${entry.rate}`}
                                  type="button"
                                  onClick={() => handleFieldChange('rateInput', entry.rate)}
                                  title={titleParts.join(' • ')}
                                  className={`px-2 py-1 rounded text-xs font-mono font-bold border cursor-pointer ${isCurrent
                                    ? 'bg-emerald-600 border-emerald-400 text-white'
                                    : 'bg-[#0b132b] border-emerald-700/50 text-emerald-300 hover:bg-emerald-950'}`}
                                >
                                  ${Number(entry.rate).toLocaleString('en-US')} · {dateLabel}{isExact ? '' : ` · ${String(entry.customer || '').split(' ')[0]}`}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                    {hasOpenLandstarError(selectedOrder) && (
                      <div role="alert" className="mt-2 rounded border-2 border-red-500 bg-red-950/60 px-3 py-2 text-xs text-red-200">
                        <span className="font-extrabold text-red-300">⚠ Landstar rejected this posting (the bot deleted it from Bulk Postings): </span>
                        {selectedOrder.landstarError.reasons.join('; ') || 'no reason given'}. Fix the load and export it again.
                      </div>
                    )}
                    {(() => {
                      const raise = selectedOrder.rateRaise || getTeamRateRaise(selectedOrder.id);
                      if (!raise) return null;
                      return (
                        <div role="status" className="mt-2 rounded border-2 border-amber-400 bg-amber-950/60 px-3 py-2 text-xs text-amber-200">
                          <span className="font-extrabold text-amber-300">⬆ Rate raised by {selectedOrder.rateRaise ? 'the bot' : "the team's bot"} on Landstar: </span>
                          {formatRaiseMoney(raise.from)} → <span className="font-extrabold text-white">{formatRaiseMoney(raise.to)}</span>
                          {raise.competitor ? ` because ${raise.competitor} was paying ${formatRaiseMoney(raise.competitorRate)}` : ''}
                          {raise.at ? ` · ${new Date(raise.at).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}
                        </div>
                      );
                    })()}
                    {(() => {
                      const fscRate = getFuelSurchargeRate(profile.fuelSurcharge, selectedOrder.origSt);
                      if (!fscRate) return null;
                      const region = fuelSurchargeRegions[getFuelSurchargeRegion(selectedOrder.origSt)];
                      const fscMiles = Number(String(selectedOrder.miles || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/)?.[0]);
                      const fscTotal = fscMiles > 0 ? fscRate * fscMiles : null;
                      const shownRate = ['user-entered', 'dat-screenshot', 'dat-api'].includes(selectedOrder.rateSource)
                        ? Number(String(selectedOrder.rateInput || '').replace(/[$,]/g, ''))
                        : 0;
                      const linehaul = shownRate > 0 && fscTotal !== null ? shownRate - fscTotal : null;
                      return (
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <div
                            aria-label="Linehaul"
                            title="Linehaul = customer rate − fuel surcharge"
                            className="h-12 flex items-center justify-between gap-2 bg-sky-950 border-2 border-sky-500 text-sky-300 px-3 rounded"
                          >
                            <span className="text-xl font-mono font-extrabold whitespace-nowrap">
                              🚛 {linehaul !== null ? `$${linehaul.toFixed(2)}` : 'Linehaul'}
                            </span>
                            <span className="text-[11px] text-sky-400/90 text-right leading-tight">
                              {linehaul !== null && fscMiles > 0 ? `$${(linehaul / fscMiles).toFixed(2)}/mi` : 'rate − FSC'}
                            </span>
                          </div>
                          <div
                            aria-label="Fuel surcharge"
                            title={`Fuel surcharge on export (${region.label}). Update weekly in ⚙ My Settings.`}
                            className="h-12 flex items-center justify-between gap-2 bg-amber-950 border-2 border-amber-500 text-amber-300 px-3 rounded"
                          >
                            <span className="text-xl font-mono font-extrabold whitespace-nowrap">
                              ⛽ {fscTotal !== null ? `$${fscTotal.toFixed(2)}` : 'FSC'}
                            </span>
                            <span className="text-[11px] text-amber-400/90 text-right leading-tight">
                              ${fscRate.toFixed(2)}/mi • {region.label}
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                  <div>
                  {String(selectedOrder.eCode || '').trim().toUpperCase() === 'VE' && (
                    <>
                      <input type="text" value="VAN" readOnly aria-label="Mapped equipment" className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white" />
                      <label className="text-xs text-gray-400 block mt-2 mb-1">SOURCE EQUIPMENT CODE (VE = VAN / CHEM)</label>
                    </>
                  )}
                  <label htmlFor="load-equipment-primary" className="text-xs text-gray-400 block mb-1">Primary equipment</label>
                  <select id="load-equipment-primary" value={selectedOrder.eCode || ''}
                    onChange={event => {
                      saveLoad({ ...selectedOrder, eCode: event.target.value, equipment2: undefined, equipment3: '' });
                    }}
                    className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white">
                    <option value="">Select equipment</option>
                    {selectedOrder.eCode && !equipmentOptions.some(([code]) => code === selectedOrder.eCode) && (
                      <option value={selectedOrder.eCode}>{selectedOrder.eCode} - {getEquipmentDescription(selectedOrder.eCode)}</option>
                    )}
                    {equipmentOptions.map(([code, label]) => <option key={code} value={code}>{code} - {label}</option>)}
                  </select>
                  <div className="text-[11px] text-emerald-400 mt-1 font-mono">{getEquipmentDescription(selectedOrder.eCode)}</div>
                  </div>
                <div className="mt-3 grid grid-cols-[1fr_8rem] gap-4">
                  <div>
                    <label htmlFor="load-commodity" className="text-xs text-gray-400 block mb-1">Commodity</label>
                    <select
                      id="load-commodity"
                      value={selectedOrder.commodity || ''}
                      onChange={event => {
                        const commodity = event.target.value;
                        if (isHazmatLoad(selectedOrder) && commodity && commodity !== 'HAZMAT'
                          && !window.confirm('Confirm this freight is NOT hazardous. This changes the hazmat classification and Landstar export attributes.')) return;
                        handleFieldChange('commodity', commodity);
                      }}
                      className="w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white"
                    >
                      <option value="">Automatic ({getLoadCommodity({ ...selectedOrder, commodity: '' })})</option>
                      <option value="CGAPP">CGAPP - Consumer goods / appliances</option>
                      <option value="HAZMAT">HAZMAT - Hazardous materials</option>
                      <option value="CHEM">CHEM - Non-hazardous chemicals</option>
                    </select>
                    {isTankerLoad(selectedOrder) && (
                      <p className="text-xs text-yellow-300 font-bold mt-1">🛢 Tanker (N) Endorsement required</p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="load-team" className="text-xs text-gray-400 block mb-1">Team</label>
                    <select
                      id="load-team"
                      value={isTeamLoad(selectedOrder) ? 'true' : 'false'}
                      onChange={event => handleFieldChange('team', event.target.value)}
                      className={`w-full border rounded p-2 text-sm font-bold cursor-pointer ${isTeamLoad(selectedOrder) ? 'bg-emerald-900/60 border-emerald-500 text-emerald-200' : 'bg-[#0b132b] border-[#1c2541] text-white'}`}
                    >
                      <option value="false">false</option>
                      <option value="true">true</option>
                    </select>
                  </div>
                </div>
                </div>
              </div>

              {/* Driver and equipment (Daniel 2026-11-27): the truck # comes first and brings back the
                  saved driver; loads hauled by an outside carrier get its name and MC #. */}
              {(() => {
                const carrierAllowed = isAmeriCustomer(selectedBroker) || getCustomerRules(profile.customerRules, selectedBroker).capacity === 'both';
                const isCarrierLoad = carrierAllowed && (selectedOrder.capacityType === 'carrier' || Boolean(getCarrierMc(selectedOrder)));
                const savedTruck = lookupTruck(profile.truckBook, selectedOrder.truck);
                return (
              <div className="tms-detail-card" data-kind="driver">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="tms-detail-title"><span aria-hidden="true" />Driver and equipment</h3>
                  {carrierAllowed && (
                    <div className="tms-capacity-switch" role="group" aria-label="Who hauls this load">
                      <button type="button" aria-pressed={!isCarrierLoad} onClick={() => setCapacityType('bco')} className="tms-slim-btn" data-tone="violet">BCO truck</button>
                      <button type="button" aria-pressed={isCarrierLoad} onClick={() => setCapacityType('carrier')} className="tms-slim-btn" data-tone="amber">Carrier</button>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5 ml-auto">
                    <button
                      type="button"
                      onClick={async (event) => {
                        const button = event.currentTarget;
                        await copyToClipboard(formatDriverInfo(selectedOrder), 'Driver info');
                        button.textContent = '✓ Copied';
                        setTimeout(() => { button.textContent = '📋 Copy driver info'; }, 1500);
                      }}
                      title="Copy the driver's name, phone, truck, trailer, previous empty location, pickup ETA and load number"
                      className="tms-slim-btn" data-tone="blue"
                    >
                      📋 Copy driver info
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyDriverLink}
                      title="Copy a link drivers can open to see this load and send you an inquiry"
                      className="tms-slim-btn"
                      data-tone="violet"
                    >
                      🔗 Copy driver link
                    </button>
                  </div>
                </div>
                {(() => {
                  const loadInquiries = inquiries.filter(inquiry => inquiry.customer === selectedBroker && String(inquiry.load_id) === String(selectedOrder.id));
                  if (!loadInquiries.length) return null;
                  return (
                    <div className="mb-3 border border-purple-500/50 rounded p-2 bg-purple-950/20">
                      <p className="text-[11px] font-bold text-purple-200 mb-1">📨 {loadInquiries.length} driver inquir{loadInquiries.length === 1 ? 'y' : 'ies'} on this load</p>
                      {loadInquiries.map(inquiry => (
                        <p key={inquiry.id} className="text-xs text-white">
                          {formatCheckTime(inquiry.created_at)} · <span className="font-semibold">{inquiry.driver_name}</span> ·{' '}
                          <a href={`tel:${String(inquiry.driver_phone).replace(/[^\d+]/g, '')}`} className="text-emerald-300 underline">{inquiry.driver_phone}</a>
                          {inquiry.mc_or_truck ? ` · ${inquiry.mc_or_truck}` : ''}
                          {inquiry.message ? ` · “${inquiry.message}”` : ''}
                        </p>
                      ))}
                    </div>
                  );
                })()}
                <datalist id="known-drivers">
                  {driverDirectory.drivers.map(entry => (
                    <option key={entry.driver} value={entry.driver} label={[entry.truck && `Truck ${entry.truck}`, entry.trailer && `Trailer ${entry.trailer}`, entry.driverPhone].filter(Boolean).join(' · ')} />
                  ))}
                </datalist>
                <datalist id="known-trucks">
                  {driverDirectory.trucks.map(truck => <option key={truck} value={truck} />)}
                </datalist>
                <datalist id="known-trailers">
                  {driverDirectory.trailers.map(trailer => <option key={trailer} value={trailer} />)}
                </datalist>
                <datalist id="known-driver-phones">
                  {driverDirectory.drivers.filter(entry => entry.driverPhone).map(entry => (
                    <option key={entry.driver} value={entry.driverPhone} label={entry.driver} />
                  ))}
                </datalist>
                <datalist id="known-carriers">
                  {Object.values(profile.carrierBook || {}).map(entry => <option key={entry.mc} value={entry.name} label={`MC ${entry.mc}`} />)}
                </datalist>
                {isCarrierLoad && (
                  <div className="tms-field-grid" data-kind="carrier">
                    <div>
                      <button type="button" onClick={() => copyToClipboard(selectedOrder.carrierName || '', 'Carrier name')} title="Click to copy the carrier name" className="tms-copy-label">Carrier name<span aria-hidden="true">⧉</span></button>
                      <input id="assignment-carrier-name" type="text" list="known-carriers" autoComplete="off" value={selectedOrder.carrierName || ''} onChange={(e) => handleCarrierNameChange(e.target.value)} onBlur={() => rememberCapacity(selectedOrder)} placeholder="Carrier company name" className="tms-slim-input w-full" />
                    </div>
                    <div>
                      <button type="button" onClick={() => copyToClipboard(selectedOrder.carrierMc || '', 'MC #')} title="Click to copy the mc #" className="tms-copy-label">MC #<span aria-hidden="true">⧉</span></button>
                      <input id="assignment-carrier-mc" type="text" inputMode="numeric" autoComplete="off" value={selectedOrder.carrierMc || ''} onChange={(e) => handleCarrierMcChange(e.target.value)} onBlur={() => rememberCapacity(selectedOrder)} placeholder="MC number, e.g. 547847" className="tms-slim-input w-full" />
                    </div>
                    <div>
                      {/* The carrier's own pay, typed into Landstar's "Pay Capacity" when the bot assigns it (Daniel 12/17: an approved
                          carrier is paid what he booked it at, with no fuel, not the load's rate). */}
                      <label htmlFor="assignment-carrier-pay" className="tms-copy-label">Carrier pay $</label>
                      <input id="assignment-carrier-pay" type="text" inputMode="decimal" autoComplete="off" value={selectedOrder.carrierPay ?? ''} onChange={(e) => saveLoad({ ...selectedOrder, carrierPay: e.target.value.replace(/[^\d.]/g, '') })} placeholder="What you booked the carrier at, e.g. 2200" className="tms-slim-input w-full" />
                    </div>
                    {getCarrierMc(selectedOrder) && (
                      <p className="tms-field-note">Book Load assigns this carrier on Landstar (Capacity type: Carrier) instead of a BCO truck, only when the MC search finds exactly one Qualified carrier.</p>
                    )}
                  </div>
                )}
                {/* Accessorial charges (Daniel 12/17): MercuryGate's exact "Select Charge to Add" names. After Book Load the
                    MercuryGate bot adds each one to the Customer Rate (src/app/accessorials.js). */}
                <div className="mb-3">
                  <label htmlFor="assignment-accessorial" className="tms-detail-label">Accessorials</label>
                  <select
                    id="assignment-accessorial"
                    value=""
                    onChange={(e) => { if (e.target.value) saveLoad(addAccessorial(selectedOrder, e.target.value)); }}
                    className="tms-slim-input w-full"
                    title="Pick a charge to add to this load; type its amount next to it"
                  >
                    <option value="">＋ Add a charge…</option>
                    {ACCESSORIAL_NAMES.map(name => (
                      <option key={name} value={name} disabled={readAccessorials(selectedOrder).some(item => item.name === name)}>{name}</option>
                    ))}
                  </select>
                  {readAccessorials(selectedOrder).map(item => (
                    <div key={item.name} className="flex items-center gap-2 mt-1">
                      <span className="text-xs text-white flex-1">{item.name}</span>
                      <span className="text-xs text-white">$</span>
                      <input
                        type="text" inputMode="decimal" autoComplete="off" aria-label={`${item.name} amount`}
                        value={item.amount}
                        onChange={(e) => saveLoad(setAccessorialAmount(selectedOrder, item.name, e.target.value))}
                        placeholder="Amount" className="tms-slim-input" style={{ width: '7rem' }}
                      />
                      <button type="button" onClick={() => saveLoad(removeAccessorial(selectedOrder, item.name))} title={`Take ${item.name} off this load`} className="tms-slim-btn" data-tone="red">✕</button>
                    </div>
                  ))}
                  {readAccessorials(selectedOrder).length > 0 && (
                    <p className="tms-field-note">
                      Total ${accessorialsTotal(selectedOrder).toLocaleString('en-US', { maximumFractionDigits: 2 })}. Added to the Customer Rate in MercuryGate after the load is booked{selectedOrder.mercurygateAccessorials?.message ? ` · ${selectedOrder.mercurygateAccessorials.message}` : ''}.
                    </p>
                  )}
                </div>
                <div className="tms-field-grid">
                  <div>
                    <button type="button" onClick={() => copyToClipboard(selectedOrder.truck || '', 'Truck #')} title="Click to copy the truck #" className="tms-copy-label">Truck #<span aria-hidden="true">⧉</span></button>
                    <DraftInput id="assignment-truck" scope={`${selectedBroker}|${selectedOrder.id}`} type="text" list="known-trucks" autoComplete="off" value={selectedOrder.truck || ''} onChange={(e) => handleTruckChange(e.target.value)} onBlur={() => rememberCapacity(selectedOrder)} placeholder="Truck # brings back its driver" className="tms-slim-input w-full" />
                    {savedTruck && <p className="tms-field-note">Saved: {savedTruck.driver}{savedTruck.driverPhone ? ` · ${savedTruck.driverPhone}` : ''}</p>}
                  </div>
                  <div>
                    <button type="button" onClick={() => copyToClipboard(selectedOrder.driver || '', 'Driver name')} title="Click to copy the driver name" className="tms-copy-label">Driver name<span aria-hidden="true">⧉</span></button>
                    <DraftInput id="assignment-driver" scope={`${selectedBroker}|${selectedOrder.id}`} type="text" list="known-drivers" autoComplete="off" value={selectedOrder.driver || ''} onChange={(e) => handleDriverChange(e.target.value)} onBlur={() => rememberCapacity(selectedOrder)} placeholder="Type or pick a driver" className="tms-slim-input w-full" />
                  </div>
                  <div>
                    <button type="button" onClick={() => copyToClipboard(selectedOrder.driverPhone || '', 'Driver cell')} title="Click to copy the driver cell" className="tms-copy-label">Driver cell<span aria-hidden="true">⧉</span></button>
                    <DraftInput id="assignment-driver-phone" scope={`${selectedBroker}|${selectedOrder.id}`} type="tel" list="known-driver-phones" autoComplete="off" value={selectedOrder.driverPhone || ''} onChange={(e) => handleFieldChange('driverPhone', e.target.value)} onBlur={() => rememberCapacity(selectedOrder)} placeholder="Cell phone" title="Entering a phone number moves an unbooked load to OFFER. Book Load separately when accepted." className="tms-slim-input w-full" />
                  </div>
                </div>
                <div className="tms-field-grid">
                  <div>
                    <button type="button" onClick={() => copyToClipboard(selectedOrder.trailer || '', 'Trailer #')} title="Click to copy the trailer #" className="tms-copy-label">Trailer #<span aria-hidden="true">⧉</span></button>
                    <DraftInput id="assignment-trailer" scope={`${selectedBroker}|${selectedOrder.id}`} type="text" list="known-trailers" autoComplete="off" value={selectedOrder.trailer || ''} onChange={(e) => handleFieldChange('trailer', e.target.value)} onBlur={() => rememberCapacity(selectedOrder)} placeholder="Trailer number" className="tms-slim-input w-full" />
                  </div>
                  <div>
                    <label htmlFor="assignment-pickup-eta" className="tms-detail-label">Pickup ETA</label>
                    <DraftInput id="assignment-pickup-eta" scope={`${selectedBroker}|${selectedOrder.id}`} type="text" value={selectedOrder.pickupEta || ''} onChange={(e) => handleFieldChange('pickupEta', e.target.value)} onBlur={(e) => { const time = cleanPickupEta(e.target.value); if (time && time !== e.target.value) handleFieldChange('pickupEta', time); }} placeholder="MM/DD/YYYY HH:mm (local)" className="tms-slim-input w-full" />
                  </div>
                  <div>
                    <label htmlFor="assignment-delivery-eta" className="tms-detail-label" title="The driver's own ETA to the receiver. Customer emails only give a delivery ETA that is here, and only for 18 hours after it was given.">Delivery ETA (from the driver)</label>
                    <DraftInput id="assignment-delivery-eta" scope={`${selectedBroker}|${selectedOrder.id}`} type="text" value={selectedOrder.deliveryEta || ''} onChange={(e) => handleFieldChange('deliveryEta', e.target.value)} onBlur={(e) => { const time = cleanPickupEta(e.target.value); if (time && time !== e.target.value) handleFieldChange('deliveryEta', time); }} placeholder="What the driver said, e.g. 2:30 PM" className="tms-slim-input w-full" />
                  </div>
                  <div>
                    <button type="button" onClick={() => copyToClipboard(selectedOrder.emptyLocation || '', 'Previous empty')} title="Click to copy the previous empty" className="tms-copy-label">Previous empty<span aria-hidden="true">⧉</span></button>
                    <DraftInput id="assignment-empty-location" scope={`${selectedBroker}|${selectedOrder.id}`} type="text" autoComplete="off" value={selectedOrder.emptyLocation || ''} onChange={(e) => handleFieldChange('emptyLocation', e.target.value)} placeholder="City, ST it empties before this load" className="tms-slim-input w-full" />
                  </div>
                </div>
                {/* 💬 Driver offer from a call or text -> the customer's chat (src/app/OfferBox.jsx),
                    inside this card since Daniel 2026-11-30: one place for the driver and the offer. */}
                <OfferBox
                  key={`${selectedBroker}|${selectedOrder.id}|${offerPrefill?.at || ''}`}
                  prefillRate={offerPrefill && offerPrefill.customer === selectedBroker && offerPrefill.id === String(selectedOrder.id) ? offerPrefill.rate : ''}
                  startOpen={Boolean(offerPrefill && offerPrefill.customer === selectedBroker && offerPrefill.id === String(selectedOrder.id))}
                  load={selectedOrder}
                  customer={selectedBroker}
                  defaultMargin={profile.offerMargin ?? 200}
                  onSend={offer => sendDriverOffer(selectedBroker, selectedOrder, offer)}
                  replies={repliesForOffer(chatOutbox.items, selectedOrder.offer?.key)}
                  counter={chatCounter((chatOutbox.items || []).find(item => item?.key && item.key === selectedOrder.offer?.key))}
                />
              </div>
                );
              })()}

                <div className="tms-detail-card" data-kind="notes">
                  <h3 className="tms-detail-title"><span aria-hidden="true" />Planning comment</h3>
                  <input
                    type="text"
                    aria-label="Planning comment"
                    value={selectedOrder.planningComment}
                    onChange={(e) => handleFieldChange('planningComment', e.target.value)}
                    className="tms-slim-input w-full"
                  />
                </div>
              <div className="flex justify-between items-center gap-2 pt-4 border-t border-[#1c2541]">
                <button
                  type="button"
                  onClick={handleToggleNeedsCapacity}
                  title="Flag this pre-booked load as needing capacity soon. A ⭐ NEEDS CAPACITY badge shows on the load until you turn it off."
                  className={`px-4 py-2 rounded text-sm font-semibold cursor-pointer whitespace-nowrap ${String(selectedOrder.needsCapacity || '').trim() ? 'bg-amber-400 text-black' : 'bg-slate-700 hover:bg-slate-600 text-slate-100'}`}
                >
                  {String(selectedOrder.needsCapacity || '').trim() ? '⭐ Needs capacity' : '☆ Mark needs capacity'}
                </button>
                {selectedOrder.status === 'BOOKED' ? (
                  <div className="w-full flex flex-wrap items-center gap-2">
                    <div className="flex-1 min-w-[12rem] text-center bg-purple-900/50 border border-purple-500 text-purple-100 px-4 py-2 rounded text-sm font-semibold" role="status">
                      ✓ Booked in TMS{selectedOrder.driver ? ` · ${selectedOrder.driver}` : ''} · Landstar assignment is separate · edits save automatically
                    </div>
                    {String(selectedOrder.notes || '').includes('Landstar: not assigned automatically - ') && (
                      <div className="w-full text-amber-200 text-sm" role="alert">
                        {String(selectedOrder.notes).split('\n').filter(line => line.startsWith('Landstar: not assigned automatically - ')).join(' ')}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleRemoveCapacity}
                      title="Clear the driver, truck and trailer and move this load back to OPEN"
                      className="bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 rounded text-sm font-semibold cursor-pointer"
                    >
                      ↩ Remove capacity
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleBookLoad}
                    title={String(selectedOrder.driver || '').trim() ? 'Book this load and move it to Booked Loads' : 'Enter the driver name to book this load'}
                    className="bg-purple-600 hover:bg-purple-500 text-white px-6 py-2 rounded text-sm font-semibold flex-1 transition-colors shadow-lg cursor-pointer"
                  >
                    📦 Book Load
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center text-gray-400">
            <p>No loads available for this customer. Click "📂 Import Excel" at the top left to load your spreadsheet!</p>
          </div>
        )}
      </div>
    </div>
  );
}
