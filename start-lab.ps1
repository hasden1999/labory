$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "   Labryo LIMS - Unified Web App (8080)  " -ForegroundColor Green
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "Starting unified Next.js backend & UI on http://127.0.0.1:8080 ..." -ForegroundColor Yellow

npm run start:web
