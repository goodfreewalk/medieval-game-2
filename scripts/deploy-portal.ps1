# Синхронизация статического портала на VPS.
# Игры живут на 7100, но главная страница и CSS/JS портала — статика на VPS.
# Запускать после изменений в portal/.
$Vps = "root@193.124.112.208"
$Key = "$env:USERPROFILE\.ssh\medieval_vps"
$Dirs = @("/opt/medieval-game-2/portal", "/opt/medieval-game-2-test/portal")

foreach ($Dir in $Dirs) {
  ssh -o BatchMode=yes -i $Key $Vps "mkdir -p $Dir"
  scp -o BatchMode=yes -i $Key .\portal\index.html .\portal\portal.css .\portal\portal.js "${Vps}:${Dir}/"
  if ($LASTEXITCODE -ne 0) {
    throw "Не удалось синхронизировать портал: $Dir"
  }
}

Write-Host "Портал обновлён: https://bitva-zamkov.ru/ и http://bitva-zamkov.ru:8081/"
