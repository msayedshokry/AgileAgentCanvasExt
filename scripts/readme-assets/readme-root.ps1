<#
.SYNOPSIS
  The folder a checkout uses for README screenshots: %TEMP%\aac-readme\<id>.

.DESCRIPTION
  Dot-sourced by setup-vscode.ps1 and vscode-shot.ps1. The id comes from the
  checkout's path, so two checkouts (say, two worktrees with an agent session
  each) get separate profiles and sample projects, and one never wipes or
  drives the other's test window.
#>
function Get-ReadmeRoot([string]$RepoRoot) {
  $path = (Resolve-Path $RepoRoot).Path.TrimEnd('\').ToLowerInvariant()
  $sha = [System.Security.Cryptography.SHA1]::Create()
  $hash = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($path))
  $id = (($hash[0..3] | ForEach-Object { $_.ToString('x2') }) -join '')
  Join-Path $env:TEMP (Join-Path 'aac-readme' $id)
}
