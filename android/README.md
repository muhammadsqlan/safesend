# SafeSend for Android

SafeSend for Android is a native Java + Rust app. Its Accessibility Service checks editable text locally after the user pauses typing. When personal information is found, a small system overlay offers one-tap replacement and an eight-second Undo action.

## Privacy boundaries

- No internet permission.
- No screenshots, clipboard monitoring, or text history.
- Password, passcode, one-time-code, and payment fields are ignored.
- Text is processed on-device by the bundled Rampart model and Rust heuristics.
- The user must accept a prominent disclosure before Android's Accessibility settings open.

## Build

From the repository root in PowerShell:

```powershell
.\scripts\build-android.ps1
```

The script installs the required Rust Android targets, builds the native libraries for ARM64, ARMv7, and x86_64, then creates one universal APK in `release/android/`.

For a distributable, optimized APK with the stable `com.safesend.android` package name and a dedicated release signature:

```powershell
.\scripts\build-android.ps1 -Release
```

The first release build creates `%LOCALAPPDATA%\SafeSend\signing\safesend-android-release.p12` and stores its random password with Windows account encryption beside it. Back up the signing directory securely. Losing the signing key prevents publishing upgrades to existing installations.

Use `-SkipRust` when only Java or Android resources changed and the native libraries are already current.
