// Три несхожих стиля и наборы анимаций для пилота.
//
// Один стиль = одна манера рисования. Для каждого ассета генерируется
// ровно один вариант в стиле (всего три), а для юнитов — спрайт-лист
// 2×2 с четырьмя кадрами действия.

export const SHEET = 1024;
export const FRAME = 256;

export const STYLES = [
  {
    id: "classic",
    name: "Классика AoE1",
    note: "Тёплый пиксель-арт 1997 года, как выбранный ранее",
    model: "flux9b",
    pixel: false,
    seed: 9100,
    prefix:
      "Age of Empires 1 (1997) isometric RTS game art, hand-painted pixel art, " +
      "warm earthy palette, crisp readable shapes, strong silhouette, " +
      "three-quarter top-down isometric view, evenly lit",
    texturePrefix:
      "Age of Empires 1 (1997) style ground texture, hand-painted pixel art, " +
      "warm earthy palette, flat top-down view, evenly lit",
    negative:
      "text, watermark, signature, ui, hud, menu, frame, border, " +
      "photorealistic, 3d render, modern, blurry, low contrast, " +
      "gradient background, vignette"
  },
  {
    id: "pixel",
    name: "16-битный пиксель",
    note: "Чёткие чёрные контуры, ограниченная яркая палитра, ретро-RTS",
    model: "flux9b",
    pixel: true,
    seed: 9200,
    prefix:
      "crisp 16-bit pixel art, retro 1990s RTS sprite, one-pixel black outlines, " +
      "limited saturated palette, flat shading, strong silhouette, " +
      "isometric three-quarter view, evenly lit",
    texturePrefix:
      "crisp 16-bit pixel art ground texture, retro RTS, one-pixel black outlines, " +
      "limited saturated palette, flat top-down view, evenly lit",
    negative:
      "text, watermark, signature, ui, hud, menu, frame, border, " +
      "photorealistic, 3d render, modern, blurry, low contrast, " +
      "gradient background, vignette"
  },
  {
    id: "painted",
    name: "Живописный",
    note: "Полуреалистичная ручная роспись, приглушённые цвета, мягкие тени",
    model: "flux9b",
    pixel: false,
    seed: 9300,
    prefix:
      "hand-painted semi-realistic medieval game art, warm evenly lit, " +
      "medium brightness, readable natural colors, soft daylight, " +
      "detailed cloth and metal, storybook illustration, " +
      "isometric three-quarter view",
    texturePrefix:
      "hand-painted ground texture, warm evenly lit, medium brightness, " +
      "readable natural colors, soft daylight, detailed, flat top-down view",
    negative:
      "text, watermark, signature, ui, hud, menu, frame, border, " +
      "photorealistic, 3d render, modern, blurry, low contrast, " +
      "gradient background, vignette, pixel art, dark, underexposed, " +
      "black silhouette, heavy shadows, night"
  }
];

export const STATICS = [
  {
    key: "terrain/grass",
    type: "terrain",
    id: "grass",
    kind: "tile",
    name: "Трава",
    subject:
      "seamless square grass ground texture, short green lawn, " +
      "tiny grass tufts and a few small stones, uniform coverage"
  },
  {
    key: "terrain/water",
    type: "terrain",
    id: "water",
    kind: "tile",
    name: "Вода",
    subject:
      "open water surface texture, large gentle ripples and clearly visible " +
      "wave crests, deep blue-green water, uniform open water"
  },
  {
    key: "resource/tree",
    type: "resource",
    id: "tree",
    kind: "sprite",
    name: "Лес",
    subject:
      "cluster of two medieval forest trees, thick trunks and dense green " +
      "crowns, pine and broadleaf"
  },
  {
    key: "resource/iron",
    type: "resource",
    id: "iron",
    kind: "sprite",
    name: "Железо",
    subject:
      "iron ore vein, dark metallic grey chunks with rusty orange veins, " +
      "heavy angular ore, clearly metallic and different from plain stone, " +
      "resting on the ground"
  },
  {
    key: "resource/berry",
    type: "resource",
    id: "berry",
    kind: "sprite",
    name: "Ягоды",
    subject:
      "one compact round berry bush with green leaves and red berries, " +
      "consistent single bush, full bush visible"
  },
  {
    key: "resource/fish",
    type: "resource",
    id: "fish",
    kind: "sprite",
    name: "Рыба",
    subject:
      "school of three small silver-blue fish swimming together, " +
      "top-down view, one compact group"
  },
  {
    key: "building/town",
    type: "building",
    id: "town",
    kind: "sprite",
    name: "Ратуша",
    subject:
      "medieval town center, stone keep with wooden roof and a tall banner, " +
      "small courtyard, full building visible"
  }
];

export const BASE_UNITS = [
  {
    id: "militia",
    name: "Ополченец",
    subject:
      "medieval militia soldier wearing a simple iron helmet and brown tunic, " +
      "one spear in his right hand and one round wooden shield in his left hand"
  },
  {
    id: "villager",
    name: "Крестьянин",
    subject:
      "medieval villager wearing a simple cloth cap and brown tunic, " +
      "holding one wood axe"
  },
  {
    id: "archer",
    name: "Лучник",
    subject:
      "medieval archer wearing a green hood, holding one wooden bow, " +
      "quiver of arrows on his back"
  }
];

