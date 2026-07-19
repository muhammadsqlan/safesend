export const REDACTION_GROUPS = [
  { id: "names", label: "Names", labels: ["GIVEN_NAME", "SURNAME"] },
  { id: "email", label: "Email", labels: ["EMAIL"] },
  { id: "phone", label: "Phone", labels: ["PHONE"] },
  { id: "ssn", label: "SSN", labels: ["SSN"] },
  { id: "cards", label: "Cards", labels: ["CREDIT_CARD"] },
  { id: "banking", label: "Tax and bank", labels: ["TAX_ID", "BANK_ACCOUNT", "ROUTING_NUMBER"] },
  { id: "ids", label: "IDs", labels: ["GOVERNMENT_ID", "PASSPORT", "DRIVERS_LICENSE"] },
  { id: "address", label: "Street address", labels: ["BUILDING_NUMBER", "STREET_NAME", "SECONDARY_ADDRESS"] },
  { id: "network", label: "URLs and IPs", labels: ["URL", "IP_ADDRESS"] },
  { id: "location", label: "City/state/ZIP", labels: ["CITY", "STATE", "ZIP_CODE"] },
];

export const ALL_LABELS = REDACTION_GROUPS.flatMap((group) => group.labels);
export const DEFAULT_REDACT_LABELS = ALL_LABELS.filter(
  (label) => !["CITY", "STATE", "ZIP_CODE"].includes(label),
);

const CATEGORY_ALIASES = {
  GIVEN_NAME: "NAME",
  SURNAME: "NAME",
  EMAIL: "EMAIL",
  PHONE: "PHONE",
  URL: "URL",
  TAX_ID: "TAX_ID",
  BANK_ACCOUNT: "BANK_ACCOUNT",
  ROUTING_NUMBER: "ROUTING",
  GOVERNMENT_ID: "GOV_ID",
  PASSPORT: "PASSPORT",
  DRIVERS_LICENSE: "LICENSE",
  BUILDING_NUMBER: "ADDRESS",
  STREET_NAME: "ADDRESS",
  SECONDARY_ADDRESS: "ADDRESS",
  CITY: "CITY",
  STATE: "STATE",
  ZIP_CODE: "ZIP",
  SSN: "SSN",
  CREDIT_CARD: "CARD",
  IP_ADDRESS: "IP",
};

export const DEFAULT_SETTINGS = {
  heuristicsOnly: false,
  inlineControlsEnabled: true,
  replacementStyle: "typed",
  redactLabels: DEFAULT_REDACT_LABELS,
};

export function normalizeSettings(settings = {}) {
  const replacementStyle = ["typed", "category", "dummy"].includes(settings.replacementStyle)
    ? settings.replacementStyle
    : DEFAULT_SETTINGS.replacementStyle;
  const redactLabels = Array.isArray(settings.redactLabels)
    ? settings.redactLabels.filter((label) => ALL_LABELS.includes(label))
    : DEFAULT_REDACT_LABELS;

  return {
    heuristicsOnly: Boolean(settings.heuristicsOnly),
    inlineControlsEnabled: settings.inlineControlsEnabled !== false,
    replacementStyle,
    redactLabels,
  };
}

function aliasesForStyle(style) {
  if (style === "dummy") {
    return Object.fromEntries(ALL_LABELS.map((label) => [label, "DUMMY"]));
  }
  if (style === "category") {
    return CATEGORY_ALIASES;
  }
  return {};
}

export function optionsFromSettings(settings = {}) {
  const normalized = normalizeSettings(settings);
  return {
    heuristicsOnly: normalized.heuristicsOnly,
    aliases: aliasesForStyle(normalized.replacementStyle),
    keepLabels: ALL_LABELS.filter((label) => !normalized.redactLabels.includes(label)),
    replacementStyle: normalized.replacementStyle,
  };
}
