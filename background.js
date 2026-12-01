importScripts('content/tag-settings.js');
const EXTENSION_VERSION = '2.1.1';
const SUPPORT_ORIGINS = ['https://suporte.ixcsoft.com.br', 'https://opasuiteapi.ixcsoft.com.br'];
const SUPPORT_URL_PATTERNS = SUPPORT_ORIGINS.map(origin => `${origin}/*`);
function isSupportUrl(value) {
  try { return SUPPORT_ORIGINS.includes(new URL(value).origin); } catch { return false; }
}
const BACKGROUND_SCAN_ALARM = 'opa-background-scan';
const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';
const SNAPSHOT_STALE_MS = 8 * 60 * 60 * 1000;
const NOTIFIED_TTL_MS = 24 * 60 * 60 * 1000;
const BASELINE_GRACE_MS = 10 * 1000;
const REMOVAL_CONFIRMATION_MS = 8 * 1000;
const MAX_ATTENDANCE_HISTORY = 5;

const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  termostatoEnabled: true,
  termostatoHumorEnabled: true,
  termostatoPendingEnabled: true,
  visualEnabled: true,
  otherTabsEnabled: true,
  systemNotificationsEnabled: true,
  colorHighlightEnabled: true,
  highlightFillMode: 'soft',
  notifyOnFinished: true,
  ...OpaTagSettings.defaults,
  notifyClientMessages: true,
  messageScope: 'all',
  soundEnabled: true,
  volume: 0.8,
  soundPreset: 'classic',
  toastDuration: 6000,
  toastPosition: 'top-left',
  customSoundName: ''
});

let creatingOffscreenDocument = null;
let scanQueue = Promise.resolve();
let messageNotificationSequence = 0;
const contentInjectionPromises = new Map();

chrome.runtime.onInstalled.addListener(() => {
  // Remove data left by the discontinued IXC Dev Tools on existing installations.
  chrome.storage.local.remove(['opaDevToolsEnabled', 'fixedModals']).catch(console.error);
  initializeMonitoring().catch(console.error);
  injectIntoOpenSupportTabs().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  initializeMonitoring().catch(console.error);
});

// Recreate the alarm whenever the MV3 worker is started; alarms may be cleared
// by a browser restart. One minute also supports the minimum Chrome 109.
ensureBackgroundAlarm().catch(console.error);
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === BACKGROUND_SCAN_ALARM) scanOpenSupportTabs().catch(console.error);
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status === 'complete' && isSupportUrl(tab.url)) {
    requestBackgroundScan(tabId).catch(() => undefined);
  }
});

async function initializeMonitoring() {
  await initializeDefaults();
  await ensureBackgroundAlarm();
}

async function ensureBackgroundAlarm() {
  if (!await chrome.alarms.get(BACKGROUND_SCAN_ALARM)) {
    await chrome.alarms.create(BACKGROUND_SCAN_ALARM, { periodInMinutes: 1 });
  }
}

async function requestBackgroundScan(tabId) {
  await sendToSupportTab(tabId, { type: 'BACKGROUND_ATTENDANCE_SCAN' });
}

async function scanOpenSupportTabs() {
  const settings = await getSettings();
  if (!settings.enabled) return;
  const tabs = await chrome.tabs.query({ url: SUPPORT_URL_PATTERNS });
  await Promise.allSettled(tabs.filter(tab => tab.id && !tab.discarded).map(tab => requestBackgroundScan(tab.id)));
}

