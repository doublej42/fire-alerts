const SETTINGS_KEY = "selectedTypeIds";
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

const form = document.getElementById("typeForm");
const saveButton = document.getElementById("save");
const selectAllButton = document.getElementById("selectAll");
const clearAllButton = document.getElementById("clearAll");
const statusNode = document.getElementById("status");

init().catch((error) => {
  console.error("Options init failed", error);
  setStatus("Failed to load settings.", true);
});

async function init() {
  renderTypeOptions();
  await loadSavedSelection();

  form.addEventListener("change", onFormChange);
  saveButton.addEventListener("click", saveSelection);
  selectAllButton.addEventListener("click", () => setSelection([ALL_TYPE_ID]));
  clearAllButton.addEventListener("click", () => {
    setSelection([ALL_TYPE_ID]);
    setStatus("Type filters reset to All.");
  });
}

function renderTypeOptions() {
  const html = TYPE_OPTIONS.map((option) => {
    const id = `type-${option.id}`;
    return `
      <label for="${id}">
        <input type="checkbox" id="${id}" name="typeId" value="${option.id}" />
        ${option.label}
      </label>
    `;
  }).join("");

  form.innerHTML = html;
}

async function loadSavedSelection() {
  const storage = await chrome.storage.local.get([SETTINGS_KEY]);
  const selected = normalizeSelection(storage[SETTINGS_KEY]);
  setSelection(selected);
}

function onFormChange(event) {
  const changedValue = Number(event.target.value);
  const selected = getCurrentSelection();

  if (changedValue === ALL_TYPE_ID && selected.includes(ALL_TYPE_ID)) {
    setSelection([ALL_TYPE_ID]);
    return;
  }

  if (changedValue !== ALL_TYPE_ID && selected.includes(changedValue)) {
    setSelection(selected.filter((id) => id !== ALL_TYPE_ID));
    return;
  }

  if (selected.length === 0) {
    setSelection([ALL_TYPE_ID]);
  }
}

function getCurrentSelection() {
  const selected = [];
  const inputs = form.querySelectorAll("input[name='typeId']");

  for (const input of inputs) {
    if (input.checked) {
      selected.push(Number(input.value));
    }
  }

  return normalizeSelection(selected);
}

function setSelection(typeIds) {
  const selected = new Set(normalizeSelection(typeIds));
  const inputs = form.querySelectorAll("input[name='typeId']");

  for (const input of inputs) {
    const typeId = Number(input.value);
    input.checked = selected.has(typeId);
  }
}

function normalizeSelection(typeIds) {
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

async function saveSelection() {
  try {
    const selected = getCurrentSelection();
    await chrome.storage.local.set({ [SETTINGS_KEY]: selected });
    setStatus(`Saved ${formatSelection(selected)}.`);
  } catch (error) {
    console.error("Save failed", error);
    setStatus("Failed to save settings.", true);
  }
}

function formatSelection(selected) {
  if (selected.includes(ALL_TYPE_ID)) {
    return "All incidents";
  }

  return `${selected.length} selected type(s)`;
}

function setStatus(text, isError = false) {
  statusNode.textContent = text;
  statusNode.style.color = isError ? "#b91c1c" : "#14532d";
}
