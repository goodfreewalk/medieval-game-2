# Деплой тестовой версии второй игры на 7100.
# Игры живут на домашнем сервере 7100, VPS — только вход и портал.
# Наш скрипт только триггерит SYSTEM-задачу 7100-deploy-v2 через общий скрипт.
$Deploy = "C:\AI\general\deploy-test-home.ps1"

if (-not (Test-Path $Deploy)) {
  throw "Не найден общий скрипт деплоя: $Deploy"
}

powershell -NoProfile -ExecutionPolicy Bypass -File $Deploy -App v2
exit $LASTEXITCODE