async function initializeDefaults() {
  const stored = await chrome.storage.local.get([...Object.keys(DEFAULT_SETTINGS), 'tagDefaultsVersion']);
  const missing = OpaTagSettings.migrateDefaults(stored);

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (stored[key] === undefined) missing[key] = value;
  }

  if (Object.keys(missing).length > 0) {
    await chrome.storage.local.set(missing);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target === 'offscreen') return false;

  if (message.type === 'OPEN_SOURCE_ATTENDANCE') {
    openSourceAttendance(message.sourceTabId, message.attendance).then(() => sendResponse({ success: true })).catch(() => sendResponse({ success: false }));
    return true;
  }

  if (message.type === 'VISIBLE_ARRIVAL' || message.type === 'CLIENT_MESSAGE') {
    if (!sender.tab?.id || !isSupportUrl(sender.tab.url)) return false;
    scanQueue = scanQueue.then(() => processQueueSignal(message, sender))
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'ATTENDANCE_SCAN') {
    scanQueue = scanQueue
      .then(() => processAttendanceScan(message.items, sender, { initialRead: message.initialRead === true, completeSnapshot: message.completeSnapshot === true, openAttendance: message.openAttendance }))
      .then(result => sendResponse(result))
      .catch(error => {
        console.error('Falha ao processar leitura da fila:', error);
        sendResponse({ success: false, error: error.message });
      });
    return true;
  }

  if (message.type === 'GET_DIAGNOSTICS') {
    getDiagnostics().then(result => sendResponse({ success: true, ...result })).catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'GET_STATUS') {
    getStatus()
      .then(status => sendResponse({ success: true, ...status }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'RESET_BASELINE') {
    resetBaseline()
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'TEST_COMMAND') {
    runTestCommand(message.command)
      .then(sendResponse)
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'TEST_SOUND') {
    getSettings()
      .then(settings => playConfiguredSound(settings))
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'TEST_RECEIVED_ALERT') {
    testAlert('received')
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'TEST_FINISHED_ALERT') {
    testAlert('finished')
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'TEST_HIGHLIGHT_PROTOCOL') {
    testHighlightProtocol(message.protocol)
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'CLEAR_HIGHLIGHTED_ATTENDANCE') {
    clearHighlightedAttendance()
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  return false;
});

function isOpenAttendance(attendance, open) {
  return Boolean((attendance.id && attendance.id === open?.id) ||
    (attendance.protocol && attendance.protocol === normalizeProtocol(open?.protocol)));
}

// Serialize positive signals with full scans so the DOM and server cannot
// independently announce the same arrival. A visible row never proves a departure.
async function processQueueSignal(message, sender) {
  const settings = await getSettings();
  if (!settings.enabled) return { success: true };
  const raw = message.attendance;
  if (!raw || typeof raw.id !== 'string' || !raw.id || typeof raw.company !== 'string') return { success: false };
  const attendance = { id: raw.id.slice(0, 120), protocol: normalizeProtocol(raw.protocol), company: raw.company.slice(0, 250) };
  if (OpaTagSettings.isAssumedOnly(message.tags || raw.tags)) return { success: true };
  if (message.type === 'VISIBLE_ARRIVAL') {
    const { attendanceSnapshot, pendingRemovals } = await chrome.storage.local.get(['attendanceSnapshot', 'pendingRemovals']);
    const known = [...(attendanceSnapshot || []), ...Object.values(pendingRemovals || {}).map(entry => entry.attendance)];
    if (known.some(item => item?.id === attendance.id)) return { success: true };
    const { visibleArrivals = {} } = await chrome.storage.session.get('visibleArrivals');
    const pending = pruneTimestampMap(visibleArrivals, Date.now());
    const key = 'id:' + attendance.id;
    if (!pending[key]) {
      pending[key] = Date.now();
      await chrome.storage.session.set({ visibleArrivals: pending, lastVisibleArrivalAt: pending[key] });
      if (!isOpenAttendance(attendance, message.openAttendance)) {
        await announceAttendance(attendance, sender, settings, 'received');
      }
    }
    return { success: true };
  }
  if (!settings.notifyClientMessages || !attendance.protocol || isOpenAttendance(attendance, message.openAttendance)) return { success: true };
  if (settings.messageScope === 'priority' && !message.tags?.some(tag => typeof tag === 'string' && Number.isFinite(OpaTagSettings.tagRank(tag, settings.priorityTags)))) return { success: true };
  if (typeof message.cursor !== 'string' || !message.cursor) return { success: false };
  const { recentClientMessages = {} } = await chrome.storage.session.get('recentClientMessages');
  const recent = pruneTimestampMap(recentClientMessages, Date.now());
  const key = JSON.stringify([attendance.id, message.cursor.slice(0, 160)]);
  const ttl = message.legacy === true ? 2000 : NOTIFIED_TTL_MS;
  if (!recent[key] || Date.now() - recent[key] >= ttl) {
    recent[key] = Date.now();
    // Bound session storage even on long, high-volume shifts.
    await chrome.storage.session.set({ recentClientMessages: Object.fromEntries(Object.entries(recent).sort((a,b) => b[1]-a[1]).slice(0, 2000)) });
    await announceAttendance({ ...attendance, messageText: typeof message.text === 'string' ? message.text.trim().slice(0, 500) : '' }, sender, settings, 'message');
  }
  return { success: true };
}

async function processAttendanceScan(rawItems, sender, { initialRead = false, completeSnapshot = false, openAttendance = null } = {}) {
  const now = Date.now();
  const currentItems = normalizeAttendances(rawItems);
  const currentMap = new Map(currentItems.map(item => [item.protocol, item]));

  const stored = await chrome.storage.local.get([
    'attendanceSnapshot',
    'snapshotSavedAt',
    'recentlyFinished',
    'pendingRemovals',
    'baselineGraceUntil',
    'forceBaselineUntil',
    'emptyScanFirstAt',
    'attendanceHistory',
    'highlightedAttendanceProtocol'
  ]);

  const previousItems = normalizeAttendances(stored.attendanceSnapshot);
  const previousMap = new Map(previousItems.map(item => [item.protocol, item]));
  const previousProtocols = new Set(previousMap.keys());
  const previousSavedAt = Number(stored.snapshotSavedAt) || 0;
  const snapshotIsStale = previousSavedAt === 0 || now - previousSavedAt > SNAPSHOT_STALE_MS;
  const forceBaselineUntil = Number(stored.forceBaselineUntil) || 0;
  const storedGraceUntil = Number(stored.baselineGraceUntil) || 0;
  const baselineMode = initialRead || snapshotIsStale || now < forceBaselineUntil || (!completeSnapshot && now < storedGraceUntil);

  const recentlyFinished = pruneTimestampMap(stored.recentlyFinished, now);
  const pendingRemovals = normalizePendingRemovals(stored.pendingRemovals);
  const pendingBeforeScan = new Set(Object.keys(pendingRemovals));

  // A protocol that reenters after a confirmed departure starts a new cycle.
  // Short disappearances remain in pendingRemovals and do not trigger this.
  for (const item of currentItems) {
    if (recentlyFinished[item.protocol]) {
      delete recentlyFinished[item.protocol];
    }
  }

  let newAttendances = [];
  let finishedAttendances = [];

  if (!baselineMode) {
    newAttendances = currentItems.filter(item => (
      !previousProtocols.has(item.protocol) &&
      !pendingBeforeScan.has(item.protocol)
    ));

    for (const protocol of Object.keys(pendingRemovals)) {
      if (currentMap.has(protocol)) delete pendingRemovals[protocol];
    }

    for (const previous of previousItems) {
      if (currentMap.has(previous.protocol)) continue;
      if (!pendingRemovals[previous.protocol]) {
        pendingRemovals[previous.protocol] = {
          attendance: previous,
          firstMissingAt: now
        };
      }
    }

    for (const [protocol, pending] of Object.entries(pendingRemovals)) {
      if (currentMap.has(protocol)) {
        delete pendingRemovals[protocol];
        continue;
      }

      if (
        now - pending.firstMissingAt >= REMOVAL_CONFIRMATION_MS &&
        !recentlyFinished[protocol]
      ) {
        finishedAttendances.push(pending.attendance);
        recentlyFinished[protocol] = now;
        delete pendingRemovals[protocol];
      }
    }
  } else {
    for (const protocol of Object.keys(pendingRemovals)) {
      delete pendingRemovals[protocol];
    }
  }

  const baselineGraceUntil = initialRead || snapshotIsStale || now < forceBaselineUntil
    ? Math.max(storedGraceUntil, now + BASELINE_GRACE_MS)
    : storedGraceUntil;

  const notifiableNew = newAttendances.filter(item => !item.silent);
  const notifiableFinished = finishedAttendances.filter(item => !item.silent);
  const attendanceHistory = mergeAttendanceHistory(
    stored.attendanceHistory,
    notifiableNew,
    now
  );
  const newestAttendance = notifiableNew.length > 0
    ? notifiableNew[notifiableNew.length - 1]
    : null;

  await chrome.storage.local.set({
    attendanceSnapshot: currentItems,
    snapshotSavedAt: now,
    recentlyFinished,
    pendingRemovals,
    baselineGraceUntil,
    forceBaselineUntil: now < forceBaselineUntil ? forceBaselineUntil : 0,
    emptyScanFirstAt: currentItems.length === 0 ? Number(stored.emptyScanFirstAt) || now : 0,
    lastCheckAt: now,
    lastDetectedCount: currentItems.length,
    attendanceHistory
  });
  if (currentItems.some(item => item.silent && item.protocol === stored.highlightedAttendanceProtocol)) {
    await clearHighlightedAttendance();
  }

  const { visibleArrivals = {} } = await chrome.storage.session.get('visibleArrivals');
  const previouslyAnnounced = new Set(currentItems.filter(item => visibleArrivals['id:' + item.id]).map(item => item.id));
  if (previouslyAnnounced.size) {
    for (const id of previouslyAnnounced) delete visibleArrivals['id:' + id];
    await chrome.storage.session.set({ visibleArrivals });
  }

  if (baselineMode) {
    return {
      success: true,
      baselineCreated: true,
      currentCount: currentItems.length,
      newCount: 0,
      finishedCount: 0
    };
  }

  const settings = await getSettings();

  if (settings.enabled && newestAttendance && !isOpenAttendance(newestAttendance, openAttendance)) {
    await setHighlightedAttendance(newestAttendance.protocol, 'received');
  }

  if (settings.enabled) {
    for (const attendance of notifiableNew) {
      if (!previouslyAnnounced.has(attendance.id) && !isOpenAttendance(attendance, openAttendance)) {
        await announceAttendance(attendance, sender, settings, 'received');
      }
    }

    if (settings.notifyOnFinished) {
      for (const attendance of notifiableFinished) {
        if (!isOpenAttendance(attendance, openAttendance)) {
          await announceAttendance(attendance, sender, settings, 'finished');
        }
      }
    }
  }

  return {
    success: true,
    baselineCreated: false,
    currentCount: currentItems.length,
    newCount: notifiableNew.length,
    finishedCount: notifiableFinished.length,
    nextScanIn: Object.keys(pendingRemovals).length
      ? Math.max(1, Math.min(...Object.values(pendingRemovals).map(pending => REMOVAL_CONFIRMATION_MS - (now - pending.firstMissingAt))))
      : 0
  };
}

function normalizeAttendances(items) {
  if (!Array.isArray(items)) return [];

  const unique = new Map();

  for (const raw of items) {
    const protocol = String(raw?.protocol || '').trim().toUpperCase();
    const company = String(raw?.company || '').trim();
    const id = String(raw?.id || '').trim();

    if (!/^OPA\d{6,}$/.test(protocol)) continue;
    if (!company) continue;

    unique.set(protocol, {
      id,
      protocol,
      company: company.slice(0, 250),
      ...(raw?.silent === true ? { silent: true } : {})
    });
  }

  return [...unique.values()].sort((a, b) => a.protocol.localeCompare(b.protocol));
}


function normalizeAttendanceHistory(items) {
  if (!Array.isArray(items)) return [];

  return items
    .map(raw => {
      const attendance = normalizeAttendances([raw])[0];
      const receivedAt = Number(raw?.receivedAt) || 0;

      if (!attendance || !receivedAt) return null;
      return { ...attendance, receivedAt };
    })
    .filter(Boolean)
    .sort((a, b) => b.receivedAt - a.receivedAt)
    .slice(0, MAX_ATTENDANCE_HISTORY);
}

function mergeAttendanceHistory(currentHistory, newAttendances, receivedAt) {
  const history = normalizeAttendanceHistory(currentHistory);
  if (!Array.isArray(newAttendances) || newAttendances.length === 0) return history;

  const newProtocols = new Set(newAttendances.map(item => item.protocol));
  const additions = [...newAttendances].reverse().map(attendance => ({
    ...attendance,
    receivedAt
  }));

  return [
    ...additions,
    ...history.filter(item => !newProtocols.has(item.protocol))
  ].slice(0, MAX_ATTENDANCE_HISTORY);
}

function pruneTimestampMap(value, now) {
  const result = {};
  const source = value && typeof value === 'object' ? value : {};

  for (const [protocol, timestamp] of Object.entries(source)) {
    const numericTimestamp = Number(timestamp);
    if (numericTimestamp && now - numericTimestamp < NOTIFIED_TTL_MS) {
      result[protocol] = numericTimestamp;
    }
  }

  return result;
}

function normalizePendingRemovals(value) {
  const result = {};
  const source = value && typeof value === 'object' ? value : {};

  for (const [protocol, raw] of Object.entries(source)) {
    const attendance = normalizeAttendances([raw?.attendance])[0];
    const firstMissingAt = Number(raw?.firstMissingAt) || 0;

    if (!attendance || attendance.protocol !== protocol || !firstMissingAt) continue;
    result[protocol] = { attendance, firstMissingAt };
  }

  return result;
}

async function announceAttendance(attendance, sender, settings, eventType, isTest = false) {
  if (!isTest && sender.tab?.id) {
    const current = await sendToSupportTab(sender.tab.id, { type: 'CHECK_ATTENDANCE_ACTIVE', attendance }).catch(() => null);
    if (current?.active) return;
  }
  const systemEnabled = settings.systemNotificationsEnabled && eventType !== 'message';
  const delivery = { at: Date.now(), eventType, sourceVisual: settings.visualEnabled ? 'unavailable' : 'disabled', otherTabs: { enabled: settings.otherTabsEnabled, attempted: 0, delivered: 0, failed: 0 }, system: systemEnabled ? 'pending' : 'disabled' };
  if (settings.visualEnabled && sender.tab?.id) {
    await sendToSupportTab(sender.tab.id, {
      type: 'SHOW_ATTENDANCE_EVENT',
      isTest,
      eventType,
      attendance,
      duration: settings.toastDuration, position: settings.toastPosition
    }).then(() => { delivery.sourceVisual = 'delivered'; }).catch(error => {
      delivery.sourceVisual = 'failed';
      if (isTest) throw error;
      console.warn('Falha ao exibir aviso no Opa:', error);
    });
  }

  if (settings.otherTabsEnabled && sender.tab?.id) {
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }).catch(() => []);
    const targets = tabs.filter(tab => tab.id && tab.id !== sender.tab.id);
    delivery.otherTabs.attempted = targets.length;
    const results = await Promise.allSettled(targets.map(async tab => {
      await ensureContentScript(tab.id, { requireMonitor: false });
      const response = await chrome.tabs.sendMessage(tab.id, {
        type: 'SHOW_ATTENDANCE_EVENT', eventType, attendance, isTest,
        duration: settings.toastDuration, position: settings.toastPosition, sourceTabId: sender.tab.id
      });
      if (!response?.success) throw new Error('Card delivery not confirmed');
    }));
    delivery.otherTabs.delivered = results.filter(result => result.status === 'fulfilled').length;
    delivery.otherTabs.failed = results.length - delivery.otherTabs.delivered;
  }

  if (systemEnabled) {
    await showSystemNotification(attendance, sender.tab?.id, eventType).then(() => { delivery.system = 'delivered'; }).catch(error => {
      delivery.system = 'failed';
      console.warn('Notificação do sistema indisponível:', error);
    });
  }

  if (settings.soundEnabled && eventType !== 'message') {
    await playConfiguredSound(settings).catch(error => {
      console.warn('Não foi possível tocar o som:', error);
    });
  }
  await chrome.storage.session.set({ [`lastDelivery:${eventType}`]: delivery }).catch(() => undefined);
}

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function getStatus() {
  const stored = await chrome.storage.local.get([
    'attendanceSnapshot',
    'snapshotSavedAt',
    'lastCheckAt',
    'lastDetectedCount',
    'attendanceHistory',
    'highlightedAttendanceProtocol'
  ]);

  const snapshot = normalizeAttendances(stored.attendanceSnapshot);

  return {
    extension: 'Termofy',
    version: EXTENSION_VERSION,
    currentCount: Number.isFinite(stored.lastDetectedCount)
      ? stored.lastDetectedCount
      : snapshot.length,
    lastCheckAt: Number(stored.lastCheckAt) || 0,
    snapshotSavedAt: Number(stored.snapshotSavedAt) || 0,
    history: normalizeAttendanceHistory(stored.attendanceHistory),
    highlightedProtocol: normalizeProtocol(stored.highlightedAttendanceProtocol)
  };
}

