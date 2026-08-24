@echo off
title Stop SNGH Library Server
set "killed="

for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":8081 " ^| findstr "LISTENING"') do (
  tasklist /fi "PID eq %%p" /nh | findstr /i "node.exe" >nul && (
    taskkill /pid %%p /f >nul
    set killed=1
  )
)

if defined killed (
  echo Library server stopped. Data is saved - nothing is lost.
) else (
  echo Library server was not running.
)
timeout /t 4 >nul
