# Графика и анимации юнитов (вариант A — свободные CC0-модели)

Этот файл — полная шпаргалка по пайплайну спрайтов/анимаций юнитов, чтобы
продолжать работу над графикой даже после сжатия контекста или в новом чате.
Читать вместе с `FEEDBACK.md` (замечания владельца) и `CREDITS.md` (авторы).

## 1. Где что лежит

### Внешние исходники и скрипты (вне git-репозитория игры)
- Blender: `D:/AI/blender/blender-4.5.18-windows-x64/blender.exe`
- Персонажи: `D:/AI/models_free/oga/modular_rpg/modular_rpg_characters/human_male.blend`
  + текстуры в `.../modular_rpg_characters/textures/`
  (автор System G6, OpenGameArt, лицензия CC0).
- Лошадь: `D:/AI/models_free/poly/qvTrSG9pZF_Horse.glb`
  (Quaternius, CC0; в GLB есть лишний белый `Icosphere` — скрывается в `free_scene.py`).
- Пропсы: `D:/AI/units/v5/props/*.glb` — `axe`, `pickaxe`, `sickle` (не используется),
  `fishing_rod`, `bag`, `spear`, `wood_shield`, `longbow`, `quiver`,
  `knight_sword`, `knight_shield` (вершинные цвета импортируются как Color Attribute).
- Скрипты пайплайна (рабочая копия, менять здесь):
  - `D:/AI/units/free_scene.py` — открывает `human_male.blend`, чинит legacy-материалы
    (Principled + Image Texture), добавляет Armature-модификаторы одежде, импортирует
    пропсы и лошадь, ставит свет/камеру/EEVEE.
  - `D:/AI/units/render_free_sprites.py` — главный скрипт: конфиги юнитов/действий,
    запекание анимаций, поза всадника, привязка/ориентация пропсов, рендер PNG-кадров.
  - `D:/AI/units/package_free_game.py` — собирает PNG-кадры в WebP-листы и обновляет
    `public/assets/aoe1/meta.json`, `anim/<unit>/<action>.webp`, `unit/<unit>.png`.
  - `D:/AI/units/check_free_frames.py` — проверка полноты/непустоты/обрезания всех
    отрендеренных кадров (`total frames ... issues 0`).
  - `D:/AI/units/make_sheet.py` — быстрые контактные листы для визуальной проверки.
  - Прочие отладочные скрипты (`debug_*.py`, `inspect_*.py`, `test_tint_free.py`) —
    можно использовать как примеры; на игру не влияют.
- Сырые кадры рендера: `D:/AI/units/free_render/<unit>/<action>/d01..d08_f00...png`
  и `_body_ref.png` (эталонный кадр для масштаба тела). Лог: `D:/AI/units/free_render.log`.

### В репозитории игры `C:/AI/medieval-game-2` (рабочая ветка `test`, прод отдельно)
- `public/assets/aoe1/anim/<unit>/<action>.webp` — листы 8 направлений × N кадров.
- `public/assets/aoe1/unit/<unit>.png` — статичные спрайты (256×256).
- `public/assets/aoe1/meta.json` — метаданные всех ассетов (`anim/...`, `unit/...`).
- `public/js/render.js` — `WorldRenderer`: выбор WebGL/2D-пути, сбор видимых
  объектов, сортировка по глубине, описание спрайтов и фигур; в нём же остался
  старый Canvas2D-рендер (fallback) и `unitClothPixel` для fallback-перекраски.
- `public/js/gl-scene.js` — `GLSceneRenderer`: WebGL2-рендер (terrain-чанки,
  батчинг спрайтов, шейдерная перекраска, фигуры, виньетка, кэш текстур).
- `public/js/shape-batch.js` — накопитель цветных треугольников для WebGL
  (выделения, healthbar-ы, маркеры, эффекты, тени, `!` над ресурсами).
- `public/js/perf-log.js` — диагностика `?perf=1` (батчи кадров/рендера на сервер).
- `public/js/art.js` — ленивая загрузка спрайтов/листов (`requestArt`, `requestMask`,
  `getMask`, `img.decode()` до отдачи в рендер), поддерживает `ext` (`webp`/`png`);
  `getArtUrl(key)` отдаёт URL исходника по `meta.json` без декодирования.
- `public/js/build.js` — версия сборки (сейчас `2027.01.02-m79`, тест).
- `public/js/quality.js` — уровни графики (Низкое/Среднее/Высокое/Авто):
  `maxTextureSide`, `dprCap`, `textureBudgetMB` и автоопределение по памяти/ядрам.
- `public/js/texture-worker.js` — Worker для фонового скачивания/декодирования/
  уменьшения крупных листов анимаций (возвращает готовый `ImageBitmap`). В WebGL
  листы анимаций готовятся здесь напрямую по метаданным, мимо `art.js`.
- `server/server.js` — снимок состояния: у юнита в snapshot добавлено поле `cooldown`
  (нужно для выбора `attack_walk` в онлайне).
- `public/units-v5/anim/index.html` — страница крупного предпросмотра (НЕ в git,
  лежит в рабочей копии и раздаётся локальным сервером `tools/variants-server.mjs`
  на порту 8095: `http://192.168.1.139:8095/units-v5/anim/`). При правках ассетов
  обновлять и её списки действий/подписи.
- `FEEDBACK.md` — журнал замечаний владельца (последние пункты 155–159).
- `CREDITS.md` — авторы и лицензии.

## 2. Юниты и их действия (конфиг `UNITS` в `render_free_sprites.py`)

Оси персонажа в Blender: `+X` — влево, `-Y` — вперёд (лицом к камере при d1),
`+Z` — вверх. Рост персонажа ~4.4, масштаб старых пропсов `S = 4.67`.

