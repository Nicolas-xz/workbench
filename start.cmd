@echo off
setlocal
if not exist "%~dp0tools\start.ps1" (
  echo Extract the entire ZIP first, then open start.cmd again.
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\start.ps1"
set "CODE=%ERRORLEVEL%"
if "%CODE%"=="0" exit /b 0
if "%CODE%"=="42" (
  pause
  exit /b 1
)
echo If scripts are blocked, ask your administrator to allow tools\start.ps1.
pause
exit /b 1
