const FIRE_TYPES_KEY = "selectedTypeIds";
const SELECTED_PARKS_KEY = "selectedParkIds";
const FOODTRUCK_ENABLED_KEY = "foodTruckAlertsEnabled";

const ALL_TYPE_ID = 0;

const TYPE_OPTIONS = [
  { id: 0, label: "All" },
  { id: 1, label: "Alarms Activated" },
  { id: 2, label: "Assistance" },
  { id: 3, label: "Burning Complaint" },
  { id: 11, label: "Bush Fire" },
  { id: 4, label: "Fire - Other" },
  { id: 5, label: "Hazardous Materials" },
  { id: 12, label: "Hydro Lines Down" },
  { id: 6, label: "Medical Aid" },
  { id: 7, label: "Motor Vehicle Incident" },
  { id: 8, label: "Rescue" },
  { id: 10, label: "Standby" },
  { id: 9, label: "Structure Fire" }
];

const PARK_OPTIONS = [
  { id: 56, label: "Bowen Park" },
  { id: 72, label: "Departure Bay Centennial Park" },
  { id: 245, label: "Diana Krall Plaza" },
  { id: 9, label: "Harewood Centennial Park" },
  { id: 50, label: "Maffeo Sutton Park" },
  { id: 158, label: "May Richards Bennett Pioneer Park" },
  { id: 259, label: "Merle Logan Field" },
  { id: 257, label: "Oliver Woods Park" },
  { id: 129, label: "Pipers Lagoon Park" },
  { id: 32, label: "Westwood Lake Park" }
];

const typeForm = document.getElementById("typeForm");
const parkForm = document.getElementById("parkForm");
const foodEnabledInput = document.getElementById("foodEnabled");
const saveButton = document.getElementById("save");
const fireAllButton = document.getElementById("fireAll");
const parksAllButton = document.getElementById("parksAll");
const parksNoneButton = document.getElementById("parksNone");
const statusNode = document.getElementById("status");

init().catch((error) => {
  console.error("Options init failed", error);
  setStatus("Failed to load settings.", true);
});

async function init() {
  renderCheckboxes(typeForm, TYPE_OPTIONS, "typeId", "type");
  renderCheckboxes(parkForm, PARK_OPTIONS, "parkId", "park");
  await loadSettings();

  typeForm.addEventListener("change", onFireTypeChange);
  saveButton.addEventListener("click", saveSettings);

  fireAllButton.addEventListener("click", () => setFireSelection([ALL_TYPE_ID]));
  parksAllButton.addEventListener("click", () => setParkSelection(getAllParkIds()));
  parksNoneButton.addEventListener("click", () => setParkSelection([]));
}

function renderCheckboxes(form, options, inputName, idPrefix) {
  form.innerHTML = options
    .map((option) => {
      const id = `${idPrefix}-${option.id}`;
      return `
        <label for="${id}">
          <input type="checkbox" id="${id}" name="${inputName}" value="${option.id}" />
          ${option.label}
        </label>
      `;
    })
    .join("");
}

async function loadSettings() {
  const storage = await chrome.storage.local.get([FIRE_TYPES_KEY, SELECTED_PARKS_KEY, FOODTRUCK_ENABLED_KEY]);

  setFireSelection(normalizeFireSelection(storage[FIRE_TYPES_KEY]));
  setParkSelection(normalizeParkSelection(storage[SELECTED_PARKS_KEY]));
  foodEnabledInput.checked =
    typeof storage[FOODTRUCK_ENABLED_KEY] === "boolean" ? storage[FOODTRUCK_ENABLED_KEY] : true;
}

function onFireTypeChange(event) {
  const changedValue = Number(event.target.value);
  const selected = getCheckedValues(typeForm, "typeId");

  if (changedValue === ALL_TYPE_ID && selected.includes(ALL_TYPE_ID)) {
    setFireSelection([ALL_TYPE_ID]);
    return;
  }

  if (changedValue !== ALL_TYPE_ID && selected.includes(changedValue)) {
    setFireSelection(selected.filter((id) => id !== ALL_TYPE_ID));
    return;
  }

  if (selected.length === 0) {
    setFireSelection([ALL_TYPE_ID]);
  }
}

function getCheckedValues(form, inputName) {
  const selected = [];
  const inputs = form.querySelectorAll(`input[name='${inputName}']`);

  for (const input of inputs) {
    if (input.checked) {
      selected.push(Number(input.value));
    }
  }

  return selected;
}

function setFireSelection(typeIds) {
  const normalized = new Set(normalizeFireSelection(typeIds));
  const inputs = typeForm.querySelectorAll("input[name='typeId']");

  for (const input of inputs) {
    input.checked = normalized.has(Number(input.value));
  }
}

function setParkSelection(parkIds) {
  const normalized = new Set(normalizeParkSelection(parkIds));
  const inputs = parkForm.querySelectorAll("input[name='parkId']");

  for (const input of inputs) {
    input.checked = normalized.has(Number(input.value));
  }
}

function normalizeFireSelection(typeIds) {
  if (!Array.isArray(typeIds) || typeIds.length === 0) {
    return [ALL_TYPE_ID];
  }

  const validIds = new Set(TYPE_OPTIONS.map((entry) => entry.id));
  const normalized = typeIds
    .map((entry) => Number(entry))
    .filter((entry) => validIds.has(entry));

  if (normalized.includes(ALL_TYPE_ID)) {
    return [ALL_TYPE_ID];
  }

  return normalized.length > 0 ? Array.from(new Set(normalized)) : [ALL_TYPE_ID];
}

function normalizeParkSelection(parkIds) {
  const validIds = new Set(PARK_OPTIONS.map((entry) => entry.id));

  if (!Array.isArray(parkIds)) {
    return getAllParkIds();
  }

  return Array.from(new Set(parkIds.map((entry) => Number(entry)).filter((entry) => validIds.has(entry))));
}

function getAllParkIds() {
  return PARK_OPTIONS.map((entry) => entry.id);
}

async function saveSettings() {
  try {
    const fireTypes = normalizeFireSelection(getCheckedValues(typeForm, "typeId"));
    const foodEnabled = Boolean(foodEnabledInput.checked);

    let parks = normalizeParkSelection(getCheckedValues(parkForm, "parkId"));
    if (foodEnabled && parks.length === 0) {
      parks = getAllParkIds();
      setParkSelection(parks);
    }

    await chrome.storage.local.set({
      [FIRE_TYPES_KEY]: fireTypes,
      [FOODTRUCK_ENABLED_KEY]: foodEnabled,
      [SELECTED_PARKS_KEY]: parks
    });

    const fireText = fireTypes.includes(ALL_TYPE_ID) ? "all fire types" : `${fireTypes.length} fire type(s)`;
    const foodText = foodEnabled ? `${parks.length} park(s)` : "disabled";
    setStatus(`Saved: ${fireText}, food truck alerts ${foodText}.`);
  } catch (error) {
    console.error("Save failed", error);
    setStatus("Failed to save settings.", true);
  }
}

function setStatus(text, isError = false) {
  statusNode.textContent = text;
  statusNode.style.color = isError ? "#b91c1c" : "#14532d";
}
