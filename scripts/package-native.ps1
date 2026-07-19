param(
  [string]$Version = "0.1.0"
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$binary = Join-Path $root "native\target\release\safesend-desktop.exe"
$modelSource = Join-Path $root "models\nationaldesignstudio\rampart"
$packageRoot = Join-Path $root "release\native\SafeSendDesktop"
$packageModel = Join-Path $packageRoot "models\nationaldesignstudio\rampart"
$zipPath = Join-Path $root "release\native\safesend-desktop-$Version-windows-x64.zip"

if (-not (Test-Path $binary)) {
  throw "Native release binary not found. Run npm run native:build first."
}

if (-not (Test-Path (Join-Path $modelSource "onnx\model_q4.onnx"))) {
  throw "Rampart model bundle is incomplete."
}

if (Test-Path $packageRoot) {
  Remove-Item -LiteralPath $packageRoot -Recurse -Force
}

New-Item -ItemType Directory -Force $packageModel | Out-Null
Copy-Item -LiteralPath $binary -Destination (Join-Path $packageRoot "safesend-desktop.exe")
Copy-Item -Path (Join-Path $modelSource "*") -Destination $packageModel -Recurse -Force

$readme = @"
SafeSend Desktop $Version

Run safesend-desktop.exe. SafeSend stays in the Windows notification area.

Hotkeys:
- Ctrl+Alt+R: redact clipboard
- Ctrl+Alt+V: redact clipboard and paste
- Ctrl+Alt+Shift+R: enable or disable SafeSend

All text processing and model inference run locally.
"@
Set-Content -LiteralPath (Join-Path $packageRoot "README.txt") -Value $readme -Encoding ASCII

if (Test-Path $zipPath) {
  Remove-Item -LiteralPath $zipPath -Force
}
Compress-Archive -Path (Join-Path $packageRoot "*") -DestinationPath $zipPath -CompressionLevel Optimal

$zip = Get-Item $zipPath
Write-Output "Created $($zip.FullName)"
Write-Output ("ZIP size: {0:N2} MiB" -f ($zip.Length / 1MB))
