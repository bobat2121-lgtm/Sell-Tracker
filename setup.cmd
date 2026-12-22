@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node 22 or newer from https://nodejs.org, then run this again. & pause & exit /b 1)
call npm install --no-fund --no-audit || (pause & exit /b 1)
node setup.mjs
pause
