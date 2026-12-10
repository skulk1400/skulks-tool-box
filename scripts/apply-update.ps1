<#
.SYNOPSIS
  Applies an STB update ZIP from the Skulks Tool Box project root, with backup and rollback.

.EXAMPLE
  .\scripts\apply-update.ps1 -ZipPath "$HOME\Downloads\stb-update-0002-20261208T120000Z.zip"

.EXAMPLE
  .\scripts\apply-update.ps1 -Rollback ".stb\backups\stb-update-0002-20261208-120500"

.NOTES
  Compatible with Windows PowerShell 5.1 and PowerShell 7+.
  Never touches node_modules, dist, Gradle build output, android/local.properties,
  keystore.properties, *.jks / *.keystore, .env*, .git, or your on-device music library.
#>
[CmdletBinding(DefaultParameterSetName = 'Apply', SupportsShouldProcess = $true)]
param(
  [Parameter(ParameterSetName = 'Apply', Mandatory = $true, Position = 0)]
  [ValidateNotNullOrEmpty()]
  [string]$ZipPath,

  [Parameter(ParameterSetName = 'Rollback', Mandatory = $true)]
  [ValidateNotNullOrEmpty()]
  [string]$Rollback,

  [string]$ProjectRoot = (Get-Location).Path,

  # Run npm install when package.json / package-lock.json changed (default: on).
  [switch]$NoInstall,

  # Run `npm run verify` after applying.
  [switch]$Verify,

  # Allow baseBootstrap / updateId mismatch or an archive without stb-update.json.
  # Protected-path and traversal checks are NEVER bypassed by -Force.
  [switch]$Force
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Write-Step([string]$Message) { Write-Host "[STB] $Message" -ForegroundColor Cyan }
function Write-WarnStb([string]$Message) { Write-Host "[STB] WARNING: $Message" -ForegroundColor Yellow }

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

function Assert-ProjectRoot([string]$Root) {
  $full = [System.IO.Path]::GetFullPath($Root)
  foreach ($marker in @('stb.version.json', 'package.json', 'capacitor.config.ts', 'scripts\apply-update.ps1')) {
    if (-not (Test-Path -LiteralPath (Join-Path $full $marker) -PathType Leaf)) {
      throw "Not an STB project root: '$full' (missing $marker). Open the folder containing stb.version.json in VS Code and run from there."
    }
  }
  return $full
}

$script:ProtectedPrefixes = @(
  '.git/', 'node_modules/', 'dist/', 'coverage/', '.vercel/', 'artifacts/',
  '.stb/backups/', '.stb/tmp/', 'android/.gradle/', 'android/.idea/',
  'android/build/', 'android/app/build/', 'android/app/release/',
  'android/app/src/main/assets/public/', 'android/capacitor-cordova-android-plugins/'
)
$script:ProtectedExact = @(
  'android/local.properties', 'android/keystore.properties', 'keystore.properties',
  '.env', 'stb-update.json', 'public/releases.json'
)

function Test-ProtectedPath([string]$Rel) {
  $lower = $Rel.ToLowerInvariant()
  foreach ($prefix in $script:ProtectedPrefixes) {
    if ($lower.StartsWith($prefix, [System.StringComparison]::Ordinal)) { return "generated or VCS directory '$prefix'" }
  }
  foreach ($exact in $script:ProtectedExact) {
    if ($lower -eq $exact) { return "machine-local or manifest file '$exact'" }
  }
  $name = [System.IO.Path]::GetFileName($lower)
  if ($name -match '^\.env\.' -and $name -ne '.env.example') { return "local environment file '$name'" }
  if ($lower -match '\.(jks|keystore|pem|key|p12|pfx|apk|aab)$') { return "key material or binary package '$name'" }
  return $null
}

function Resolve-SafeRelativePath([string]$Raw) {
  if ([string]::IsNullOrWhiteSpace($Raw)) { throw 'Empty path in update manifest.' }
  if ($Raw.IndexOf([char]0) -ge 0) { throw 'Path contains a NUL character.' }
  $rel = $Raw.Replace('\', '/').Trim()
  if ($rel.StartsWith('/') -or $rel -match '^[A-Za-z]:' -or $rel.StartsWith('//')) {
    throw "Absolute or drive-qualified path is not allowed in an update: '$Raw'"
  }
  $parts = @($rel.Split('/') | Where-Object { $_ -ne '' -and $_ -ne '.' })
  if ($parts.Count -eq 0) { throw "Invalid path '$Raw'" }
  foreach ($part in $parts) {
    if ($part -eq '..' -or $part -match '[<>:"|?*]' -or [int][char]$part[0] -lt 32) {
      throw "Unsafe path segment '$part' in '$Raw'"
    }
    if ($part.EndsWith(' ') -or $part.EndsWith('.')) {
      throw "Windows-ambiguous trailing dot/space in '$Raw'"
    }
  }
  $normalized = [string]::Join('/', $parts)
  $reason = Test-ProtectedPath $normalized
  if ($null -ne $reason) { throw "Update refused to modify '$normalized' ($reason)." }
  return $normalized
}

function Assert-NoReparseTraversal([string]$Root, [string]$Rel) {
  $segments = $Rel.Split('/')
  $cursor = $Root
  for ($i = 0; $i -lt ($segments.Count - 1); $i++) {
    $cursor = Join-Path $cursor $segments[$i]
    if (Test-Path -LiteralPath $cursor) {
      $item = Get-Item -LiteralPath $cursor -Force
      if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Refusing to write through junction/symlink directory: '$cursor'"
      }
    }
  }
}

function Get-Sha256Hex([System.IO.Stream]$Stream) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash($Stream)
    return ([System.BitConverter]::ToString($hash)).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

function Write-FileAtomic([string]$Destination, [string]$SourceFile) {
  $parent = Split-Path -Parent $Destination
  if (-not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
  }
  $temp = "$Destination.stb-new-$([Guid]::NewGuid().ToString('N')).tmp"
  try {
    [System.IO.File]::Copy($SourceFile, $temp, $true)
    if (Test-Path -LiteralPath $Destination) {
      [System.IO.File]::Copy($temp, $Destination, $true)
    } else {
      [System.IO.File]::Move($temp, $Destination)
    }
  } finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
  }
}