async function resetBaseline() {
  const now = Date.now();
  await chrome.storage.local.remove([
    'attendanceSnapshot',
    'snapshotSavedAt',
    'recentlyNotified',
    'recentlyFinished',
    'pendingRemovals',
    'lastCheckAt',
    'lastDetectedCount',
    'emptyScanFirstAt'
  ]);
  await chrome.storage.local.set({
    forceBaselineUntil: now + 5000,
    baselineGraceUntil: now + BASELINE_GRACE_MS
  });

  const tabs = await chrome.tabs.query({ url: SUPPORT_URL_PATTERNS });
  for (const tab of tabs) {
    if (!tab.id) continue;
    await sendToSupportTab(tab.id, { type: 'REQUEST_IMMEDIATE_SCAN' }).catch(() => undefined);
  }
}

async function injectIntoOpenSupportTabs() {
  const tabs = await chrome.tabs.query({ url: SUPPORT_URL_PATTERNS });
  for (const tab of tabs) {
    if (!tab.id) continue;
    await ensureContentScript(tab.id).catch(() => undefined);
  }
}

async function ensureContentScript(tabId, { requireMonitor = true } = {}) {
  if (!tabId) throw new Error('Aba do Opa não identificada.');

  try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'OPA_NOTIFY_CONTENT_PING'
    });
    if (response?.ready) {
      if (requireMonitor && response.version !== EXTENSION_VERSION) throw new Error('Recarregue a aba do Opa: o monitor da página está desatualizado.');
      return;
    }
  } catch (error) {
    if (error.message?.includes('monitor da página está desatualizado')) throw error;
    // A página já estava aberta quando a extensão foi instalada ou recarregada.
  }

  if (contentInjectionPromises.has(tabId)) {
    await contentInjectionPromises.get(tabId);
    return;
  }

  const injection = (async () => {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/tag-settings.js', 'content/groups.js', 'content/content.js']
    });

    await delay(150);

    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'OPA_NOTIFY_CONTENT_PING'
    });

    if (!response?.ready) {
      throw new Error('O monitor não respondeu após ser carregado na página.');
    }
  })();

  contentInjectionPromises.set(tabId, injection);

  try {
    await injection;
  } finally {
    contentInjectionPromises.delete(tabId);
  }
}

