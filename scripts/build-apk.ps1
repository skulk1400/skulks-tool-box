<#
.SYNOPSIS
  Builds the STB Android APK from the shared web codebase on Windows (PowerShell 5.1 / 7+).

.EXAMPLE
  .\scripts\build-apk.ps1 -Configuration Debug -OpenFolder

.EXAMPLE
  .\scripts\build-apk.ps1 -Configuration Release -VersionName 0.1.1 -VersionCode 2

.OUTPUTS
  artifacts\android\stb-<versionName>-<debug|release>.apk (+ .sha256 + stb-apk-info.json)
  Release also writes artifacts\android\stb-release.apk when signed.
#>
[CmdletBinding()]
param(
  [ValidateSet('Debug', 'Release')]
  [string]$Configuration = 'Debug',

  [string]$VersionName = '',
  [int]$VersionCode = 0,

  [switch]$SkipWebBuild,
  [switch]$SkipVerify,
  [switch]$NoSync,
  [switch]$OpenFolder
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$Root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location $Root

function Write-Step([string]$Message) { Write-Host "[STB] $Message" -ForegroundColor Cyan }
function Write-WarnStb([string]$Message) { Write-Host "[STB] WARNING: $Message" -ForegroundColor Yellow }
function Get-StbFileHash([string]$Path) {
  $fs = [System.IO.File]::OpenRead($Path)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    return ([System.BitConverter]::ToString($sha.ComputeHash($fs))).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
    $fs.Dispose()
  }
}

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

function Get-BuildToolsSortKey([string]$Name) {
  if ($Name -match '^(\d+)(?:\.(\d+))?(?:\.(\d+))?') {
    $major = [int]$Matches[1]
    $minor = if ($Matches[2].Success) { [int]$Matches[2].Value } else { 0 }
    $patch = if ($Matches[3].Success) { [int]$Matches[3].Value } else { 0 }
    return ('{0:d6}.{1:d6}.{2:d6}' -f $major, $minor, $patch)
  }
  return '000000.000000.000000'
}

function Invoke-Checked([string]$FilePath, [string[]]$Arguments, [string]$What) {
  Write-Host "  > $FilePath $($Arguments -join ' ')" -ForegroundColor DarkGray
  & $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$What failed with exit code $LASTEXITCODE." }
}

# 1. Version source of truth: stb.version.json -> optional env -> explicit parameters.
$version = Get-Content -LiteralPath (Join-Path $Root 'stb.version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$vName = if ($VersionName) { $VersionName } elseif ($env:STB_VERSION_NAME) { [string]$env:STB_VERSION_NAME } else { [string]$version.versionName }
$vCode = if ($VersionCode -gt 0) { $VersionCode } elseif ($env:STB_VERSION_CODE) { [int]$env:STB_VERSION_CODE } else { [int]$version.versionCode }
if ($vName -notmatch '^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$') { throw "Invalid versionName '$vName'." }
if ($vCode -lt 1) { throw "versionCode must be >= 1 (got $vCode)." }

# 2. Toolchain checks.
$nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if ($null -eq $nodeCmd) { $nodeCmd = Get-Command node -ErrorAction SilentlyContinue }
if ($null -eq $nodeCmd) { throw 'Node.js 24+ is required. Install Node 24 LTS (see docs\WINDOWS-VSCODE.md) and restart VS Code.' }
$nodeVersion = [version]((& $nodeCmd.Source -v).TrimStart('v'))
if ($nodeVersion.Major -lt 24) { throw "Node >= 24 is required by Capacitor 9 / Vite 8 (found $($nodeVersion.ToString())). Run: nvm use 24" }

if (-not $SkipWebBuild) {
  $npmCmd = Join-Path (Split-Path -Parent $nodeCmd.Source) 'npm.cmd'
  if (-not (Test-Path -LiteralPath $npmCmd)) { $npmCmd = 'npm.cmd' }
  if (-not (Test-Path -LiteralPath (Join-Path $Root 'node_modules\.package-lock.json'))) {
    Write-Step 'Installing npm dependencies (npm ci)'
    Invoke-Checked $npmCmd @('ci') 'npm ci'
  }
}

# JDK 21: JAVA_HOME, Android Studio JBR, or javac on PATH.
if (-not $env:JAVA_HOME -or -not (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\javac.exe'))) {
  if ($env:ProgramFiles) {
    $studioJbr = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'
    if (Test-Path -LiteralPath (Join-Path $studioJbr 'bin\javac.exe')) {
      $env:JAVA_HOME = $studioJbr
      Write-Step "Using Android Studio JBR: $studioJbr"
    }
  }
}
if (-not $env:JAVA_HOME) { throw 'JDK 21 not found. Set JAVA_HOME to JDK 21 or install Android Studio (its jbr is auto-detected).' }

# Android SDK: env vars -> existing local.properties -> default Windows SDK path.
$androidDir = Join-Path $Root 'android'
$localProps = Join-Path $androidDir 'local.properties'
$sdkDir = $null
foreach ($candidate in @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT)) {
  if ($candidate -and (Test-Path -LiteralPath (Join-Path $candidate 'platform-tools'))) { $sdkDir = $candidate; break }
}
if (-not $sdkDir -and (Test-Path -LiteralPath $localProps)) {
  $line = Get-Content -LiteralPath $localProps | Where-Object { $_ -match '^\s*sdk\.dir\s*=' } | Select-Object -First 1
  if ($line) {
    $raw = ($line -replace '^\s*sdk\.dir\s*=\s*', '') -replace '\\:', ':' -replace '\\\\', '\'
    if (Test-Path -LiteralPath $raw) { $sdkDir = $raw }
  }
}
if (-not $sdkDir -and $env:LOCALAPPDATA) {
  $defaultSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
  if (Test-Path -LiteralPath (Join-Path $defaultSdk 'platform-tools')) { $sdkDir = $defaultSdk }
}
if (-not $sdkDir) {
  throw 'Android SDK not found. Install Android Studio SDK Platform 37 + Build-Tools, then set ANDROID_HOME (e.g. C:\Users\<you>\AppData\Local\Android\Sdk).'
}
$sdkDir = [System.IO.Path]::GetFullPath($sdkDir)
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = $sdkDir }
if (-not $env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT = $sdkDir }

