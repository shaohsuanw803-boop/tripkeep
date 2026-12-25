@echo off
setlocal
cd /d "%~dp0"
if not exist .tmp mkdir .tmp
set "TEMP=%CD%\.tmp"
set "TMP=%TEMP%"
set "TMPDIR=%TEMP%"
set "npm_config_cache=%TEMP%\npm-cache"
where node >nul 2>nul || (echo Node.js 24 is required. & pause & exit /b 1)
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)"
if errorlevel 1 (echo Install Node.js 24 or newer and try again. & pause & exit /b 1)
node launcher.mjs deps
if errorlevel 1 (
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 goto failed
)
node launcher.mjs ready
if errorlevel 1 (
  call npm.cmd run build
  if errorlevel 1 goto failed
)
node launcher.mjs preview
if "%errorlevel%"=="3" (
  start "" "http://127.0.0.1:4191/"
  exit /b 0
)
if errorlevel 2 goto conflict
if not errorlevel 1 (
  start "" "http://127.0.0.1:4188/"
  exit /b 0
)
if exist ".tripkeep-4191.local" (
  node node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port 4191 --strictPort --open
) else (
  call npm.cmd run preview -- --open
)
if not errorlevel 1 exit /b 0
:failed
echo Could not start Tripkeep. Check the local preview port and see README.md.
pause
exit /b 1
:conflict
echo Another build is running on port 4188. Close its preview console and try again.
echo Browser data is kept on the original address.
pause
exit /b 1