| Юнит | Одежда/голова | Особенности | Действия (файл действия: имя экшена, кадров, пропсы, лошадь) |
|---|---|---|---|
| `villager` | `human_male_light_armor_3`, light_boots, light_gloves, hair_1, head_default | — | walk: `walk_cycle` 8; attack: `baked_attack_melee` 10 [`axe_R`]; attack_walk: `baked_attack_melee_walk` 10 [`axe_R`]; fish: `baked_fish` 8 [`rod_R`]; harvest: `baked_gather` 8 [] (серпа нет); axe: `baked_swing8` 8 [`axe_R`]; pickaxe: `baked_swing8` 8 [`pickaxe_R`]; carry: `walk_cycle` 8 [`bag_back`]; death: `baked_death` 8 [] |
| `militia` | medium_armor, medium_boots, medium_gloves, hide_hair | — | walk: `walk_cycle` 8 [`spear_R`,`wood_shield_L`]; attack: `baked_spear_thrust` 10; attack_walk: `baked_spear_thrust_walk` 10; death: `baked_death_militia` 8 (те же пропсы) |
| `archer` | medium_armor/boots/gloves/helmet, hide_hair | — | walk: `walk_cycle` 8 [`bow_back`,`quiver_back`]; attack: `baked_attack_bow` 10 [`bow_L`,`quiver_back`]; attack_walk: `baked_attack_bow_walk` 10; death: `baked_death` 8 (те же пропсы) |
| `swordsman` | heavy_armor/boots/gloves/helmet, hide_hair | — | walk: `walk_cycle` 8 [`sword_hip`,`knight_shield_L`]; attack: `baked_attack_melee` 10 [`sword_R`,`knight_shield_L`]; attack_walk: `baked_attack_melee_walk` 10; death: `baked_death` 8 (те же пропсы) |
| `lightCavalry` | light_armor_4, light_boots, light_gloves, hair_1 | `horse_color: brown`; ткань `light_armor_4` тонируется в зелёный (0.50, 0.82, 0.46) | walk: `ride_idle_melee` 8 [`mounted_spear_shield`] + `horse_walk_8`; attack: `ride_spear_thrust` 10 [`spear_R`,`wood_shield_L`] + `horse_idle_10`; attack_walk: то же + `horse_walk_10`; death: `ride_idle_melee` 8 + `horse_death_8` |
| `horseArcher` | medium_armor/boots/gloves/helmet, hide_hair | `horse_color: dark` | walk: `ride_idle_bow` 8 [`mounted_bow`] + `horse_walk_8`; attack: `ride_attack_bow` 10 [`bow_L`,`quiver_back`] + `horse_idle_10`; attack_walk: то же + `horse_walk_10`; death: `ride_idle_bow` 8 + `horse_death_8` |
| `knight` | heavy_armor/boots/gloves/helmet, hide_hair | `horse_color: gray` | walk: `ride_idle_melee` 8 [`sword_hip`,`knight_shield_L`] + `horse_walk_8`; attack: `ride_attack_melee` 10 [`sword_R`,`knight_shield_L`] + `horse_idle_10`; attack_walk: то же + `horse_walk_10`; death: `ride_idle_melee` 8 + `horse_death_8` |

`mounted_spear_shield` → `['spear_R','wood_shield_L']`, `mounted_bow` → `['bow_L','quiver_back']`,
`mounted_sword_shield` → `['sword_R','knight_shield_L']`.

## 3. Анимации: как запекаются (`prepare_actions`)

Базовые экшены из `human_male.blend` (всего ~45) запекаются в новые действия
с фиксированным числом кадров (ключи на кадрах 1..N, линейная интерполяция):
- `walk_cycle` ← `human_male_run`, 8 кадров, `include_end=False`, `attenuate=True`
  (ноги/руки 0.50, торс/голова 0.42, смещения 0.40). После запекания
  `make_cyclic_action(..., 8)` добавляет ключ кадр 9 = кадр 1 (для выборки цикла
  в комбинированных атаках).
- `baked_attack_melee` ← `human_male_cast_main_hand_melee` 10 кадров.
- `baked_spear_thrust` ← `human_male_cast_main_hand_melee_2` 10 кадров (выпад вперёд).
- `baked_swing8` ← `human_male_cast_main_hand_melee` 8 кадров (топор/кирка).
- `baked_attack_bow` ← `human_male_cast_two_handed_bow` 10 кадров.
- `baked_attack_melee_walk` / `baked_spear_thrust_walk` / `baked_attack_bow_walk` —
  `bake_walk_attack`: верх тела (все кости кроме `LEG_BONES`) из соответствующей
  атаки (10 кадров), а `LEG_BONES` (`pelvis`, ноги, стопы, пальцы, пятки) — из
  `walk_cycle`, выборка на кадрах `1 + i*8/10` (цикл замкнут ключом 9).
- `baked_gather` ← `human_male_gathering` 8 (`include_end=False`).
- `baked_fish` ← `human_male_idle_combat_main_hand_melee` 8.
- `baked_death` ← `human_male_death` 8.
- `baked_death_militia` — особая: кадр 1 = поза `walk_cycle` кадр 1 (копьё вверх,
  как в ходьбе), кадры 2..8 = `baked_death` кадры 2..8 (падение).
- Всадниковые (только верх тела, `upper_only=True`, `LEG_BONES` исключены):
  `ride_idle_melee` ← `idle_combat_main_hand_melee` 8; `ride_attack_melee` ←
  `cast_main_hand_melee` 10; `ride_spear_thrust` ← `cast_main_hand_melee_2` 10;
  `ride_idle_bow` ← `idle_combat_two_handed_bow` 8; `ride_attack_bow` ←
  `cast_two_handed_bow` 10.
- Лошадь Quaternius: `horse_walk_8` (`AnimalArmature|Walk`, 8, без конца),
  `horse_walk_10` (Walk, 10, без конца), `horse_idle_10` (`AnimalArmature|Idle`,
  10, без конца), `horse_gallop_10` (Gallop, 10, запасной), `horse_death_8`
  (`AnimalArmature|Death`, 8, с концом).

### Всадник: посадка и ноги
- `setup_mounted_rider` каждый кадр ставит `pelvis` в покой, а ноги — верхом:
  `RIDER_LEG_TARGETS` (направления костей в осях персонажа):
  - бёдра L/R: `(±0.43, -0.55, -0.70)` — вперёд, в стороны и вниз;
  - голени L/R: `(∓0.04, +0.33, -0.99)` — вниз, чуть назад/внутрь;
  - стопы L/R: `(±0.05, -0.93, -0.36)` — носками вперёд-вниз.
  Повороты считаются через `rotation_difference` от rest-направления кости и
  переводятся в локальный `rotation_quaternion`.
- Посадка: `arm.matrix_world = (horse_arm.matrix_world @ hp.matrix) @ rider_offset`,
  `hp` = кость `Torso` (fallback `Body`), `rider_offset = M_horse(frame1)^-1 @
  Translation((0, 0.22, seat_z))`.
- `mounted_seat_z(ctx, action)` подбирает высоту по спине лошади в кадре 1
  (`horse_back_top`: max z вершин меша лошади при `|x|<0.35`, `-0.3<=y<=0.7`):
  `seat_z = 1.25 + (top - 3.296)`; для `attack`/`attack_walk` дополнительно `+0.06`
  (владелец просил в атаке посадить чуть выше, чтобы лошадь не перекрывала ноги
  и низ спины). Ориентиры: Walk top≈3.296 → seat 1.25; Idle top≈3.588 → seat≈1.54
  (+0.06 в атаке ≈1.60); Death top≈3.589 → seat≈1.54.

## 4. Пропсы: привязка и ориентации

