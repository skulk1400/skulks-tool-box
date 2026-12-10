<#
.SYNOPSIS
  Packs a verifiable STB update ZIP (stb-update-000N-<UTC>.zip + stb-update.json).

.EXAMPLE
  # Pack all tracked modifications/deletions + untracked non-ignored files since HEAD:
  .\scripts\new-update.ps1 -Summary "Fix queue reorder and add tests"

.EXAMPLE
  # Pack an explicit file list:
  .\scripts\new-update.ps1 -Files "src\app\AppShell.tsx","src\styles.css" -Deleted "src\old.ts"
#>
[CmdletBinding()]
param(
  [string[]]$Files = @(),
  [string[]]$Deleted = @(),
  [string]$BaseRef = 'HEAD',
  [int]$Sequence = 0,
  [string]$Summary = 'STB source update',
  [string]$OutputDirectory = 'artifacts\updates',
  [string]$ProjectRoot = (Get-Location).Path
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Root = [System.IO.Path]::GetFullPath($ProjectRoot)
$versionPath = Join-Path $Root 'stb.version.json'
if (-not (Test-Path -LiteralPath $versionPath -PathType Leaf)) { throw 'Run from the STB project root (missing stb.version.json).' }
$version = Get-Content -LiteralPath $versionPath -Raw -Encoding UTF8 | ConvertFrom-Json

function Get-Prop($Obj, [string]$Name) {
  if ($null -eq $Obj) { return $null }
  $prop = $Obj.PSObject.Properties[$Name]
  if ($null -eq $prop) { return $null }
  return $prop.Value
}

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


if ($Sequence -le 0) {
  $current = 1
  if ($null -ne (Get-Prop $version 'updateSequence')) { $current = [int](Get-Prop $version 'updateSequence') }
  $Sequence = $current + 1
}
$updateId = 'stb-update-{0:d4}' -f $Sequence
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')

$upsert = New-Object System.Collections.Generic.List[string]
$delete = New-Object System.Collections.Generic.List[string]

if ($Files.Count -eq 0 -and $Deleted.Count -eq 0) {
  $git = Get-Command git.exe -ErrorAction SilentlyContinue
  if ($null -eq $git) { $git = Get-Command git -ErrorAction Stop }
  Push-Location $Root
  try {
    $modified = @(& $git.Source diff --name-only --diff-filter=ACMR $BaseRef --)
    $removed = @(& $git.Source diff --name-only --diff-filter=D $BaseRef --)
    $untracked = @(& $git.Source ls-files --others --exclude-standard)
    if ($LASTEXITCODE -ne 0) { throw 'git diff failed. Pass -Files explicitly if this folder is not a git checkout.' }
    foreach ($f in @($modified + $untracked)) { if ($f) { $upsert.Add($f.Replace('\', '/')) } }
    foreach ($f in $removed) { if ($f) { $delete.Add($f.Replace('\', '/')) } }
  } finally { Pop-Location }
} else {
  foreach ($f in $Files) { if ($f) { $upsert.Add($f.Replace('\', '/')) } }
  foreach ($f in $Deleted) { if ($f) { $delete.Add($f.Replace('\', '/')) } }
}

# Reuse apply-update.ps1's path policy by dot-sourcing nothing; enforce the same deny list here.
function Normalize-StbPath([string]$Rel) {
  $rel2 = $Rel.Replace('\', '/').TrimStart('/')
  if ([string]::IsNullOrWhiteSpace($rel2) -or $rel2 -match '(^|/)\.\.(/|$)' -or $rel2 -match '^[A-Za-z]:') { throw "Unsafe path '$Rel'" }
  $lower = $rel2.ToLowerInvariant()
  if ($lower -match '^(node_modules|dist|\.git|artifacts|coverage|\.stb)/' -or $lower -match '^android/(\.gradle|build|app/build|app/release|app/src/main/assets/public|capacitor-cordova-android-plugins)/' -or $lower -eq 'android/local.properties' -or $lower -match '(^|/)keystore\.properties$' -or $lower -match '\.(jks|keystore|pem|key|p12|pfx|apk|aab)$' -or ($lower -match '(^|/)\.env' -and $lower -ne '.env.example')) {
    throw "Refusing to pack local/generated/secret file '$Rel'"
  }
  if ($lower -eq 'stb-update.json' -or $lower -eq 'public/releases.json') {
    throw "Refusing to pack '$Rel' (stb-update.json is generated per ZIP; CI owns public/releases.json)."
  }
  return $rel2
}

$outDir = if ([System.IO.Path]::IsPathRooted($OutputDirectory)) { $OutputDirectory } else { Join-Path $Root $OutputDirectory }
if (-not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }
$zipName = "$updateId-$stamp.zip"
$zipPath = Join-Path $outDir $zipName
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }

$manifestFiles = @()
$uniqueUpsert = @($upsert | ForEach-Object { Normalize-StbPath $_ } | Sort-Object -Unique)
$uniqueDelete = @($delete | ForEach-Object { Normalize-StbPath $_ } | Sort-Object -Unique)
if ($uniqueUpsert.Count -eq 0 -and $uniqueDelete.Count -eq 0) { throw 'No changed files found to pack.' }

$stream = [System.IO.File]::Open($zipPath, [System.IO.FileMode]::CreateNew)
$zip = New-Object System.IO.Compression.ZipArchive($stream, [System.IO.Compression.ZipArchiveMode]::Create, $false)
try {
  foreach ($rel in $uniqueUpsert) {
    $full = Join-Path $Root ($rel.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { throw "File to pack does not exist: '$rel'" }
    if ($uniqueDelete -contains $rel) { throw "Path '$rel' is listed as both upsert and delete." }
    $hash = Get-StbFileHash $full
    $info = Get-Item -LiteralPath $full
    # Forward-slash entry name on every OS (Compress-Archive on PS 5.1 emits backslashes).
    $entry = $zip.CreateEntry($rel, [System.IO.Compression.CompressionLevel]::Optimal)
    $entry.LastWriteTime = $info.LastWriteTime
    $in = [System.IO.File]::OpenRead($full)
    $out = $entry.Open()
    try { $in.CopyTo($out) } finally { $out.Dispose(); $in.Dispose() }
    $manifestFiles += [pscustomobject]@{ path = $rel; action = 'upsert'; sha256 = $hash; size = [int64]$info.Length }
  }
  foreach ($rel in $uniqueDelete) {
    $manifestFiles += [pscustomobject]@{ path = $rel; action = 'delete' }
  }

  $manifest = [pscustomobject]@{
    format = 'stb-update'
    schemaVersion = 1
    updateId = $updateId
    sequence = $Sequence
    baseBootstrap = ($(if (Get-Prop $version 'bootstrapId') { [string](Get-Prop $version 'bootstrapId') } else { 'stb-bootstrap-0001' }))
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
    summary = $Summary
    appVersion = [pscustomobject]@{ versionName = [string]$version.versionName; versionCode = [int]$version.versionCode }
    files = $manifestFiles
  }
  $json = $manifest | ConvertTo-Json -Depth 6
  $mEntry = $zip.CreateEntry('stb-update.json', [System.IO.Compression.CompressionLevel]::Optimal)
  $writer = New-Object System.IO.StreamWriter($mEntry.Open(), (New-Object System.Text.UTF8Encoding($false)))
  try { $writer.Write($json) } finally { $writer.Dispose() }
} finally {
  $zip.Dispose()
  $stream.Dispose()
}

$zipHash = Get-StbFileHash $zipPath
Write-Utf8NoBom "$zipPath.sha256" "$zipHash  $zipName`n"

Write-Host "[STB] Created $zipPath ($($uniqueUpsert.Count) upsert, $($uniqueDelete.Count) delete)" -ForegroundColor Green
Write-Host "[STB] ZIP SHA-256: $zipHash"
Write-Host ''
Write-Host 'Recipient command (run from STB project root):' -ForegroundColor Cyan
Write-Host "  .\scripts\apply-update.ps1 -ZipPath `"`$HOME\Downloads\$zipName`""
