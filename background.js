const FEED_BASE_URL = "https://www.nanaimo.ca/fire-rescue-incidents/rss";
const CHECK_ALARM_NAME = "checkFireIncidents";
const CHECK_PERIOD_MINUTES = 1;
const FETCH_TIMEOUT_MS = 10000;

const SETTINGS_KEY = "selectedTypeIds";
const SEEN_IDS_KEY = "seenIncidentIds";
const INITIALIZED_KEY = "initialBootstrapDone";
const NOTIFICATION_LINKS_KEY = "notificationLinks";
const LAST_CHECK_KEY = "lastCheckAt";
const LAST_MATCH_KEY = "lastMatchedIncident";

const ALL_TYPE_ID = 0;
const TYPE_IDS = [0, 1, 2, 3, 11, 4, 5, 12, 6, 7, 8, 10, 9];
const MAX_SEEN_IDS = 5000;
const MAX_NOTIFICATION_LINKS = 100;
const BUILD_MARKER = "1.0.1-no-domparser";

let isPolling = false;

console.info("Nanaimo Fire Alerts worker loaded", BUILD_MARKER);

chrome.runtime.onInstalled.addListener(async (details) => {
  await ensureSettings();
  await ensureAlarm();

  if (details.reason === "install") {
    await bootstrapFirstInstall();
  }
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureSettings();
  await ensureAlarm();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== CHECK_ALARM_NAME) {
    return;
  }
  await pollForNewIncidents();
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
  const storage = await chrome.storage.local.get([NOTIFICATION_LINKS_KEY]);
  const links = storage[NOTIFICATION_LINKS_KEY] || {};
  const link = links[notificationId];

  if (link) {
    await chrome.tabs.create({ url: link });
  }

  await chrome.notifications.clear(notificationId);
});

async function ensureSettings() {
  const existing = await chrome.storage.local.get([SETTINGS_KEY]);
  const selected = normalizeTypeSelection(existing[SETTINGS_KEY]);

  if (!Array.isArray(existing[SETTINGS_KEY])) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: selected });
  }
}

async function ensureAlarm() {
  const alarm = await chrome.alarms.get(CHECK_ALARM_NAME);
  if (alarm) {
    return;
  }

  await chrome.alarms.create(CHECK_ALARM_NAME, {
    periodInMinutes: CHECK_PERIOD_MINUTES,
    delayInMinutes: CHECK_PERIOD_MINUTES
  });
}

async function bootstrapFirstInstall() {
  try {
    const snapshot = await fetchAndMergeIncidents();
    if (snapshot.length > 0) {
      const latest = snapshot[0];
      await createIncidentNotification(latest, true);
    }

    await markSeen(snapshot.map((item) => item.identity));
    await chrome.storage.local.set({ [INITIALIZED_KEY]: true });
  } catch (error) {
    console.error("First install bootstrap failed", error);
  }
}

async function pollForNewIncidents() {
  if (isPolling) {
    return;
  }

  isPolling = true;

  try {
    const storage = await chrome.storage.local.get([INITIALIZED_KEY]);
    if (!storage[INITIALIZED_KEY]) {
      await bootstrapFirstInstall();
      return;
    }

    const incidents = await fetchAndMergeIncidents();
    const newIncidents = await filterNewIncidents(incidents);

    for (const incident of newIncidents) {
      await createIncidentNotification(incident, false);
    }

    await markSeen(newIncidents.map((item) => item.identity));

    await chrome.storage.local.set({
      [LAST_CHECK_KEY]: new Date().toISOString(),
      [LAST_MATCH_KEY]: newIncidents[0] || null
    });
  } catch (error) {
    console.error("Polling failed", error);
  } finally {
    isPolling = false;
  }
}

async function fetchAndMergeIncidents() {
  const selectedTypes = await getSelectedTypes();
  const urls = buildFeedUrls(selectedTypes);

  const fetchResults = await Promise.all(
    urls.map(async (url) => {
      try {
        return await fetchFeed(url);
      } catch (error) {
        // Log the error but continue processing other feeds
        console.error("Feed fetch failed", url, error);
        return [];
      }
    })
  );

  const byIdentity = new Map();
  for (const list of fetchResults) {
    for (const item of list) {
      if (!byIdentity.has(item.identity)) {
        byIdentity.set(item.identity, item);
      }
    }
  }

  const merged = Array.from(byIdentity.values());
  merged.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return merged;
}

async function getSelectedTypes() {
  const storage = await chrome.storage.local.get([SETTINGS_KEY]);
  return normalizeTypeSelection(storage[SETTINGS_KEY]);
}

