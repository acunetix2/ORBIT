# Dev helper: launch ORBIT on a route and save a screenshot. Usage: scripts/shot.ps1 <route> <out.png> [delayMs] [cssSelectorToClick]
param([string]$Route = "overview", [string]$Out, [int]$Delay = 9000, [string]$Click = "", [int]$Scroll = 0)
$env:ORBIT_SCREENSHOT_CLICK = $Click; $env:ORBIT_SCREENSHOT_SCROLL = "$Scroll"; $env:ORBIT_ROUTE = $Route; $env:ORBIT_SCREENSHOT = $Out; $env:ORBIT_SCREENSHOT_DELAY = "$Delay"
$p = Start-Process -FilePath "node_modules\electron\dist\electron.exe" -ArgumentList "." -PassThru -NoNewWindow -RedirectStandardOutput "$env:TEMP\orbit-out.txt" -RedirectStandardError "$env:TEMP\orbit-err.txt"
$p.WaitForExit($Delay + 30000) | Out-Null
if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force; "timed out" }
Get-Content "$env:TEMP\orbit-out.txt" -ErrorAction SilentlyContinue | Select-String 'renderer|orbit' | Select-Object -First 20
