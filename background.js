const FIRE_FEED_BASE_URL = "https://www.nanaimo.ca/fire-rescue-incidents/rss";
const FOODTRUCK_FEED_BASE_URL = "https://www.nanaimo.ca/foodtruck/json";
const FOODTRUCK_FALLBACK_URL = "https://www.nanaimo.ca/food-trucks";

const CHECK_ALARM_NAME = "checkAlerts";
const CHECK_PERIOD_MINUTES = 1;
const FETCH_TIMEOUT_MS = 10000;

const SETTINGS_KEY = "selectedTypeIds";
const SELECTED_PARKS_KEY = "selectedParkIds";
const FOODTRUCK_ENABLED_KEY = "foodTruckAlertsEnabled";

const SEEN_IDS_KEY = "seenIncidentIds";
const INITIALIZED_KEY = "initialBootstrapDone";
const NOTIFICATION_LINKS_KEY = "notificationLinks";
const FOODTRUCK_SNAPSHOTS_KEY = "foodTruckSnapshotsByPark";

const LAST_CHECK_KEY = "lastCheckAt";
const LAST_MATCH_KEY = "lastMatchedIncident";

const ALL_TYPE_ID = 0;
const TYPE_IDS = [0, 1, 2, 3, 11, 4, 5, 12, 6, 7, 8, 10, 9];
const PARK_IDS = [56, 72, 245, 9, 50, 158, 259, 257, 129, 32];

const MAX_SEEN_IDS = 5000;
const MAX_NOTIFICATION_LINKS = 200;
const BUILD_MARKER = "1.1.0-foodtruck-alerts";

let isPolling = false;

console.info("Nanaimo Alerts worker loaded", BUILD_MARKER);

