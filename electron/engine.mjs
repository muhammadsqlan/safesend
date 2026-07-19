import { createGuard } from "../node_modules/@nationaldesignstudio/rampart/dist/index.js";

let guard = null;
let loading = null;

function messageFrom(error) {
  return error && error.message ? error.message : String(error);
}

async function load(options) {
  guard = null;
  window.engineBridge.status(options.heuristicsOnly ? "Loading heuristics" : "Loading model");

  loading = createGuard({
    device: "wasm",
    heuristicsOnly: Boolean(options.heuristicsOnly),
  });

  guard = await loading;
  window.engineBridge.ready();
}

window.engineBridge.onInit((options) => {
  load(options).catch((error) => {
    window.engineBridge.error(messageFrom(error));
  });
});

window.engineBridge.onProtect(async ({ id, text }) => {
  try {
    if (!guard) {
      await loading;
    }
    const safe = await guard.protect(text);
    window.engineBridge.protectOk(id, safe.text);
  } catch (error) {
    window.engineBridge.protectError(id, messageFrom(error));
  }
});
