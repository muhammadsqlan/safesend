const OFFSCREEN_PATH = "offscreen.html";
let creatingOffscreen;

async function hasOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [offscreenUrl],
  });
  return contexts.length > 0;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    return;
  }

  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ["BLOBS", "WORKERS"],
      justification: "Run SafeSend's bundled local redaction engine without opening a tab.",
    });
  }

  try {
    await creatingOffscreen;
  } finally {
    creatingOffscreen = undefined;
  }
}

async function sendToEngine(message) {
  await ensureOffscreenDocument();
  const response = await chrome.runtime.sendMessage({
    ...message,
    target: "safesend-offscreen",
  });

  if (!response?.ok) {
    throw new Error(response?.error ?? "SafeSend's local engine did not respond.");
  }

  return response;
}

async function handleMessage(message) {
  switch (message.type) {
    case "protect":
      return sendToEngine({
        type: "protect",
        text: message.text,
        options: message.options,
      });
    case "scan":
      return sendToEngine({
        type: "scan",
        text: message.text,
        options: message.options,
      });
    case "reveal":
      return sendToEngine({
        type: "reveal",
        text: message.text,
        options: message.options,
      });
    case "reset":
      return sendToEngine({ type: "reset" });
    default:
      throw new Error(`Unknown SafeSend request: ${message.type}`);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.action.setBadgeText({ text: "" });
  chrome.storage.sync.get("inlineControlsEnabled").then(({ inlineControlsEnabled }) => {
    if (typeof inlineControlsEnabled !== "boolean") {
      return chrome.storage.sync.set({ inlineControlsEnabled: true });
    }
    return undefined;
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "safesend-background") {
    return false;
  }

  handleMessage(message)
    .then((response) => sendResponse(response))
    .catch((error) => {
      sendResponse({
        ok: false,
        error: error?.message ?? String(error),
      });
    });

  return true;
});