async function sendToSupportTab(tabId, message) {
  await ensureContentScript(tabId);
  const response = await chrome.tabs.sendMessage(tabId, message);
  if (!response || response.success === false) {
    throw new Error(response?.error || 'A página do Opa não confirmou a operação. Recarregue a aba e tente novamente.');
  }
  return response;
}

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function parseTestCommand(command) {
  if (typeof command !== 'string' || command.length > 40 || !/^test(?:\s+[123])+$/i.test(command.trim())) return null;
  return [...new Set(command.trim().split(/\s+/).slice(1))].map(number => ({1:'received',2:'finished',3:'message'})[number]);
}

function parseStatusCommand(command) {
  const match = typeof command === 'string' && command.length <= 40 && command.trim().match(/^status\s+(read|[0-5])$/i);
  return match ? match[1].toLowerCase() : null;
}

async function runStatusCommand(value) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs.find(candidate => isSupportUrl(candidate.url));
  if (!tab?.id) return { success: false, error: 'Abra a conversa do cliente no Opa.' };
  const response = await chrome.tabs.sendMessage(tab.id, { type: 'TERMOFY_STATUS_COMMAND', value });
  return response?.success ? { success: true } : { success: false, error: response?.error || 'Não foi possível atualizar o status.' };
}

async function runTestCommand(command) {
  const status = parseStatusCommand(command);
  if (status !== null) return runStatusCommand(status);
  const events = parseTestCommand(command);
  if (!events) return { success: false, error: 'Comando inválido.' };
  const errors = [];
  for (const event of events) {
    try {
      const result = await testAlert(event);
      if (!result.success) errors.push(result.error);
    } catch (error) { errors.push(error.message); }
  }
  return errors.length ? { success: false, error: [...new Set(errors)].join(' ') } : { success: true };
}

