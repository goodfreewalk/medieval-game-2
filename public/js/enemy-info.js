// Проверка выбора и информация о вражеском юните (без права командовать им).
import {
  UNIT_DEFS,
  TICK_MS,
  canTeamSeeUnit,
  canCommandUnit,
  unitCombatStats
} from "./shared/world.js";

export function canInspectEnemyUnit(world, unit, viewerTeam) {
  if (!unit || unit.hidden) return false;
  if (unit.team === viewerTeam) return false;
  return canTeamSeeUnit(world, unit, viewerTeam);
}

export function canCommandSelectedUnit(world, viewerSeat, unit) {
  return Boolean(unit && canCommandUnit(world, viewerSeat, unit));
}

export function enemyUnitInfo(world, unit) {
  if (!unit) return null;
  const stats = unitCombatStats(world, unit);
  const def = UNIT_DEFS[unit.type] || {};
  return {
    type: unit.type,
    owner: unit.owner,
    team: unit.team,
    hp: Math.max(0, Math.ceil(unit.hp)),
    maxHp: unit.maxHp,
    attack: stats.attack,
    armor: stats.armor,
    range: stats.range,
    cooldownSeconds: Number(((stats.cooldown * TICK_MS) / 1000).toFixed(1)),
    name: def.name || unit.type
  };
}