`GRIPS` / `SCALES` — точка хвата и масштаб; `ROTS` — только для жёстких
`fs.attach_prop` (`longbow`, `quiver`, `bag`). У `axe` и `pickaxe` точка хвата
смещена к нижнему концу рукоятки (`axe` z=-0.30, `pickaxe` z=-0.34; локальный
`+Z` — к железной части), чтобы крестьянин держал инструмент за рукоятку, а не
под самой головой.

Локальные оси пропов (важно для поворотов):
- `axe`: `+Z` — рукоять к голове, `+X` — лезвие (обух в `-X`);
- `pickaxe`: `+Z` — рукоять к голове, кирка симметрична по `±X`;
- `spear`: `+Z` — остриё, `-Z` — древко;
- `knight_sword`: `+Z` — остриё, `±X` — перекрестье/ширина клинка, `Y` — плоскость;
- `fishing_rod`: `+Z` — удилище к кончику, локальный `-Y` — сторона лески/поплавка;
- `wood_shield`: плоскость XZ, лицевая сторона/босс — `-Y`;
- `knight_shield`: плоскость XZ, узкий низ — `-Z`, лицевая сторона — `-Y`;
- `longbow`: плечи `±Z`, рукоять в локальном `(-0.27, 0, 0)`.

Типы привязки (`build_props` + `update_props(atts, arm, frame)`):
- `rigid` (`fs.attach_prop` / `make_rigid_euler`) — жёстко к кости (лук в руке,
  колчан/лук за спиной, мешок, `sword_hip`, щиты в смерти, копьё в смерти конницы).
- `rigid_ref` (`make_rigid_ref`) — жёстко к руке, но ориентация в опорном кадре
  задана `R_target` в осях персонажа: `R_rest = Q_ref^-1 @ R_target`, где
  `Q_ref` — поворот кости в опорном кадре. Используется: топор/кирка
  (`R_AXE_SAGITTAL`, ref 9 для `baked_attack_melee*`, 8 для `baked_swing8`);
  меч (`R_SWORD_FORWARD`, ref 9).
- `aimed` (`make_aimed`) — точка хвата следует за костью (`pb.head + offset`),
  ориентация постоянна в осях персонажа (у конных — в локальных осях всадника,
  т.к. умножается на `arm.matrix_world`). Используется: щиты в walk/attack/
  attack_walk; копьё в walk/attack/attack_walk; удочка; меч рыцаря в walk (не исп.).
- `aimed` + `anim` — `anim_militia_death_spear(frame)`: t = smoothstep((frame-1)/7);
  `slerp(identity, R_SPEAR_DEATH)`, хват `GRIPS['spear']`→`SPEAR_DEATH_GRIP`,
  смещение `(0,0,0)`→`(-0.12, 0, -0.16)`. Так смерть ополченца начинается с
  вертикального копья (как в ходьбе) и заканчивается копьём в руке в стороне.

Ключевые константы ориентации (оси персонажа `+X` влево, `-Y` вперёд, `+Z` вверх):
- `R_TIP_FORWARD = Rx(88°)` — копьё остриём вперёд (пеший ополченец attack/attack_walk).
- `R_SPEAR_MOUNT = mat_from_axes((1,0,0), (-0.38,-0.90,-0.20))` — конный выпад:
  остриё вперёд-вправо-вниз, чтобы копьё было видно из-за корпуса лошади
  (`lightCavalry` attack/attack_walk).
- `R_SWORD_FORWARD = mat_from_axes((0,0,-1), (0,-1,0.09))` — меч остриём вперёд,
  лезвием (узкой частью) вниз-вперёд (мечник и рыцарь attack/attack_walk).
- `R_AXE_SAGITTAL = mat_from_axes((0,0.42,-0.91), (0,-0.91,-0.42))` — топор/кирка
  в плоскости корпуса: рукоять вперёд-вниз, лезвие/острая часть внизу-назад
  (крестьянин attack/attack_walk/axe/pickaxe). Раньше лезвие было вверху —
  владелец указал, что бил обухом.
- `R_ROD_FISH = Rx(70°)` — удилище вперёд-вверх, поплавок вниз.
- `R_SHIELD_KNIGHT = Ry(+12°)` — щит вертикально, узкой стороной вниз, чуть более
  90° по часовой (мечник/рыцарь walk/attack/attack_walk); смещение вперёд-влево:
  `wood_shield` offset `(-0.12, -0.35, 0)`, `knight_shield` offset `(-0.20, -0.35, 0)`.
- `R_SPEAR_DEATH = mat_from_axes((0,0,-1), (-1,0,0))`, `SPEAR_DEATH_GRIP=(0,0,-0.85)`.
- Крестьянин `harvest` — пропсов нет (сбор руками). `rod_R` offset `(0,-0.10,0)`.
- `lightCavalry` attack/attack_walk: копьё `R_SPEAR_MOUNT`, offset `(-0.05, 0, 0.05)`.

Командный цвет в рендере: у `lightCavalry` материал `light_armor_4` умножается на
зелёный (0.50, 0.82, 0.46), у остальных сбрасывается в (1,1,1) (см.
`apply_material_tint`). В игре основной путь — шейдерная перекраска по HSV-правилам
в `gl-scene.js` (см. раздел 10); `unitClothPixel` в `render.js` используется
только резервным 2D-рендером.

## 5. Камера, разрешение, направления

- Направления `DIRS = [0,45,90,135,180,225,270,315]`, камера `az = -yaw`,
  `el_deg = 18`, ортографическая; `d1` — вид спереди (на камеру), далее по кругу.
- Пешие: кадр 640×640, `center=(0,0,2.0)`, `ortho=8.0`; для `militia`
  `attack`/`attack_walk` `center=(0,-0.25,2.0)` (чтобы копьё на выпаде не обрезалось).
- Конные: 640×640, `center=(0,-0.2,2.6)`, `ortho=9.2`; смерть конных: 904×904,
  `center=(0,0,2.0)`, `ortho=13.0`.
- Фон прозрачный (`film_transparent=True`), PNG RGBA.
- Быстрый тест (`--quick`): 420×420, только направления d1/d2 (yaw 0/90), кадры
  `[1, nframes//2, nframes]`.

## 6. Команды пайплайна

Запускать из PowerShell; `$bl = 'D:\AI\blender\blender-4.5.18-windows-x64\blender.exe'`.

Быстрый тест конкретных юнитов/действий (результат в temp):
```powershell
& $bl -b --python D:/AI/units/render_free_sprites.py -- --quick --only militia,lightCavalry --actions attack,attack_walk --out C:/Users/mihin/AppData/Local/Temp/opencode/free-test
```
Сборка контактного листа:
```powershell
& 'C:\AI\lora-train\venv\Scripts\python.exe' D:/AI/units/make_sheet.py <root> <out.jpg> "militia:attack:2:0,militia:attack:2:9,..."
```

