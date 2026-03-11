# Nanaimo Fire and Food Truck Alerts (Chrome Extension)

This Chrome extension checks City of Nanaimo feeds every minute and sends desktop notifications for:

- New Fire Rescue incidents
- New food truck bookings
- Deleted food truck bookings

## Data Sources

- Fire incidents (RSS/Atom): `https://www.nanaimo.ca/fire-rescue-incidents/rss`
- Fire type filter (query param): `https://www.nanaimo.ca/fire-rescue-incidents/rss?TypeId={id}`
- Food truck bookings (GeoJSON): `https://www.nanaimo.ca/foodtruck/json?ParkId={id}`

## What The Extension Does

- Runs in a Manifest V3 background service worker.
- Uses `chrome.alarms` to poll every 1 minute.
- Deduplicates fire alerts so the same incident is not sent twice.
- Tracks per-park food truck snapshots and compares each poll result to detect:
  - Added bookings (alerted as new)
  - Removed bookings (alerted as deleted)
- Opens a related link when a notification is clicked.

## Fire Incident Filters

In extension settings, you can choose one or more fire incident types.

If `All` is selected, type filtering is disabled.

## Food Truck Park Filters

You can enable/disable food truck alerts and select parks:

-  Bowen Park
-  Departure Bay Centennial Park
-  Diana Krall Plaza
-  Harewood Centennial Park
-  Maffeo Sutton Park
-  May Richards Bennett Pioneer Park
-  Merle Logan Field
-  Oliver Woods Park
-  Pipers Lagoon Park
-  Westwood Lake Park

If enabled and no parks are selected, the settings page defaults to all parks.

## Installation (Unpacked Extension)

1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked**.
4. Select this folder: `c:\code\fire-alerts`.
5. Confirm the extension appears as **Nanaimo Fire and Food Truck Alerts**.

## Configure Alerts

1. In `chrome://extensions`, find the extension and click **Details**.
2. Click **Extension options**.
3. Choose fire incident types.
4. Enable/disable food truck booking alerts.
5. Choose one or more parks.
6. Click **Save Settings**.

## First-Run Behavior

- Fire: on first install, one sample fire alert may be shown, then current items are marked as seen.
- Food trucks: current park booking snapshots are captured first, then changes are alerted on future polls.

This prevents flooding you with old data on install.

## Notification Behavior

- Poll interval: every 1 minute.
- Click any notification to open the related page.
- Notification icon uses Nanaimo favicon-derived assets.

## Troubleshooting

- No alerts yet:
  - Verify notifications are allowed for Chrome in your OS settings.
  - Confirm extension is enabled in `chrome://extensions`.
  - Check that filters are not too restrictive.
- Code updates not taking effect:
  - Click **Reload** on the extension in `chrome://extensions`.
  - If needed, remove and re-load unpacked.
- Background errors:
  - In `chrome://extensions`, open the extension's **service worker** console and check logs.

## Project Files

- `manifest.json` - Extension metadata and permissions
- `background.js` - Polling, parsing, diffing, notifications
- `options.html` - Settings page UI
- `options.js` - Settings page behavior and persistence
- `icons/` - Extension icons

AI was used in the creation of this addon. It is not endorsed by the City of Naniamo