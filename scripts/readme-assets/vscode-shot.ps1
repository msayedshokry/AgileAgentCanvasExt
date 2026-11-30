<#
.SYNOPSIS
  Drives one VS Code window for README screenshots: resize, run a command,
  type, press keys, click, capture, crop.

.DESCRIPTION
  Windows only (user32 + System.Drawing). Finds the window by a substring of
  its title with EnumWindows, among the VS Code processes started with this
  checkout's profile (setup-vscode.ps1, readme-root.ps1): another checkout's
  test window has the same title and is never driven. Get-Process
  MainWindowTitle flickers empty for VS Code, so it is not used. Click coordinates are relative to the window's
  top-left corner, in physical pixels. Capture grabs the window from the
  screen, so keep the window unobstructed and don't type while it runs.

.EXAMPLE
  $s = './scripts/readme-assets/vscode-shot.ps1'
  & $s -Action size -Arg 1920x1080
  & $s -Action command -Arg 'Agile Agent Canvas: Open Visual Canvas'
  & $s -Action shot -Arg C:\tmp\canvas.png
  & $s -Action crop -Arg C:\tmp\canvas.png -Out images\canvas-cards.png -X 355 -Y 30 -W 1280 -H 930
#>
param(
  [Parameter(Mandatory)][ValidateSet('size', 'command', 'keys', 'type', 'click', 'shot', 'crop', 'info')]
  [string]$Action,
  [string]$Arg = '',
  [string]$Title = 'taskflow-pro',
  # The profile folder setup-vscode.ps1 used; default: this checkout's.
  [string]$Root = '',
  [string]$Out = '',
  [int]$X = 0, [int]$Y = 0, [int]$W = 0, [int]$H = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

if ($Action -eq 'crop') {
  $bmp = [System.Drawing.Bitmap]::FromFile((Resolve-Path $Arg))
  $part = $bmp.Clone((New-Object System.Drawing.Rectangle $X, $Y, $W, $H), $bmp.PixelFormat)
  $part.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  $part.Dispose(); $bmp.Dispose()
  "cropped $Out ${W}x${H}"
  return
}

Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class AacWin {
  public struct RECT { public int L, T, R, B; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int hh, bool r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int s);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static IntPtr Find(string needle, uint[] pids) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (Array.IndexOf(pids, pid) < 0) return true;
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      var s = t.ToString();
      if (s.Contains(needle) && s.Contains("Visual Studio Code")) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@

[AacWin]::SetProcessDPIAware() | Out-Null
. (Join-Path $PSScriptRoot 'readme-root.ps1')
if (-not $Root) { $Root = Get-ReadmeRoot (Join-Path $PSScriptRoot '..\..') }
$profileDir = (Join-Path $Root 'vsc-user').ToLowerInvariant()
$h = [IntPtr]::Zero
for ($i = 0; $i -lt 20 -and $h -eq [IntPtr]::Zero; $i++) {
  # Only VS Code started with this checkout's profile: another session's window has the same title.
  $pids = [uint32[]]@(Get-CimInstance Win32_Process -Filter "Name='Code.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.ToLowerInvariant().Contains($profileDir) } |
    ForEach-Object { [uint32]$_.ProcessId })
  if ($pids.Count -gt 0) { $h = [AacWin]::Find($Title, $pids) }
  if ($h -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 300 }
}
if ($h -eq [IntPtr]::Zero) { throw "No VS Code window with '$Title' in its title using the profile in $Root (run setup-vscode.ps1 from this checkout first)" }

[AacWin]::ShowWindow($h, 9) | Out-Null
[AacWin]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 300
$r = New-Object AacWin+RECT
[AacWin]::DwmGetWindowAttribute($h, 9, [ref]$r, 16) | Out-Null   # 9 = DWMWA_EXTENDED_FRAME_BOUNDS

# Keystrokes and clicks go to whatever has focus. Windows may refuse
# SetForegroundWindow (focus-steal rules), and the user may switch windows
# mid-run, so check right before every input and stop rather than type or
# click into another app.
function Assert-Foreground {
  if ([AacWin]::GetForegroundWindow() -ne $h) {
    [AacWin]::SetForegroundWindow($h) | Out-Null
    Start-Sleep -Milliseconds 300
    if ([AacWin]::GetForegroundWindow() -ne $h) {
      throw "VS Code ('$Title') is not the foreground window; stopping so no input goes to another app."
    }
  }
}

function Send-Keys([string]$keys) {
  Assert-Foreground
  [System.Windows.Forms.SendKeys]::SendWait($keys)
}

function Send-Text([string]$text) {
  foreach ($ch in $text.ToCharArray()) {
    $s = "$ch"
    if ('+^%~(){}[]'.Contains($s)) { $s = "{$s}" }
    Send-Keys $s
  }
}

switch ($Action) {
  'info' { "rect=$($r.L),$($r.T),$($r.R),$($r.B)" }
  'size' {
    $parts = $Arg.Split('x')
    [AacWin]::MoveWindow($h, 0, 0, [int]$parts[0], [int]$parts[1], $true) | Out-Null
    'sized'
  }
  'command' {
    # Escape first so a focused input (chat box, quick pick) can't swallow the text.
    Send-Keys '{ESC}'; Start-Sleep -Milliseconds 200
    Send-Keys '^+p'; Start-Sleep -Milliseconds 700
    Send-Text $Arg; Start-Sleep -Milliseconds 800
    Send-Keys '{ENTER}'; Start-Sleep -Milliseconds 1000
    "ran $Arg"
  }
  'keys' { Send-Keys $Arg; 'sent' }
  'type' { Send-Text $Arg; 'typed' }
  'click' {
    Assert-Foreground
    [AacWin]::SetCursorPos($r.L + $X, $r.T + $Y) | Out-Null
    [AacWin]::mouse_event(2, 0, 0, 0, 0); [AacWin]::mouse_event(4, 0, 0, 0, 0)
    'clicked'
  }
  'shot' {
    # Capture reads the screen, so another window on top would be captured instead.
    Assert-Foreground
    # Park the cursor outside the window so no tooltip or hover state shows.
    [AacWin]::SetCursorPos($r.R + 50, $r.B + 50) | Out-Null; Start-Sleep -Milliseconds 600
    $w = $r.R - $r.L; $hh = $r.B - $r.T
    $bmp = New-Object System.Drawing.Bitmap $w, $hh
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($r.L, $r.T, 0, 0, $bmp.Size)
    $bmp.Save($Arg, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    "saved $Arg ${w}x${hh}"
  }
}