Полный рендер (ВАЖНО: запускать каждый юнит отдельным процессом Blender —
при рендере всех юнитов в одном процессе накапливается состояние сцены/арматуры
и ранее ломалась посадка всадников; перед запуском удалить `free_render`):
```powershell
Remove-Item D:\AI\units\free_render -Recurse -Force -ErrorAction SilentlyContinue
$bl='D:\AI\blender\blender-4.5.18-windows-x64\blender.exe'
$units='villager','militia','archer','swordsman','lightCavalry','horseArcher','knight'
foreach($u in $units){ & $bl -b --python D:/AI/units/render_free_sprites.py -- --only $u 2>&1 | Tee-Object -FilePath D:\AI\units\free_render.log -Append | Select-String -Pattern '^done |FREE RENDER|Error|Traceback' | ForEach-Object { $_.Line } }
```
Проверка кадров и упаковка в игру:
```powershell
& 'C:\AI\lora-train\venv\Scripts\python.exe' D:/AI/units/check_free_frames.py   # ждём issues 0
& 'C:\AI\lora-train\venv\Scripts\python.exe' D:/AI/units/package_free_game.py
```
Упаковщик (`package_free_game.py`): цель по высоте тела `BODY_PX = foot 256 / mounted 320`
(в игре тело 32/46 px, зум до 2.4×, DPR до 2), масштаб каждого действия считается
от высоты тела в `_body_ref.png`; кадры обрезаются по общему bbox действия и
пакуются в WebP quality 94 (method 6); статичные спрайты — 256×256. Если лист
получается больше 4096 px по ширине или высоте, упаковщик сам уменьшает `bodyH`
этого действия до лимита (сейчас так у `militia/attack` (224),
`militia/attack_walk` (224) и смертей конницы (300–304)).
В основном (WebGL) рендере перекраска идёт во фрагментном шейдере, спрайты
батчатся, листы анимаций в GPU уменьшаются до 2048 px по большей стороне и
кэшируются LRU до 260 МБ (подробно — раздел 10). Описанный в m56 экранный
тинт-кэш с бакетами, масками и `willReadFrequently` относится теперь только к
резервному Canvas2D-рендеру (`render2D`). Маски (`anim/*_mask.webp`,
`building/*_mask.png`, поля `maskExt/maskW/maskH/maskFrameW/maskFrameH` в
`meta.json`) нужны только для 2D-fallback; в WebGL-пути они не загружаются.
Невидимые за экраном объекты отсекаются, а листы анимаций в `art.js` грузятся
лениво по первому использованию. `ACTIONS` в упаковщике и в
`check_free_frames.py` должны совпадать с `UNITS` (сейчас у всех 7 юнитов есть
`attack_walk`, 10 кадров, fps 9).

Проверка игры, деплой теста и майнинг:
```powershell
cd C:\AI\medieval-game-2
npm run check
npm test
# ветка agent/<имя> -> commit -> push -> merge --ff-only в test -> push test
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-test.ps1
# проверить http://bitva-zamkov.ru:8081/v2/health (build m45+)
powershell -NoProfile -Command "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; & 'C:\AI\mine.ps1' -Action both; & 'C:\AI\mine.ps1' -Action status"
```
Тест: `http://bitva-zamkov.ru:8081/v2/`, предпросмотр:
`http://192.168.1.139:8095/units-v5/anim/` (локальный сервер 8095 читает
`public/assets/aoe1/meta.json` без кэша; если в браузере старые картинки — сброс кэша).

## 7. Интеграция с игрой (важно при изменении протокола)

- `render.js` → `drawUnit`: `moving` = `unit.moving` или непустой путь;
  `taskType` = строка задачи (`unit.task` строка в онлайне или `unit.task.type`
  локально); `attackTask = taskType === "attack" || (unit.cooldown || 0) > 0`;
  - `attacking = !moving && attackTask` → лист `anim/<unit>/attack` (стоя);
  - `attackingWalk = moving && taskType === "attack" && (unit.cooldown||0)>0` →
    лист `anim/<unit>/attack_walk` (атака на ходу);
  - иначе `walk` / `carry` / `work.action`; если листа нет — fallback
    `attack_walk → walk`, затем `attack`, затем `walk`.
- В `server/server.js` в snapshot юнита добавлено `cooldown: unit.cooldown || 0`
  (иначе в онлайне `attackingWalk` не сработает). `online.js` прокидывает поле
  через `...unit`. Контрольная сумма мира уже включала `cooldown`.
- `render.js` масштабирует кадр по `bodyH` из meta: `targetH = (mounted ? 46 : 32) * (fh / bodyH)`.
  В WebGL-пути это делает `resolveUnitForScene` + `pushSheetSprite` (выбор
  `attack`/`attack_walk`/работы/`carry`; листы готовятся в Worker по метаданным
  через `glScene.isTextureReady(key, box)`, без `requestArt` на главном потоке).
- При изменении протокола/полей сообщений поднимать версию в `public/js/build.js`
  (сейчас m67; история: m41 — вариант A, m42 — пропсы/щиты/посадка, m43 — выпад
  копьём/лезвия/ноги всадников, m44 — посадка выше в атаке + `attack_walk` + cooldown,
  m45 — фиксы ревью: камера/hover по размеру карты, гейт BUILD, страховка сервера, кэш saves,
  m55 — чёткость/хват/деревья/155–156, m56 — экранные кэши/отсечение/ленивые листы/лимит 4096,
  m57 — perf-лог `?perf=1`, m58 — маски без getImageData, m59 — WebGL-фон, m60 — полный WebGL2,
  m61 — точечный патч terrain, асинхронная загрузка листов в GPU, диагностика загрузок,
  m62 — Worker для подготовки листов, прогрев базовых текстур в меню, экран загрузки,
  m63 — отступ зданий от воды, без теней-кружков под зданиями, отряды/ручные войска военачальника,
  скрытность в лесу и прозрачные деревья, ферма с травой поверх юнитов,
  m64 — heartbeat 6 с, m65 — листы анимаций в WebGL готовятся в Worker напрямую
  по метаданным, без декодирования полного исходника в art.js, и прогрев волн «Набегов»,
  m66 — бюджет GPU-текстур 340 МБ, m67 — уровни графики (Авто/Низкое/Среднее/Высокое)
  и смена размера листов на лету, m68 — сжатие WS-снапшотов, защита от очереди
  и подтверждения команд `commandAcks`, m69 — карточка сохранения в загруженном
  лобби и подпись карточки возврата, m70 — разворот спрайта стрелы на 180°
  в WebGL и 2D-fallback), m71 — idle-листы юнитов для стоящих (8 направлений,
  1 кадр, `anim/<unit>/idle`, `villager/idle_carry`) и менее прозрачные деревья
  за своими юнитами (альфа 0.6), m72 — стальная иконка железа вырезана из
  `resource/iron.png`, выделение выбранного вражеского юнита красным кольцом).

