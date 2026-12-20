@echo off
setlocal
cd /d "%~dp0"
set "NODE_ENV=production"
if not defined PORT set "PORT=3002"

if not exist ".env" if not defined DATABASE_URL (
  echo Hay tao .env tu .env.example va cau hinh DATABASE_URL theo MYSQL.md.
  pause
  exit /b 1
)

powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $exe=Join-Path $PWD 'runtime/node.exe'; $p=Start-Process -FilePath $exe -ArgumentList 'dist-server/index.mjs' -WorkingDirectory $PWD.Path -WindowStyle Hidden -RedirectStandardOutput 'server.stdout.log' -RedirectStandardError 'server.stderr.log' -PassThru; Set-Content -LiteralPath '.server.pid' -Value $p.Id -Encoding ascii"
if errorlevel 1 goto :failed

for /l %%i in (1,1,20) do (
  curl.exe --fail --silent --max-time 1 "http://localhost:%PORT%/api/app/info" >nul 2>&1
  if not errorlevel 1 goto :ready
  timeout /t 1 /nobreak >nul
)

:failed
echo Server chua san sang. Kiem tra cau hinh MySQL va file server.stderr.log.
pause
exit /b 1

:ready
start "" "http://localhost:%PORT%"
exit /b 0
