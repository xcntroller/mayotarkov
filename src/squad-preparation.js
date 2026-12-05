import { cachedAtlas } from './maps.js';
import { sweepAccess, sweepLoadout, sweepSupplies } from './sweep.js';

const ids = list => [...new Set(list || [])];
const label = text => typeof text === 'string' ? text.trim().replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').slice(0,160).trim().toWellFormed() : '';

export function preparationForPlan(ctx,plan,items) {
  const gear = sweepSupplies(plan,ctx.state,items);
  const key = (group,kind,note='') => ({
    kind, ids:ids(group.ids), note:label(note)
  });
  const keys = [
    ...gear.keys.map(group=>key(group,'door')),
    ...gear.optional.map(group=>key(group,'optional',[...group.notes].join(' · '))),
    ...gear.references.map(group=>key(group,'reference'))
  ];
  const atlas=cachedAtlas(ctx.mode,ctx.data.source?.season?.id);
  const map=atlas?.maps.find(map=>map.name===plan.map);
  const access=sweepAccess(plan,map);
  if (access.entry?.length) keys.push(key({ids:access.entry},'entry',access.entryNote || 'Check the applicable entry route and personal admission requirements'));
  if (access.exit?.keyIds?.length) keys.push(key({ids:access.exit.keyIds},'extract',access.exit.name));
  const supply = (group,kind) => ({
    kind, ids:ids(group.ids), label:label(group.label || group.name), count:Number.isSafeInteger(group.count) ? Math.max(0,group.count) : 0,
    unit:group.unit, unlisted:Boolean(group.unlisted), rules:[...group.rules,...(group.shared?['Collect before use in this raid']:[])].map(label).filter(Boolean)
  });
  const supplies = [...gear.pack.map(group=>supply(group,'bring')), ...gear.collect.map(group=>supply(group,'collect'))];
  if (access.exit?.transfer?.itemId && Number.isSafeInteger(access.exit.transfer.count) && access.exit.transfer.count>0) {
    supplies.push({kind:'bring',ids:[access.exit.transfer.itemId],label:label(access.exit.name),count:access.exit.transfer.count,unit:'units',unlisted:false,rules:['Extraction payment · verify fare in raid']});
  }
  const equipment=sweepLoadout(plan).map(row=>({axis:row.axis,kits:row.kits.map(ids)}));
  return {keys,supplies,equipment};
}

export function squadProgressOnly(snapshot) {
  if (!snapshot || snapshot.version===1) return snapshot;
  const {keyring,...progress}=snapshot;
  return {...progress,version:1,raids:snapshot.raids.map(({map,objectives,windows})=>({map,objectives,windows}))};
}

const axisNames = {weapon:'In-game weapon',outfit:'Wear',mods:'In-game attachment'};
const keyKinds = {entry:'Entry reference',extract:'Extraction access',optional:'Optional access',reference:'Quest key reference'};

export function squadPreparationLines(map, items, quests) {
  const itemName = id => items.get(id)?.name || 'Unlisted item ('+id+')';
  const keyGroups = new Map();
  for (const member of map.members || []) {
    for (const key of member.preparation?.keys || []) {
      if (key.kind!=='door') continue;
      const signature=[...key.ids].sort().join('|');
      if (!keyGroups.has(signature)) keyGroups.set(signature,{ids:key.ids,owners:new Map()});
      const group=keyGroups.get(signature);
      // Relevant ownership can appear on any selected plan, including a reference.
      for (const player of map.members) {
        const owned = new Set(player.keyring || []);
        const matching=key.ids.filter(id=>owned.has(id)).map(itemName);
        if (matching.length) group.owners.set(player.name,matching);
      }
    }
  }
  const keys=[...keyGroups.values()].map(group=>({
    name:group.ids.map(itemName).join(' or '),
    detail:group.owners.size?[...group.owners].map(([person,owned])=>person+' ('+owned.join(', ')+')').join(' · '):'No recorded owner among shared plans'
  }));
  const members=(map.members || []).map(member=>{
    const prep=member.preparation;
    const common = new Set(map.objectives.map(ref=>ref.join('/')));
    const objectives=member.objectives.map(([questId,objectiveId])=>{
      const q=quests.get(questId), o=q?.objectives?.find(row=>row.id===objectiveId);
      return [q?.name || questId,o?.description || objectiveId,...(common.has(questId+'/'+objectiveId)?['Shared objective']:[])].join(' · ');
    });
    if (!prep) return {name:member.name,objectives,requirements:null};
    const supplies=prep.supplies.map(row=>{
      const count=(row.count ? row.count+(row.unlisted?'+':'')+' ' : '')+(row.unit==='uses'?'use(s) · ':row.unit==='reusable'?'reusable · ':'');
      const name=row.ids.length > 5 ? (row.label || 'One of '+row.ids.length+' eligible items') : row.ids.map(itemName).join(' or ') || row.label;
      return (row.kind==='collect'?'Collect':'Bring')+' · '+count+name+(row.rules.length?' · '+row.rules.join(' · '):'');
    });
    const gear=prep.equipment.map(row=>{
      const options=row.kits.map(kit=>kit.map(itemName).join(' + '));
      return axisNames[row.axis]+' · '+(options.length>5?'Choose one of '+options.length+' compatible options (e.g. '+options.slice(0,2).join(' or ')+')':options.join(' or '));
    });
    const access=prep.keys.filter(key=>key.kind!=='door').map(key=>keyKinds[key.kind]+' · '+key.ids.map(itemName).join(' / ')+(key.note?' · '+key.note:''));
    return {name:member.name,objectives,requirements:[...supplies,...gear,...access]};
  });
  return {keys,members};
}
