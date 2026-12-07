@echo off
chcp 65001 >nul
title Labryo LIMS - Local Development Server
cd /d "%~dp0"
echo ========================================================
echo   Labryo LIMS - Starting Unified Next.js App (Port 8080)
echo ========================================================
echo.
npm run dev:web
pause
