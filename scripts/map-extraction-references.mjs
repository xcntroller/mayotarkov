// Map feeds publish geometry, factions, transfers and switch references. They do
// not publish a character's available exits or all of an extraction's conditions.
const wiki = 'https://escapefromtarkov.fandom.com/wiki/';
const factoryKey = '5448ba0b4bdc2d02308b456c';
const green = 'Fire a green signal flare from the designated signal area.';
const coop = 'A PMC and a Scav must reach this exit together.';
const climbing = 'Equip a Red Rebel ice pick, carry Paracord and remove your armor vest.';
const train = 'Board the armored train during its stop and remain aboard until departure.';
const vehicle = 'The vehicle must be present. The displayed base fee is per player and varies with Fence reputation.';
const noPack = 'Remove your backpack before extracting.';
const disputed = 'This exit is present in the map feed. Current map references disagree about availability.';

// The Ground Zero feed includes geometry from Woods and Streets. The destination
// names and positions agree with the other map, not the Ground Zero extract table.
// https://escapefromtarkov.fandom.com/wiki/Ground_Zero
const foreignGroundZero = new Set(['Pinewood Basement (Co-Op)', 'Scav Bunker', 'UN Roadblock']);
const wikiPages = {
  factory: 'Factory', customs: 'Customs', woods: 'Woods', lighthouse: 'Lighthouse',
  shoreline: 'Shoreline', reserve: 'Reserve', interchange: 'Interchange',
  'streets-of-tarkov': 'Streets_of_Tarkov', 'ground-zero': 'Ground_Zero',
  'the-lab': 'The_Lab', 'the-labyrinth': 'The_Labyrinth', icebreaker: 'Icebreaker',
};
const references = {
  factory: {
    Cellars: { keyIds: [factoryKey] },
    'Med Tent Gate': { keyIds: [factoryKey] },
    'Gate 0': { keyIds: [factoryKey] },
    'Gate 2': { conditions: [disputed] },
  },
  customs: {
    'Old Gas Station': { pmcOnly: true, conditions: ['Green smoke at the station indicates this PMC exit is open.'] },
    'ZB-1013': { keyIds: ['6aa2f6565d82e97ee9076820'], switchRequired: true, conditions: ['Turn on the power in Warehouse 4.'],
      sourceUrl: 'https://tarkov-market.com/maps/customs?obj=0ca39f6d-aa57-6ec8-ada6-f235a6d19ea8' },
    'Factory Shacks': { conditions: [disputed] }, 'Old Road Gate': { conditions: [disputed] },
    'Warehouse 4': { conditions: [disputed] }, 'Passage Between Rocks': { conditions: [disputed] },
    'Sniper Roadblock': { conditions: [disputed] },
  },
  woods: {
    'ZB-014': { keyIds: ['591afe0186f77431bd616a11'], conditions: ['Green smoke at the bunker indicates the exit is open.'] },
    'ZB-016': { conditions: ['Check for green smoke at the bunker entrance.'] },
  },
  interchange: {
    'Saferoom Exfil': { keyIds: ['5e42c81886f7742a01529f57'], switchRequired: true,
      conditions: ['Activate mall power, swipe the keycard at Burger Spot and close the saferoom door.'] },
    'Hole in the Fence': { conditions: [noPack] },
  },
  reserve: {
    'Cliff Descent': { conditions: [climbing] },
    'Sewer Manhole': { conditions: [noPack] },
    'D-2': { switchRequired: true, conditions: ['Power the underground command bunker, then press the button beside the exit door.'] },
    'Bunker Hermetic Door': { switchRequired: true, conditions: ['Activate the hermetic-door lever and reach the exit while the alarm is sounding.'] },
  },
  lighthouse: { 'Mountain Pass': { conditions: [climbing] } },
  shoreline: {
    "Climber's Trail": { conditions: [climbing] },
    'Cliff Descent': { conditions: [disputed] }, 'CCP Temporary': { conditions: [disputed] },
    'Rock Passage': { conditions: [disputed] },
  },
  'the-lab': {
    'Hangar Gate': { switchRequired: true, conditions: ['Open the gate using the control in the hangar office when the exit is available.'] },
    'Parking Gate': { switchRequired: true, conditions: ['Open the gate using the parking control when the exit is available.'] },
    'Main Elevator': { switchRequired: true, conditions: ['Restore elevator power, then call the main elevator.'] },
    'Cargo Elevator': { switchRequired: true, conditions: ['Restore elevator power, then call the cargo elevator.'] },
    'Medical Block Elevator': { switchRequired: true, conditions: ['Restore elevator power, then call the medical elevator.'] },
    'Ventilation Shaft': { conditions: [noPack] },
    'Sewage Conduit': { switchRequired: true, conditions: ['Activate the drainage control and wait for the water to drain.'] },
  },
  'the-labyrinth': {
    "Ariadne's Path": { keyIds: ['67e183377c6c2011970f3149'] },
    'The Way Up': { conditions: ['Available once 15 minutes of raid time have elapsed.'] },
  },
  icebreaker: {
    Helicopter: { conditions: [green], sourceUrl: 'https://tarkov.help/en/map/icebreaker/extractions/extraction-via-helicopter' },
  },
};