## 8. Текущее состояние (m68) и известные вопросы

Сделано и проверено:
- 7 юнитов, 8 направлений, все действия, WebP-листы, `meta.json`, статичные спрайты.
- Крестьянин: ходьба, атака/топор (лезвие внизу), рыбалка (поплавок вниз),
  сбор урожая без серпа, кирка вдоль удара, переноска, смерть; + `attack_walk`.
- Ополченец: щит впереди, копьё в ходьбе вверх, атака — колющий выпад, смерть
  из позы ходьбы с копьём вверх; + `attack_walk`.
- Лучник: без замечаний (ходьба/атака/смерть); + `attack_walk`.
- Мечник: щит узкой стороной вниз и впереди, меч остриём вперёд лезвием вниз;
  + `attack_walk`.
- Конница: всадник в седле, ноги раздвинуты и обхватывают бока; атака стоя —
  лошадь стоит (`horse_idle_10`), всадник бьёт/стреляет; `attack_walk` — лошадь
  идёт шагом (`horse_walk_10`); смерть — как раньше (лошадь падает, всадник
  привязан к `Torso`); посадка в атаке поднята на ~0.35–0.4 относительно m43
  за счёт динамического `mounted_seat_z`.
- `attack_walk` есть у всех 7 юнитов (10 кадров, fps 9).
- m55: чёткость юнитов в игре (кэш перекраски в натуральном разрешении,
  `BODY_PX` 256/320, WebP 94), хват топора/кирки за нижнюю часть рукоятки,
  новое крупное дерево (одно на клетку, ~112 px вместо 46 px, исчезает целиком),
  ферма рисуется под крестьянами на поле, точка сбора только у ратуши/казармы/
  конюшни (первый клик после выбора здания).
- m56: оптимизация под телефон — тинт-кэш и спрайты сцены в разрешении под экран
  (бакеты DPR×зум), отдельный кэш зданий, отсечение заэкранных объектов, ленивая
  загрузка листов анимаций, все листы <=4096 px по обеим сторонам.
- m57: логгирование подвисаний — тестовая ссылка с `?perf=1` шлёт батчи
  `POST /api/client-perf` в `logs/perf-YYYY-MM-DD.jsonl` (кадры, этапы кадра,
  рендер, кэши, камера/зум, long tasks, память, worst-кадры); читать:
  `/api/client-perf/log?key=bz2-diag-2026&session=...`.
- m58: по логам с телефона убрана пиксельная перекраска в кадре — вместо
  `getImageData`/`putImageData` используются заранее подготовленные маски
  (`D:/AI/units/make_tint_masks.py` → `anim/*_mask.webp` половинного размера
  и `building/*_mask.png`; в `meta.json` поля `maskExt/maskW/maskH/maskFrameW/
  maskFrameH`), наложение через canvas-композитинг. При смене бакета зума кэши
  не сбрасываются, отсечение по экрану потипное с реальным запасом под спрайт.
- m59: WebGL2-рендер фона (`public/js/gl-scene.js`): terrain чанками 1024×1024,
  деревья/ресурсы батчами спрайтов, тени пачкой треугольников; `#gameScene`
  под прозрачным 2D-оверлеем `#game` (здания/юниты/UI), виньетка в CSS.
  Деревья/ресурсы перед юнитами/зданиями дорисовываются на 2D-оверлее для
  сохранения перекрытий. Fallback на Canvas2D при отсутствии WebGL2.
- m60: полный WebGL2-рендер в одном canvas `#game`: terrain, все спрайты
  (ресурсы/здания/юниты/эффекты) в глубинной сортировке run-length батчами,
  перекраска командным цветом в фрагментном шейдере по HSV-правилам (без масок
  и getImageData), фигуры UI/выделений через `public/js/shape-batch.js`,
  виньетка шейдером. Листы анимаций в GPU уменьшаются до 2048 px по большей
  стороне; текстуры кэшируются LRU до 260 МБ. 2D-рендер остался fallback'ом.
- m61: исправлены статоры по логам m60 — `patchTerrain` больше не вызывает
  полный `bakeTerrain`, а точечно правит маски и участок terrain (160×128),
  terrain-чанки в GL 256×256 (дешёвая перезаливка при вырубке), `resourceDrawables`
  не пересобираются целиком. Крупные листы анимаций готовятся в фоне через
  `createImageBitmap` (≤2048 px) и загружаются в GPU по одной текстуре за кадр;
  пока текстура готовится, юнит рисуется запасной анимацией/статикой. В
  `?perf=1` добавлены `glUploadKeys`, `glUploadMs` (макс за окно), `glUploadMB`
  (сумма), `glUploadTexMs/glUploadMipMs`, `glPendingUploads`, `glEvictions`.
- m63: под зданиями убраны тёмные эллипсы-тени (WebGL и 2D-fallback).
  Ферма не участвует в `findOccludingBuildings` и не становится полупрозрачной;
  для юнитов на её клетках поверх нижней части (13 px пешие, 18 px конные)
  рисуется фрагмент той же текстуры фермы — эффект «по колено/пояс в траве».
  Для скрытности в лесу добавлены `isUnitInForest`/`canTeamSeeUnit` в
  `shared/world.js`: вражеские юниты в лесу не рисуются (WebGL/2D), не видны на
  миникарте/healthbar-ах, не выбираются кликом и не наводятся ИИ/башнями/
  автоатакой; свои и союзные юниты по команде в лесу и у кромки леса видны, а
  перекрывающие их деревья рисуются с alpha 0.6 (`findOccludingTrees`,
  `canTeamSeeUnit`). Деревья не путать с фермой: ферма всегда
  непрозрачна. Здания ставятся минимум в 1 клетке от воды (включая
  стартовые, `addPrebuilt` при необходимости сдвигает их на сухое место).
- m62: `createImageBitmap` с уменьшением перенесён в Worker
  (`public/js/texture-worker.js`) — на Android он блокировал главный поток на
  100–375 мс; теперь Worker отдаёт готовый `ImageBitmap`, а главный поток только
  грузит текстуру в GPU (одна за кадр). Выбор анимации определяется по
  `meta.json`, а не по готовности текстуры (простаивающие юниты больше не
  запрашивают лист атаки). В меню демо-мир не рендерится: базовые 31 текстура
  прогреваются в фоне по 4 мс на кадр; при старте локальной/онлайн-игры
  показывается экран загрузки `#loadingOverlay` с прогрессом, который ждёт
  ассеты, прогрев текстур и анимации видимых юнитов (таймаут 3 с). В perf-логе
  появился признак `game.loading`.
