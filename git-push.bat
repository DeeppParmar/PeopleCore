@echo off
cd /d "%~dp0"
if "%~1"=="" (echo Usage: git-push.bat "type: message" & pause & exit /b 1)
git add -A && git commit -m "%~1" && git push
if errorlevel 1 exit /b 1
pause
