@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop.ps1
if /i not "%~1"=="nopause" pause
