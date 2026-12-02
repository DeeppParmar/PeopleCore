@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
if /i "%~1"=="all" goto RUN_ALL
:MENU
cls
echo ==================================================
echo   PeopleCore HRMS Launcher
echo ==================================================
echo   1. Run All - Setup, Tests, Capstone, Start UI
echo   2. Start Website and Services (3000,4000,8001,8002)
echo   3. Stop Services
echo   4. Run Tests and Checks (Tests, Demo, Incident, Gate)
echo   5. Backup and Restore Database
echo   6. Run Incident Simulation (A15)
echo   7. Run Capstone Demo (Idempotent Payroll)
echo   0. Exit
echo ==================================================
set "CHOICE="
set /p "CHOICE=Enter choice [0-7]: "
if defined CHOICE set "CHOICE=%CHOICE: =%"
if "%CHOICE%"=="1" goto RUN_ALL
if "%CHOICE%"=="2" (call run.bat nopause & pause & goto MENU)
if "%CHOICE%"=="3" (call stop.bat nopause & pause & goto MENU)
if "%CHOICE%"=="4" (call test.bat nopause && call demo.bat nopause && call incident.bat nopause && call check.bat nopause & pause & goto MENU)
if "%CHOICE%"=="5" (call backup.bat nopause && call restore.bat nopause & pause & goto MENU)
if "%CHOICE%"=="6" (call incident.bat nopause & pause & goto MENU)
if "%CHOICE%"=="7" (call demo.bat nopause & pause & goto MENU)
if "%CHOICE%"=="0" exit /b 0
echo Invalid choice. & pause & goto MENU
:RUN_ALL
call setup.bat nopause || exit /b 1
call test.bat nopause || exit /b 1
call demo.bat nopause || exit /b 1
call incident.bat nopause || exit /b 1
call backup.bat nopause || exit /b 1
call restore.bat nopause || exit /b 1
call check.bat nopause || exit /b 1
call run.bat nopause || exit /b 1
if /i "%~1"=="all" exit /b 0
pause
goto MENU
