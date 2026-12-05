import { objectiveKeyEvidence, questMapLayout } from './quest-access.js';
import { objectiveMapNames } from './objective-maps.js';

// Normal is a positive, map-specific assertion: the published extraction table
// lists a conventional exit with no special action. An empty API condition list
// alone says nothing about an exit. Operators/raid assignment are separate.
const wiki = 'https://escapefromtarkov.fandom.com/wiki/';
const pages = {factory:'Factory', customs:'Customs', woods:'Woods', lighthouse:'Lighthouse', shoreline:'Shoreline',
  reserve:'Reserve', interchange:'Interchange', 'streets-of-tarkov':'Streets_of_Tarkov', 'ground-zero':'Ground_Zero',
  'the-lab':'The_Lab', 'the-labyrinth':'The_Labyrinth', icebreaker:'Icebreaker'};
// Wiki map tables (pages above), cross-checked against the condition flags at
// https://tarkov.help/en/map/ground-zero/extractions and its per-map equivalents.
// The tables conflict on Ground Zero's Mira Ave single-use flag and Lighthouse's
// train. Retain the verified flare / scheduled departure without inventing a limit.
const reviewed = {
  'ground-zero': {
    ordinary:['Nakatani Basement Stairs','Emercom Checkpoint'], vehicle:['Police Cordon V-Ex'],
    coop:['Scav Checkpoint (Co-op)'], flare:['Mira Ave (Flare)'],
  },
  customs: {
    ordinary:['Railroad to Reserve','Crossroads','ZB-1011','Trailer Park','Railroad to Tarkov','Railroad to Port','Administration Gate','Reserve Checkpoint'],
    vehicle:['Dorms V-Ex'], coop:['Boiler Room Basement (Co-op)'], flare:['Railroad Passage (Flare)'],
    disputed:['Factory Shacks','Old Road Gate','Warehouse 4','Passage Between Rocks','Sniper Roadblock'],
    // The smoke at Old Gas is an opening indicator for PMCs only. See below.
  },
  factory: {ordinary:['Gate 3','Courtyard Gate','Camera Bunker Door','Office Window'], disputed:['Gate 2']},
  woods: {
    ordinary:['UN Roadblock','Outskirts','Northern UN Roadblock','Old Railway Depot','Scav House','Eastern Rocks','Mountain Stash','Scav Bunker',"Dead Man's Place",'Boat'],
    vehicle:['Bridge V-Ex'], coop:['Friendship Bridge (Co-Op)'], flare:['Power Line Passage (Flare)'], variable:['ZB-014','ZB-016','RUAF Gate'],
  },
  shoreline: {
    ordinary:['Path to Lighthouse','Road to Customs','Railway Bridge','Tunnel','Lighthouse','Ruined Road','East Wing Gym Entrance','Admin Basement'],
    vehicle:['Road to North V-Ex'], coop:["Smugglers' Path (Co-op)"], gear:["Climber's Trail"], variable:['Pier Boat'],
    disputed:['Cliff Descent','CCP Temporary','Rock Passage'],
  },
  'streets-of-tarkov': {
    ordinary:['Collapsed Crane','Sewer River','Expo Checkpoint','Damaged House','Stylobate Building Elevator','Crash Site','Sewer Manhole',
      'Entrance to Catacombs','Ventilation Shaft','Cardinal Apartment Complex Parking','Near Kamchatskaya Arch','Klimov Shopping Mall Exfil','Scav Checkpoint'],
    vehicle:['Primorsky Ave Taxi V-Ex'], coop:['Pinewood Basement (Co-Op)'], flare:['Klimov Street (Flare)'], variable:['Courtyard'],
  },
  interchange: {
    ordinary:['Railway Exfil','Emercom Checkpoint'], coop:['Scav Camp (Co-Op)'], vehicle:['Power Station V-Ex'],
    flare:['Path to River (Flare)'], gear:['Hole in the Fence'], 'single-use':['Saferoom Exfil'],
  },
  reserve: {
    ordinary:['Heating Pipe','Hole in the Wall by the Mountains','Checkpoint Fence','Depot Hermetic Door'],
    train:['Armored Train'], 'single-use':['Armored Train'], gear:['Cliff Descent','Sewer Manhole'], coop:['Scav Lands (Co-Op)'],
  },
  lighthouse: {
    ordinary:['Southern Road','Southern Road Landslide','Path to Shoreline','Northern Checkpoint','Hideout Under the Landing Stage','Scav Hideout at the Grotto','Industrial Zone Gates'],
    train:['Armored Train'], vehicle:['Road to Military Base V-Ex'], gear:['Mountain Pass'], coop:['Side Tunnel (Co-Op)'],
  },
  'the-lab': {gear:['Ventilation Shaft'], variable:['Hangar Gate','Parking Gate']},
  'the-labyrinth': {timed:['The Way Up']},
  icebreaker: {flare:['Helicopter'], 'single-use':['Helicopter']},
};
const currencies = new Set(['5449016a4bdc2d6f028b456f','5696686a4bdc2da3298b456a','569668774bdc2da2298b4568']);
const labels = {
  ordinary:'Standard extract', unknown:'Conditions unverified', paid:'Paid', vehicle:'Vehicle', 'single-use':'Single use per raid',
  coop:'Co-op required', shared:'Shared exit', flare:'Green flare', switch:'Activation required', key:'Key required',
  item:'Item required', gear:'Loadout restriction', train:'Scheduled train', timed:'Time-gated', variable:'Conditional availability',
};

