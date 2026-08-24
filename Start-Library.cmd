@echo off
title SNGH Library Server
cd /d "%~dp0"

rem Already running? Just open the browser.
netstat -ano | findstr ":8081 " | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo Library server is already running - opening the browser.
  start "" http://localhost:8081
  timeout /t 3 >nul
  exit /b 0
)

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed on this computer.
  echo   Please install it from https://nodejs.org  ^(LTS version^), then run this again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing components ^(first run only^)...
  call npm install --no-audit --no-fund
)

start "" http://localhost:8081
node server.js
pause
