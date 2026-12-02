@echo off
cd /d "%~dp0"
node scripts\check.mjs %*
if errorlevel 1 exit /b 1
if /i not "%~1"=="nopause" if /i not "%~2"=="nopause" pause
