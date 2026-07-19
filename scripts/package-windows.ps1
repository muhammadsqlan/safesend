param(
  [string]$Version = "0.1.0",
  [switch]$RequireSigning
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$releaseRoot = Join-Path $root "release\windows"
$stageRoot = Join-Path $releaseRoot "staging"
$modelSource = Join-Path $root "models\nationaldesignstudio\rampart"
$modelStage = Join-Path $stageRoot "models\nationaldesignstudio\rampart"
$binary = Join-Path $root "native\target\release\safesend-desktop.exe"
$appExe = Join-Path $stageRoot "SafeSend Desktop.exe"
$icon = Join-Path $root "native\safesend_windows\resources\safesend.ico"
$installer = Join-Path $releaseRoot "SafeSend-Desktop-Setup-$Version.exe"
$checksum = "$installer.sha256"
$signScript = Join-Path $PSScriptRoot "sign-windows.ps1"
$hasSigningIdentity = [bool]($env:SAFESEND_SIGN_CERT_PATH -or $env:SAFESEND_SIGN_CERT_THUMBPRINT)

if ($RequireSigning -and -not $hasSigningIdentity) {
  throw "Production signing was required, but no SafeSend signing certificate is configured."
}

python (Join-Path $PSScriptRoot "create-windows-icon.py")
if ($LASTEXITCODE -ne 0) {
  throw "Windows icon generation failed."
}

Push-Location (Join-Path $root "native")
try {
  cargo +stable-x86_64-pc-windows-gnu build --release -p safesend_windows
  if ($LASTEXITCODE -ne 0) {
    throw "Native Windows release build failed."
  }
} finally {
  Pop-Location
}

if (-not (Test-Path -LiteralPath (Join-Path $modelSource "onnx\model_q4.onnx"))) {
  throw "Rampart model bundle is incomplete."
}

if (Test-Path -LiteralPath $stageRoot) {
  $resolvedRelease = [IO.Path]::GetFullPath($releaseRoot)
  $resolvedStage = [IO.Path]::GetFullPath($stageRoot)
  if (-not $resolvedStage.StartsWith($resolvedRelease, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to clear staging outside the Windows release directory."
  }
  Remove-Item -LiteralPath $resolvedStage -Recurse -Force
}

New-Item -ItemType Directory -Force -Path $modelStage | Out-Null
Copy-Item -LiteralPath $binary -Destination $appExe
Copy-Item -Path (Join-Path $modelSource "*") -Destination $modelStage -Recurse -Force

$readme = @"
SafeSend Desktop $Version

SafeSend stays in the Windows notification area and processes text locally.

Hotkeys:
- Ctrl+Alt+R: redact clipboard
- Ctrl+Alt+V: redact clipboard and paste
- Ctrl+Alt+Shift+R: enable or disable SafeSend

Use the tray menu to enable inline assist, launch at login, or quit SafeSend.
Privacy policy: https://safesend.pages.dev/privacy.html
"@
Set-Content -LiteralPath (Join-Path $stageRoot "README.txt") -Value $readme -Encoding utf8

if ($hasSigningIdentity) {
  & $signScript -FilePath $appExe
} elseif ($RequireSigning) {
  throw "Signing was required but the application executable was not signed."
} else {
  Write-Warning "No trusted signing certificate is configured; building an unsigned installer."
}

$makensis = Get-Command makensis.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $makensis) {
  $cacheRoot = Join-Path $env:LOCALAPPDATA "electron-builder\Cache"
  $makensis = Get-ChildItem -LiteralPath $cacheRoot -Recurse -Filter makensis.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.DirectoryName -notmatch '\\Bin$' } |
    Sort-Object FullName -Descending |
    Select-Object -First 1
}
if (-not $makensis) {
  throw "makensis.exe was not found. Install NSIS or run npm install to populate electron-builder's tool cache."
}

New-Item -ItemType Directory -Force -Path $releaseRoot | Out-Null
if (Test-Path -LiteralPath $installer) {
  Remove-Item -LiteralPath $installer -Force
}

& $makensis.FullName "/DVERSION=$Version" "/DSTAGE_DIR=$stageRoot" "/DOUTPUT_FILE=$installer" "/DAPP_ICON=$icon" (Join-Path $PSScriptRoot "windows-installer.nsi")
if ($LASTEXITCODE -ne 0) {
  throw "NSIS installer build failed with exit code $LASTEXITCODE."
}

if ($hasSigningIdentity) {
  & $signScript -FilePath $installer
} elseif ($RequireSigning) {
  throw "Signing was required but the installer was not signed."
}

$hash = Get-FileHash -LiteralPath $installer -Algorithm SHA256
Set-Content -LiteralPath $checksum -Value "$($hash.Hash)  $([IO.Path]::GetFileName($installer))" -Encoding ascii

$artifact = Get-Item -LiteralPath $installer
Write-Output "Created $($artifact.FullName)"
Write-Output ("Installer size: {0:N2} MiB" -f ($artifact.Length / 1MB))
Write-Output "SHA256: $($hash.Hash)"
