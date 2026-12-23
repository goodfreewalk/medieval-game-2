const ICONS = {
  castle:
    '<path d="M4 21V9l2-1.5L8 9v3h3V9l2-1.5L15 9v3h3V9l2-1.5L22 9v12H4Z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/>',
  sword: '<path d="M4 20 18 6l2-2v4l-2 2L8 20H4v-3l10-10"/><path d="m4 17 3 3"/>',
  shield: '<path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
  villager:
    '<circle cx="12" cy="6.5" r="2.5"/><path d="M7 21v-4a5 5 0 0 1 10 0v4"/><path d="M9 12.5 7 21m8-8.5 2 8.5"/>',
  hammer: '<path d="m4 20 8-8"/><path d="M9 5l4-2 6 6-4 4-6-6 2-4"/><path d="m12 12 6 6-2 2-6-6"/>',
  bow: '<path d="M5 4c9 0 15 6 15 16"/><path d="M5 4c0 9 5 14 15 16"/><path d="M5 4 19 20"/>',
  crown: '<path d="m4 17-1-9 5 4 4-7 4 7 5-4-1 9H4Z"/><path d="M6 21h12"/>',
  bot: '<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4"/><circle cx="9" cy="13" r="1"/><circle cx="15" cy="13" r="1"/><path d="M9 17h6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Z"/><path d="M9 3v15m6-12v15"/>',
  flag: '<path d="M6 21V4"/><path d="M6 4h11l-2 4 2 4H6"/>',
  transfer: '<path d="M4 8h13"/><path d="m14 5 3 3-3 3"/><path d="M20 16H7"/><path d="m10 13-3 3 3 3"/>',
  research: '<path d="M4 19h16"/><path d="M6 16a6 6 0 1 1 12 0"/><path d="M12 4v2m6 2 1.5-1.5M6 8 4.5 6.5"/><path d="M12 10v3h3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  door: '<path d="M5 21V4h10v17"/><path d="M15 12h4l-2-2m2 2-2 2"/><circle cx="11" cy="12" r="1"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  play: '<path d="M8 5v14l11-7L8 5Z"/>',
  leave: '<path d="M10 5H5v14h5"/><path d="M14 12h7m-3-3 3 3-3 3"/>',
  food: '<path d="M5 4v7a3 3 0 0 0 6 0V4"/><path d="M8 11v9"/><path d="M15 4c-2 2-2 8 0 10v6"/>',
  wood: '<path d="M4 17c4-1 7-4 8-8"/><path d="m14 4 5 5-4 4-5-5 4-4Z"/><path d="M4 21h9"/>',
  gold: '<circle cx="12" cy="12" r="7"/><path d="M12 8v8m-3-4h6"/>',
  stone: '<path d="m4 16 4-8 5 3 4-3 3 8-8 4-8-4Z"/>',
  iron: '<path d="M5 7h14l-2 12H7L5 7Z"/><path d="M8 4h8l1 3"/><path d="M9 11h6"/>',
  population: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-2a6 6 0 0 1 12 0v2"/><circle cx="17" cy="9" r="2"/><path d="M15 21v-1a4 4 0 0 1 6-3.5"/>',
  arrowUp: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  save: '<path d="M5 3h12l3 3v15H4V3h1Z"/><path d="M8 3v6h8V3"/><path d="M8 21v-7h8v7"/>',
  warning: '<path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5"/><circle cx="12" cy="18" r="1"/>',
  auto: '<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.6 4.5L20 16"/><path d="M20 20v-4h-4"/>',
  manual:
    '<path d="M8.5 12.5V6a1.5 1.5 0 0 1 3 0v5"/><path d="M11.5 11V4.5a1.5 1.5 0 0 1 3 0V11"/><path d="M14.5 11V6a1.5 1.5 0 0 1 3 0v7"/><path d="M17.5 12.5V11a1.5 1.5 0 0 1 3 0v5c0 3.3-2.7 6-6 6h-1.7c-1.8 0-3.5-1-4.3-2.6l-3.2-6a1.5 1.5 0 0 1 2.6-1.5l1.1 1.6"/>',
  manager: '<path d="M6 3h12v18H6V3Z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
  organizer: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="1.4"/><circle cx="16" cy="12" r="1.4"/><circle cx="10" cy="18" r="1.4"/>',
  warlord: '<path d="M4 16a8 8 0 0 1 16 0"/><path d="M4 16h16v3H4v-3Z"/><path d="m8 9 4-5 4 5"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="m6 7 1 14h10l1-14"/><path d="M10 11v6m4-6v6"/>',
  crosshair: '<circle cx="12" cy="12" r="6"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/><circle cx="12" cy="12" r="1"/>'
};

// Ресурсные иконки заменены нарисованными в стиле AoE1; остальные — SVG.
const ART_ICONS = new Set(["food", "wood", "gold", "stone", "iron"]);
const ART_ICON_BASE = new URL("assets/aoe1/icon/", document.baseURI).href;

export function icon(name, size = 14) {
  if (ART_ICONS.has(name) && size >= 14) {
    return `<img class="icon art-icon" src="${ART_ICON_BASE}${name}.png" width="${size}" height="${size}" alt="" draggable="false">`;
  }
  const body = ICONS[name] || ICONS.shield;
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
