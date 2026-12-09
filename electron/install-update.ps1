param([Parameter(Mandatory = $true)][string]$TransactionFile, [switch]$Launch)
$ErrorActionPreference = 'Stop'
if ($Launch) {
  $helper = [IO.Path]::GetFullPath($PSCommandPath)
  $journal = [IO.Path]::GetFullPath($TransactionFile)
  $workingDirectory = [IO.Path]::GetDirectoryName($journal)
  if ([IO.Path]::GetDirectoryName($helper) -ne $workingDirectory -or
      [IO.Path]::GetFileName($helper) -ne 'install-update.ps1' -or
      [IO.Path]::GetFileName($journal) -ne 'transaction.json') { throw 'Invalid update launcher' }
  $executable = [IO.Path]::Combine($PSHOME, 'powershell.exe')
  $command = '"{0}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{1}" -TransactionFile "{2}"' -f $executable, $helper, $journal
  $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
  $created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine = $command; CurrentDirectory = $workingDirectory; ProcessStartupInformation = $startup
  }
  if ($created.ReturnValue -ne 0 -or $created.ProcessId -le 0) { throw 'Cannot start update helper' }
  exit 0
}
$transaction = [IO.File]::ReadAllText($TransactionFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
$target = [IO.Path]::GetFullPath($transaction.target)
$stage = [IO.Path]::GetFullPath($transaction.stage)
$parent = [IO.Path]::GetDirectoryName($target)
$work = [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($TransactionFile))
if ($transaction.schema -ne 1 -or $transaction.token -notmatch '^[a-f0-9-]{36}$' -or
    $target -eq [IO.Path]::GetPathRoot($target) -or
    [IO.Path]::GetDirectoryName($stage) -ne $parent -or
    [IO.Path]::GetFileName($stage) -notlike '.pdf-update-*' -or
    $transaction.backup -ne "$target.backup-$($transaction.token)" -or
    $transaction.failed -ne "$target.failed-$($transaction.token)" -or
    $transaction.health -ne [IO.Path]::Combine($work, 'healthy.json') -or
    $transaction.status -ne [IO.Path]::Combine($work, 'result.json')) { throw 'Invalid update transaction' }

$encoding = New-Object Text.UTF8Encoding($false)
$child = $null
$healthy = $false

$newFiles = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
$newDirs = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach ($entry in $transaction.files) {
  [void]$newFiles.Add([string]$entry)
  $parts = ([string]$entry).Split('/')
  $prefix = ''
  for ($i = 0; $i -lt ($parts.Length - 1); $i++) {
    $prefix = if ($prefix) { "$prefix/$($parts[$i])" } else { $parts[$i] }
    [void]$newDirs.Add($prefix)
  }
}
$previousFiles = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
if ($transaction.PSObject.Properties['previousFiles'] -and $transaction.previousFiles) {
  foreach ($entry in $transaction.previousFiles) {
    [void]$previousFiles.Add([string]$entry)
  }
}

function Write-State([string]$phase, [string]$message = '', $cleanupComplete = $null) {
  $result = @{ phase = $phase; token = $transaction.token; version = $transaction.version; message = $message; helperPid = $PID }
  if ($child) { $result.pid = $child.Id }
  if ($null -ne $cleanupComplete) { $result.cleanupComplete = [bool]$cleanupComplete }
  [IO.File]::WriteAllText($transaction.status, ($result | ConvertTo-Json -Compress), $encoding)
}

function Move-Directory([string]$source, [string]$destination) {
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    try { [IO.Directory]::Move($source, $destination); return }
    catch { if ($attempt -eq 39) { throw }; [Threading.Thread]::Sleep(250) }
  }
}

function Start-Viewer([bool]$checkHealth) {
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = [IO.Path]::Combine($target, 'PDF Cross Probe.exe')
  $info.WorkingDirectory = $target
  $info.UseShellExecute = $false
  $info.EnvironmentVariables.Remove('ELECTRON_RUN_AS_NODE')
  $arguments = "--user-data-dir=`"$($transaction.userData)`""
  if ($checkHealth) { $arguments += " --update-health=`"$($transaction.health)`" --update-token=$($transaction.token)" }
  $info.Arguments = $arguments
  return [Diagnostics.Process]::Start($info)
}