export const ANIMATIONS = [
  {
    key: "unit/militia/walk",
    unit: "militia",
    action: "walk",
    name: "Ополченец — ходьба",
    fps: 8,
    frames: [
      "walking pose with the left leg forward and the right arm forward",
      "walking pose with the legs together and the body upright",
      "walking pose with the right leg forward and the left arm forward",
      "walking pose with the legs together and the body slightly turned"
    ]
  },
  {
    key: "unit/militia/attack",
    unit: "militia",
    action: "attack",
    name: "Ополченец — атака",
    fps: 10,
    frames: [
      "wind-up pose with the same single spear pulled back in the right hand, " +
        "shield in the left hand, weight on the back leg",
      "forward thrust with the same single spear, right arm extended, " +
        "shield in the left hand, front leg forward",
      "follow-through with the same single spear low, shield in the left hand, " +
        "body leaning forward",
      "recover pose with the same single spear upright, shield in the left hand, " +
        "standing"
    ]
  },
  {
    key: "unit/villager/walk",
    unit: "villager",
    action: "walk",
    name: "Крестьянин — ходьба",
    fps: 8,
    frames: [
      "walking pose with the left leg forward and the right arm forward",
      "walking pose with the legs together and the body upright",
      "walking pose with the right leg forward and the left arm forward",
      "walking pose with the legs together and the body slightly turned"
    ]
  },
  {
    key: "unit/villager/gather",
    unit: "villager",
    action: "gather",
    name: "Крестьянин — рубка",
    fps: 8,
    frames: [
      "axe raised above the head with both hands",
      "axe striking down, body bent forward",
      "axe low and pulled back, knees bent",
      "standing recover pose, axe at the side"
    ]
  },
  {
    key: "unit/archer/walk",
    unit: "archer",
    action: "walk",
    name: "Лучник — ходьба",
    fps: 8,
    frames: [
      "walking pose with the left leg forward and the right arm forward",
      "walking pose with the legs together and the body upright",
      "walking pose with the right leg forward and the left arm forward",
      "walking pose with the legs together and the body slightly turned"
    ]
  },
  {
    key: "unit/archer/shoot",
    unit: "archer",
    action: "shoot",
    name: "Лучник — выстрел",
    fps: 10,
    frames: [
      "nocking an arrow, bow lowered",
      "drawing the bowstring, bow raised and aiming",
      "releasing the arrow, bowstring moving forward",
      "recover pose, bow lowered"
    ]
  }
];

const TILE_TAIL =
  "seamless square texture tile, flat top-down view, edge-to-edge, " +
  "uniform lighting, no objects, no path, no shadow, no border";
const SPRITE_TAIL =
  "single game object, full object visible, centered, isolated on a solid flat " +
  "magenta background, no ground plane, no cast shadow, no scenery, no border";
export function staticPrompt(style, asset) {
  const head = asset.kind === "tile" ? style.texturePrefix : style.prefix;
  const tail = asset.kind === "tile" ? TILE_TAIL : SPRITE_TAIL;
  return `${head}, ${asset.subject}, ${tail}`;
}

export function staticNegative(style, asset) {
  const extra = asset.kind === "tile"
    ? "objects, trees, rocks, path, road, map, coast, shoreline, island, land, " +
      "boat, horizon, sky, perspective, shadow"
    : "multiple separate objects, cropped, background scenery, ground plane, " +
      "cast shadow, text, watermark, frame";
  return `${style.negative}, ${extra}`;
}

// Базовый кадр персонажа: он же референс для всех поз анимации.
export function basePrompt(style, unit) {
  return (
    `${style.prefix}, ${unit.subject}, full body, standing, three-quarter view, ` +
    "solid flat magenta background, single character, no text, no shadow, " +
    "no scenery, no ground plane, no border"
  );
}

export function baseNegative(style) {
  return (
    `${style.negative}, multiple characters, extra weapons, duplicate limbs, ` +
    "cropped, scenery, ground plane, cast shadow, text, watermark, border"
  );
}

export function framePrompt(style, unit, animation, pose) {
  return (
    `${style.prefix}, keep the exact same character: same face, same armor, ` +
    `same colors, same weapons, same proportions. ` +
    `Change only the pose: ${pose}. ` +
    "Full body, three-quarter view, solid flat magenta background, " +
    "single character, no text, no shadow, no scenery, no ground plane, no border"
  );
}

export function frameNegative(style, animation) {
  const extra =
    animation.action === "attack"
      ? "second spear, extra spear, duplicate spear, crossed spears, " +
        "two weapons, duplicate limbs"
      : animation.action === "shoot"
        ? "second bow, extra bow, duplicate bow, two weapons, duplicate limbs"
        : animation.action === "gather"
          ? "second axe, extra axe, duplicate axe, two weapons, duplicate limbs"
          : "extra weapons, duplicate weapons, duplicate limbs";
  return (
    `${style.negative}, different character, different armor, different colors, ` +
    `different face, ${extra}, multiple characters, text, watermark, ` +
    "scenery, ground plane, cast shadow, border"
  );
}
