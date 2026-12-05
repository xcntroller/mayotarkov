// Reviewed quest starts for patch 1.3. Apply only to the scoped mode reference
// and to matching native conditions. Other quests and future revisions retain
// their own requirements.
const fieldReference = 'https://github.com/szepiz/tarkov-quest-data/blob/26e334a29f68743eedce4bd175a6e608354afb59/api/quests.json';
const guide = 'https://tarkov.aquapado.com/guide/en/quest/';
const escort = '60e71b62a0beca400d69efc4';
const uniqueExperience = '675c1ff1a757ddd00404f0aa';
const relentless = '60e71e8ed54b755a3b53eb67';
const hot = '673f4e956f1b89c7bc0f56ef';
const provide = '675c15fbf7da9792a4059871';
const shipping = '673f348dd3346c21670217e7';
const swift = '6745fcded0fbbc74ca0f721d';
const inevitable = '673f6027352b4da8e00322d2';
const foundations = '673f629c5b555b53460cf827';
const higher = '6745fae369a58fceba10343d';

// The provider's changed_quests.json explicitly assigns 46 to Escort and 55
// to Relentless; the entry assigning 35 still calls Unique Experience “Test
// Drive - Part 6”. The newer individual quest records give their own level as 0.
// https://github.com/the-hideout/tarkov-data-manager/blob/4e461923fdff71ac792c13acd86717bcb2414fe9/src/tarkov-data-manager/data/changed_quests.json
const levelSources = new Map([
  [escort, {old:[36,46], url:'https://tarkov-market.com/progression/quests?quest=bd7c961c-6b94-49a0-a92b-6a83ecec8ed6'}],
  [uniqueExperience, {old:[35], url:'https://tarkov-market.com/progression/quests?quest=710f6ca3-3688-4682-ade0-edd21b753871'}],
  [relentless, {old:[55], url:'https://tarkov-market.com/progression/quests?quest=f41f9258-8118-4f4a-ab97-02ec169bfb4e'}],
]);

// Current per-mode TarkovTracker LL4 journal groups, cross-checked against the
// native global-variable conditions and in-game entries in fieldReference.
// Positive recorded matches are useful even when an upstream pool is partial.
const knownGroups = new Map([
  ['6a326525789ae12ecb0b2807', [
    '5d4bec3486f7743cac246665', // Regulated Materials
    '6574e0dedc0d635f633a5805', // Getting Some Air
    '67b45467814ab0ffa000c7e7', // The Art of Explosion
    uniqueExperience,
    '60e71bb4e456d449cd47ca75', // Intimidator
    '63a9ae24009ffc6a551631a5', // Best Job in the World
    escort, '68ee1c18b4e5bc9a68018cd7', // Special Order
  ]],
  ['6a3d1c0990e9ffe15463e961', [
    '5c0be13186f7746f016734aa', // Psycho Sniper
    '60e71d23c1bfa3050473b8e6', // Calibration
    '6942b44f891369fc790e385a', // Setting Priorities
    '5c0bde0986f77479cf22c2f8', // Shooter Born in Heaven
    '68db9c7557bc51a8c804c14b', // Goals and Means
  ]],
]);

function reviewedQuota(quest, req) {
  if (quest.id === relentless && req.variableId === '6a43a16dde81644a7951f31b'
    && req.counter?.type === 'distinctTaskCompletions' && req.counter.taskIds.includes(quest.id)) {
    return { ...req, counter:{ ...req.counter, taskIds:req.counter.taskIds.filter(id => id !== quest.id) } };
  }
  const members = knownGroups.get(req.variableId);
  if (!members?.includes(quest.id) || req.taskPool?.loyaltyLevel !== 4
    || req.compare !== '>=' || ![1,2].includes(req.value) || req.counter) return req;
  const ids = members.filter(id => id !== quest.id);
  return { ...req, knownCreditIds: ids, source: guide + quest.slug + '/' };
}

