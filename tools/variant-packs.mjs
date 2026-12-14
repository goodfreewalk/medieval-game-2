// Наборы промптов для вариантов графики в стиле Age of Empires 1.
//
// Один «стиль» = общая манера рисования (пиксель-арт, мультяшный и т.п.).
// Внутри стиля каждый ассет генерируется в нескольких вариантах (v1..vN),
// чтобы владелец мог выбрать лучший кадр на странице предпросмотра.
//
// Ассеты сгруппированы по типу: местность, ресурсы, постройки, юниты,
// эффекты, иконки. Идентификаторы по возможности совпадают с ключами
// игрового мира (public/js/shared/world.js): town, barracks, villager и т.д.

export const STYLE_PACKS = [
  {
    id: "aoe1",
    name: "Age of Empires 1",
    note: "Изометрия 2:1, тёплый пиксель-арт 1997 года, читаемые силуэты",
    model: "flux4b",
    seed: 4100,
    tolerance: 46,
    // Мягкое уменьшение из 1024 px даёт «нарисованный» вид AoE1,
    // без крупных квадратных пикселей современного pixel-art.
    pixel: false,
    stylePrompt:
      "Age of Empires 1 (1997) isometric RTS game art, hand-painted pixel art, " +
      "warm earthy palette, crisp readable shapes, strong silhouette, " +
      "three-quarter top-down isometric view, evenly lit, no text, no UI",
    texturePrompt:
      "Age of Empires 1 (1997) style ground texture, hand-painted pixel art, " +
      "warm earthy palette, subtle detail, evenly lit, viewed from directly above, " +
      "flat, uniform, no horizon, no text",
    iconPrompt:
      "Age of Empires 1 (1997) style game icon, hand-painted pixel art, " +
      "warm palette, bold readable shape, centered, no text",
    negative:
      "text, watermark, signature, logo, UI, HUD, menu, frame, border, " +
      "photorealistic, 3d render, modern, blurry, low contrast, " +
      "gradient background, vignette, reflection, lens flare"
  }
];

