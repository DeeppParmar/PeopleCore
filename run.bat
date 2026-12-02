@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-services.ps1
if errorlevel 1 exit /b 1
if /i not "%~1"=="nopause" pause
