export const ASSET_PACKAGE_VERSION = 1;

export const ASSET_EVENTS = [
  'spawn_in',
  'hit',
  'part_destroyed',
  'shoot',
  'shot',
  'repair',
  'spawn_entity',
  'die',
  'armor_punctured',
];

export const ASSET_ACTIONS = [
  'message',
  'repair',
  'play_animation',
  'spawn_entity',
];

export const ENTITY_TYPES = ['shell', 'missile', 'drone', 'torpedo', 'debris', 'lifeboat', 'helicopter', 'aircraft'];

const VEHICLE_MODES = ['water', 'land', 'air', 'space'];

function boundedNumber(value, fallback, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function cleanText(value, fallback, limit = 80) {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, limit)
    : fallback;
}

function cleanVector(value, fallback, limit = 10000) {
  const vector = value && typeof value === 'object' ? value : {};
  return {
    x: boundedNumber(vector.x, fallback.x, -limit, limit),
    y: boundedNumber(vector.y, fallback.y, -limit, limit),
    z: boundedNumber(vector.z, fallback.z, -limit, limit),
  };
}

function cleanPart(value, index) {
  const part = value && typeof value === 'object' ? value : {};
  return {
    id: cleanText(part.id, `part-${index + 1}`, 64),
    name: cleanText(part.name, `Part ${index + 1}`, 80),
    nodePath: cleanText(part.nodePath, '', 512),
    hitPoints: boundedNumber(part.hitPoints, 100, 1, 100000),
    armorRating: boundedNumber(part.armorRating, 0, 0, 100),
    breakable: part.breakable !== false,
    revealWhenDestroyed: part.revealWhenDestroyed === true,
    collisionRadius: boundedNumber(part.collisionRadius, 1, 0.05, 100),
  };
}

function cleanHardpoint(value, index) {
  const hardpoint = value && typeof value === 'object' ? value : {};
  const direction = cleanVector(hardpoint.direction, { x: 1, y: 0, z: 0 }, 1);
  const length = Math.hypot(direction.x, direction.y, direction.z) || 1;
  return {
    id: cleanText(hardpoint.id, `hardpoint-${index + 1}`, 64),
    name: cleanText(hardpoint.name, `Hardpoint ${index + 1}`, 80),
    nodePath: cleanText(hardpoint.nodePath, '', 512),
    position: cleanVector(hardpoint.position, { x: 0, y: 0, z: 0 }),
    direction: { x: direction.x / length, y: direction.y / length, z: direction.z / length },
    entity: ENTITY_TYPES.includes(hardpoint.entity) ? hardpoint.entity : 'shell',
    velocity: boundedNumber(hardpoint.velocity, 42, 0, 120),
    impactRating: boundedNumber(hardpoint.impactRating, 26, 0, 100),
    cooldown: boundedNumber(hardpoint.cooldown, 1, 0.1, 30),
    spread: boundedNumber(hardpoint.spread, 0.04, 0, 1),
  };
}

function cleanMunition(value, index) {
  const munition = value && typeof value === 'object' ? value : {};
  return {
    id: cleanText(munition.id, `munition-${index + 1}`, 64),
    name: cleanText(munition.name, `Munition ${index + 1}`, 80),
    entity: ENTITY_TYPES.includes(munition.entity) ? munition.entity : 'shell',
    velocity: boundedNumber(munition.velocity, 42, 0, 120),
    impactRating: boundedNumber(munition.impactRating, 26, 0, 100),
    blastRadius: boundedNumber(munition.blastRadius, 0, 0, 100),
    lifetime: boundedNumber(munition.lifetime, 4, 0.1, 60),
    homing: boundedNumber(munition.homing, 0, 0, 1),
  };
}

function cleanTrigger(value, index) {
  const trigger = value && typeof value === 'object' ? value : {};
  return {
    id: cleanText(trigger.id, `trigger-${index + 1}`, 64),
    event: ASSET_EVENTS.includes(trigger.event) ? trigger.event : 'hit',
    partId: cleanText(trigger.partId, '', 64),
    action: ASSET_ACTIONS.includes(trigger.action) ? trigger.action : 'message',
    message: cleanText(trigger.message, '', 140),
    amount: boundedNumber(trigger.amount, 10, 0, 1000),
    animation: cleanText(trigger.animation, '', 100),
    entity: ENTITY_TYPES.includes(trigger.entity) ? trigger.entity : 'shell',
    velocity: boundedNumber(trigger.velocity, 42, 0, 120),
  };
}

