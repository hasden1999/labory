@echo off
title Dymind DH33 Bridge - Labryo LIMS
cd /d "%~dp0"
echo Starting Dymind DH33 LIS Bridge on Port 5050...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0dymind-dh33-bridge.ps1"
pause
