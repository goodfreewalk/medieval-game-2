# Деплой тестовой версии второй игры (:8083).
# Только git + pm2 restart: файлы на сервере вручную не правим.
$Vps = "root@193.124.112.208"
$Dir = "/opt/medieval-game-2-test"
$Branch = "test"
$Pm2 = "game2-test"

$dirty = ssh $Vps "cd $Dir && git status --porcelain"
if ($dirty) {
  throw "Рабочий каталог на сервере грязный: сначала уберите изменения"
}

$br = ssh $Vps "cd $Dir && git rev-parse --abbrev-ref HEAD"
if ($br.Trim() -ne $Branch) {
  throw "На сервере ветка $br, ожидается $Branch"
}

# Зависимости ставим только при изменении package.json/package-lock.json:
# на VPS мало ОЗУ, а лишний npm install даёт пик памяти.
$remote = "cd $Dir && git fetch origin && git merge --ff-only origin/$Branch && if git diff --name-only HEAD@{1} HEAD | grep -qE '^server/(package.json|package-lock.json)$'; then (cd server && npm install --omit=dev --prefer-offline --no-audit --no-fund); fi && pm2 restart $Pm2 && pm2 save"
ssh $Vps $remote
exit $LASTEXITCODE