export function createDefaultAssetDefinition(name = 'Custom Vessel') {
  return {
    version: ASSET_PACKAGE_VERSION,
    name: cleanText(name, 'Custom Vessel'),
    stats: {
      hitPoints: 100,
      armorRating: 0,
    },
    physics: {
      mode: 'water',
      mass: 1000,
      drag: 0.08,
      lift: 0,
      buoyancy: 1,
      suspension: { spring: 24, damping: 4, travel: 0.4 },
      runningGear: 'none',
      wheelCount: 0,
      treadCount: 0,
    },
    parts: [],
    hardpoints: [
      cleanHardpoint({
        id: 'main-hardpoint',
        name: 'Main Hardpoint',
        position: { x: 0, y: 1, z: 0 },
        direction: { x: 1, y: 0, z: 0 },
      }, 0),
    ],
    animations: { idle: '', move: '', shoot: '', damaged: '' },
    munitions: [cleanMunition({ id: 'shell', name: 'Arcade Shell', entity: 'shell' }, 0)],
    triggers: [],
  };
}

export function normalizeAssetDefinition(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Asset definition must be a JSON object.');
  }
  if (value.version !== undefined && value.version !== ASSET_PACKAGE_VERSION) {
    throw new Error(`Unsupported asset definition version: ${value.version}.`);
  }
  const base = createDefaultAssetDefinition(value.name);
  const stats = value.stats && typeof value.stats === 'object' ? value.stats : {};
  const physics = value.physics && typeof value.physics === 'object' ? value.physics : {};
  const suspension = physics.suspension && typeof physics.suspension === 'object'
    ? physics.suspension
    : {};

  return {
    version: ASSET_PACKAGE_VERSION,
    name: cleanText(value.name, base.name),
    stats: {
      hitPoints: boundedNumber(stats.hitPoints, base.stats.hitPoints, 1, 100000),
      armorRating: boundedNumber(stats.armorRating, base.stats.armorRating, 0, 100),
    },
    physics: {
      mode: VEHICLE_MODES.includes(physics.mode) ? physics.mode : base.physics.mode,
      mass: boundedNumber(physics.mass, base.physics.mass, 1, 10000000),
      drag: boundedNumber(physics.drag, base.physics.drag, 0, 10),
      lift: boundedNumber(physics.lift, base.physics.lift, 0, 10),
      buoyancy: boundedNumber(physics.buoyancy, base.physics.buoyancy, 0, 10),
      suspension: {
        spring: boundedNumber(suspension.spring, base.physics.suspension.spring, 0, 1000),
        damping: boundedNumber(suspension.damping, base.physics.suspension.damping, 0, 100),
        travel: boundedNumber(suspension.travel, base.physics.suspension.travel, 0, 10),
      },
      runningGear: ['none', 'wheels', 'treads'].includes(physics.runningGear)
        ? physics.runningGear
        : base.physics.runningGear,
      wheelCount: Math.round(boundedNumber(physics.wheelCount, 0, 0, 32)),
      treadCount: Math.round(boundedNumber(physics.treadCount, 0, 0, 8)),
    },
    parts: Array.isArray(value.parts) ? value.parts.slice(0, 128).map(cleanPart) : [],
    hardpoints: Array.isArray(value.hardpoints)
      ? value.hardpoints.slice(0, 32).map(cleanHardpoint)
      : base.hardpoints,
    animations: Object.fromEntries(
      ['idle', 'move', 'shoot', 'damaged'].map((role) => [
        role,
        cleanText(value.animations && value.animations[role], '', 100),
      ]),
    ),
    munitions: Array.isArray(value.munitions)
      ? value.munitions.slice(0, 32).map(cleanMunition)
      : base.munitions,
    triggers: Array.isArray(value.triggers) ? value.triggers.slice(0, 128).map(cleanTrigger) : [],
  };
}

export function calculateArcadeArmor(armorRating, impactRating, angleDegrees) {
  const armor = boundedNumber(armorRating, 0, 0, 100);
  const impact = boundedNumber(impactRating, 0, 0, 100);
  const angle = boundedNumber(angleDegrees, 0, 0, 85);
  const effectiveArmor = armor * (1 + angle / 120);
  return {
    effectiveArmor,
    penetrates: impact >= effectiveArmor,
    remainingImpact: Math.max(0, impact - effectiveArmor),
  };
}
