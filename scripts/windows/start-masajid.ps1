# ==============================================================================
# تشغيل نظام مساجد بوضع الإنتاج على Windows
# Usage: powershell -ExecutionPolicy Bypass -File scripts\windows\start-masajid.ps1
# ==============================================================================
$ErrorActionPreference = "Stop"
Set-Location (Resolve-Path "$PSScriptRoot\..\..")

Write-Host "=== جمعية عمارة بيوت الله — تشغيل نظام مساجد ===" -ForegroundColor DarkGreen

# 1. Verify Node.js 24.x
$nodeVersion = (node -v 2>$null)
if (-not $nodeVersion) {
  Write-Error "لم يُعثر على Node.js. ثبّت Node.js 24.x ثم أعد المحاولة."
  exit 1
}
Write-Host "Node.js: $nodeVersion"

# 2. Verify .env exists
if (-not (Test-Path ".env")) {
  Write-Error "ملف .env غير موجود. انسخ .env.example إلى .env واضبط كلمات المرور أولاً."
  exit 1
}

# 3. Install dependencies if node_modules missing
if (-not (Test-Path "node_modules")) {
  Write-Host "جارٍ تثبيت الحزم (npm ci)..."
  npm ci
}

# 4. Build frontend production bundle if dist/index.html missing
if (-not (Test-Path "dist\index.html")) {
  Write-Host "جارٍ بناء واجهة الإنتاج (npm run build)..."
  npm run build
}

# 5. Start production server (validates production env vars and DB runtime role automatically)
Write-Host "جارٍ تشغيل خادم مساجد..." -ForegroundColor Cyan
npm run start:prod
