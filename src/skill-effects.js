// Base PMC bonuses from the linked per-skill wiki pages. Percentages describe the
// named statistic; an enhancement's strength is distinct from its chance to roll.
export const ELITE_LEVEL = 51;

function scaled(label, rate, cap, elite = cap) {
  return { label, rate, cap, elite };
}

function tiered(label, thresholds, unit = 'percent') {
  return { label, thresholds, unit };
}

const weaponHandling = {
  effects: [
    scaled('Reload speed', .4, 20), scaled('Weapon switching speed', .8, 40),
    scaled('Recoil', -.3, -15), scaled('Ergonomics', .2, 10),
  ],
  elite: ['Steady aim for the first 3 seconds, regardless of stamina.', 'Earn weapon mastery twice as fast.'],
};
const incompleteHandling = {
  ...weaponHandling, incomplete: true,
  note: 'The wiki lists these handling bonuses but reports that this skill is only partially implemented. Their live effects are unverified.',
};

const commonEnhancementStrength = [[3,-3],[9,-4],[15,-5],[21,-6],[26,-7],[32,-8],[38,-9],[43,-10],[49,-11]];
const malfunctionEnhancement = [[3,-5],[7,-6],[11,-7],[15,-8],[19,-9],[23,-10],[27,-11],[31,-12],[35,-13],[39,-14],[43,-15],[47,-16]];
const repairNote = 'Enhancements can roll on repair from level 3. Percentages show the strength of a successful enhancement.';