export function extractIntel(map, row) {
  const slug = ({'night-factory':'factory','ground-zero-21':'ground-zero'})[map.slug] || map.slug;
  const traits = new Set();
  for (const [trait, names] of Object.entries(reviewed[slug] || {})) if (names.includes(row.name)) traits.add(trait);
  const conditions = [...(row.conditions || [])];
  if (slug === 'customs' && row.name === 'Old Gas Station') {
    if (row.faction === 'pmc') traits.add('variable');
    if (row.faction === 'scav') traits.add('ordinary');
  }
  if ((slug === 'streets-of-tarkov' && row.name === 'Courtyard') || (slug === 'woods' && row.name === 'RUAF Gate')
    || (slug === 'shoreline' && row.name === 'Pier Boat')) conditions.push('Check for the green signal marking an open exit.');
  const transferKind = !row.transfer?.itemId ? null : currencies.has(row.transfer.itemId) ? 'payment' : 'item';
  if (transferKind === 'payment') traits.add('paid');
  else if (transferKind === 'item' && !row.keyIds?.includes(row.transfer.itemId)) traits.add('item');
  if (row.keyIds?.length) traits.add('key');
  if (row.switchRequired === true) traits.add('switch');
  if (traits.has('vehicle')) traits.add('single-use');
  let type = 'unknown';
  if (!traits.has('disputed')) {
    if (traits.has('paid')) type = 'paid';
    else if (traits.has('coop')) type = 'coop';
    else if (traits.has('switch') || traits.has('flare')) type = 'activation';
    else if ([...traits].some(t => t !== 'ordinary')) type = 'conditional';
    else if (traits.has('ordinary')) type = 'ordinary';
  }
  traits.delete('disputed');
  if (type !== 'ordinary') traits.delete('ordinary');
  if (type === 'unknown') traits.add('unknown');
  // Shared character eligibility never implies a PMC/Scav pair must cooperate.
  if (row.faction === 'shared' && !traits.has('coop')) traits.add('shared');
  const sourceUrl = slug === 'icebreaker' && row.name === 'Helicopter' ? wiki + pages[slug]
    : row.sourceUrl || (reviewed[slug] && type !== 'unknown' ? wiki + pages[slug] : null);
  return {type, traits:[...traits], labels:[...traits].map(trait => labels[trait]), conditions, transferKind, sourceUrl};
}

function requiredKeyGroups(items, quest, objective, map) {
  const {groups,options} = objectiveKeyEvidence(items,quest,objective,map.name);
  if (!groups.length) return [];
  const direct = (map.locations || []).some(row => row.questId === quest.id && row.objectiveId === objective.id);
  const assignment = direct || (map.unpositioned || []).some(row => row.questId === quest.id && row.objectiveId === objective.id
    && ['objective-map','story-map','supplement-map'].includes(row.kind));
  const allowed = objectiveMapNames(quest,objective,assignment ? [map.name] : []);
  if (!allowed.some(name => questMapLayout(name) === questMapLayout(map.name))) return [];
  return groups.filter(need => !need.condition && !options.some(option => option.itemIds.some(id => need.itemIds.includes(id))));
}

export function objectiveRequiresKey(items, quest, objective, map) {
  return requiredKeyGroups(items,quest,objective,map).length > 0;
}

// Attach a surveyed access door only when the objective requires its specific key
// and that key identifies exactly one lock on this layout. A stash, possible item
// spawn, optional window route, generic quest key or nearby door is not proof.
export function objectiveDoorLocks(items, quest, objective, map) {
  if (!map.locks?.length) return [];
  const doors = new Map();
  for (const need of requiredKeyGroups(items,quest,objective,map)) {
    if (need.itemIds.length !== 1) continue;
    const [keyId] = need.itemIds;
    const matches = (map.locks || []).filter(lock => lock.keyId === keyId);
    if (matches.length !== 1) continue;
    const [lock] = matches;
    if (lock.lockType === 'door' && [lock.x,lock.y].every(n => Number.isFinite(n) && n >= 0 && n <= 100)) doors.set(lock.id,lock);
  }
  return [...doors.values()];
}
