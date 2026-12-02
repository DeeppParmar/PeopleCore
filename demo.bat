@echo off
cd /d "%~dp0"
node scripts\capstone.mjs
if errorlevel 1 exit /b 1
if /i not "%~1"=="nopause" pause
