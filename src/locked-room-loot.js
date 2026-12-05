import { mapEntryCostRule } from './map-entry-cost.js';
import { resortSuites } from './resort-suites.js';
import { additionalRoomTests } from './additional-room-tests.js';
import { KORD_FINALE_START, KORD_SEASON_ID } from './modes.js';
import { traderGates, validOffer } from './stonks-strategies.js';

const wiki = title => 'https://escapefromtarkov.fandom.com/wiki/' + encodeURIComponent(title.replaceAll(' ','_'));
const ledx = '5c0530ee86f774697952d952';
const intel = '5c12613b86f7743bbe2c3f76';
const keyTool = '59fafd4b86f7745ca07e1232';
const red = '5c1d0efb86f7744baf2e7b7b';
const factoryTest = 'https://raidsignal.com/keys/abandoned-factory-marked-key-s1-pvp';
const redGuide = wiki('TerraGroup Labs keycard (Red)');
const green = {id:'5c1d0dc586f7744baf2e7b79',source:wiki('TerraGroup Labs keycard (Green)')};
const injector = {id:'619cbf7d23893217ec30b689',source:wiki('Injector case')};
const cardCase = {id:'619cbf9e0a7c3a1a2731940a',source:wiki('Keycard holder case')};
const factoryGuide = 'https://wikiwiki.jp/eft/Abandoned%20factory%20marked%20key#y63148c8';

// Each cited test reports the gross mean across ten openings at the tester's prices.
// The date identifies the public recording or release. Bind seasonal tests to that season.
const sample = (mode,date,mean,slug) => ({
  mode,date,mean,openings:10,url:'https://raidsignal.com/keys/' + slug,
  ...(mode === 'seasonal' && {seasonId:KORD_SEASON_ID}),
});