async function testAlert(eventType) {
  // Resolve the active tab directly rather than hiding URL/permission failures
  // behind the native URL filter. Prefer it when both Opa versions are open.
  const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  let tab = activeTabs.find(candidate => isSupportUrl(candidate.url));
  if (!tab) {
    const supportTabs = await chrome.tabs.query({ url: SUPPORT_URL_PATTERNS });
    tab = supportTabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
  }
  if (!tab?.id) {
    let host = 'endereço indisponível';
    try { host = new URL(activeTabs[0]?.url).hostname; } catch {}
    return {
      success: false,
      error: `Termofy ${EXTENSION_VERSION}: nenhuma aba do Opa encontrada (aba atual: ${host}). Recarregue a extensão em chrome://extensions e depois recarregue o Opa.`
    };
  }

  const settings = await getSettings();
  const sample = {
    id: '',
    protocol: 'OPA20260000000',
    company: 'EMPRESA DE TESTE',
    ...(eventType === 'message' ? { messageText: 'Esta é uma mensagem de teste.' } : {})
  };

  await announceAttendance(sample, { tab }, settings, eventType, true);

  return { success: true };
}


function normalizeProtocol(value) {
  const protocol = String(value || '').trim().toUpperCase();
  return /^OPA\d{6,}$/.test(protocol) ? protocol : '';
}

