import { MODES } from './modes.js';

export const passSource = 'https://tarkov-market.com/season-1/battle-pass';
export const transferSource = 'https://t.me/escapefromtarkovEN/7015';
const taskSource = 'https://tarkovraiders.com/seasonal';
const skier = '58330581ace78e27b8b10cee', peacekeeper = '5935c25fb3acc3127c3d8cd9', ragman = '5ac3b934156ae10c4430e83c';

function pass(id,page,name,details,offers) {
  return {id:'kord-pass-'+id,name,label:'Kord Breach Battle Pass page '+page+' · '+name,details,offers,source:passSource};
}
function seasonal(id,name,details,source,offer) {
  return {id:'kord-task-'+id,name,label:'Kord Breach seasonal reward · '+name,details,source,offers:[offer]};
}

// Tarkov Market publishes the Battle Pass reward cells with game template IDs and
// loyalty levels. The gun rows below identify the actual cash preset at that tier.
// Three further cells unlock barters, which are outside the cash-offer comparison.
export const shopRewards = [
  pass('sotr',2,'SOTR respirator','The respirator is one of the separately claimable rewards on page 2.',[
    ['689b404db49f27df1c0873f6',ragman,2,'RUB'],
  ]),
  pass('load-sling',3,'NICE Frame Load Sling','The backpack is a trader unlock on page 3.',[
    ['68947ad3e4bf255d1b0ca75c',peacekeeper,3,'USD'],
  ]),
  pass('howa',6,'Howa Type 20','The rifle trade is a separate reward on page 6.',[
    ['6a5f8182948bfbabc30b0659',peacekeeper,3,'USD'],
  ]),
  pass('qbz',12,'QBZ-191 equipment bundle','The 29-financial-document reward unlocks the QMK171A rifle configuration, VQX-191 suppressor, 13.5-inch handguard, QMK-171A scope and mount, and 368mm barrel.',[
    ['707265736574000000000073',skier,4,'RUB'],
    ['69f9f0d3df2c2358a9041867',skier,4,'EUR'],
    ['69f9f1356b45e1d5210c6961',skier,4,'RUB'],
    ['69f9f0e4df2c2358a904186b',skier,4,'RUB'],
    ['69f9ec80aae020b0db02f670',skier,3,'RUB'],
    ['69fb18608a19a890b70a6ba4',skier,4,'RUB'],
  ]),
  seasonal('gatorz','Gatorz Specter glasses','Complete Reverse Gear on a Kord Breach seasonal character and unlock the glasses offer.',taskSource,
    ['689b3fffa1295e322207a677',peacekeeper,1,'USD']),
  seasonal('qbz192','QBZ-192 rifle configuration','Complete Sheep in Wolf’s Clothing on a Kord Breach seasonal character. This reward opens the Skier LL3 rifle offer.',
    'https://tarkovforge.com/task-guide/sheep-in-wolfs-clothing',['6a3a73f7e7aba1d34a094a57',skier,3,'RUB']),
  seasonal('assault-pack','2 Day Assault Pack (Black)','Complete Sheep in Wolf’s Clothing and reach PMC level 25 on a Kord Breach seasonal character to unlock this backpack reward.',
    'https://timesaver.gg/blog/tarkov-kord-breach-seasonal-rewards-guide',['68947ab5a733b1602007e2fe',ragman,3,'RUB']),
];

const byId = new Map(shopRewards.map(r=>[r.id,r]));
const byOffer = new Map(shopRewards.flatMap(r=>r.offers.map(tuple=>[tuple.join('/'),r])));
const prefix = 'mayotarkov.account.shop-reward.v1.';

export function cashShopReward(itemId,offer,mode) {
  return Object.hasOwn(MODES,mode) && offer?.traderId ?
    byOffer.get([itemId,offer.traderId,offer.level,offer.currency].join('/')) : undefined;
}

export function isShopRewardStorageKey(key) {
  return typeof key === 'string' && key.startsWith(prefix) && byId.has(key.slice(prefix.length));
}

// Store independently named account rewards so editing different claims in two
// tabs cannot overwrite another claim. No character or quest history is changed.
export function readShopRewards(storage) {
  const claimed = new Set();
  try {
    const store = storage ?? globalThis.localStorage;
    for (const id of byId.keys()) if (store.getItem(prefix+id) === '1') claimed.add(id);
  } catch { /* Without storage there is no evidence for these permanent unlocks. */ }
  return claimed;
}
export function recordShopReward(id,claimed,storage) {
  if (!byId.has(id) || typeof claimed !== 'boolean') return false;
  try {
    const store = storage ?? globalThis.localStorage;
    if (claimed) store.setItem(prefix+id,'1');
    else store.removeItem(prefix+id);
    return true;
  } catch { return false; }
}