export const lockedRooms = [
  ...resortSuites,
  {map:'Customs', name:'Two-story dorms · 206', keys:['5938603e86f77435642354f4'],
    loot:'Drinking water, Aquamari bottles, water filters and purified water can appear between the boxes.', source:wiki('Dorm room 206 key')},
  {map:'Icebreaker', name:'Boreas crew cabins', keys:['69bb3ec9f609db77390b0e1a'],
    loot:'The cabins have different loot. Rooms 12 and 15 have electronics, 16 has medical supplies, 18 has valuables, and 19 has information items.', source:wiki('Boreas crew quarters keycard')},
  {map:'Icebreaker', name:'Changing room', keys:['69bb3e54d6c67f6265004ab9'],
    loot:'A duffel bag, valuables, provisions, medical supplies and stimulants.', source:wiki('Boreas engine room keycard')},
  {map:'Icebreaker', name:'Compartment C-1 · server room', keys:['69bb3f278af9f360ee010a7a'],
    loot:'PC blocks and loose electronics in the server room.', source:wiki('Compartment C-1 keycard')},
  {map:'Icebreaker', name:'Compartment C-3', keys:['69bb3f7df94327bc0f0230c9'],
    loot:'A medical bag, loose medical supplies and stimulants. The guide places LEDX in the overlooking cabin.', example:ledx, source:wiki('Compartment C-3 keycard')},
  {map:'Streets of Tarkov', name:'Rusted bloody key room', keys:['64d4b23dc1b37504b41ac2b6'],
    loot:'Loose keys, valuables, medical and information items, and ammunition.', source:'https://kappapath.com/keys/rusted-bloody-key'},
  {map:'Lighthouse', name:'Island stash bedroom', keys:['6a8d581fe74010bf70069d83'],
    loot:'Loose containers, valuables, weapon parts, ammunition and stimulants.', note:'The island’s bridge has separate access conditions.', source:'https://kappapath.com/keys/lighthouse-island-stash-key'},
  {map:'Customs', name:'Three-story dorms · 314', keys:['5780cf7f2459777de4559322'],
    loot:'Loose containers, valuables and possible Labs keycards.', example:keyTool, source:wiki('Key tool'),
    finds:[{id:'5c1d0f4986f7744bb01837fa',seasonId:KORD_SEASON_ID,source:'https://raidsignal.com/keys/dorm-room-314-marked-key-s1-pvp'},
      {id:'59faff1d86f7746c51718c9c',seasonId:KORD_SEASON_ID,source:'https://raidsignal.com/keys/dorm-room-314-marked-key-s1-pvp'}],
    samples:[sample('regular','2026-07-21',2060168,'dorms-314-marked-pvp'), sample('seasonal','2026-10-30',1477231,'dorm-room-314-marked-key-s1-pvp')]},
  {map:'Customs', name:'Three-story dorms · 214', keys:['5780cf942459777df90dcb72'],
    loot:'A safe, loose ammunition and a possible dorm 203 key in the red mug.', example:'5938504186f7740991483f30', source:wiki('Dorm room 214 key')},
  {map:'Customs', name:'Company director’s room', keys:['6761a6f90575f25e020816a4'],
    loot:'An intelligence folder can appear in the office. Its two safes are separately locked.', example:intel, source:wiki("Company director's room key")},
  {map:'Interchange', name:'ULTRA medical storage', keys:['5e42c71586f7747f245e1343'],
    loot:'Medical supplies with a possible LEDX.', note:'The power station must be on.', example:ledx, source:wiki('ULTRA medical storage key'),
    samples:[sample('regular','2026-06-18',687465,'ultra-medical-pvp'),sample('pve','2026-06-01',838564,'ultra-medical-key-pve')]},
  {map:'Interchange', name:'NecrusPharm pharmacy', keys:['5ad5d64486f774079b080af8'],
    loot:'Loose medication and medical supplies in the pharmacy.', source:wiki('NecrusPharm pharmacy key'),
    samples:[sample('regular','2026-06-22',423053,'necruspharm-pharmacy-pvp'),sample('pve','2026-05-23',1185115,'necruspharm-pharmacy-pve'),
      sample('seasonal','2026-09-18',749547,'necruspharm-pharmacy-s1-pvp')]},
  {map:'Interchange', name:'KIBA Arms store', keys:['5ad5d7d286f77450166e0a89','5addaffe86f77470b455f900'], access:'all',
    loot:'Equipment racks, armor plates, attachments and ammunition boxes.', note:'The outer door needs power.', source:wiki('Kiba Arms inner grate door key')},
  {map:'Shoreline', name:'East wing · 222 and 226', keys:['5a13f24186f77410e57c5626','5a13f35286f77413ef1436b0'], access:'either',
    loot:'The rooms share a balcony. A LEDX can appear in room 226.', example:ledx, source:wiki('Health Resort east wing room 226 key'),
    samples:[sample('regular','2026-07-15',464184,'double-room-e222226-pvp'),sample('seasonal','2026-08-14',487890,'double-room-e222226-s1-pvp')]},
  {map:'Shoreline', name:'West wing · 301 suite', keys:['5a13ef7e86f7741290491063'],
    loot:'A LEDX can appear in 301 or its balcony-connected room.', example:ledx, source:wiki('LEDX Skin Transilluminator'),
    samples:[sample('seasonal','2026-08-11',461661,'west-301-w301-s1-pvp')]},
  {map:'Reserve', name:'RB-BK marked room', keys:['5d80c60f86f77440373c4ece'],
    loot:'Marked-room equipment and containers, including a possible key tool.', example:keyTool, source:wiki('Key tool'),
    samples:[sample('regular','2026-06-03',1368255,'rb-bk-marked-pvp'),sample('seasonal','2026-10-09',1120496,'rb-bk-s1-pvp')]},
  {map:'Reserve', name:'RB-VO marked room', keys:['5d80c62a86f7744036212b3f'],
    loot:'Marked-room equipment and containers, including a possible key tool.', example:keyTool, source:wiki('Key tool'),
    samples:[sample('regular','2026-06-09',1588863,'rb-vo-marked-pvp'),sample('seasonal','2026-10-16',1811783,'rb-vo-s1-pvp')]},
  {map:'Reserve', name:'RB-PKPM marked room', keys:['5ede7a8229445733cb4c18e2'],
    loot:'The bunker marked room can hold a key tool and other loose containers.', example:keyTool, source:wiki('Key tool'),
    samples:[sample('regular','2026-06-11',714019,'rb-pkpm-marked-pvp'),sample('seasonal','2026-10-23',1142578,'rb-pkpm-s1-pvp')]},
  {map:'Reserve', name:'RB-GN storage', keys:['5d8e3ecc86f774414c78d05e'],
    loot:'Technical supplies with a possible military battery.', example:'5d03794386f77420415576f5', source:wiki('RB-GN key')},
  {map:'Reserve', name:'RB-AM storage', keys:['5d80c88d86f77440556dbf07'],
    loot:'Tools and a possible intelligence folder.', example:intel, source:wiki('RB-AM key')},
  {map:'Streets of Tarkov', name:'Hive hookah lounge', keys:['6582dbf0b8d7830efc45016f'],
    loot:'Valuables and drinks, including moonshine.', example:'5d1b376e86f774252519444e', source:'https://tarkov.help/en/article/streets-of-tarkov-guide',
    samples:[sample('regular','2026-06-02',776789,'relaxation-key-pvp'),sample('seasonal','2026-09-05',740943,'relaxation-room-s1-pvp')]},
  {map:'Streets of Tarkov', name:'Abandoned factory marked room', keys:['63a3a93f8a56922e82001f5d'],
    loot:'Labs keycards, loose valuables, containers and weapon boxes.', example:keyTool,
    source:wiki('Abandoned factory marked key'),exampleSource:wiki('Key tool'),
    finds:[{id:red,source:redGuide},green,injector,cardCase,{id:ledx,source:factoryGuide},
      {id:'5c0126f40db834002a125382',source:factoryTest,seasonId:KORD_SEASON_ID}],
    samples:[sample('regular','2026-05-21',1916870,'abandoned-factory-pvp'),sample('seasonal','2026-11-06',1885716,'abandoned-factory-marked-key-s1-pvp')]},
  {map:'Streets of Tarkov', name:'Chekannaya 15 · east apartment', keys:['63a39fc0af870e651d58e6ae'],
    loot:'Loose valuables, electronics and stimulants in the second-floor apartment.', source:wiki('Chekannaya 15 apartment key'),
    samples:[sample('regular','2026-07-24',214276,'chekannaya-15-apartment-pvp')]},
  {map:'Streets of Tarkov', name:'Chekannaya 13 · marked room', keys:['64ccc25f95763a1ae376e447'],
    loot:'Marked-room containers, valuables and possible Labs keycards.', example:keyTool,
    finds:[{id:red,source:redGuide},green,injector,cardCase,
      {id:'5c0126f40db834002a125382',seasonId:KORD_SEASON_ID,source:'https://raidsignal.com/keys/mysterious-room-marked-key-s1-pvp'}],
    source:wiki('Mysterious room marked key'),exampleSource:wiki('Key tool'),
    samples:[sample('regular','2026-07-25',919002,'chek-13-mysterious-marked-pvp'),sample('seasonal','2026-11-13',1415072,'mysterious-room-marked-key-s1-pvp')]},
  {map:'The Lab', name:'Experiment area · G12', keys:['5c1d0f4986f7744bb01837fa'],
    loot:'The medical area can contain injectors and a LEDX.', example:ledx, source:wiki('LEDX Skin Transilluminator'),
    samples:[sample('seasonal','2026-10-21',336671,'black-keycard-s1-pvp')]},
  {map:'Lighthouse', name:'Merin car trunk', keys:['61aa5b518f5e7a39b41416e2'],
    loot:'Valuables and electronics in the trunk, including a possible physical Bitcoin.', example:'59faff1d86f7746c51718c9c', source:wiki('Physical Bitcoin'),
    samples:[sample('regular','2026-06-26',113533,'merin-car-trunk-pvp')]},
  {map:'Woods', name:'ZB-014 bunker', keys:['591afe0186f77431bd616a11'],
    loot:'Equipment and a possible 6L31 magazine behind the grate.', example:'55d482194bdc2d1d4e8b456b', source:wiki('ZB-014 key')},
];