- m65: по логу `?perf=1` с телефона (m63) убраны зависания 0.7–1.2 с при
  появлении новых листов анимаций. Причина была в двойной работе: `art.js`
  сначала декодировал полный исходник 2K–4K через `Image`+`decode()` на главном
  потоке, а затем `gl-scene` повторно скачивал и декодировал его в Worker.
  Теперь WebGL-путь берёт только метаданные `meta.json` (`getArtUrl`,
  `isTextureReady(key, box)`) и сразу готовит лист в Worker; готовых
  `ImageBitmap` в очереди не больше двух, в GPU — одна текстура за кадр. Пока
  лист готовится, рисуется статичный спрайт. В «Набегах» за 30 с до волны
  заранее готовятся `walk`/`attack` листы её типов юнитов (`RAID_WAVE_PLAN`).
  2D-fallback по-прежнему использует `art.js` и маски.
- m66: бюджет LRU-кэша GPU-текстур увеличен с 260 до 340 МБ — в длинных боях
  активные листы реже вытесняются и перезагружаются.
- m67: уровни графики (`quality.js`):
  - Низкое — листы 1024 px, DPR до 1.5, бюджет 200 МБ;
  - Среднее — 1536 px, DPR до 2, бюджет 260 МБ;
  - Высокое — 2048 px, DPR до 2, бюджет 340 МБ;
  - Авто — `deviceMemory <= 2` или ядра `<= 4` → Среднее (3 ГБ телефон
    сообщает `navigator.deviceMemory = 2`), `deviceMemory <= 1` или ядра `<= 2`
    → Низкое, иначе Высокое.
  Селекты «Графика» в главном и игровом меню, выбор в
  `localStorage["bz2GraphicsQuality"]`; при смене размера листов
  `GLSceneRenderer.applyQuality` сбрасывает анимационные текстуры и очередь
  Worker (`qualityGeneration`), листы пересобираются в новом размере в фоне;
  `resize()` ограничивает DPR значением уровня. Затронуты также отклик кнопок
  найма/военачальника (оптимистичное локальное применение) и реконнект без
  перезагрузки terrain (см. `FEEDBACK.md`, m67).
- m77: при выделении башни на земле рисуется изометрическое кольцо радиуса
  атаки (`drawTowerRadii` в 2D и `addTowerRadiiShapes` в WebGL, красное,
  `BUILDING_DEFS.tower.range = 5`). Круг радиуса r в плоскости тайлов
  проецируется в эллипс с полуосями `r * TILE_W / √2` и `r * TILE_H / √2`.
- m79: при выборе постройки башни клетки, запрещённые из-за уже стоящих
  башен (радиус `towerSpacingRadius`: 8 клеток, в «Набегах» 2), закрашиваются
  жёлтым (`towerForbiddenTileSet`, `drawTowerForbiddenTiles` /
  `addTowerForbiddenTilesShapes`). Зелёный радиус у выбранной башни убран —
  остался только красный радиус атаки.

Возможные дальнейшие шаги / известные ограничения:
- Стилевой разрыв: низкополигональная гранёная лошадь Quaternius на фоне
  гладких персонажей; при желании — замена/сглаживание лошади (вариант C).
- Пересвеченные белые головки топора/кирки/наконечников (свет EEVEE + Standard).
- Безликие лица крестьянина/ополченца (можно добавить шлем/волосы/текстуру лица).
- Круглый деревянный щит ополченца без командного цвета (в игре тонируется одежда).
- Смерть конных: всадник остаётся в седловой позе и падает вместе с лошадью
  (владелец ранее считал смерть нормальной; при желании можно сделать отдельную
  анимацию падения всадника).
- `attack_walk` в игре включается при `moving && task === "attack" && cooldown > 0`
  (догоняет/двигается в бою). Если владелец захочет видеть атаку-на-ходу на всём
  подходе к цели — поменять условие в `render.js`.
- Внешние скрипты `D:/AI/units/*.py` не в git; при переносе на другую машину их
  нужно скопировать/восстановить (они небольшие и описаны выше).

## 9. Быстрый чек-лист после правок графики

1. Внести правки в `D:/AI/units/render_free_sprites.py` (или `free_scene.py`).
2. `--quick` на затронутых юнитах/действиях, посмотреть контактный лист.
3. Полный рендер по юнитам отдельными процессами (удалить `free_render` заранее).
4. `check_free_frames.py` → `issues 0`.
5. `package_free_game.py` (обновляет `anim/`, `unit/`, `meta.json`).
6. При новых действиях/подписях обновить `public/units-v5/anim/index.html`,
   `ACTIONS` в упаковщике/чекере, при необходимости `render.js` и `server.js`.
7. Поднять версию в `public/js/build.js`, дописать пункт в `FEEDBACK.md`.
8. `npm run check`, `npm test`, ветка `agent/...` → commit → merge в `test` → push →
   `scripts/deploy-test.ps1`, проверить `/v2/health` и совпадение WebP на тесте.
9. В конце — `C:\AI\mine.ps1 -Action both` и `-Action status` (майнинг должен быть ok).

## 10. Переход на WebGL2: зачем и как (m55–m60)

Этот раздел — история решения и описание текущей архитектуры рендера, чтобы не
вернуться случайно к старой схеме и понимать, куда добавлять новую графику.

### 10.1. Почему ушли с Canvas2D

Проблема проявилась на телефоне владельца (Samsung SM-M146B, Android 15,
Яндекс Браузер, экран 90 Гц, DPR 2.8125 → ограничен до 2, вьюпорт 384×857).
Замеры шли через `?perf=1` (m57): клиент шлёт батчи кадров и этапов рендера на
`POST /api/client-perf`, сервер пишет их в `logs/perf-YYYY-MM-DD.jsonl`.

Что показали замеры по шагам:

- **m56–m57.** Главный тормоз — перекраска спрайтов в Canvas2D. Натуральные
  размеры листов анимаций не влезали в лимит кэша (одна атака — 48–67 МБ), кэш
  постоянно промахивался, и каждый промах перекрашивал кадр через
  `getImageData`/`putImageData` — 20–60 мс на кадр, лавина промахов при
  движении/атаке. При этом сама перекраска — попиксельная работа в JS/2D.
- **m58.** Перекраску перевели на заранее посчитанные маски
  (`D:/AI/units/make_tint_masks.py` → `anim/*_mask.webp` половинного размера,
  `building/*_mask.png`) и canvas-композитинг вместо `getImageData`. Промахи
  стали дешевле, но: средний FPS на телефоне 28.2, p50 кадра 33.2 мс, JS-сцена
  7.8 мс; тинт-кэш всё ещё промахивался (74 промаха за 5 с), отдельные кадры
  до 110 мс.