function Preserve-LocalFiles([string]$directory, [string]$relative = '') {
  foreach ($item in Get-ChildItem -LiteralPath $directory -Force) {
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Portable directory contains a link' }
    $name = if ($relative) { "$relative/$($item.Name)" } else { $item.Name }
    if ($item.PSIsContainer) {
      if ($newFiles.Contains($name)) { throw "Local directory conflicts with update file: $name" }
      Preserve-LocalFiles $item.FullName $name
    }
    elseif (-not $newFiles.Contains($name) -and -not $previousFiles.Contains($name)) {
      if ($newDirs.Contains($name)) { throw "Local file conflicts with update directory: $name" }
      $destination = [IO.Path]::Combine($stage, $name.Replace('/', [IO.Path]::DirectorySeparatorChar))
      if (Test-Path -LiteralPath $destination) { throw "Local file conflicts with update path: $name" }
      [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination)) | Out-Null
      [IO.File]::Copy($item.FullName, $destination, $false)
    }
  }
}

function Clean-TempDirectories {
  $ok = $true
  try { if (Test-Path -LiteralPath $transaction.failed) { Remove-Item -LiteralPath $transaction.failed -Recurse -Force -ErrorAction Stop } } catch { $ok = $false }
  try { if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction Stop } } catch { $ok = $false }
  return $ok
}

try {
  if (Test-Path -LiteralPath $transaction.backup) {
    $prior = $null
    try { $prior = [IO.File]::ReadAllText($transaction.status, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch {}
    if ($prior.phase -eq 'installed') { exit 0 }
    if (Test-Path -LiteralPath $target) { Move-Directory $target $transaction.failed }
    Move-Directory $transaction.backup $target
    if (-not (Test-Path -LiteralPath ([IO.Path]::Combine($target, 'PDF Cross Probe.exe')))) { throw 'Restored backup is missing application executable' }
    $child = Start-Viewer $false
    $cleanupOk = Clean-TempDirectories
    $note = if ($cleanupOk) { 'Interrupted update restored from transaction backup' } else { 'Interrupted update restored from transaction backup (temporary files remain)' }
    Write-State 'rolled-back' $note $cleanupOk
    exit 0
  }
  Write-State 'waiting'
  if ($transaction.oldPid -gt 0) {
    $old = Get-Process -Id $transaction.oldPid -ErrorAction SilentlyContinue
    if ($old -and -not $old.WaitForExit(60000)) { throw 'Old application did not exit' }
  }
  Preserve-LocalFiles $target
  Write-State 'backing-up'
  Move-Directory $target $transaction.backup
  Write-State 'backed-up'
  Move-Directory $stage $target
  Write-State 'starting'
  $child = Start-Viewer $true
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  while ([DateTime]::UtcNow -lt $deadline) {
    if (Test-Path -LiteralPath $transaction.health) {
      try {
        $health = [IO.File]::ReadAllText($transaction.health, [Text.Encoding]::UTF8) | ConvertFrom-Json
        if ($health.token -eq $transaction.token -and $health.version -eq $transaction.version) { $healthy = $true; break }
      } catch {}
    }
    if ($child.HasExited) { break }
    [Threading.Thread]::Sleep(100)
  }
  if (-not $healthy) { throw 'New application did not become ready' }
  Write-State 'installed'
  try { Remove-Item -LiteralPath $transaction.backup -Recurse -Force } catch {}
  try { Remove-Item -LiteralPath ([IO.Path]::Combine($work, 'update.zip')) -Force -ErrorAction SilentlyContinue } catch {}
} catch {
  if ($child -and -not $child.HasExited) {
    try { $child.Kill(); $child.WaitForExit(10000) | Out-Null } catch {}
  }
  $restored = $false
  try {
    if (Test-Path -LiteralPath $transaction.backup) {
      if (Test-Path -LiteralPath $target) { Move-Directory $target $transaction.failed }
      Move-Directory $transaction.backup $target
    }
    if (Test-Path -LiteralPath ([IO.Path]::Combine($target, 'PDF Cross Probe.exe'))) {
      $child = Start-Viewer $false
      $restored = $true
    }
  } catch {}
  if (-not $restored) {
    Write-State 'recovery-needed' 'Restore the preserved backup directory before retrying'
    exit 0
  }
  $cleanupOk = Clean-TempDirectories
  $note = if ($cleanupOk) { 'Update failed; old application restored' } else { 'Update failed; old application restored (temporary files remain)' }
  Write-State 'rolled-back' $note $cleanupOk
}