const guide = {
  Endurance: {
    effects: [scaled('Maximum stamina',1,50,70),scaled('Jump stamina cost',-.6,-30),
      scaled('Breath-hold duration',2,100),scaled('Breath recovery time',-1,-50)],
    elite: ['Maximum stamina gains another 20 percentage points, reaching +70%.',
      'Arm endurance improves. Breathing becomes independent of energy level.'],
  },
  Health: {
    effects: [scaled('Fracture risk',-1.2,-60),scaled('Energy consumption',-.6,-30),scaled('Dehydration rate',-.6,-30)],
    elite: ['The game lists damage absorption. Its practical effect is unverified.'], eliteStatus: 'Unverified',
    note: 'Health trains passively when Endurance, Strength or Vitality gains experience.',
  },
  Metabolism: {
    effects: [scaled('Positive food and drink effects',1,50),scaled('Duration of negative food, drink and stimulant effects',-1,-50)],
    elite: ['Exhaustion and dehydration stop causing damage.'],
  },
  Strength: {
    effects: [scaled('Carry capacity',.6,30),scaled('Movement and sprint speed',.4,20),scaled('Jump height',.4,20),
      scaled('Throw distance',.4,20),scaled('Melee damage',.6,30),scaled('Stamina drain while aiming',-.4,-20)],
    elite: ['Weapons on your sling and back stop counting towards carried weight.', 'Melee hits have a 50% critical-hit chance.'],
  },
  Vitality: {
    effects: [scaled('Bleeding risk',-1.2,-60),scaled('Risk of death when a limb is lost',-.5,-20)],
    elite: ['Light bleeding stops after 20 seconds and heavy bleeding after 30 seconds without treatment.',
      'The game also lists increased health regeneration in combat. Its magnitude is unverified.'],
  },
  StressResistance: {
    effects: [scaled('Pain shock risk',-1,-50),scaled('Tremor intensity',-1.2,-60)],
    elite: ['Unlocks Berserk mode when severely injured.'],
  },
  Immunity: {
    effects: [scaled('Negative stimulant, food and drink effects',-1,-50),scaled('Poison potency',-1,-50),
      scaled('Painkiller duration',.6,30)],
    elite: ['90% chance to avoid negative stimulant, food or drink effects.', '90% chance to resist poison.'],
  },
  Attention: {
    effects: [scaled('Container looting speed',2,100),scaled('Item examination speed',2,100)],
    elite: ['Earn twice the looting experience.', 'Each item in a container has a 50% chance of being found instantly.'],
  },
  Charisma: {
    effects: [scaled('Operational task replacement cost',-.1,-5),scaled('Post-raid healing price',-.1,-5),
      scaled('Insurance price',-.1,-5),scaled('Paid extract price',-.1,-5)],
    elite: ['Scav Case fees fall by 10%.', 'Fence standing penalties fall by 50%, including at 6+ Scav karma.',
      'Receive one additional daily operational task.'],
  },
  Intellect: {
    effects: [scaled('Weapon repair effectiveness',2,100),scaled('Repair kit durability spent',-.5,-25),
      { ...scaled('Listed item examination speed',2,100), inactive: true }],
    elite: ['The listed ammo counter, container-content prediction and manual-free examination perks are inactive.'],
    eliteStatus: 'Inactive', note: 'Only the repair effects are documented as working. The listed examination-speed bonus is inactive.',
  },
  Perception: {
    effects: [scaled('Loot detection radius',2,100)], elite: ['Unlocks a nearby-loot notification.'],
  },
  CovertMovement: {
    effects: [scaled('Footstep noise on common surfaces',-1.2,-60),scaled('Footstep noise on uncommon surfaces',-.6,-30,-60),
      scaled('Covert movement speed',1,50),scaled('Equipment and weapon noise',-1.2,-60)],
    elite: ['Footsteps become equally quiet on common and uncommon surfaces, at a 60% reduction.'],
  },
  Crafting: {
    effects: [scaled('Individual craft time',-.75,-37.5),scaled('Cyclic production time outside the Bitcoin Farm',-.75,-37.5)],
    elite: ['Run two different crafts at once in one hideout area, including the Scav Case.'],
  },
  HeavyVests: {
    effects: [scaled('Heavy armor movement speed penalty',-.5,-25),scaled('Blunt damage behind heavy armor',-.4,-20),
      scaled('Repair kit wear applied to armor',-1,-50),tiered('Common armor enhancement · damage received',commonEnhancementStrength)],
    elite: ['Eligible heavy armor gains a 5% chance to deflect a bullet, subject to its durability.', 'Repairs have a 50% chance to apply no wear.',
      'Rare armor enhancements can reduce damage received by 20%.'], note: repairNote,
  },
  HideoutManagement: {
    effects: [scaled('Percentage bonuses from hideout areas',1,50),scaled('Fuel, air filter and water filter consumption',-.5,-25)],
    elite: ['Adds two fuel slots, two water filter slots and two air filter slots.',
      'The Bitcoin Farm can store two additional coins.'],
  },
  LightVests: {
    effects: [scaled('Light armor movement speed penalty',-.6,-30),scaled('Melee damage to covered body parts',-.6,-30),
      scaled('Repair kit wear applied to armor',-.8,-40),tiered('Common armor enhancement · damage received',commonEnhancementStrength)],
    elite: ['Body parts covered by light armor become immune to bleeding.', 'Repairs have a 50% chance to apply no wear.',
      'Rare armor enhancements can reduce damage received by 20%.'], note: repairNote,
  },
  MagDrills: {
    effects: [scaled('Magazine loading speed',.6,30),scaled('Magazine unloading speed',.6,30),
      scaled('Magazine check speed',.8,40),tiered('Round count from a magazine check',[[0,'Basic'],[10,'Approximate'],[20,'Exact']],'text')],
    elite: ['Magazines moved into your inventory are checked instantly.', 'Consecutive rounds load progressively faster.'],
    note: 'Transparent magazines and observation slots can give a more precise count before the skill unlocks it.',
  },
  Search: {
    effects: [{ ...scaled('Listed search speed',1,50), inactive: true }],
    note: 'Search speed comes from Attention. The speed bonus listed under Search is inactive.',
    elite: ['Search two containers simultaneously, including rigs and backpacks.'],
  },
  Surgery: {
    effects: [scaled('Surgery speed',.4,20,40),scaled('Maximum HP penalty on a repaired limb',-1,-50,-100)],
    elite: ['Surgery speed gains another 20 percentage points, reaching +40%.', 'A repaired limb keeps its full maximum HP.'],
  },
  WeaponTreatment: {
    effects: [scaled('Weapon wear when firing',-.5,-25),scaled('Weapon wear from a repair kit',-1,-50),
      tiered('Common enhancement · weapon spread',commonEnhancementStrength),tiered('Common enhancement · malfunction chance',malfunctionEnhancement)],
    elite: ['Repairs have a 50% lower chance to apply wear.', 'Rare repair enhancements can reduce spread by 20% or malfunction chance by 30%.'],
    note: repairNote,
  },
  AimDrills: {
    effects: [scaled('Aiming speed',1,50),scaled('Aiming noise',-1,-50)],
    elite: ['For the first 2 seconds of aiming, low stamina causes no hand shake and tremor or fracture causes less shake.'],
  },
  Assault: weaponHandling, DMR: weaponHandling, LMG: weaponHandling, Launcher: weaponHandling,
  Pistol: weaponHandling, Revolver: weaponHandling, SMG: weaponHandling, Shotgun: weaponHandling, Sniper: weaponHandling,
  AttachedLauncher: incompleteHandling, HMG: incompleteHandling,
  Melee: {
    effects: [], elite: ['The listed elite handling bonuses are placeholders.'], eliteStatus: 'Inactive',
    note: 'The listed firearm handling effects do not apply to melee weapons.',
  },
  Throwing: {
    effects: [scaled('Throw strength',.5,25),scaled('Energy cost to throw',-1,-50,-100)],
    elite: ['Throws cost no energy. Fatigue stops affecting throw accuracy.'],
  },
  TroubleShooting: {
    effects: [scaled('Malfunction clearing speed',.5,25)],
    elite: ['Identify the malfunction type without inspecting the weapon.',
      'After clearing a malfunction, the wiki lists a 50% lower chance of a repeat from the same magazine, durability or ammunition cause.'],
  },
};