// Ключи стилей, которые точно должны попасть в манифест,
// даже если файлов пока нет (страница покажет «нет ассетов»).
export const ASSET_GROUPS = [
  {
    type: "terrain",
    name: "Местность",
    assets: [
      {
        id: "grass",
        name: "Трава",
        kind: "tile",
        subject:
          "seamless square grass ground texture, short green lawn, " +
          "tiny grass tufts and a few small stones, uniform coverage"
      },
      {
        id: "grassDark",
        name: "Тёмная трава",
        kind: "tile",
        subject:
          "seamless square dark green grass ground texture, shaded meadow, " +
          "short grass tufts, uniform coverage"
      },
      {
        id: "dirt",
        name: "Земля",
        kind: "tile",
        subject:
          "tileable packed dirt ground texture, uniform brown soil, " +
          "small pebbles scattered evenly, flat ground only"
      },
      {
        id: "water",
        name: "Вода",
        kind: "tile",
        subject:
          "tileable open water texture, top-down view of deep blue-green sea surface, " +
          "small repeating wave ripples, uniform open water from edge to edge"
      }
    ]
  },
  {
    type: "resource",
    name: "Ресурсы",
    assets: [
      {
        id: "tree",
        name: "Лес",
        kind: "sprite",
        subject:
          "cluster of two or three medieval forest trees, thick trunks and " +
          "dense green crowns, pine and broadleaf, full crowns visible"
      },
      {
        id: "rock",
        name: "Камни",
        kind: "sprite",
        subject:
          "cluster of grey boulders and stone chunks, sharp edges, moss on top"
      },
      {
        id: "gold",
        name: "Золото",
        kind: "sprite",
        subject:
          "gold ore vein, yellow gold nuggets embedded in grey rock, sparkling"
      },
      {
        id: "iron",
        name: "Железо",
        kind: "sprite",
        subject:
          "iron ore vein, dark metallic ore chunks with rust in grey rock"
      },
      {
        id: "berry",
        name: "Ягоды",
        kind: "sprite",
        subject:
          "berry bush with small red berries and green leaves, full bush visible"
      }
    ]
  },
  {
    type: "building",
    name: "Постройки",
    assets: [
      {
        id: "town",
        name: "Ратуша",
        kind: "sprite",
        subject:
          "medieval town center, stone keep with wooden roof and a tall banner, " +
          "small courtyard, full building visible"
      },
      {
        id: "house",
        name: "Дом",
        kind: "sprite",
        subject:
          "small medieval peasant house, timber frame walls, thatched roof, " +
          "smoke from a chimney, full building visible"
      },
      {
        id: "warehouse",
        name: "Склад",
        kind: "sprite",
        subject:
          "medieval wooden storehouse, barrels and crates by the door, " +
          "plank roof, full building visible"
      },
      {
        id: "market",
        name: "Рынок",
        kind: "sprite",
        subject:
          "medieval market stall with striped awning, wooden counter, " +
          "sacks and crates, full stall visible"
      },
      {
        id: "barracks",
        name: "Казарма",
        kind: "sprite",
        subject:
          "medieval barracks, long timber building with weapon rack and shields, " +
          "training yard, full building visible"
      },
      {
        id: "stable",
        name: "Конюшня",
        kind: "sprite",
        subject:
          "medieval stable with open wooden doors, hay bales and a horse, " +
          "full building visible"
      },
      {
        id: "tower",
        name: "Башня",
        kind: "sprite",
        subject:
          "tall medieval stone watchtower with wooden hoarding and flag, " +
          "full tower visible"
      },
      {
        id: "lumberCamp",
        name: "Лесопилка",
        kind: "sprite",
        subject:
          "medieval woodcutter camp, stacked logs, stump, saw and small shed, " +
          "full camp visible"
      },
      {
        id: "mill",
        name: "Мельница",
        kind: "sprite",
        subject:
          "medieval windmill with four sails and stone base, sack of flour, " +
          "full building visible"
      },
      {
        id: "mine",
        name: "Шахта",
        kind: "sprite",
        subject:
          "mine entrance in a rock face, wooden support beams and a cart, " +
          "full entrance visible"
      },
      {
        id: "farm",
        name: "Ферма",
        kind: "sprite",
        subject:
          "small wheat field plot with golden wheat, wooden fence, " +
          "full plot visible"
      }
    ]
  },
  {
    type: "unit",
    name: "Юниты",
    assets: [
      {
        id: "villager",
        name: "Крестьянин",
        kind: "sprite",
        subject:
          "medieval villager, simple tunic and cap, holding a hoe, " +
          "full body, standing, front three-quarter view"
      },
      {
        id: "militia",
        name: "Ополченец",
        kind: "sprite",
        subject:
          "medieval militia soldier, leather cap and padded armor, spear and " +
          "round wooden shield, full body, standing"
      },
      {
        id: "archer",
        name: "Лучник",
        kind: "sprite",
        subject:
          "medieval archer, green hood, holding a wooden bow, quiver on back, " +
          "full body, standing"
      },
      {
        id: "swordsman",
        name: "Мечник",
        kind: "sprite",
        subject:
          "medieval swordsman, chainmail and helmet, sword and kite shield, " +
          "full body, standing"
      },
      {
        id: "lightCavalry",
        name: "Конный ополченец",
        kind: "sprite",
        subject:
          "light cavalry rider on a brown horse, long spear, leather armor, " +
          "full horse and rider visible"
      },
      {
        id: "horseArcher",
        name: "Конный лучник",
        kind: "sprite",
        subject:
          "mounted archer on a horse, drawn bow, light armor, " +
          "full horse and rider visible"
      },
      {
        id: "knight",
        name: "Тяжёлый рыцарь",
        kind: "sprite",
        subject:
          "heavy knight in full plate armor on an armored horse, long lance, " +
          "full horse and rider visible"
      }
    ]
  },
  {
    type: "effect",
    name: "Эффекты",
    assets: [
      {
        id: "hit",
        name: "Удар",
        kind: "sprite",
        subject:
          "small bright impact spark, sharp white and yellow star burst, " +
          "single effect, isolated"
      },
      {
        id: "dust",
        name: "Пыль",
        kind: "sprite",
        subject:
          "small round dust cloud, soft brown puffs, single effect, isolated"
      },
      {
        id: "arrow",
        name: "Стрела",
        kind: "sprite",
        subject:
          "single arrow in flight, wooden shaft and feather fletching, " +
          "side view, isolated"
      }
    ]
  },
  {
    type: "icon",
    name: "Иконки",
    assets: [
      {
        id: "food",
        name: "Еда",
        kind: "icon",
        subject: "food icon, wheat sheaf and a piece of meat"
      },
      {
        id: "wood",
        name: "Дерево",
        kind: "icon",
        subject: "wood icon, stack of cut logs"
      },
      {
        id: "gold",
        name: "Золото",
        kind: "icon",
        subject: "gold icon, pile of gold coins"
      },
      {
        id: "stone",
        name: "Камень",
        kind: "icon",
        subject: "stone icon, grey stone blocks"
      },
      {
        id: "iron",
        name: "Железо",
        kind: "icon",
        subject: "iron icon, iron ingots"
      }
    ]
  }
];

const KIND_TAIL = {
  tile:
    "seamless square texture tile, flat top-down view, edge-to-edge, " +
    "uniform lighting, no objects, no path, no shadow, no border",
  sprite:
    "single game object, full object visible, centered, " +
    "isolated on a solid flat magenta background, no ground plane, " +
    "no cast shadow, no scenery, no border",
  icon:
    "single game icon, centered, isolated on a solid flat magenta background, " +
    "no cast shadow, no border"
};

export function allAssets() {
  const list = [];
  for (const group of ASSET_GROUPS) {
    for (const asset of group.assets) {
      list.push({ ...asset, type: group.type, typeName: group.name });
    }
  }
  return list;
}

export function buildPrompt(style, asset) {
  let head;
  if (asset.kind === "tile") head = style.texturePrompt;
  else if (asset.kind === "icon") head = style.iconPrompt;
  else head = style.stylePrompt;
  return `${head}, ${asset.subject}, ${KIND_TAIL[asset.kind]}`;
}

export function buildNegative(style, asset) {
  const kindNegative =
    asset.kind === "tile"
      ? "objects, trees, rocks, path, road, tracks, wheel ruts, map, " +
        "coast, shoreline, beach, island, land, terrain, boat, horizon, sky, " +
        "perspective, duplicate pattern"
      : "multiple separate objects, cropped, background scenery, ground plane, " +
        "cast shadow, text, watermark, frame";
  return `${style.negative}, ${kindNegative}`;
}