chrome.runtime.onInstalled.addListener(async (details) => {
  await ensureSettings();
  await ensureAlarm();

  if (details.reason === "install") {
    await bootstrapFirstInstall();
    await bootstrapFoodTruckSnapshot();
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
  await pollForUpdates();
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
  const existing = await chrome.storage.local.get([
    SETTINGS_KEY,
    SELECTED_PARKS_KEY,
    FOODTRUCK_ENABLED_KEY
  ]);

  const selectedTypes = normalizeTypeSelection(existing[SETTINGS_KEY]);
  const selectedParks = normalizeParkSelection(existing[SELECTED_PARKS_KEY]);
  const foodAlertsEnabled =
    typeof existing[FOODTRUCK_ENABLED_KEY] === "boolean" ? existing[FOODTRUCK_ENABLED_KEY] : true;

  const patch = {};

  if (!Array.isArray(existing[SETTINGS_KEY])) {
    patch[SETTINGS_KEY] = selectedTypes;
  }
  if (!Array.isArray(existing[SELECTED_PARKS_KEY])) {
    patch[SELECTED_PARKS_KEY] = selectedParks;
  }
  if (typeof existing[FOODTRUCK_ENABLED_KEY] !== "boolean") {
    patch[FOODTRUCK_ENABLED_KEY] = foodAlertsEnabled;
  }

  if (Object.keys(patch).length > 0) {
    await chrome.storage.local.set(patch);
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
      await createIncidentNotification(snapshot[0]);
    }

    await markSeen(snapshot.map((item) => item.identity));
    await chrome.storage.local.set({ [INITIALIZED_KEY]: true });
  } catch (error) {
    console.error("First install bootstrap failed", error);
  }
}

async function bootstrapFoodTruckSnapshot() {
  try {
    await pollFoodTruckChanges(true);
  } catch (error) {
    console.error("Food truck bootstrap failed", error);
  }
}

async function pollForUpdates() {
  if (isPolling) {
    return;
  }

  isPolling = true;

  try {
    await pollForNewIncidents();
    await pollFoodTruckChanges(false);

    await chrome.storage.local.set({ [LAST_CHECK_KEY]: new Date().toISOString() });
  } catch (error) {
    console.error("Polling failed", error);
  } finally {
    isPolling = false;
  }
}

async function pollForNewIncidents() {
  const storage = await chrome.storage.local.get([INITIALIZED_KEY]);
  if (!storage[INITIALIZED_KEY]) {
    await bootstrapFirstInstall();
    return;
  }

  const incidents = await fetchAndMergeIncidents();
  const newIncidents = await filterNewIncidents(incidents);

  for (const incident of newIncidents) {
    await createIncidentNotification(incident);
  }

  await markSeen(newIncidents.map((item) => item.identity));

  await chrome.storage.local.set({
    [LAST_MATCH_KEY]: newIncidents[0] || null
  });
}

async function pollFoodTruckChanges(isBootstrap) {
  const settings = await chrome.storage.local.get([
    FOODTRUCK_ENABLED_KEY,
    SELECTED_PARKS_KEY,
    FOODTRUCK_SNAPSHOTS_KEY
  ]);

  const enabled =
    typeof settings[FOODTRUCK_ENABLED_KEY] === "boolean" ? settings[FOODTRUCK_ENABLED_KEY] : true;

  if (!enabled) {
    return;
  }

  const selectedParks = normalizeParkSelection(settings[SELECTED_PARKS_KEY]);
  const storedSnapshots = settings[FOODTRUCK_SNAPSHOTS_KEY] || {};
  const nextSnapshots = {};

  for (const parkId of selectedParks) {
    let currentBookings;
    try {
      currentBookings = await fetchFoodTruckBookings(parkId);
    } catch (error) {
      console.error("Food truck fetch failed", parkId, error);
      if (storedSnapshots[String(parkId)]) {
        nextSnapshots[String(parkId)] = storedSnapshots[String(parkId)];
      }
      continue;
    }

    const currentMap = Object.fromEntries(currentBookings.map((booking) => [booking.key, booking]));
    const previousMap = storedSnapshots[String(parkId)] || null;

    if (!previousMap) {
      nextSnapshots[String(parkId)] = currentMap;
      continue;
    }

    const addedKeys = Object.keys(currentMap).filter((key) => !Object.prototype.hasOwnProperty.call(previousMap, key));
    const deletedKeys = Object.keys(previousMap).filter((key) => !Object.prototype.hasOwnProperty.call(currentMap, key));

    if (!isBootstrap) {
      for (const key of addedKeys) {
        await createFoodTruckNotification("added", currentMap[key]);
      }

      for (const key of deletedKeys) {
        await createFoodTruckNotification("deleted", previousMap[key]);
      }
    }

    nextSnapshots[String(parkId)] = currentMap;
  }

  await chrome.storage.local.set({ [FOODTRUCK_SNAPSHOTS_KEY]: nextSnapshots });
}

async function fetchAndMergeIncidents() {
  const selectedTypes = await getSelectedTypes();
  const urls = buildFireFeedUrls(selectedTypes);

  const fetchResults = await Promise.all(
    urls.map(async (url) => {
      try {
        return await fetchFireFeed(url);
      } catch (error) {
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

function normalizeParkSelection(value) {
  if (!Array.isArray(value) || value.length === 0) {
    return [...PARK_IDS];
  }

  const valid = value
    .map((entry) => Number(entry))
    .filter((entry) => PARK_IDS.includes(entry));

  return valid.length > 0 ? Array.from(new Set(valid)) : [...PARK_IDS];
}

function buildFireFeedUrls(selectedTypes) {
  if (selectedTypes.includes(ALL_TYPE_ID)) {
    return [FIRE_FEED_BASE_URL];
  }

  return selectedTypes.map((typeId) => `${FIRE_FEED_BASE_URL}?TypeId=${typeId}`);
}

async function fetchFireFeed(url) {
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

async function fetchFoodTruckBookings(parkId) {
  const url = `${FOODTRUCK_FEED_BASE_URL}?ParkId=${parkId}`;
  const response = await fetchWithTimeout(url, FETCH_TIMEOUT_MS);

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }

  const payload = await response.json();
  const features = Array.isArray(payload.features) ? payload.features : [];

  return features
    .map((feature) => toFoodTruckBooking(feature, parkId))
    .filter(Boolean);
}

function toFoodTruckBooking(feature, parkId) {
  const properties = feature?.properties || {};
  const id = properties.Id;

  if (id === undefined || id === null) {
    return null;
  }

  const truckName = String(properties.TruckName || "").trim();
  const restriction = String(properties.Restriction || "").trim();
  const typeOfBooking = String(properties.TypeOfBooking || "").trim();
  const parkName = String(properties.Park || "").trim() || `Park ${parkId}`;
  const date = String(properties.Date || "").trim();
  const time = String(properties.Time || "").trim();
  const link =
    String(properties.RestrictionLink || "").trim() ||
    String(properties.TruckWebsite || "").trim() ||
    FOODTRUCK_FALLBACK_URL;

  const bookingLabel =
    truckName || restriction || typeOfBooking || "Food Truck Booking";

  return {
    key: `park-${parkId}-booking-${id}`,
    id: Number(id),
    parkId,
    parkName,
    bookingLabel,
    date,
    time,
    link
  };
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

async function createIncidentNotification(incident) {
  const titlePrefix = "New Fire Incident";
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

async function createFoodTruckNotification(changeType, booking) {
  const verb = changeType === "deleted" ? "Deleted" : "New";
  const title = `${verb} Food Truck Booking`;
  const details = [booking.bookingLabel, booking.parkName, booking.date, booking.time]
    .filter((part) => part && String(part).trim().length > 0)
    .join(" | ");

  const notificationId = `foodtruck-${changeType}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  await chrome.notifications.create(notificationId, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title,
    message: trimText(details || "Food truck booking updated", 170),
    contextMessage: `Park ${booking.parkId}`,
    priority: 1
  });

  await rememberNotificationLink(notificationId, booking.link || FOODTRUCK_FALLBACK_URL);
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