function normalizeTypeSelection(value) {
  if (!Array.isArray(value) || value.length === 0) {
    return [ALL_TYPE_ID];
  }

  const valid = value
    .map((entry) => Number(entry))
    .filter((entry) => TYPE_IDS.includes(entry));

  if (valid.length === 0) {
    return [ALL_TYPE_ID];
  }

  if (valid.includes(ALL_TYPE_ID)) {
    return [ALL_TYPE_ID];
  }

  return Array.from(new Set(valid));
}

function buildFeedUrls(selectedTypes) {
  if (selectedTypes.includes(ALL_TYPE_ID)) {
    return [FEED_BASE_URL];
  }

  return selectedTypes.map((typeId) => `${FEED_BASE_URL}?TypeId=${typeId}`);
}

async function fetchFeed(url) {
  const response = await fetchWithTimeout(url, FETCH_TIMEOUT_MS);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }

  const xmlText = await response.text();
  const entryBlocks = getXmlBlocks(xmlText, "entry");
  const incidents = [];

  for (const entryXml of entryBlocks) {
    const title = decodeXmlEntities(getTagText(entryXml, "title"));
    const identity =
      decodeXmlEntities(getTagText(entryXml, "id")) ||
      decodeXmlEntities(getLinkHref(entryXml)) ||
      title;

    if (!identity) {
      continue;
    }

    const link = decodeXmlEntities(getLinkHref(entryXml)) || identity;
    const updatedIso = decodeXmlEntities(getTagText(entryXml, "updated")) || new Date().toISOString();
    const updatedAtMs = Date.parse(updatedIso) || Date.now();

    incidents.push({
      identity,
      title: title || "Fire Incident",
      link,
      updatedIso,
      updatedAtMs
    });
  }

  return incidents;
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timeout);
  }
}

function getXmlBlocks(xmlText, tagName) {
  const pattern = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "gi");
  const blocks = [];
  let match;

  while ((match = pattern.exec(xmlText)) !== null) {
    blocks.push(match[1]);
  }

  return blocks;
}

function getTagText(xml, tagName) {
  const pattern = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const match = pattern.exec(xml);
  if (!match) {
    return "";
  }

  return stripCdata(match[1]).trim();
}

function getLinkHref(xml) {
  const match = /<link\b[^>]*\bhref\s*=\s*"([^"]+)"[^>]*>/i.exec(xml) ||
    /<link\b[^>]*\bhref\s*=\s*'([^']+)'[^>]*>/i.exec(xml);

  return match ? match[1].trim() : "";
}

function stripCdata(value) {
  return value.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/i, "$1");
}

function decodeXmlEntities(value) {
  if (!value) {
    return "";
  }

  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

async function filterNewIncidents(incidents) {
  if (incidents.length === 0) {
    return [];
  }

  const storage = await chrome.storage.local.get([SEEN_IDS_KEY]);
  const seenIds = new Set(storage[SEEN_IDS_KEY] || []);

  return incidents.filter((incident) => !seenIds.has(incident.identity));
}

async function markSeen(identities) {
  if (!identities || identities.length === 0) {
    return;
  }

  const storage = await chrome.storage.local.get([SEEN_IDS_KEY]);
  const seenIds = new Set(storage[SEEN_IDS_KEY] || []);

  for (const identity of identities) {
    seenIds.add(identity);
  }

  const pruned = Array.from(seenIds).slice(-MAX_SEEN_IDS);
  await chrome.storage.local.set({ [SEEN_IDS_KEY]: pruned });
}

async function createIncidentNotification(incident, isSample) {
  const titlePrefix = isSample ? "Sample Fire Incident" : "New Fire Incident";
  const message = trimText(incident.title, 170);
  const whenText = new Date(incident.updatedAtMs).toLocaleString();

  const notificationId = `incident-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  await chrome.notifications.create(notificationId, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: titlePrefix,
    message,
    contextMessage: whenText,
    priority: 1
  });

  await rememberNotificationLink(notificationId, incident.link);
}

async function rememberNotificationLink(notificationId, link) {
  const storage = await chrome.storage.local.get([NOTIFICATION_LINKS_KEY]);
  const links = storage[NOTIFICATION_LINKS_KEY] || {};

  links[notificationId] = link;

  const entries = Object.entries(links);
  const recentEntries = entries.slice(-MAX_NOTIFICATION_LINKS);
  const recentMap = Object.fromEntries(recentEntries);

  await chrome.storage.local.set({ [NOTIFICATION_LINKS_KEY]: recentMap });
}

function trimText(value, maxLength) {
  if (!value || value.length <= maxLength) {
    return value || "";
  }

  return `${value.slice(0, maxLength - 3)}...`;
}