function findValue(ctx,market,item,source) {
  if (!item) return null;
  const bids = (item.sellOffers || []).filter(offer => validOffer(offer,true))
    .map(offer => ({price:offer.price,vendor:offer.vendor,gates:traderGates(offer,true,{market,traders:ctx.traderProgress})}))
    .sort((a,b) => Number(Boolean(a.gates.length)) - Number(Boolean(b.gates.length)) || b.price-a.price);
  return {item, source, bid:bids[0] || null};
}

export function fullKeyOpening(quote, item, safecracker = false) {
  return quote && Number.isSafeInteger(item?.maxKeyUses) && item.maxKeyUses > 0 ? quote.price / item.maxKeyUses * (safecracker ? .5 : 1) : null;
}

export function datedKeyQuote(quote,now) {
  return Boolean(quote && Number.isFinite(quote.at) && quote.at <= now && now-quote.at <= 30*86_400_000);
}

const total = costs => costs.every(Number.isFinite) ? costs.reduce((a,b) => a+b,0) : null;

// Join on the named location and surveyed locks in the selected mode. A room
// guide for the regular Lab says nothing about an event variant of that map.
const nestedKeys = {
  '5c1f79a086f7746ed066fb8f':['5c1d0efb86f7744baf2e7b7b'], // Lab arsenal storage, inside R23
  '5a0f068686f7745b0d4ea242':['5a0eb6ac86f7743124037a28'], // Cottage safe, inside the locked cottage
  '63a71e86b7f4570d3a293169':['63a71e922b25f7513905ca20'], // Office in Concordia 64
  '64ccc1ec1779ad6ba200a137':['63a71e781031ac76fe773c7d'], // Cinema in Concordia 8
  '63a399193901f439517cafb6':['63a397d3af870e651d58e65b'], // Director's office in the closed dealership section
};
const slugFor = name => name.toLowerCase().replaceAll(' ','-');
function roomRecords(maps,items,inventory) {
  const records = [];
  const covered = new Set();
  for (const room of lockedRooms) {
    const map=maps.find(m=>m.name===room.map && (!m.slug || m.slug===slugFor(room.map)));
    if (!map || !room.keys.every(id=>items.has(id) && map.locks?.some(l=>l.keyId===id))) continue;
    records.push({map,room,authored:true});
    for (const id of room.keys) covered.add((map.id || map.name)+'/'+id);
  }
  for (const [id,info] of inventory) for (const location of info.locations) {
    if (covered.has((location.id || location.name)+'/'+id)) continue;
    const map=maps.find(m=>m.id ? m.id===location.id : m.name===location.name);
    if (!map || map.slug!==slugFor(map.name)) continue;
    const samples=additionalRoomTests(map.name,id);
    const entryOnly = !location.contents && !samples.length;
    if (entryOnly && (!location.locks?.length || !mapEntryCostRule(map))) continue;
    const item=items.get(id);
    const room={map:map.name,name:item.name,keys:[id],loot:location.contents ? 'Possible contents include '+location.contents+'.' : samples.length ? 'The recorded openings give a total loot value. A breakdown of the room contents is unavailable.' : 'The atlas locates this lock. Its room contents are unverified.',
      source:location.source,requires:nestedKeys[id] || []};
    records.push({map,room,authored:false,entryOnly});
  }
  return records;
}

