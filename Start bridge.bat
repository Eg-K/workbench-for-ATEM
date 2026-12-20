@echo off
rem Bridge for ATEM launcher for Windows - double-click it in Explorer.
rem Starts the newest bridge next to this file and opens Workbench in the browser.
cd /d "%~dp0"
chcp 65001 >nul

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed.
  echo Install the LTS version from https://nodejs.org and double-click this file again.
  pause
  exit /b 1
)

node start-bridge.js %*
if errorlevel 1 pause