async function setHighlightedAttendance(protocolValue, source) {
  const protocol = normalizeProtocol(protocolValue);
  if (!protocol) throw new Error('Protocolo inválido para marcação.');

  await chrome.storage.local.set({
    highlightedAttendanceProtocol: protocol,
    highlightedAttendanceSource: source === 'test' ? 'test' : 'received',
    highlightedAttendanceUpdatedAt: Date.now()
  });

  const tabs = await chrome.tabs.query({ url: SUPPORT_URL_PATTERNS });
  for (const tab of tabs) {
    if (!tab.id) continue;
    await sendToSupportTab(tab.id, {
      type: 'SET_HIGHLIGHTED_ATTENDANCE',
      protocol
    }).catch(() => undefined);
  }

  return protocol;
}

async function clearHighlightedAttendance() {
  const stored = await chrome.storage.local.get('highlightedAttendanceProtocol');
  const previousProtocol = normalizeProtocol(stored.highlightedAttendanceProtocol);

  await chrome.storage.local.remove([
    'highlightedAttendanceProtocol',
    'highlightedAttendanceSource',
    'highlightedAttendanceUpdatedAt'
  ]);

  const tabs = await chrome.tabs.query({ url: SUPPORT_URL_PATTERNS });
  for (const tab of tabs) {
    if (!tab.id) continue;
    await sendToSupportTab(tab.id, {
      type: 'SET_HIGHLIGHTED_ATTENDANCE',
      protocol: ''
    }).catch(() => undefined);
  }

  return {
    success: true,
    removedProtocol: previousProtocol
  };
}