- **m59.** Terrain, деревья и ресурсы вынесли в WebGL2 (отдельный прозрачный
  canvas `#gameScene` под 2D-оверлеем `#game`). Средний FPS вырос 28.2 → 41.5,
  p50 33.2 → 20.6 мс, JS-сцена 7.8 → 0.6 мс. Но остался прозрачный 2D-оверлей
  с юнитами, зданиями, эффектами и UI: overlay 4.3 мс, те же 74 тинт-промаха
  за 5 с (до 110 мс), плюс композитинг второго прозрачного canvas и
  CSS-виньетки. Пропуски vsync были кратны 11.1 мс (шаг 90 Гц) — это уже
  стоимость композитинга слоёв, а не JS.
- **Вывод.** Canvas2D-слой с попиксельной перекраской и наложением второго
  canvas принципиально не даёт стабильных 60 FPS на этом телефоне. Нужна одна
  сцена целиком на GPU: спрайты — текстурами, перекраска — в шейдере, фигуры —
  треугольниками, виньетка — тоже шейдером, один canvas без оверлея.

### 10.2. Хронология

- **m55** — качество спрайтов (256/320 px, WebP 94), хват топора/кирки, новое
  крупное дерево (одно на клетку).
- **m56** — экранный тинт-кэш с бакетами DPR×зум, кэш спрайтов сцены, отсечение
  по экрану, ленивая загрузка листов в `art.js`, листы ≤ 4096 px.
- **m57** — логгирование `?perf=1` и серверные эндпоинты `/api/client-perf*`:
  поля `frames`, `parts`, `render`, `camera`, `longTasks`, `worst` — на этих
  данных и построены выводы.
- **m58** — предрасчитанные маски и canvas-композитинг без `getImageData`,
  потипное отсечение по экрану, кэш без сброса при смене бакета зума.
- **m59** — WebGL2-фон (`public/js/gl-scene.js`): terrain чанками 1024×1024,
  деревья/ресурсы батчами спрайтов, тени треугольниками; `#gameScene` под
  прозрачным 2D-оверлеем `#game`, виньетка — CSS.
- **m60** — полный WebGL2-рендер всей сцены в одном canvas `#game`.
  `#gameScene` и `.game-vignette` убраны из `index.html`/`style.css`.

### 10.3. Как устроена сцена в m60

Точка входа: `main.js` вызывает `renderer.render(view, camera, state)`.
`WorldRenderer` в конструкторе пытается создать `GLSceneRenderer` на canvas
`#game`; если WebGL2 недоступен — тот же canvas получает 2D-контекст
(`ctx2d`) и работает старый путь `render2D` (fallback). Основной путь —
`renderGL`, один кадр состоит из фаз:

1. `gl.beginFrame(view, camera, offsetX)` — размер canvas =
   `view.width*dpr × view.height*dpr`, `gl.clear` цветом подложки, блендинг
   `ONE / ONE_MINUS_SRC_ALPHA` (текстуры и цвета premultiplied), юниформы
   преобразования мира в clip-space (`uScale`, `uOffset`).
2. `gl.drawTerrain(...)` — чанки terrain 256×256 (текстуры с мипмапами),
   видимые чанки отсекаются по камере. Terrain по-прежнему запекается в 2D-canvas
   `this.terrain` (`bakeTerrain`), но при изменении клетки `patchTerrain` больше
   не пересобирает всю карту: он обновляет маски слоёв только вокруг клетки
   (с обрезкой перерисовки по очищенному прямоугольнику), перерисовывает
   локальный участок terrain 160×128 и помечает клетку грязной; `updateTerrainTiles`
   перезаливает только затронутые чанки. Полный `bakeTerrain` остаётся для
   старта/смены карты/`onArtReady`.
3. `gl.drawShapes(groundBatch)` — мировые фигуры до/под спрайтами: тени
   деревьев/ягод/зданий, кольца выбранных юнитов, пути, рябь рыбы.
4. `gl.drawSprites(sceneSprites)` — все видимые ресурсы, рыба, здания и юниты,
   отсортированные по глубине (`depth`), чтобы сохранять перекрытия (юнит за
   деревом/зданием, ферма под крестьянами, выделенные юниты поверх остальных —
   им добавлено +10000 к глубине). Здания за юнитами рисуются с alpha 0.65
   (`findOccludingBuildings`).
5. `gl.drawShapes(midBatch)` — маркеры точки сбора и healthbar-ы (они всегда
   поверх спрайтов, но под UI-выделениями).
6. `gl.drawSprites(effectSprites)` — смерти юнитов (лист `anim/<type>/death`) и
   повёрнутые спрайты стрел.
7. `gl.drawShapes(uiBatch)` — прогресс постройки, статусы ресурсов (богатая
   жила, `!` у истощённого, полоска остатка), выделение ресурса/клетки/здания,
   призрак постройки, hover, маркер приказа, рамка выделения, эффекты
   firework/hit.
8. `gl.drawVignette()` — полноэкранный треугольник с шейдером виньетки
   (`uSize`, `uRadius`, альфа до 0.32).

Спрайты в WebGL:

- вершина `pos(2), uv(2), alpha(1)` — 5 float; UV берутся из bbox спрайта в
  атласе/листе (`meta.json`: `x/y/cw/ch`, для листов `frameW/frameH/frames/fps`,
  кадр и направление выбираются сдвигом UV);
- батчинг run-length по порядку глубины: подряд идущие спрайты с одной
  текстурой, режимом перекраски, правилом и цветом сливаются в один
  `drawArrays`; порядок глубины при этом не ломается. На тестовой сцене —
  ~25–26 draw call за кадр;
- перекраска — во фрагментном шейдере `SPRITE_FS` по HSV-правилам (те же
  пороги, что были у `unitClothPixel` и акцентов зданий): `uColor`, `uTintMode`,
  `uRule1 (hueMin, hueMax, satMin, satMax)`, `uRule2 (valMin, valMax, kScale,
  kMin)`, `uKMax`. В `render.js` правила: `BUILDING_TINT_RULE`, `TINT_RULE_GREEN`
  (лучники/ополчение/конница), `TINT_RULE_STEEL` (мечник/рыцарь),
  `TINT_RULE_VILLAGER` (крестьянин). Маски и `getImageData` в основном пути не
  используются — `requestArt` в m60 больше не тянет маски; маски остались только
  у 2D-fallback;