// These four Interchange locks require the power station even when the map feed
// has its default needsPower=false. A missing positive does not establish access.
const poweredLocks = {
  '5ad5d7d286f77450166e0a89': 'Kiba_Arms_outer_door_key',
  '5e42c71586f7747f245e1343': 'ULTRA_medical_storage_key',
  '5e42c81886f7742a01529f57': 'Object_11SR_keycard',
  '5e42c83786f7742a021fdf3c': 'Object_21WS_keycard',
};
export function lockReference(slug, keyId) {
  const page = slug === 'interchange' && poweredLocks[keyId];
  return page ? { needsPower: true, sourceUrl: wiki + page } : {};
}

export const mapEntryReferences = {
  terminal: {
    accessNote: "Entry follows your route in The Ticket. For the Savior route, bring the reprogrammed RFID keycard with Mr. Kerman's hash codes and the Secure container Alpha-1 with TerraGroup evidence.",
    accessSourceUrl: wiki + 'The_Ticket',
  },
  'the-labyrinth': {
    accessNote: 'Reach the transit in the Shoreline resort using the Knossos LLC facility key. Each entry consumes a Labrys access keycard.',
    accessSourceUrl: wiki + 'The_Labyrinth',
  },
  icebreaker: {
    accessNote: 'The Shoreline and Lighthouse hovercraft transits each consume one Sudak-Tudak marine repair kit.',
    accessSourceUrl: 'https://steamcommunity.com/games/3932890/announcements/detail/712285688032135503',
  },
};

export function extractionReference(slug, name, mode, faction) {
  const region = ({ 'night-factory': 'factory', 'ground-zero-21': 'ground-zero' })[slug] || slug;
  if (region === 'ground-zero' && foreignGroundZero.has(name)) return null;
  // The documented Customs RUAF exit is PvE-only. Other locations also use this name.
  if (region === 'customs' && name === 'RUAF Roadblock' && mode !== 'pve') return null;
  let rule = references[region]?.[name];
  if (rule?.pmcOnly && faction !== 'pmc') rule = null;
  const conditions = [...(rule?.conditions || [])];
  if (/\(Co-op\)/i.test(name)) conditions.push(coop);
  if (name.endsWith(' (Flare)')) conditions.push(green);
  if (name.endsWith(' V-Ex')) conditions.push(vehicle);
  if (name === 'Armored Train') conditions.push(train);
  if (region === 'customs' && name === 'RUAF Roadblock') conditions.push('Available in PvE mode.');
  if (!rule && !conditions.length) return {};
  return {
    ...(conditions.length && { conditions }),
    ...(rule?.keyIds && { keyIds: rule.keyIds }),
    ...(rule?.switchRequired && { switchRequired: true }),
    ...((rule?.sourceUrl || wikiPages[region]) && { sourceUrl: rule?.sourceUrl || wiki + wikiPages[region] }),
  };
}
