<#
.SYNOPSIS
  Opens a clean VS Code window, with only the given VSIX installed, on a copy of
  the bundled sample project. Used to take the README screenshots.

.DESCRIPTION
  Uses its own --user-data-dir and --extensions-dir, so your normal VS Code
  profile, extensions and settings are not touched and nothing else clutters
  the shots. VS Code's built-in chat is turned off in this profile: an open,
  signed-out Copilot chat steals keyboard focus and starts a GitHub sign-in. The workspace is a fresh copy of resources/sample-project
  (TaskFlow Pro), the same files the "Create Sample Project" button copies.

.EXAMPLE
  ./scripts/readme-assets/setup-vscode.ps1 -Vsix C:\tmp\agileagentcanvas.vsix
#>
param(
  [Parameter(Mandatory)][string]$Vsix,
  # Default: %TEMP%\aac-readme\<id>, one per checkout (see readme-root.ps1).
  [string]$Root = ''
)
$ErrorActionPreference = 'Stop'
$repo = Resolve-Path (Join-Path $PSScriptRoot '..\..')
. (Join-Path $PSScriptRoot 'readme-root.ps1')
if (-not $Root) { $Root = Get-ReadmeRoot $repo }
$userDir = Join-Path $Root 'vsc-user'
$extDir = Join-Path $Root 'vsc-ext'
$workspace = Join-Path $Root 'taskflow-pro'

Remove-Item -Recurse -Force $userDir, $extDir, $workspace -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force (Join-Path $userDir 'User'), $extDir | Out-Null

@'
{
  "workbench.startupEditor": "none",
  "workbench.colorTheme": "Default Dark Modern",
  "security.workspace.trust.enabled": false,
  "workbench.tips.enabled": false,
  "window.restoreWindows": "none",
  "window.commandCenter": false,
  "workbench.layoutControl.enabled": false,
  "update.mode": "none",
  "telemetry.telemetryLevel": "off",
  "extensions.ignoreRecommendations": true,
  "editor.minimap.enabled": false,
  "chat.disableAIFeatures": true,
  "workbench.secondarySideBar.defaultVisibility": "hidden",
  "agileagentcanvas.codeburn.enabled": false,
  "files.simpleDialog.enable": true,
  "window.dialogStyle": "custom"
}
'@ | Set-Content -Encoding utf8 (Join-Path $userDir 'User\settings.json')

code --user-data-dir $userDir --extensions-dir $extDir --install-extension $Vsix --force
if ($LASTEXITCODE -ne 0) { throw "VSIX install failed: $Vsix" }

# Mirror loadSampleProject(): copy every JSON file into .agileagentcanvas-context.
$sample = Join-Path $repo 'resources\sample-project'
$context = Join-Path $workspace '.agileagentcanvas-context'
Get-ChildItem $sample -Recurse -Filter *.json | ForEach-Object {
  $target = Join-Path $context ($_.FullName.Substring($sample.Length).TrimStart('\'))
  New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
  Copy-Item $_.FullName $target
}

Start-Process code -ArgumentList @('--new-window', '--user-data-dir', $userDir, '--extensions-dir', $extDir, $workspace)
"Opened VS Code on $workspace (profile in $Root). Drive it with vscode-shot.ps1 from this checkout."
