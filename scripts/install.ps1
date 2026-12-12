<#
.SYNOPSIS
  Install unbanned and point Claude Code at it. Windows PowerShell 5.1+ compatible.

.DESCRIPTION
  1. Checks Node.js >= 20.
  2. Installs unbanned globally with npm (or from a local checkout with -Local).
  3. Runs `unbanned setup` (keys are read with masked input and never echoed).
  4. Backs up ~/.claude/settings.json (timestamped copy), then runs `unbanned setup claude`.
  Idempotent. No admin rights needed. -Uninstall reverses it.

.EXAMPLE
  powershell -ExecutionPolicy RemoteSigned -File scripts\install.ps1
  powershell -ExecutionPolicy RemoteSigned -File scripts\install.ps1 -Local
  powershell -ExecutionPolicy RemoteSigned -File scripts\install.ps1 -Uninstall
#>
[CmdletBinding()]
param(
  [switch]$Local,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }

function Test-NodeVersion {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { return $false }
  $raw = (& node --version) -replace '^v', ''
  $major = [int]($raw.Split('.')[0])
  return ($major -ge 20)
}

function Backup-ClaudeSettings {
  $settings = Join-Path $HOME '.claude\settings.json'
  if (Test-Path $settings) {
    $stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH-mm-ss-fffZ')
    $backup = "$settings.unbanned-backup-$stamp"
    Copy-Item -LiteralPath $settings -Destination $backup
    Write-Step "Backed up ~/.claude/settings.json -> $(Split-Path $backup -Leaf)"
  }
}

if ($Uninstall) {
  Write-Step 'Restoring Claude Code settings'
  if (Get-Command unbanned -ErrorAction SilentlyContinue) { & unbanned uninstall }
  Write-Step 'Removing the global npm package'
  & npm uninstall -g unbanned
  Write-Host 'Done. Keys and state remain in ~/.unbanned (delete that folder yourself to remove them).'
  exit 0
}

Write-Step 'Checking Node.js >= 20'
if (-not (Test-NodeVersion)) {
  Write-Host 'Node.js 20 or newer is required. Install it from https://nodejs.org/en/download and re-run this script.' -ForegroundColor Yellow
  exit 1
}

if ($Local) {
  $repo = Split-Path -Parent $PSScriptRoot
  Write-Step 'Installing unbanned from the local checkout'
  Push-Location $repo
  try {
    & npm install
    & npm run build
    & npm install -g .
  } finally {
    Pop-Location
  }
} else {
  Write-Step 'Installing unbanned from npm'
  & npm install -g unbanned
}
if ($LASTEXITCODE -ne 0) { Write-Host 'npm install failed.' -ForegroundColor Red; exit 1 }

Write-Step 'Running unbanned setup (keys are masked, never echoed)'
& unbanned setup

Backup-ClaudeSettings
Write-Step 'Configuring Claude Code'
& unbanned setup claude

Write-Host ''
Write-Host 'Next: run `unbanned doctor`, then `unbanned start`, then `claude` in another terminal.' -ForegroundColor Green
