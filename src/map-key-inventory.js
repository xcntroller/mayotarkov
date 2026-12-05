import { roomContents } from './map-room-contents.js';

const wiki = title => 'https://escapefromtarkov.fandom.com/wiki/' + encodeURIComponent(title.replaceAll(' ', '_'));

// Container locks, open doors and story tools are not all represented by the map's door layer.
// Index these by item ID. Several distinct game items have the same displayed name.
const references = new Map();
function list(ids, slug, kind, note, source) {
  for (const id of ids.split(' ')) references.set(id,{slug,kind,note,source});
}
list('57a349b2245977762b199ec7 593858c486f774253a24cb52', 'factory','Open access','The pumping station doors are unlocked.');
list('5a0ea69f86f7741cd5406619 5a0ec70e86f7742c0b518fba 5a0ee62286f774369454a7ac 5a0ee72c86f77436955d3435 5a0ee76686f7743698200d5c 5a0eeb1a86f774688b70aa5c 5a0eeb8e86f77461257ed71a 5a0eebed86f77461230ddb3d 5a0eedb386f77403506300be 5a13ee1986f774794d4c14cd', 'shoreline','Open access','The resort room is unlocked.');
list('5a0f006986f7741ffd2fe484 5a0f045e86f7745b0f0d0e42', 'shoreline','Open access','The safe is unlocked.');
list('5a0eff2986f7741fd654e684 5a0f068686f7745b0d4ea242 5a0f08bc86f77478f33b84c2 5a0f0f5886f7741c4e32a472','shoreline','Safe','Opens the named safe. Any outer doors are separate.');
list('5ad7217186f7746744498875 5ad7242b86f7740a6a3abd43 5ad7247386f7747487619dc3','interchange','Cash registers','Opens the registers in its named store.');
list('5d08d21286f774736e7c94c3','woods','Stash','Opens the common fund stash at the sawmill. Possible contents include valuables and the Red Rebel ice pick.',wiki('Common fund stash'));
list('591ae8f986f77406f854be45','woods','Vehicle','Opens the Yotota pickup at the sawmill.');
list('5d80cb8786f774405611c7d9','reserve','No working lock','No working lock is documented for the RB-PP key.');
list('63a39f18c2d53c2c6839c1d3','streets-of-tarkov','Open access','Pinewood room 206 is unlocked.');
list('6391fcf5744e45201147080f','streets-of-tarkov','Retired key','This apartment key was removed.');
list('59148f8286f7741b951ea113 5a0f075686f7745bcc42ee12 62a09ec84f842e1bd12da3f2',null,'No working lock','No working lock is documented for this key.');
list('68e7d904aded99fd1a0624f2 68e7d984308332889e0b5e71','streets-of-tarkov','No working lock','The Unheard uses the reprogrammed green card for the hidden room. The red and blue cards are false leads.',wiki('The Unheard'));
list('678fa929819ddc4c350c0317','the-labyrinth','Hazard tool','The handwheel disables the steam in spawn chamber 2.');
list('67ab3d4b83869afd170fdd3f','the-labyrinth','Access tool','The torch opens the door in spawn chamber 3.');
list('67c031b79320f644db06f456',null,'Blank card','The blank card must be programmed before it opens anything.');

list('63a39fd1c9b3aa4b61683efb','streets-of-tarkov','Passage','Opens the stair landing for a route down to the first floor. The guide lists no loot on the landing.');
list('64ce572331dd890873175115','streets-of-tarkov','Alternate passage','The back wall has an opening that also gives access to the building.', 'https://kappapath.com/keys/aspect-company-office-key');
const ticketGuide='https://tarkov.help/en/quest/the-ticket-prapor';
list('67bdf04d66ca1d79a2024637','shoreline','Story intercom','The Ticket uses the activated card at the intercom outside Terminal on Shoreline.',wiki('The Ticket'));
list('67bdea8667098e658f064695',null,'Story component','The Ticket requires activation of this card before testing the intercom.',ticketGuide);
list('67bdf0e67c1ef7a648043531','the-lab','Story component','The Ticket asks you to retrieve this card from the safe in Kruglov’s office. The Black card opens the office and safe.',ticketGuide);

const inactive = new Set(['Open access','No working lock','Retired key','Blank card','Story component']);

export function atlasMatches(map, selected) {
  if (!selected) return true;
  if (typeof selected === 'string') return selected === map.name;
  return selected.id && map.id ? selected.id === map.id : selected === map;
}

export function mapKeyInventory(maps, items, selected) {
  const values = new Map();
  function record(id) {
    if (!values.has(id)) values.set(id,{locations:[],reference:null});
    return values.get(id);
  }
  for (const item of items.values()) {
    if (!item.types?.includes('keys')) continue;
    if (!selected) record(item.id);
    const ref=references.get(item.id);
    if (!ref) continue;
    const map=ref.slug && maps.find(m=>m.slug===ref.slug && atlasMatches(m,selected));
    if (selected && !map) continue;
    record(item.id).reference={...ref,map:map?.name,source:ref.source || wiki(item.name),inactive:inactive.has(ref.kind)};
  }
  for (const map of maps.filter(m=>atlasMatches(m,selected))) {
    const locations=new Map();
    function location(id) {
      if (!locations.has(id)) {
        const contents = roomContents[map.slug]?.[id];
        const description={id:map.id,name:map.name,slug:map.slug,locks:[],extracts:[],entry:false,contents,
          source:contents ? 'https://tarkov-keys.com/'+map.name.replaceAll(' ','_')+'/' : null};
        locations.set(id,description);
        record(id).locations.push(description);
      }
      return locations.get(id);
    }
    for (const lock of map.locks || []) {
      if (!items.has(lock.keyId)) continue;
      const floors=(lock.floorIds || []).map(id=>map.floors?.find(f=>f.id===id)?.name).filter(Boolean);
      location(lock.keyId).locks.push({type:lock.lockType || 'lock',floors,needsPower:lock.needsPower === true});
    }
    for (const id of map.accessKeys || []) if (items.get(id)?.types?.includes('keys')) {
      const row=location(id);
      row.entry=true;
      row.entryNote=map.accessNote;
    }
    for (const exit of map.extracts || []) {
      for (const id of exit.keyIds || []) if (items.get(id)?.types?.includes('keys')) {
        const row=location(id);
        if (!row.extracts.includes(exit.name)) row.extracts.push(exit.name);
      }
    }
    for (const [id,ref] of references) if (items.has(id) && ref.slug===map.slug && !inactive.has(ref.kind)) location(id);
  }
  return values;
}