function Remove-EmptyParents([string]$Root, [string]$FilePath) {
  $dir = Split-Path -Parent $FilePath
  while ($dir -and ([System.IO.Path]::GetFullPath($dir)).Length -gt $Root.Length) {
    if (-not (Test-Path -LiteralPath $dir)) { break }
    if (@(Get-ChildItem -LiteralPath $dir -Force | Select-Object -First 1).Count -gt 0) { break }
    Remove-Item -LiteralPath $dir -Force
    $dir = Split-Path -Parent $dir
  }
}

$Root = Assert-ProjectRoot $ProjectRoot

# ----------------------------- ROLLBACK MODE -----------------------------
if ($PSCmdlet.ParameterSetName -eq 'Rollback') {
  $backupDir = if ([System.IO.Path]::IsPathRooted($Rollback)) { $Rollback } else { Join-Path $Root $Rollback }
  $backupDir = [System.IO.Path]::GetFullPath($backupDir)
  $backupsRoot = [System.IO.Path]::GetFullPath((Join-Path $Root '.stb\backups'))
  if (-not $backupDir.StartsWith($backupsRoot + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Rollback folder must live under '$backupsRoot'."
  }
  $statePath = Join-Path $backupDir 'rollback.json'
  if (-not (Test-Path -LiteralPath $statePath -PathType Leaf)) { throw "No rollback.json in '$backupDir'." }
  $state = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
  $restored = 0
  foreach ($entry in @($state.entries)) {
    $rel = Resolve-SafeRelativePath ([string]$entry.path)
    Assert-NoReparseTraversal $Root $rel
    $dest = Join-Path $Root ($rel.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
    if ([bool]$entry.existed) {
      $saved = Join-Path $backupDir ('files\' + $rel.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
      if (-not (Test-Path -LiteralPath $saved -PathType Leaf)) { throw "Backup copy missing for '$rel'." }
      if ($PSCmdlet.ShouldProcess($rel, 'Restore previous file')) {
        Write-FileAtomic $dest $saved
        $restored++
      }
    } elseif (Test-Path -LiteralPath $dest -PathType Leaf) {
      if ($PSCmdlet.ShouldProcess($rel, 'Remove file added by rolled-back update')) {
        Remove-Item -LiteralPath $dest -Force
        Remove-EmptyParents $Root $dest
        $restored++
      }
    }
  }
  Write-Step "Rollback complete ($restored paths restored). Backup kept at: $backupDir"
  exit 0
}

# ------------------------------- APPLY MODE ------------------------------
$zipFull = if ([System.IO.Path]::IsPathRooted($ZipPath)) { [System.IO.Path]::GetFullPath($ZipPath) } else { [System.IO.Path]::GetFullPath((Join-Path (Get-Location).Path $ZipPath)) }
if (-not (Test-Path -LiteralPath $zipFull -PathType Leaf)) {
  throw "Update ZIP not found: '$zipFull'"
}

$versionInfo = Get-Content -LiteralPath (Join-Path $Root 'stb.version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$workDir = Join-Path $Root ('.stb\tmp\apply-' + [Guid]::NewGuid().ToString('N'))
# Staging + SHA-256 verification always run (even under -WhatIf); only project/backup mutations honor WhatIf.
New-Item -ItemType Directory -Path $workDir -Force -WhatIf:$false | Out-Null
$archive = [System.IO.Compression.ZipFile]::OpenRead($zipFull)

try {
  # Map archive entries with forward-slash names (tolerating PS 5.1 backslash archives).
  $entryMap = @{}
  $wrapperPrefix = $null
  foreach ($entry in $archive.Entries) {
    $rawName = $entry.FullName.Replace('\', '/')
    if ($rawName.EndsWith('/')) { continue }
    if ($rawName -match '(^|/)\.\.(/|$)' -or $rawName.StartsWith('/') -or $rawName -match '^[A-Za-z]:') {
      throw "Archive contains an unsafe entry name: '$($entry.FullName)'"
    }
    $entryMap[$rawName] = $entry
  }

  if (-not $entryMap.ContainsKey('stb-update.json')) {
    $candidates = @($entryMap.Keys | Where-Object { $_ -match '^[^/]+/stb-update\.json$' })
    if ($candidates.Count -eq 1) {
      $wrapperPrefix = ($candidates[0] -split '/')[0] + '/'
    }
  }

  $manifest = $null
  if ($null -ne $wrapperPrefix -or $entryMap.ContainsKey('stb-update.json')) {
    $manifestKey = if ($null -ne $wrapperPrefix) { $wrapperPrefix + 'stb-update.json' } else { 'stb-update.json' }
    $reader = New-Object System.IO.StreamReader($entryMap[$manifestKey].Open(), [System.Text.Encoding]::UTF8)
    try { $manifest = ($reader.ReadToEnd() | ConvertFrom-Json) } finally { $reader.Dispose() }
  }

  $operations = @()
  $manifestUpdateId = ''
  if ($null -ne $manifest) {
    if ([string](Get-Prop $manifest 'format') -ne 'stb-update' -or [int](Get-Prop $manifest 'schemaVersion') -ne 1) {
      throw 'Unsupported stb-update.json format (expected format=stb-update, schemaVersion=1).'
    }
    $baseBootstrap = [string](Get-Prop $manifest 'baseBootstrap')
    $projectBootstrap = [string](Get-Prop $versionInfo 'bootstrapId')
    if ($baseBootstrap -and $projectBootstrap -and $baseBootstrap -ne $projectBootstrap -and -not $Force) {
      throw "Update targets '$($manifest.baseBootstrap)' but project is '$($versionInfo.bootstrapId)'. Re-check the ZIP or pass -Force."
    }
    $manifestUpdateId = [string](Get-Prop $manifest 'updateId')
    if ($manifestUpdateId -and [string](Get-Prop $versionInfo 'lastUpdateId') -eq $manifestUpdateId -and -not $Force) {
      throw "Update '$($manifest.updateId)' is already recorded in stb.version.json. Pass -Force to reapply."
    }
    $seen = @{}
    foreach ($item in @($manifest.files)) {
      $rel = Resolve-SafeRelativePath ([string]$item.path)
      if ($seen.ContainsKey($rel)) { throw "Duplicate path in manifest: '$rel'" }
      $seen[$rel] = $true
      $action = ([string](Get-Prop $item 'action')).ToLowerInvariant()
      if ([string]::IsNullOrEmpty($action)) { $action = 'upsert' }
      $key = if ($null -ne $wrapperPrefix) { $wrapperPrefix + $rel } else { $rel }
      if ($action -eq 'upsert') {
        if (-not $entryMap.ContainsKey($key)) { throw "Manifest lists '$rel' but the ZIP has no payload for it." }
        $operations += [pscustomobject]@{ Path = $rel; Action = 'upsert'; Entry = $entryMap[$key]; Sha256 = ([string](Get-Prop $item 'sha256')).ToLowerInvariant() }
      } elseif ($action -eq 'delete') {
        $operations += [pscustomobject]@{ Path = $rel; Action = 'delete'; Entry = $null; Sha256 = '' }
      } else {
        throw "Unknown action '$action' for '$rel'."
      }
    }
  } else {
    if (-not $Force) {
      throw 'This ZIP has no stb-update.json manifest. Use an official STB update ZIP, or pass -Force to apply verified source files only.'
    }
    foreach ($key in ($entryMap.Keys | Sort-Object)) {
      $rel = Resolve-SafeRelativePath $key
      $operations += [pscustomobject]@{ Path = $rel; Action = 'upsert'; Entry = $entryMap[$key]; Sha256 = '' }
    }
  }

  if ($operations.Count -eq 0) { throw 'Update contains no file operations.' }
  if ($operations.Count -gt 4000) { throw "Update contains $($operations.Count) operations (limit 4000)." }

  # Stage + verify every payload BEFORE touching the working tree.
  $totalBytes = [int64]0
  foreach ($op in $operations) {
    Assert-NoReparseTraversal $Root $op.Path
    if ($op.Action -eq 'upsert') {
      $totalBytes += [int64]$op.Entry.Length
      if ($totalBytes -gt (200MB)) { throw 'Uncompressed update exceeds 200 MB safety limit.' }
      $stage = Join-Path $workDir ($op.Path.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
      $stageDir = Split-Path -Parent $stage
      if (-not (Test-Path -LiteralPath $stageDir)) { New-Item -ItemType Directory -Path $stageDir -Force -WhatIf:$false | Out-Null }
      $inStream = $op.Entry.Open()
      $outStream = [System.IO.File]::Create($stage)
      try {
        $inStream.CopyTo($outStream)
      } finally {
        $outStream.Dispose()
        $inStream.Dispose()
      }
      if ($op.Sha256) {
        $actual = Get-StbFileHash $stage
        if ($actual -ne $op.Sha256) {
          throw "SHA-256 mismatch for '$($op.Path)' (expected $($op.Sha256), got $actual). Nothing was changed."
        }
      }
      $op | Add-Member -NotePropertyName StagedFile -NotePropertyValue $stage
    }
  }

  if ($WhatIfPreference) {
    $previewId = if ($manifestUpdateId) { $manifestUpdateId } else { [System.IO.Path]::GetFileNameWithoutExtension($zipFull) }
    $verifyNote = if ($null -ne $manifest) { 'manifest SHA-256 verified' } else { 'no manifest; entries staged only' }
    Write-Step "WhatIf preview: $previewId ($($operations.Count) operations, $([Math]::Round($totalBytes / 1MB, 2)) MiB staged; $verifyNote)"
    foreach ($op in $operations) {
      $verb = if ($op.Action -eq 'upsert') { 'M' } else { 'D' }
      Write-Host "  [WhatIf] $verb $($op.Path)"
    }
    Write-Step 'WhatIf complete: no project files, backups, stb.version.json, npm install or -Verify runs were changed/started.'
    return
  }

  $updateId = if ($manifestUpdateId) { $manifestUpdateId } else { [System.IO.Path]::GetFileNameWithoutExtension($zipFull) }
  $updateId = ($updateId -replace '[^A-Za-z0-9_.-]', '_')
  $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
  $backupDir = Join-Path $Root ".stb\backups\$updateId-$stamp"
  $rollbackEntries = @()

  Write-Step "Applying $updateId ($($operations.Count) files) to $Root"
  foreach ($op in $operations) {
    $relOs = $op.Path.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
    $dest = Join-Path $Root $relOs
    $existed = Test-Path -LiteralPath $dest -PathType Leaf
    if ($existed) {
      $saved = Join-Path $backupDir ('files\' + $relOs)
      $savedDir = Split-Path -Parent $saved
      if (-not (Test-Path -LiteralPath $savedDir)) { New-Item -ItemType Directory -Path $savedDir -Force | Out-Null }
      [System.IO.File]::Copy($dest, $saved, $true)
    }
    $rollbackEntries += [pscustomobject]@{ path = $op.Path; existed = $existed; action = $op.Action }

    if ($op.Action -eq 'upsert') {
      if ($PSCmdlet.ShouldProcess($op.Path, 'Write updated file')) {
        Write-FileAtomic $dest $op.StagedFile
        Write-Host "  M $($op.Path)"
      }
    } else {
      if ($PSCmdlet.ShouldProcess($op.Path, 'Delete removed file')) {
        if ($existed) { Remove-Item -LiteralPath $dest -Force; Remove-EmptyParents $Root $dest }
        Write-Host "  D $($op.Path)"
      }
    }
  }

  if (-not $WhatIfPreference) {
    if (-not (Test-Path -LiteralPath $backupDir)) { New-Item -ItemType Directory -Path $backupDir -Force | Out-Null }
    $rollbackState = [pscustomobject]@{
      schemaVersion = 1
      updateId = $updateId
      zipName = [System.IO.Path]::GetFileName($zipFull)
      appliedAt = (Get-Date).ToUniversalTime().ToString('o')
      previousLastUpdateId = Get-Prop $versionInfo 'lastUpdateId'
      entries = $rollbackEntries
    }
    Write-Utf8NoBom (Join-Path $backupDir 'rollback.json') (($rollbackState | ConvertTo-Json -Depth 6) + "`n")

    if ($manifestUpdateId) {
      # Re-read stb.version.json AFTER file writes: an update may bump versionName/versionCode.
      # Merging onto the pre-apply $versionInfo snapshot would clobber the newly applied version.
      $versionPath = Join-Path $Root 'stb.version.json'
      $postVersion = if (Test-Path -LiteralPath $versionPath -PathType Leaf) {
        Get-Content -LiteralPath $versionPath -Raw -Encoding UTF8 | ConvertFrom-Json
      } else {
        $versionInfo
      }
      $postVersion | Add-Member -NotePropertyName lastUpdateId -NotePropertyValue $manifestUpdateId -Force
      $seqValue = Get-Prop $manifest 'sequence'
      if ($null -ne $seqValue -and [int]$seqValue -gt 0) {
        $postVersion | Add-Member -NotePropertyName updateSequence -NotePropertyValue ([int]$seqValue) -Force
      }
      Write-Utf8NoBom $versionPath (($postVersion | ConvertTo-Json -Depth 6) + "`n")
    }
  }

  $relBackup = $backupDir.Substring($Root.Length + 1)
  Write-Step "Applied $updateId. Backup: $relBackup"
  Write-Host "  Rollback command:" -ForegroundColor DarkGray
  Write-Host "  .\scripts\apply-update.ps1 -Rollback `"$relBackup`"" -ForegroundColor DarkGray

  $changedPaths = @($operations | ForEach-Object { $_.Path })
  $depsChanged = ($changedPaths -contains 'package.json') -or ($changedPaths -contains 'package-lock.json')
  if ($depsChanged -and -not $NoInstall) {
    Write-Step 'Dependencies changed: running npm install'
    Push-Location $Root
    try { & npm.cmd install; if ($LASTEXITCODE -ne 0) { throw "npm install failed ($LASTEXITCODE)." } } finally { Pop-Location }
  } elseif ($depsChanged) {
    Write-WarnStb 'package.json/lock changed; run `npm install` before building.'
  }

  if ($Verify) {
    Write-Step 'Running npm run verify'
    Push-Location $Root
    try { & npm.cmd run verify; if ($LASTEXITCODE -ne 0) { throw "npm run verify failed ($LASTEXITCODE). Your backup is at $relBackup" } } finally { Pop-Location }
  } else {
    Write-Host ''
    Write-Host 'Next commands (from project root):' -ForegroundColor Cyan
    if ($depsChanged -and $NoInstall) { Write-Host '  npm install' }
    Write-Host '  npm run verify'
    if ($changedPaths | Where-Object { $_ -like 'src/*' -or $_ -like 'public/*' -or $_ -eq 'index.html' -or $_ -eq 'vite.config.ts' }) {
      Write-Host '  npm run cap:sync        # if the Android APK should include this web change'
    }
  }
} finally {
  $archive.Dispose()
  if (Test-Path -LiteralPath $workDir) { Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue -WhatIf:$false }
}