async function testHighlightProtocol(protocolValue) {
  const protocol = normalizeProtocol(protocolValue);
  if (!protocol) {
    return {
      success: false,
      error: 'Informe um protocolo válido, por exemplo OPA20260012345.'
    };
  }

  const tabs = await chrome.tabs.query({ url: SUPPORT_URL_PATTERNS });
  if (tabs.length === 0) {
    return {
      success: false,
      error: 'Abra o Opa! Suite e deixe “Meus atendimentos” visível para testar.'
    };
  }

  let found = false;

  for (const tab of tabs) {
    if (!tab.id) continue;

    const response = await sendToSupportTab(tab.id, {
      type: 'CHECK_ATTENDANCE_PROTOCOL',
      protocol
    }).catch(() => null);

    if (response?.found) {
      found = true;
      break;
    }
  }

  if (!found) {
    return {
      success: false,
      error: `O protocolo ${protocol} não foi encontrado nos atendimentos visíveis.`
    };
  }

  await setHighlightedAttendance(protocol, 'test');

  return {
    success: true,
    protocol
  };
}

async function playConfiguredSound(settings) {
  await setupOffscreenDocument();

  let customSoundData = '';
  if (settings.soundPreset === 'custom') {
    const stored = await chrome.storage.local.get('customSoundData');
    customSoundData = String(stored.customSoundData || '');
  }

  await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'PLAY_SOUND',
    soundPreset: settings.soundPreset,
    volume: clamp(Number(settings.volume), 0, 1),
    customSoundData
  });
}