export function reviewedQuestStart(quest, source) {
  if (!quest.gates || (quest.kind && quest.kind !== 'side')) return quest;
  let gates = quest.gates;
  const update = {};
  const citations = [];
  const original = quest.startReference;
  let notes = original?.notes || [];
  let conflicts = original?.conflicts || [];
  const id = quest.id;
  const level = levelSources.get(id);
  // The provider propagates a preceding quest's player level. In regular PvP
  // the only mode-specific start rule for Provide Viewership is acceptance of
  // Easy Money 2, whose own level floor remains on that quest.
  const inherited = id === provide && source.mode === 'regular' && gates.minimumLevel === 10
    && quest.requirements?.some(r => r.id === '66058cb5ae4719735349b9e8');
  if (level?.old.includes(gates.minimumLevel) || inherited) {
    citations.push(level?.url || 'https://github.com/the-hideout/tarkov-data-manager/blob/4e461923fdff71ac792c13acd86717bcb2414fe9/src/tarkov-data-manager/jobs/update-quests.mjs#L386-L419');
    update.level = null;
    gates = { ...gates, minimumLevel:0 };
    notes = notes.filter(n => n.nativeLevel == null);
    conflicts = conflicts.filter(c => c.kind !== 'alternateLevel');
  }

  if (gates.other?.length) {
    const other = gates.other.map(req => reviewedQuota(quest, req));
    if (other.some((req,i) => req !== gates.other[i])) {
      gates = { ...gates, other };
      citations.push(fieldReference, guide + quest.slug + '/');
    }
  }

  let taskSource;
  let predecessor;
  let statuses;
  if (id === provide) {
    taskSource = guide + 'provide-viewership/';
    predecessor = { regular:'66058cb5ae4719735349b9e8', pve:'6834158f2f0e2a7eb90b62c8' }[source.mode];
    statuses = ['active','complete'];
    // Easy Money has no published seasonal quest ID. Only a journal observation
    // can confirm the offer in this mode. PvP/PvE progress is independent.
    if (!predecessor && !quest.requirements?.length) {
      return { ...quest, startReference:{ ...original, mode:source.mode, asOf:source.asOf,
        sources:[...new Set([...(original?.sources || []), source.primaryUrl, taskSource])],
        notes, conflicts, offerCheck:{ id:id + ':verify-offer', source:source.primaryUrl,
          label:'Ref offers Provide Viewership on this seasonal character. The seasonal catalogue contains no Easy Money – Part 2.' } } };
    }
  } else if (id === hot) {
    taskSource = guide + 'hot-wheels/';
    predecessor = shipping;
    statuses = ['complete'];
  }
  if (predecessor && (!quest.requirements?.length || quest.requirements.length === 1 && quest.requirements[0].id === predecessor)) {
    update.requirements = [{ id:predecessor, statuses, source:taskSource }];
    update.prerequisites = [predecessor];
    citations.push(taskSource);
  }

  if (id === foundations || id === higher) {
    const old = id === foundations ? swift : foundations;
    // Preserve independent conditions and branch exclusions. Replace only the
    // incomplete single edge that attempted to express a choice of two quests.
    if (quest.requirements?.some(r => r.id === old) || !quest.requirements?.length) {
      update.requirements = (quest.requirements || []).filter(r => r.id !== old);
      update.prerequisites = (quest.prerequisites || []).filter(prior => prior !== old);
      gates = { ...gates, anyOfTasks:[swift,inevitable].map(id => ({id,statuses:['complete'],source:fieldReference})) };
      citations.push(fieldReference, guide + quest.slug + '/');
    }
  }
  if (update.requirements) {
    conflicts = conflicts.filter(c => c.kind !== 'alternatePrerequisite');
    notes = notes.filter(n => !n.conflictId?.startsWith('start-predecessor:')
      && n.text !== 'TarkovTracker omits a preceding quest listed by tarkov.dev.');
  }
  if (!citations.length) return quest;
  return { ...quest, ...update, gates, startReference:{ ...original, mode:source.mode, asOf:source.asOf,
    notes, conflicts, sources:[...new Set([...(original?.sources || []), source.primaryUrl, ...citations])] } };
}
