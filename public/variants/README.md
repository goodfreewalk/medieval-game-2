# Предпросмотр вариантов графики

Локальная страница для выбора кадров в стиле Age of Empires 1. Не входит
в игровой клиент и не требует деплоя теста: работает с диска и раздаётся
отдельным мини-сервером.

## Запуск

```powershell
cd C:\AI\medieval-game-2

# один раз: сгенерировать кадры (нужен ComfyUI)
node tools/gen-variants.mjs --only grass,tree,town,house,militia

# раздать страницу в LAN
node tools/variants-server.mjs
```

Страница: `http://127.0.0.1:8095/variants/`.
С телефона: `http://<IP-ПК>:8095/variants/` (сервер печатает адреса при старте).

## Как устроено

- `public/assets/variants/<стиль>/<тип>/<ассет>/v1..vN.png` — кадры.
- `public/assets/variants/manifest.json` — манифест, обновляется генератором.
- `public/variants/` — страница: группирует кадры по стилю, типу и ассету.
  - тап по кадру открывает полный экран; свайп влево-вправо (или стрелки
    на ПК) листает кадры внутри группы;
  - «Выбрать этот» отмечает текущий кадр, выбор хранится в браузере;
  - `picks.json` — предварительно выбранные кадры (используются, пока
    в браузере ничего не отмечено);
  - прямую ссылку на кадр можно сохранить: `?asset=terrain/grass&v=v5`.
- `tools/variant-packs.mjs` — стили, список ассетов и промпты.
- `tools/gen-variants.mjs` — генерация N вариантов на ассет через ComfyUI.
- `tools/variants-server.mjs` — статический сервер на `0.0.0.0:8095`.

## Генерация

```powershell
node tools/gen-variants.mjs --list                  # список ассетов
node tools/gen-variants.mjs --only grass --variants 5
node tools/gen-variants.mjs --only unit/militia --variants 5 --force
node tools/gen-variants.mjs --dry-run --only town    # показать промпты
```

Повторный запуск пропускает уже готовые кадры; `--force` перегенерирует.
Модель и промпты задаются в `tools/variant-packs.mjs` (по умолчанию FLUX.2 klein 4B).

## Выбор

В полноэкранном просмотре нажмите «Выбрать этот» — выбор сохранится в браузере
и отметится галочкой в сетке. Кнопка «Скопировать» выдаёт список вида
`Ратуша (building/town) — v3`; его можно прислать в чат, чтобы выбранные
кадры попали в игру.