export function skillGuide(id) {
  return Object.hasOwn(guide,id) ? guide[id] : null;
}

const seasonalStarts = {
  TroubleShooting: ['tap-rack-roll', 'Tap, Rack, Roll', 40],
  Crafting: ['fast-crafting', 'Fast Crafting', 40],
  Search: ['kleptomaniac', 'Kleptomaniac', 40],
  Sniper: ['the-tarkov-shooter', 'The Tarkov Shooter', 51],
  Endurance: ['hercules', 'Hercules', 20],
  Strength: ['hercules', 'Hercules', 20],
};

export function seasonalSkill(modifiers, id) {
  const start = seasonalStarts[id];
  const boosted = start && modifiers?.has(start[0]);
  const average = modifiers?.has('average');
  const conflict = Boolean(average && boosted);
  const fixed = Boolean(average && !conflict);
  const notes = [];
  if (boosted) notes.push(start[1] + ' starts this skill at level ' + start[2] + '.');
  if (average) notes.push('Average sets all skills to level 30 and prevents further training.');
  if (conflict) notes.push('These starting levels conflict. Record the level shown in game.');
  if (boosted && ['Crafting','Search'].includes(id)) notes.push(start[1] + ' gives +100% training speed for this skill.');
  if (id === 'Charisma' && modifiers?.has('personality-vacuum')) notes.push('Personality Vacuum prevents Charisma from increasing.');
  return {start:conflict ? null : fixed ? 30 : boosted ? start[2] : null, fixed, conflict, notes};
}

export function seasonSkillLevel(modifiers, recordedLevels, skillId) {
  const rule = seasonalSkill(modifiers, skillId);
  if (rule.fixed) return rule.start;
  const measured = recordedLevels?.[skillId];
  return Number.isInteger(measured) ? Math.min(ELITE_LEVEL, Math.max(0, measured)) : rule.start;
}

function percent(value) {
  const magnitude = Number(Math.abs(value).toFixed(2));
  return (value < 0 ? '−' : value > 0 ? '+' : '') + magnitude + '%';
}

export function effectValue(effect,level) {
  if (effect.thresholds) {
    const active = effect.thresholds.filter(([minimum]) => level >= minimum).at(-1);
    if (!active) return 'Locked';
    return effect.unit === 'text' ? active[1] : percent(active[1]);
  }
  if (level >= ELITE_LEVEL) return percent(effect.elite);
  const magnitude = Math.min(Math.abs(effect.rate)*Math.max(0,level),Math.abs(effect.cap));
  return percent(Math.sign(effect.rate)*magnitude);
}

export function effectRate(effect) {
  if (effect.thresholds) {
    if (effect.unit === 'text') return 'Lv ' + effect.thresholds.slice(1).map(([level]) => level).join(', ');
    return 'Tiered · Lv ' + effect.thresholds[0][0] + '+';
  }
  return percent(effect.rate);
}