# Write machine-local android/local.properties ONLY when absent or pointing at a missing SDK.
$needLocalProps = $true
if (Test-Path -LiteralPath $localProps) {
  $existingLine = Get-Content -LiteralPath $localProps | Where-Object { $_ -match '^\s*sdk\.dir\s*=' } | Select-Object -First 1
  if ($existingLine) {
    $existingPath = ($existingLine -replace '^\s*sdk\.dir\s*=\s*', '') -replace '\\:', ':' -replace '\\\\', '\'
    if (Test-Path -LiteralPath $existingPath) { $needLocalProps = $false }
  }
}
if ($needLocalProps) {
  $escapedSdk = $sdkDir.Replace('\', '\\').Replace(':', '\:')
  @("# Machine-local SDK path generated by scripts\build-apk.ps1 (gitignored).", "sdk.dir=$escapedSdk") |
    Set-Content -LiteralPath $localProps -Encoding ASCII
  Write-Step "Wrote machine-local android\local.properties -> $sdkDir"
}

# 3. Web verification + production bundle -> Capacitor sync.
$npm = Join-Path (Split-Path -Parent $nodeCmd.Source) 'npm.cmd'
if (-not (Test-Path -LiteralPath $npm)) { $npm = 'npm.cmd' }
if (-not $SkipWebBuild) {
  if (-not $SkipVerify) {
    Write-Step 'Verifying web app (typecheck, lint, unit tests)'
    Invoke-Checked $npm @('run', 'typecheck') 'TypeScript typecheck'
    Invoke-Checked $npm @('run', 'lint', '--', '--max-warnings=0') 'ESLint'
    Invoke-Checked $npm @('test') 'Vitest'
  }
  Write-Step "Building web bundle v$vName ($vCode)"
  Invoke-Checked $npm @('run', 'build') 'Vite production build'
}
if (-not $NoSync) {
  Write-Step 'Syncing dist/ and plugins into android/'
  Invoke-Checked $npm @('exec', '--', 'cap', 'sync', 'android') 'cap sync android'
}

# 4. Signing status (never echo passwords).
$keystoreFile = Join-Path $androidDir 'keystore.properties'
$signedRelease = $Configuration -eq 'Release' -and (Test-Path -LiteralPath $keystoreFile -PathType Leaf)
if ($Configuration -eq 'Release' -and -not $signedRelease) {
  Write-WarnStb 'android\keystore.properties not found: Gradle will produce an UNSIGNED release APK.'
  Write-WarnStb 'Unsigned APKs cannot be installed directly or published. Copy android\keystore.properties.example -> android\keystore.properties, or use -Configuration Debug for personal testing.'
}

# 5. Gradle assemble.
$task = if ($Configuration -eq 'Debug') { ':app:assembleDebug' } else { ':app:assembleRelease' }
Write-Step "Gradle $task (versionName=$vName, versionCode=$vCode, SDK=$sdkDir)"
Push-Location $androidDir
try {
  $gradlew = Join-Path $androidDir 'gradlew.bat'
  $gradleArgs = @($task, '--console=plain', "-PSTB_VERSION_NAME=$vName", "-PSTB_VERSION_CODE=$vCode")
  if ($env:CI -eq 'true') { $gradleArgs += '--no-daemon' }
  Invoke-Checked $gradlew $gradleArgs "Gradle $task"
} finally { Pop-Location }

# 6. Stage APK + integrity metadata under artifacts\android (gitignored).
$variantLower = $Configuration.ToLowerInvariant()
$apkDir = Join-Path $androidDir "app\build\outputs\apk\$variantLower"
$candidates = @()
if ($Configuration -eq 'Debug') {
  $candidates = @('app-debug.apk')
} else {
  $candidates = @('app-release.apk', 'app-release-unsigned.apk')
}
$builtApk = $null
foreach ($name in $candidates) {
  $p = Join-Path $apkDir $name
  if (Test-Path -LiteralPath $p -PathType Leaf) { $builtApk = $p; break }
}
if (-not $builtApk) { throw "Gradle finished but no APK was found in '$apkDir'." }

$isUnsigned = $builtApk.EndsWith('-unsigned.apk', [System.StringComparison]::OrdinalIgnoreCase)
$suffix = if ($isUnsigned) { 'release-unsigned' } else { $variantLower }
$outDir = Join-Path $Root 'artifacts\android'
if (-not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
$outName = "stb-$vName-$suffix.apk"
$outApk = Join-Path $outDir $outName
Copy-Item -LiteralPath $builtApk -Destination $outApk -Force
if ($Configuration -eq 'Release' -and -not $isUnsigned) {
  Copy-Item -LiteralPath $builtApk -Destination (Join-Path $outDir 'stb-release.apk') -Force
}

$sha = Get-StbFileHash $outApk
$size = (Get-Item -LiteralPath $outApk).Length
Write-Utf8NoBom "$outApk.sha256" "$sha  $outName`n"

$apksigner = Get-ChildItem -Path (Join-Path $sdkDir 'build-tools') -Directory -ErrorAction SilentlyContinue |
  Sort-Object { Get-BuildToolsSortKey $_.Name } -Descending |
  ForEach-Object { Join-Path $_.FullName 'apksigner.bat' } |
  Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
  Select-Object -First 1
$signatureInfo = 'not-checked'
if ($apksigner) {
  & $apksigner verify --print-certs $outApk 2>&1 | Out-Null
  $signatureInfo = if ($LASTEXITCODE -eq 0) { 'verified-by-apksigner' } else { 'unsigned-or-invalid' }
}

$infoPath = Join-Path $outDir "stb-$vName-$suffix.json"
$infoJson = [pscustomobject]@{
  appId = [string]$version.appId
  versionName = $vName
  versionCode = $vCode
  configuration = $Configuration
  fileName = $outName
  sizeBytes = [int64]$size
  sha256 = $sha
  signed = (-not $isUnsigned)
  signatureCheck = $signatureInfo
  builtAt = (Get-Date).ToUniversalTime().ToString('o')
} | ConvertTo-Json
Write-Utf8NoBom $infoPath ($infoJson + "`n")

Write-Host ''
Write-Step "APK ready: $outApk"
Write-Host ("  Size:    {0:N2} MiB ({1} bytes)" -f ($size / 1MB), $size)
Write-Host "  SHA-256: $sha"
Write-Host "  Info:    $infoPath"
if ($isUnsigned) { Write-WarnStb 'This APK is UNSIGNED. Sign it before installing or uploading to GitHub Releases.' }
if ($OpenFolder) { & explorer.exe "/select,`"$outApk`"" }
