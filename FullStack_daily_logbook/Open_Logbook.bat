@echo off
title Internship Daily Logbook Server
cd /d "%~dp0"
echo Starting Internship Daily Logbook...
tasklist /FI "IMAGENAME eq node.exe" 2>NUL | find /I /N "node.exe">NUL
if "%ERRORLEVEL%"=="0" (
    echo Node server is already running.
) else (
    echo Starting Node server in background...
    start "" /B node server.js
    timeout /t 1 /nobreak >nul
)
echo Opening Logbook in your browser...
start http://localhost:8085/
exit