- текстуры: `UNPACK_PREMULTIPLY_ALPHA_WEBGL = true`, `CLAMP_TO_EDGE`,
  `LINEAR_MIPMAP_LINEAR`; большие листы анимаций уменьшаются до `maxTextureSide`
  по большей стороне (зависит от уровня графики: 1024 / 1536 / 2048 px; при DPR 2
  тело юнита на экране ~128/190 px, запас чёткости сохраняется). Крупные текстуры (листы
  анимаций) готовит Worker `public/js/texture-worker.js`: скачивает исходник,
  декодирует и уменьшает через `createImageBitmap` с `resizeQuality: "high"` и
  `premultiplyAlpha: "premultiply"`, возвращает `ImageBitmap` (createImageBitmap
  на главном потоке на Android блокировал его на 100–375 мс). В WebGL-пути лист
  ставится в очередь по метаданным `meta.json` (`getArtUrl`), без загрузки
  полного `Image` в `art.js`; готовых `ImageBitmap` держится не больше двух, в
  `beginFrame` в GPU загружается не более одной подготовленной текстуры за кадр;
  `isTextureReady(key, box)` сообщает рендеру, что пока нужно рисовать статичный
  спрайт. Если Worker недоступен или не смог, используется резервный путь
  (загрузка через `art.js` и старая синхронная загрузка через canvas). Кэш
  текстур — LRU на `textureBudgetMB` уровня графики (по умолчанию в m67:
  200 / 260 / 340 МБ), при переполнении вытесняются давно не использованные
  текстуры (текстуры текущего кадра не трогаются). `resize()` ограничивает DPR
  значением `dprCap` уровня (1.5 для Низкого, 2 для Среднего/Высокого). Базовые
  (неанимационные) текстуры `preloadStep` заранее грузит в фоне в меню и на
  экране загрузки. Для «Набегов» `renderGL` за ~30 с до волны ставит в
  `glScene.prefetch` листы `walk`/`attack` юнитов следующей волны.

Цветные фигуры и UI:

- `public/js/shape-batch.js` — `ShapeBatch`: накопитель треугольников
  `pos(2) + rgba(4)` (6 float), premultiplied-вывод в шейдере `SHAPE_FS`.
  Методы: `rect/rectStroke/line/polygon/polygonStroke/polyline/ellipseFill/
  ellipseStroke/dashedLine/dashedPolyline/dashedRect`, парсеры `parseColor`
  (`#rrggbb`, `#rgb`, `rgba(...)`) и `colorToRgb` с кэшем.
- Три батча на кадр (`groundBatch`, `midBatch`, `uiBatch`) переиспользуются между
  кадрами, `reset()` только обнуляет счётчик. Новые фигуры/индикаторы нужно
  добавлять сюда же, а не на отдельный 2D-canvas.

### 10.4. Что дало и как проверять

- Локальный замер m60 (Chrome headless, мобильный вьюпорт 390×844, DPR 2,
  все юниты в атаке, 3 с прогрева): ~60 FPS, p50/p95 16.7 мс, `sceneMax`
  ~0.6 мс, `overlayMax` ~1 мс, ~26 draw call, после прогрева 0 загрузок
  текстур, GPU-текстуры ~88 МБ. Это замер на ПК; реальную картину на телефоне
  даёт `?perf=1`.
- В `?perf=1` для WebGL добавлены поля `render.glActive`, `glDrawCalls`,
  `glTextureMB`, а в m61 — агрегаты за окно: `glUploads` (кол-во загрузок),
  `glUploadMs` (максимум одного кадра загрузки), `glUploadMB` (сумма МБ),
  `glUploadTexMs`, `glUploadMipMs`, `glUploadKeys` (ключи листов с мс/МБ),
  `glPendingUploads`, `glEvictions` (плюс прежние
  `terrain*/build*/sort*/scene*/overlay*`). Если на телефоне снова видно
  подвисание при появлении новой анимации — `glUploadKeys/glUploadMs` покажут
  конкретный лист и время (tex/mipmap); если там пусто, смотреть `sceneMs` и
  `rebakeMs`.
- Проверка fallback: запуск Chrome с `--disable-webgl --disable-webgl2` —
  `glScene` отсутствует, `ctx2d` есть, старый `render2D` рисует ту же сцену
  (с масками и тинт-кэшем).

### 10.5. Правила, чтобы не откатиться назад

- Не возвращать в основной путь `getImageData`/`putImageData` и попиксельную
  перекраску JS; не делать поверх WebGL второй прозрачный canvas или 2D-оверлей
  (композитинг слоёв и есть источник пропусков vsync на телефоне).
- Порядок глубины важнее экономии draw call: спрайты сортируются по `depth`, а
  батчинг только склеивает соседние одинаковые спрайты; нельзя группировать по
  текстуре через всю сцену — сломаются перекрытия юнит/дерево/здание.
- При правке правил перекраски менять и шейдерные правила в `render.js`
  (`BUILDING_TINT_RULE`, `TINT_RULE_*`), и `unitClothPixel` в fallback.
- Новые ассеты — через `meta.json` и `getArt`; для листов держать в уме лимит
  `maxTextureSide` (1024/1536/2048 px по уровню графики) и LRU-бюджет уровня
  (200/260/340 МБ). Маски `*_mask.*` для WebGL не нужны.
- Меняя terrain, помечать его грязным (`rebake()` / dirty tiles), чтобы
  обновлялись GL-чанки; иначе изменения клеток не попадут на экран. Для
  одиночной клетки использовать `patchTerrain` (точечные маски + локальный
  участок terrain), а не полный `bakeTerrain` — именно он давал 50–260 мс
  статоры при вырубке леса.
- Крупные листы анимаций не грузить в GPU синхронно в `getTexture` и не
  декодировать полный исходник через `art.js` в WebGL-пути: держать фоновую
  подготовку в Worker по метаданным `meta.json` (`getArtUrl`), лимит готовых
  `ImageBitmap` (2) и одной загрузки в GPU на кадр; пока текстуры нет — рисовать
  статичный спрайт. Не вызывать `createImageBitmap` с resize в главном потоке —
  на телефоне он блокирует кадр. Выбор действия юнита (`sheetExists`) должен
  опираться на `meta.json`, а не на готовность текстуры.
- В меню не рендерить игровую сцену (никаких листов анимаций); прогрев базовых
  текстур — только через `preloadStep` с бюджетом на кадр. Старт игры — через
  экран загрузки `#loadingOverlay` и warmup-кадры до готовности текстур
  (см. `frame()` в `main.js`).
- Любую новую графику сцены/интерфейса делать спрайтом или фигурой
  `ShapeBatch` в соответствующей фазе `renderGL`; если функциональность есть
  только в WebGL-пути — либо продублировать в `render2D`, либо явно описать
  ограничение fallback.
- После правок рендера проверять оба пути (WebGL и `--disable-webgl`), `npm run
  check`, `npm test`, визуально — выделение, healthbar-ы, перекрытия, зум 2.4,
  вырубку дерева, а на телефоне — `?perf=1`.
