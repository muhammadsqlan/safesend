# SafeSend Chrome Extension

Manifest V3 Chrome extension for Rampart's browser-first `createGuard()` runtime.

## Build

```powershell
npm run build:extension
```

Load the unpacked extension from:

```text
extension/dist
```

## Notes

- The extension runs Rampart in `offscreen.html` so the MV3 service worker can stay event-driven while the browser inference engine uses DOM, Blob, Worker, cache, and WASM APIs.
- The build bundles Rampart from the package source and copies ONNX Runtime Web's WASM/MJS assets into `vendor/transformers/`, then points `@huggingface/transformers` at those local files.
- The build vendors Rampart's q4 ONNX model and tokenizer files into `models/nationaldesignstudio/rampart/`. Runtime model loading is local-only.
- A content script watches eligible editors and search fields on HTTP and HTTPS pages, then reveals the SafeSend control only when redactable text is detected. It excludes password, email, payment, login, and other sensitive form fields; the setting can be disabled from the popup.
- SafeSend checks editor text locally as the user types or pastes. The inline control appears when the selected redaction policy finds sensitive information, but text is changed only after the user clicks it.
- Page text is sent only to the extension's bundled local engine. It is not transmitted to a server or collected by SafeSend.
- Use the Reset button to start a fresh Rampart session table, which clears placeholder identity for the current extension engine lifetime.