export function roomComparisons(ctx, maps, items, owned, quoteFor, market, inventory = new Map()) {
  const values = new Map();
  if (market.modeMismatch) return values;
  for (const {map,room,authored,entryOnly} of roomRecords(maps,items,inventory)) {
    const entry = mapEntryCostRule(map);
    const samples=[...room.samples || [],...room.keys.flatMap(id=>additionalRoomTests(map.name,id))];
    const test = samples.filter(s => s.mode === ctx.mode && (!s.seasonId || s.seasonId === market.source.season?.id)
      && Date.parse(s.date) <= market.now).sort((a,b) => b.date.localeCompare(a.date))[0] || null;
    const named = room.example ? [{id:room.example,source:room.exampleSource || room.source}] : [];
    const examples = named.concat(room.finds || [])
      .filter(f => !f.seasonId || ctx.mode === 'seasonal' && f.seasonId === market.source.season?.id)
      .map(f => findValue(ctx,market,items.get(f.id),f.source)).filter(Boolean);
    for (const id of room.keys) {
      const other = room.keys.filter(key => key !== id);
      const coveredBy = room.access === 'either' ? other.find(key => owned.has(key)) : null;
      const covered = Boolean(coveredBy);
      const required = [...(room.access === 'all' ? other : []),...room.requires || []];
      const missing = required.filter(key => !owned.has(key));
      const roomKeys = (room.access === 'all' ? room.keys : [id]).concat(room.requires || []);
      const parts = roomKeys.map(key => ({id:key})).concat(entry?.parts || []);
      const components = parts.map(part => {
        const item = items.get(part.id), quote = item && quoteFor(part.id);
        const unit = part.kind === 'admission' ? quote?.price ?? null : fullKeyOpening(quote,item,market.untar?.has('safecracker'));
        return {...part,item,quote,unit,dated:datedKeyQuote(quote,market.now),owned:owned.has(part.id),entry:Boolean(part.kind)};
      });
      const dated = components.every(c => c.dated);
      const verified = !entry || entry.verified;
      const cost = verified && dated ? total(components.map(c => c.unit)) : null;
      const purchases = components.filter(c => !c.owned);
      const upfront = verified ? total(purchases.map(c => c.dated ? c.quote.price : null)) : null;
      const quote = components[0].quote;
      const cheaper = room.access === 'either' && cost && dated ? other.map(key => {
        const alternative = quoteFor(key);
        return {key,quote:alternative,unit:fullKeyOpening(alternative,items.get(key),market.untar?.has('safecracker'))};
      }).filter(a => a.unit && a.unit < components[0].unit && datedKeyQuote(a.quote,market.now) && a.quote.quality === quote.quality
        && (!a.quote.gates.length || a.quote.gates.join('|') === quote.gates.join('|')))
        .sort((a,b)=>a.unit-b.unit || a.key.localeCompare(b.key))[0]?.key : null;
      const gates = [...new Set(purchases.flatMap(c => c.quote?.gates || []))];
      // Recorded gross room values are the sole basis for a per-raid estimate.
      // Assign the whole entry charge to one room visit. Named rare finds have
      // no measured frequency and never enter this calculation.
      const afterCost = cost !== null && dated && test && !test.costCaveat && !covered && !cheaper ? test.mean - cost : null;
      const beforeFinale = Boolean(test && market.finaleFeed && Date.parse(test.date) < KORD_FINALE_START);
      if (values.has(id) && !test) continue;
      // A player's gross can stand alone even without a published test.
      // Suppress net for routes with uncertain unlock counts or additional inner locks.
      const personalCostCaveat=samples.find(s=>s.costCaveat)?.costCaveat;
      const personalCost=personalCostCaveat ? null : cost;
      values.set(id,{room,test,mapId:map.id,personalCost,personalCostCaveat,authored,entryOnly,entry,examples,cost,upfront,components,covered,coveredBy,cheaper,missing,other,afterCost,gates,beforeFinale});
    }
  }
  return values;
}
