# ==============================================================================
# النسخ الاحتياطي الكامل لنظام مساجد على Windows (مناسب لمجدول المهام Task Scheduler)
# Usage: powershell -ExecutionPolicy Bypass -File scripts\windows\backup-masajid.ps1 [-Keep 14]
# ==============================================================================
param(
  [int]$Keep = 14
)

$ErrorActionPreference = "Stop"
Set-Location (Resolve-Path "$PSScriptRoot\..\..")

Write-Host "=== بدء النسخ الاحتياطي الكامل لنظام مساجد ===" -ForegroundColor DarkGreen

if (-not (Test-Path ".env")) {
  Write-Error "ملف .env غير موجود. يلزم وجود DATABASE_OWNER_URL أو DATABASE_URL لإتمام النسخ الاحتياطي."
  exit 1
}

npm run backup -- --keep $Keep
if ($LASTEXITCODE -ne 0) {
  Write-Error "فشل النسخ الاحتياطي برمز خروج $LASTEXITCODE"
  exit $LASTEXITCODE
}

Write-Host "=== اكتمل النسخ الاحتياطي والتحقق ببصمات SHA-256 بنجاح ===" -ForegroundColor Green
