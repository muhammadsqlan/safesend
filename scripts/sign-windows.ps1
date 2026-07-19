param(
  [Parameter(Mandatory = $true)]
  [string]$FilePath,
  [string]$CertificatePath = $env:SAFESEND_SIGN_CERT_PATH,
  [string]$CertificateThumbprint = $env:SAFESEND_SIGN_CERT_THUMBPRINT,
  [string]$CertificatePassword = $env:SAFESEND_SIGN_CERT_PASSWORD,
  [string]$TimestampUrl = "http://timestamp.digicert.com"
)

$ErrorActionPreference = "Stop"

$resolvedFile = (Resolve-Path -LiteralPath $FilePath).Path
$signTool = Get-Command signtool.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $signTool) {
  $kitsRoot = Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\bin"
  $signTool = Get-ChildItem -LiteralPath $kitsRoot -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\signtool\.exe$' } |
    Sort-Object FullName -Descending |
    Select-Object -First 1
}
if (-not $signTool) {
  throw "signtool.exe was not found. Install the Windows SDK signing tools."
}

$arguments = @("sign", "/fd", "SHA256", "/td", "SHA256", "/tr", $TimestampUrl)
if ($CertificatePath) {
  $resolvedCertificate = (Resolve-Path -LiteralPath $CertificatePath).Path
  $arguments += @("/f", $resolvedCertificate)
  if ($CertificatePassword) {
    $arguments += @("/p", $CertificatePassword)
  }
} elseif ($CertificateThumbprint) {
  $arguments += @("/sha1", $CertificateThumbprint)
} else {
  throw "Set SAFESEND_SIGN_CERT_PATH or SAFESEND_SIGN_CERT_THUMBPRINT before signing."
}
$arguments += $resolvedFile

& $signTool.Source @arguments
if ($LASTEXITCODE -ne 0) {
  throw "signtool failed with exit code $LASTEXITCODE"
}

& $signTool.Source verify /pa /v $resolvedFile
if ($LASTEXITCODE -ne 0) {
  throw "Signature verification failed with exit code $LASTEXITCODE"
}
