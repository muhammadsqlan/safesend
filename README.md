# SafeSend

SafeSend is a local-first privacy guard that finds sensitive details and replaces them with consistent placeholders before text is shared. It is available as a Chrome extension, a native Windows desktop app, and a native Android app.

Text is processed on the user's device. SafeSend does not require an account, does not send the text being protected to a SafeSend server, and does not need OpenAI API credits.

## Try SafeSend

| Platform | Recommended install | Supported platform |
| --- | --- | --- |
| Chrome | [Install from the Chrome Web Store](https://chromewebstore.google.com/detail/klbkeanllfcciipkdeefjgmfcoabknhk) | Chrome 116 or newer |
| Windows | [Download the Windows installer](https://github.com/muhammadsqlan/safesend/releases/download/v0.3.1/SafeSend-Desktop-Setup-0.1.0.exe) | Windows 10/11, x64 |
| Android | [Download the Android APK](https://github.com/muhammadsqlan/safesend/releases/download/v0.3.1/SafeSend-Android-0.1.0.apk) | Android 8.0 or newer; ARM64, ARMv7, or x86_64 |

All packaged builds and checksums are available on the [v0.3.1 release page](https://github.com/muhammadsqlan/safesend/releases/tag/v0.3.1).

> The Windows installer is not Authenticode-signed. Windows may display an unknown-publisher warning. The SHA-256 checksum is published beside the installer so judges can verify the download.

## What it protects

SafeSend combines the local Rampart token-classification model with deterministic validators and heuristics. It can replace names, email addresses, phone numbers, Social Security numbers, payment-card numbers, IDs, bank and tax identifiers, street addresses, URLs, IP addresses, and location details. A session table keeps repeated values mapped to the same placeholder, such as `[EMAIL_1]`.

The browser and Android experiences intentionally ignore password, passcode, one-time-code, login, and payment-entry fields. Android requests no internet permission.

## Two-minute test

The following is synthetic test data:

```text
My name is Jordan Lee. Email me at jordan.lee@example.com. My SSN is 472-81-0094.
```

Expected output resembles:

```text
My name is [GIVEN_NAME_1] [SURNAME_1]. Email me at [EMAIL_1]. My SSN is [SSN_1].
```

### Chrome

1. Install SafeSend from the Chrome Web Store and pin it.
2. Open the SafeSend popup, paste the synthetic text, and select **Protect text**.
3. To test inline protection, paste the same text into an eligible editor on an HTTP or HTTPS page. SafeSend reveals its inline control after it detects protectable text.
4. Use the popup settings to choose categories, placeholder style, or heuristics-only mode.

To test the source build instead:

```powershell
npm install
npm run build:extension
```

Open `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose `extension/dist`.

### Windows

1. Download and run `SafeSend-Desktop-Setup-0.1.0.exe` from the release page.
2. Start SafeSend and leave it running in the system tray.
3. Copy the synthetic text and press `Ctrl+Alt+R`. The clipboard is replaced with protected text.
4. Alternatively, copy the text and press `Ctrl+Alt+V` to protect and paste it into the focused app.
5. Use `Ctrl+Alt+Shift+R` or the tray menu to enable or disable protection.

The installer is per-user and does not require administrator access.

### Android

1. Download `SafeSend-Android-0.1.0.apk` on an Android 8.0+ device and allow installation from the browser or file manager when prompted.
2. Open SafeSend, read and accept the disclosure, and enable the SafeSend Accessibility Service.
3. Keep the default **All apps** scope or choose specific apps.
4. Type or paste the synthetic text into a normal editable field. After a short pause, tap the SafeSend overlay to protect it.
5. Use the eight-second **Undo** action to restore the original text.

## Architecture

- `extension/`: Manifest V3 Chrome extension. The local inference engine runs in an offscreen document and bundles its model, tokenizer, JavaScript, WASM, and ONNX Runtime assets.
- `native/safesend_core/`: shared Rust detection, validation, redaction-policy, and session-mapping logic.
- `native/safesend_windows/`: native Win32 tray application, hotkeys, clipboard integration, notifications, and Windows UI Automation inline assistance.
- `native/safesend_android/`: Rust JNI bridge used by the Android application.
- `android/`: native Java interface, app-scoping controls, and Accessibility Service.
- `electron/`: earlier cross-platform desktop prototype retained for reference.
- `site/`: Chrome Web Store support and privacy-policy site.

## Build from source

Prerequisites include Node.js, Rust, and the platform tooling described below. Model assets are already vendored in this repository so runtime testing does not require a model download.

### Chrome extension

```powershell
npm install
npm run package:extension
```

The packaged extension is written to `extension/packages/`.

### Native Windows app

Install Rust and LLVM-MinGW:

```powershell
winget install Rustlang.Rustup
winget install MartinStorsjo.LLVM-MinGW.UCRT
rustup toolchain install stable-x86_64-pc-windows-gnu
```

Then build the installer:

```powershell
npm install
npm run dist:win
```

The installer and checksum are written to `release/windows/`.

### Android app

Install JDK 17 and Android SDK Build Tools, then run:

```powershell
.\scripts\build-android.ps1 -Release
```

The universal APK is written to `release/android/`. The first release build creates a dedicated signing key under `%LOCALAPPDATA%\SafeSend\signing`; preserve that directory because future Android updates must use the same key.

## Verification

Run the Rust unit tests and native end-to-end smoke test:

```powershell
npm run native:test
npm run native:smoke
npm run native:smoke:heuristics
```

Verify release hashes:

```powershell
Get-FileHash -Algorithm SHA256 .\release\windows\SafeSend-Desktop-Setup-0.1.0.exe
Get-FileHash -Algorithm SHA256 .\release\android\SafeSend-Android-0.1.0.apk
```

## How Codex and GPT-5.6 were used

SafeSend was built in Codex Desktop, using Codex as the working environment for repository inspection, multi-file implementation, terminal-driven builds, debugging, packaging, and release verification. Codex helped carry the same privacy behavior across three different integration surfaces instead of treating them as unrelated demos.

GPT-5.6 was used within the Codex workflow for the reasoning-heavy parts of the build: decomposing the existing Rampart JavaScript runtime into a reusable Rust core; designing the Win32 tray, clipboard, hotkey, and UI Automation behavior; designing the Android Accessibility Service with explicit exclusions and consent; reviewing cross-platform privacy boundaries; diagnosing compiler and packaging failures; and producing repeatable release scripts and test plans.

The final behavior was verified with real local builds rather than accepted from generated code alone. Examples include Rust unit and smoke tests, signed-APK verification, architecture inspection of the universal APK, checksum generation, Chrome extension package inspection, and manual Android accessibility-flow QA.

Neither Codex nor GPT-5.6 is called by SafeSend at runtime. End-user redaction happens locally with Rampart and deterministic safeguards.

## Privacy and security notes

- No SafeSend account is required.
- Protected text is processed locally.
- The Chrome extension loads its runtime and model assets from its own package.
- The Android app has no internet permission and does not take screenshots, monitor the clipboard, or retain a text history.
- The Windows app stores preferences under `%APPDATA%\SafeSend Desktop\settings.json`.
- Real secrets should never be used as test data.
