# SafeSend Desktop Native

Rust-only Windows desktop app for local SafeSend/Rampart redaction.

## Layout

- `safesend_core`: local redaction engine, settings schema, scan/protect API.
- `safesend_windows`: Win32 tray app, hotkeys, clipboard, UI Automation inline assist.
- `../models/nationaldesignstudio/rampart`: bundled National Design Studio Rampart model assets plus `onnxruntime.dll`.

## Build

Install Rust for Windows first:

```powershell
winget install Rustlang.Rustup
winget install MartinStorsjo.LLVM-MinGW.UCRT
rustup toolchain install stable-x86_64-pc-windows-gnu
```

Then build:

```powershell
cd "C:\Users\Asif Computer\Documents\Rampart\native"
cargo +stable-x86_64-pc-windows-gnu build --release -p safesend_windows
```

The executable will be:

```text
native\target\release\safesend-desktop.exe
```

Create the portable Windows ZIP:

```powershell
cd "C:\Users\Asif Computer\Documents\Rampart"
npm run native:package
```

## Smoke Commands

```powershell
cargo run -p safesend_windows -- --smoke
cargo run -p safesend_windows -- --smoke --heuristics-only
"My SSN is 472-81-0094" | cargo run -p safesend_windows -- --redact-stdin --heuristics-only
```

Release builds use `--smoke-output <path>` to capture the result from the Windows GUI subsystem.

The core loads ONNX Runtime dynamically from `models\nationaldesignstudio\rampart\onnxruntime.dll`.
For development you can override that path with `SAFESEND_ONNXRUNTIME_DLL`.

## Behavior

- `Ctrl+Alt+R`: redact clipboard.
- `Ctrl+Alt+V`: redact clipboard and paste.
- `Ctrl+Alt+Shift+R`: enable/disable SafeSend.
- Tray menu exposes enable/disable, inline assist, redaction actions, settings folder, restart, and quit.
- Inline assist uses Windows UI Automation and intentionally ignores browser processes so the Chrome extension owns web text boxes.

Settings live at:

```text
%APPDATA%\SafeSend Desktop\settings.json
```
