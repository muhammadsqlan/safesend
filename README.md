# SafeSend

SafeSend is a local-first privacy guard that replaces sensitive details before text is shared. The primary Windows deliverable is a native tray application; the repository also contains the Chrome extension, website, and an Electron prototype.

## Windows desktop app

The native app provides:

- local Rampart model inference with no text sent to a server
- tray controls and desktop notifications
- `Ctrl+Alt+R` to redact the clipboard
- `Ctrl+Alt+V` to redact and paste into the focused app
- `Ctrl+Alt+Shift+R` to enable or disable SafeSend
- Windows UI Automation inline assist outside supported browsers
- optional launch at login

Build the single-file Windows installer:

```powershell
npm run dist:win
```

The installer is written to `release/windows/SafeSend-Desktop-Setup-<version>.exe`, with a SHA-256 checksum beside it. It installs per user and does not require administrator access.

### Production signing

Set either a PFX certificate path or a certificate-store thumbprint before building:

```powershell
$env:SAFESEND_SIGN_CERT_PATH = "C:\certificates\safesend-code-signing.pfx"
$env:SAFESEND_SIGN_CERT_PASSWORD = "<password>"
npm run dist:windows -- -RequireSigning
```

Or:

```powershell
$env:SAFESEND_SIGN_CERT_THUMBPRINT = "<SHA-1 thumbprint>"
npm run dist:windows -- -RequireSigning
```

The signing script uses SHA-256 Authenticode signatures and RFC 3161 timestamping. A publicly trusted code-signing certificate is required to avoid an unknown-publisher warning.

## Tests

```powershell
npm run native:test
npm run native:smoke
npm run native:smoke:heuristics
```

## Electron prototype

The cross-platform Electron implementation remains available for development:

```powershell
npm start
npm run smoke:electron
npm run dist:electron:win
```

macOS packages must be built on macOS:

```bash
npm run dist:mac
```
