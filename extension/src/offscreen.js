import { env } from "@huggingface/transformers";
import {
  applyPolicy,
  createGuard,
  detectHeuristics,
  detectNer,
  loadNerClassifier,
  premask,
  projectMaskedSpan,
  resolveKeepLabels,
} from "../../node_modules/@nationaldesignstudio/rampart/index.ts";

env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL("vendor/transformers/");
env.localModelPath = chrome.runtime.getURL("models/");
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.useBrowserCache = false;

const guards = new Map();
const classifiers = new Map();
let inferenceQueue = Promise.resolve();

function messageFrom(error) {
  return error?.message ?? String(error);
}

function sortedObject(value = {}) {
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)));
}

function guardKey(options = {}) {
  return JSON.stringify({
    heuristicsOnly: Boolean(options.heuristicsOnly),
    model: options.model?.trim() || "nationaldesignstudio/rampart",
    aliases: sortedObject(options.aliases),
    keepLabels: [...(options.keepLabels ?? [])].sort(),
  });
}

function guardOptions(options = {}) {
  const model = options.model?.trim();
  return {
    device: "wasm",
    heuristicsOnly: Boolean(options.heuristicsOnly),
    aliases: options.aliases ?? {},
    keepLabels: options.keepLabels ?? undefined,
    ...(model ? { model } : {}),
  };
}

function classifierKey(options = {}) {
  return options.model?.trim() || "nationaldesignstudio/rampart";
}

async function getClassifier(options = {}) {
  const key = classifierKey(options);
  let classifierPromise = classifiers.get(key);
  if (!classifierPromise) {
    classifierPromise = loadNerClassifier({
      device: "wasm",
      ...(options.model?.trim() ? { model: options.model.trim() } : {}),
    });
    classifiers.set(key, classifierPromise);
  }

  try {
    return await classifierPromise;
  } catch (error) {
    classifiers.delete(key);
    throw error;
  }
}

function queueInference(task) {
  const run = inferenceQueue.then(task, task);
  inferenceQueue = run.catch(() => undefined);
  return run;
}

async function getDetector(options = {}) {
  if (options.heuristicsOnly) {
    return undefined;
  }
  const classifier = await getClassifier(options);
  return (text) => queueInference(() => detectNer(text, classifier));
}

async function getGuard(options = {}) {
  const key = guardKey(options);
  let guardPromise = guards.get(key);

  if (!guardPromise) {
    guardPromise = getDetector(options).then((ner) =>
      createGuard({
        ...guardOptions(options),
        ...(ner ? { ner } : {}),
      }),
    );
    guards.set(key, guardPromise);
  }

  try {
    return await guardPromise;
  } catch (error) {
    guards.delete(key);
    throw error;
  }
}

async function scan(text, options = {}) {
  const heuristic = detectHeuristics(text);
  let detected = heuristic;

  if (!options.heuristicsOnly) {
    const detector = await getDetector(options);
    const map = premask(text, heuristic);
    const maskedSpans = await detector(map.masked);
    const contextual = [];
    for (const span of maskedSpans) {
      const projected = projectMaskedSpan(span, text, map);
      if (projected) {
        contextual.push(projected);
      }
    }
    detected = [...heuristic, ...contextual];
  }

  const findings = applyPolicy(detected, resolveKeepLabels(options.keepLabels));
  return {
    hasFindings: findings.length > 0,
    count: findings.length,
    labels: [...new Set(findings.map((finding) => finding.label))],
  };
}

async function protect(text, options = {}) {
  const guard = await getGuard(options);
  const result = await guard.protect(text);
  return { result, sessionKey: guardKey(options), mode: options.heuristicsOnly ? "heuristics" : "model" };
}

async function reveal(text, options = {}) {
  const guard = await getGuard(options);
  return { text: guard.reveal(text), sessionKey: guardKey(options) };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "safesend-offscreen") {
    return false;
  }

  (async () => {
    switch (message.type) {
      case "protect":
        return protect(message.text ?? "", message.options ?? {});
      case "scan":
        return scan(message.text ?? "", message.options ?? {});
      case "reveal":
        return reveal(message.text ?? "", message.options ?? {});
      case "reset":
        guards.clear();
        return { reset: true };
      default:
        throw new Error(`Unknown SafeSend engine request: ${message.type}`);
    }
  })()
    .then((payload) => sendResponse({ ok: true, ...payload }))
    .catch((error) => {
      sendResponse({
        ok: false,
        error: messageFrom(error),
      });
    });

  return true;
});