async function setupOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
  let exists = false;

  if ('getContexts' in chrome.runtime) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    });
    exists = contexts.length > 0;
  } else {
    const matchedClients = await clients.matchAll();
    exists = matchedClients.some(client => client.url === offscreenUrl);
  }

  if (exists) return;

  if (creatingOffscreenDocument) {
    await creatingOffscreenDocument;
    return;
  }

  creatingOffscreenDocument = chrome.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT_PATH,
    reasons: ['AUDIO_PLAYBACK'],
    justification: 'Reproduzir o aviso sonoro de eventos de atendimento.'
  });

  try {
    await creatingOffscreenDocument;
  } finally {
    creatingOffscreenDocument = null;
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

async function openSourceAttendance(tabId, attendance) {
  const tab = await chrome.tabs.get(tabId);
  if (!isSupportUrl(tab.url)) throw new Error('Aba do Opa indisponível.');
  await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  await sendToSupportTab(tabId, { type: 'FOCUS_ATTENDANCE', attendance });
}

async function showSystemNotification(attendance, sourceTabId, eventType) {
  const suffix = eventType === 'message' ? `:${Date.now()}:${++messageNotificationSequence}` : '';
  const id = `opa:${eventType}:${attendance.protocol || attendance.id}${suffix}`;
  const key = `notification:${id}`;
  await chrome.storage.session.set({ [key]: { sourceTabId, attendance } });
  try {
    await chrome.notifications.create(id, {
      type: 'basic', iconUrl: 'icons/icon128.png',
      title: eventType === 'message' ? 'Nova mensagem do cliente!' : eventType === 'finished' ? 'Um atendimento acabou de sair da sua fila!' : 'Um atendimento novo foi recebido!',
      message: [attendance.protocol, attendance.company].filter(Boolean).join(' - '),
      silent: true
    });
  } catch (error) {
    await chrome.storage.session.remove(key);
    throw error;
  }
}

chrome.notifications.onClicked.addListener(async id => {
  const key = `notification:${id}`;
  const stored = await chrome.storage.session.get(key);
  if (stored[key]) await openSourceAttendance(stored[key].sourceTabId, stored[key].attendance).catch(console.warn);
  await chrome.notifications.clear(id);
  await chrome.storage.session.remove(key);
});
chrome.notifications.onClosed.addListener(id => {
  chrome.storage.session.remove(`notification:${id}`).catch(console.warn);
});

async function getDiagnostics() {
  const active = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = active.find(tab => isSupportUrl(tab.url)) || (await chrome.tabs.query({ url: SUPPORT_URL_PATTERNS }))[0];
  const settings = await getSettings();
  const stored = await chrome.storage.local.get(['lastCheckAt', 'lastDetectedCount', 'pendingRemovals']);
  const deliveries = await chrome.storage.session.get(['lastDelivery:received', 'lastDelivery:finished', 'lastDelivery:message', 'lastVisibleArrivalAt']);
  let monitor = null;
  let error = null;
  if (tab?.id) {
    try { monitor = await sendToSupportTab(tab.id, { type: 'GET_MONITOR_DIAGNOSTICS' }); }
    catch (failure) { error = failure.message; }
  }
  return {
    version: EXTENSION_VERSION,
    host: tab ? new URL(tab.url).hostname : null,
    enabled: settings.enabled, notifyOnFinished: settings.notifyOnFinished,
    visualEnabled: settings.visualEnabled, otherTabsEnabled: settings.otherTabsEnabled,
    systemNotificationsEnabled: settings.systemNotificationsEnabled,
    lastCheckAt: stored.lastCheckAt || null, lastDetectedCount: stored.lastDetectedCount ?? null,
    pendingRemovalCount: Object.keys(stored.pendingRemovals || {}).length,
    lastVisibleArrivalAt: deliveries.lastVisibleArrivalAt || null,
    notifyClientMessages: settings.notifyClientMessages,
    deliveries: { message: deliveries['lastDelivery:message'] || null, received: deliveries['lastDelivery:received'] || null, finished: deliveries['lastDelivery:finished'] || null },
    monitor, error
  };
}
