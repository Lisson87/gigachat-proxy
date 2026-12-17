# Супервизор gigachat-proxy: перезапускает прокси, если процесс завершился (в т.ч. после краша).
$ErrorActionPreference = 'SilentlyContinue'
$node = 'C:\Program Files\nodejs\node.exe'
$proxy = Join-Path $PSScriptRoot 'gigachat-proxy.mjs'
$logDir = Join-Path $PSScriptRoot 'proxy-logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$out = Join-Path $logDir 'stdout.log'
$err = Join-Path $logDir 'stderr.log'
$sup = Join-Path $logDir 'supervisor.log'

while ($true) {
  if (Test-Path $out) { Copy-Item $out (Join-Path $logDir 'stdout.prev.log') -Force }
  if (Test-Path $err) { Copy-Item $err (Join-Path $logDir 'stderr.prev.log') -Force }
  $p = Start-Process -FilePath $node -ArgumentList ('"' + $proxy + '"') -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
  $p.WaitForExit()
  Add-Content -Path $sup -Value ('[' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '] proxy exited (code ' + $p.ExitCode + '), restart in 3s')
  Start-Sleep -Seconds 3
}
