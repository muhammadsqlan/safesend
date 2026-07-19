param(
    [string]$NdkVersion = "27.1.12297006",
    [switch]$SkipRust,
    [switch]$Release
)

$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$androidRoot = Join-Path $repoRoot "android"
$nativeRoot = Join-Path $repoRoot "native"
$sdkRoot = $env:ANDROID_SDK_ROOT
if ([string]::IsNullOrWhiteSpace($sdkRoot)) {
    $sdkRoot = $env:ANDROID_HOME
}
if ([string]::IsNullOrWhiteSpace($sdkRoot) -or -not (Test-Path -LiteralPath $sdkRoot)) {
    throw "Android SDK not found. Set ANDROID_SDK_ROOT or ANDROID_HOME."
}

$ndkRoot = Join-Path $sdkRoot "ndk\$NdkVersion"
if (-not (Test-Path -LiteralPath $ndkRoot)) {
    throw "Android NDK $NdkVersion was not found at $ndkRoot."
}

if (-not $SkipRust) {
    $rustTargets = @(
        @{ Rust = "aarch64-linux-android"; Abi = "arm64-v8a"; Clang = "aarch64-linux-android26-clang.cmd"; Env = "AARCH64_LINUX_ANDROID" },
        @{ Rust = "armv7-linux-androideabi"; Abi = "armeabi-v7a"; Clang = "armv7a-linux-androideabi26-clang.cmd"; Env = "ARMV7_LINUX_ANDROIDEABI" },
        @{ Rust = "x86_64-linux-android"; Abi = "x86_64"; Clang = "x86_64-linux-android26-clang.cmd"; Env = "X86_64_LINUX_ANDROID" }
    )

    $rustToolchain = "stable-x86_64-pc-windows-gnu"
    $installedTargets = rustup target list --installed --toolchain $rustToolchain
    foreach ($target in $rustTargets) {
        if ($installedTargets -notcontains $target.Rust) {
            rustup target add $target.Rust --toolchain $rustToolchain
        }
    }

    $toolchainBin = Join-Path $ndkRoot "toolchains\llvm\prebuilt\windows-x86_64\bin"
    Push-Location $nativeRoot
    try {
        foreach ($target in $rustTargets) {
            $linker = Join-Path $toolchainBin $target.Clang
            if (-not (Test-Path -LiteralPath $linker)) {
                throw "NDK linker not found: $linker"
            }
            Set-Item -Path "Env:CARGO_TARGET_$($target.Env)_LINKER" -Value $linker
            cargo +stable-x86_64-pc-windows-gnu build `
                --package safesend_android `
                --release `
                --target $target.Rust

            $sourceLibrary = Join-Path $nativeRoot "target\$($target.Rust)\release\libsafesend_android.so"
            $destinationDirectory = Join-Path $androidRoot "app\src\main\jniLibs\$($target.Abi)"
            New-Item -ItemType Directory -Path $destinationDirectory -Force | Out-Null
            Copy-Item -LiteralPath $sourceLibrary -Destination (Join-Path $destinationDirectory "libsafesend_android.so") -Force
        }
    } finally {
        Pop-Location
    }
}

$gradleWrapper = Join-Path $androidRoot "gradlew.bat"
$gradleTask = if ($Release) { "assembleRelease" } else { "assembleDebug" }
if (Test-Path -LiteralPath $gradleWrapper) {
    & $gradleWrapper --no-daemon -p $androidRoot $gradleTask
} else {
    $gradleBat = Get-ChildItem -Path "$env:USERPROFILE\.gradle\wrapper\dists\gradle-8.11.1-bin\*\gradle-8.11.1\bin\gradle.bat" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $gradleBat) {
        throw "Gradle 8.11.1 was not found in the local wrapper cache."
    }
    & $gradleBat.FullName --no-daemon -p $androidRoot $gradleTask
}

$builtApk = if ($Release) {
    Join-Path $androidRoot "app\build\outputs\apk\release\app-release-unsigned.apk"
} else {
    Join-Path $androidRoot "app\build\outputs\apk\debug\app-debug.apk"
}
if (-not (Test-Path -LiteralPath $builtApk)) {
    throw "Gradle completed without producing $builtApk"
}
$releaseDirectory = Join-Path $repoRoot "release\android"
New-Item -ItemType Directory -Path $releaseDirectory -Force | Out-Null
$releaseApk = Join-Path $releaseDirectory "SafeSend-Android-0.1.0.apk"

if ($Release) {
    $signingDirectory = Join-Path $env:LOCALAPPDATA "SafeSend\signing"
    $keystore = Join-Path $signingDirectory "safesend-android-release.p12"
    $passwordFile = Join-Path $signingDirectory "safesend-android-release-password.xml"
    New-Item -ItemType Directory -Path $signingDirectory -Force | Out-Null

    if (-not (Test-Path -LiteralPath $keystore)) {
        $signingPassword = [Guid]::NewGuid().ToString("N") + [Guid]::NewGuid().ToString("N")
        $securePassword = ConvertTo-SecureString $signingPassword -AsPlainText -Force
        $securePassword | Export-Clixml -LiteralPath $passwordFile
        & keytool.exe -genkeypair `
            -alias safesend `
            -keyalg RSA `
            -keysize 4096 `
            -sigalg SHA256withRSA `
            -validity 10000 `
            -dname "CN=SafeSend, OU=Mobile, O=SafeSend, C=US" `
            -keystore $keystore `
            -storetype PKCS12 `
            -storepass $signingPassword `
            -keypass $signingPassword `
            -noprompt
        if ($LASTEXITCODE -ne 0) {
            throw "Android release keystore generation failed."
        }
        Write-Output "Created Android release signing key: $keystore"
    } else {
        if (-not (Test-Path -LiteralPath $passwordFile)) {
            throw "The Android keystore exists but its encrypted password file is missing: $passwordFile"
        }
        $securePassword = Import-Clixml -LiteralPath $passwordFile
        $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
        try {
            $signingPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
        }
    }

    $buildTools = Get-ChildItem -Path (Join-Path $sdkRoot "build-tools") -Directory |
        Sort-Object { [version]$_.Name } -Descending |
        Select-Object -First 1
    $apkSigner = Join-Path $buildTools.FullName "apksigner.bat"
    if (-not (Test-Path -LiteralPath $apkSigner)) {
        throw "apksigner was not found in the Android SDK build-tools directory."
    }

    $env:SAFESEND_ANDROID_SIGNING_PASSWORD = $signingPassword
    try {
        & $apkSigner sign `
            --ks $keystore `
            --ks-key-alias safesend `
            --ks-pass env:SAFESEND_ANDROID_SIGNING_PASSWORD `
            --key-pass env:SAFESEND_ANDROID_SIGNING_PASSWORD `
            --out $releaseApk `
            $builtApk
        if ($LASTEXITCODE -ne 0) {
            throw "APK signing failed."
        }
    } finally {
        Remove-Item Env:SAFESEND_ANDROID_SIGNING_PASSWORD -ErrorAction SilentlyContinue
        $signingPassword = $null
    }
} else {
    Copy-Item -LiteralPath $builtApk -Destination $releaseApk -Force
}

$apk = Get-Item -LiteralPath $releaseApk
$hash = Get-FileHash -LiteralPath $releaseApk -Algorithm SHA256
Write-Output "APK: $($apk.FullName)"
Write-Output "Size: $([Math]::Round($apk.Length / 1MB, 2)) MiB"
Write-Output "SHA256: $($hash.Hash)"
