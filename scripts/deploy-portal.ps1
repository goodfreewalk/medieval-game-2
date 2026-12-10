# Синхронизация статического портала на VPS.
# Игры живут на 7100, но главная страница и CSS/JS портала — статика на VPS.
# Запускать после изменений в portal/.
$Vps = "root@193.124.112.208"
$Dir = "/opt/medieval-game-2-test/portal"

scp .\portal\index.html .\portal\portal.css .\portal\portal.js "${Vps}:${Dir}/"
if ($LASTEXITCODE -ne 0) {
  throw "Не удалось синхронизировать портал"
}

Write-Host "Портал обновлён: http://bitva-zamkov.ru:8081/"
