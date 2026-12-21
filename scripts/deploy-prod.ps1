# Деплой прода второй игры (v2) на 7100 (порт 8082, ветка main, pm2 game2).
# Триггерит SYSTEM-задачу 7100-deploy-prod2 через общий скрипт на основном ПК.
$Deploy = "C:\AI\general\deploy-prod2-home.ps1"

if (-not (Test-Path $Deploy)) {
  throw "Не найден скрипт деплоя прода: $Deploy"
}

powershell -NoProfile -ExecutionPolicy Bypass -File $Deploy
exit $LASTEXITCODE
