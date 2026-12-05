// Reviewed 2026-12-05 against each mode's task record, the English EFT Wiki and
// the post-1.1 quest guide. An omitted native field is covered only when the
// published start matches this specific revision of the quest. Links are also
// available in the dossier's “Quest notes and references”.
const guide = 'https://tarkov.aquapado.com/guide/en/quest/';
const fence = '579dc571d53a0658a154fbec';
const skier = '58330581ace78e27b8b10cee';
const ragman = '5ac3b934156ae10c4430e83c';
const peacekeeper = '5935c25fb3acc3127c3d8cd9';
const currentPermanent = ['regular','pve'];
const wikiStarts = new Map([
  ['61e6e60c5ca3b3783662be27', { level:0, trader:[fence,'reputation','<=',-3], note:'Fence offers Wergild at −3.00 standing or lower.' }],
  ['69ce213a298a6529b30d7134', { level:0, prior:'69ce204c8702b378f9091e4b', note:'Complete War Never Changes to unlock Biochemistry.' }],
  ['69ce1f84ebbdbf36a200627c', { level:0, prior:'69ce1de03e15cd80bd06f6c9', note:'Complete Oil Change to unlock Peaceful Atom.' }],
  ['69e5583240c3e6c8ba0edbd5', { level:0, prior:'69ce1f84ebbdbf36a200627c', note:'Complete Peaceful Atom to unlock Wiring the Vessel.' }],
  ['6761ff17cdc36bd66102e9d0', { modes:['regular'], level:30, prestige:1, note:'The Prestige 2 quest opens at PMC level 30 after reaching Prestige 1.' }],
  ['6848100b00afffa81f09e365', { modes:['regular'], level:35, prestige:2, note:'The Prestige 3 quest opens at PMC level 35 after reaching Prestige 2.' }],
  ['68481881f43abfdda2058369', { modes:['regular'], level:40, prestige:3, note:'The Prestige 4 quest opens at PMC level 40 after reaching Prestige 3.' }],
  ['67e993f5ed537409f009da75', { modes:['regular'], level:35, prior:'67e993b1ac26bf29380a320b', note:'Postponed Reward follows the PvP version of Surprise Gift. Hand the compromising information to Lightkeeper.' }],
  ['6834287b7559f4e6d50bc0fa', { modes:['pve'], level:35, prior:'683427418f5b18d29a05d9e3', note:'Postponed Reward follows the PvE version of Surprise Gift. Hand the compromising information to Lightkeeper.' }],
  // The Wiki event infobox describes the September run. These are the revised
  // offers introduced in November; the event journal retains the original chain.
  ['6a763df2161e4b45b1015663', { modes:currentPermanent, level:7, trader:[skier,'level','>=',2], note:'The November reissue of A Familiar Face opens at PMC level 7 with Skier LL2. The September event had a different quest chain.' }],
  ['6a763f35ce9a947b4d0918b6', { modes:currentPermanent, level:7, prior:'6a763df2161e4b45b1015663', note:'The permanent version follows A Familiar Face at PMC level 7.' }],
  ['6a764462e432ba0a190a7fe9', { modes:currentPermanent, level:7, prior:'6a763f35ce9a947b4d0918b6', note:'The permanent version follows Scope the Clearing at PMC level 7.' }],
]);

function matchesTrader(req, [id,type,compare,value]) {
  return req?.traderId === id && req.type === type && req.compare === compare && req.value === value;
}

function matchesStart(quest, rule, mode) {
  const { gates, requirements } = quest;
  if (rule.modes && !rule.modes.includes(mode)) return false;
  if (gates.minimumLevel !== rule.level || (gates.prestige ?? null) !== (rule.prestige ?? null)) return false;
  if (gates.traders?.length !== Number(!!rule.trader) || rule.trader && !matchesTrader(gates.traders[0],rule.trader)) return false;
  if (requirements?.length !== Number(!!rule.prior)) return false;
  return !rule.prior || requirements[0].id === rule.prior
    && requirements[0].statuses?.length === 1 && requirements[0].statuses[0] === 'complete';
}

function reviewedNote(quest, source, text, coversMissingOther = false) {
  const review = quest.startReference;
  const guideUrl = guide + quest.slug + '/';
  const notes = review?.notes || [];
  return { ...quest, startReference:{ ...review, mode:source.mode, asOf:source.asOf,
    sources:[...new Set([...(review?.sources || []), quest.wikiUrl, guideUrl].filter(Boolean))],
    notes:[...notes, {text, source:guideUrl}], conflicts:review?.conflicts || [],
    ...(coversMissingOther && { coversMissingOther:true }),
  } };
}

export function wikiQuestStart(quest, source) {
  if (!quest.gates || (quest.kind && quest.kind !== 'side')) return quest;
  const { gates } = quest;
  if (quest.id === '66aa61663aa37705c5024277' && !quest.requirements?.length
    && gates.traders?.some(r => matchesTrader(r,[ragman,'level','>=',3]))
    && gates.minimumLevel === (source.mode === 'seasonal' ? 0 : 27)) {
    const floor = source.mode === 'seasonal' ? 'The seasonal feed omits a separate PMC level.' : 'The regular PvP and PvE records also list PMC level 27.';
    return reviewedNote(quest, source, 'The current start is Ragman LL3. ' + floor + ' The older Wiki chain names The Blood of War – Part 3; current quest data lists no named predecessor.');
  }
  if (quest.id === '5c0d4c12d09282029f539173' && !quest.requirements?.length
    && gates.traders?.some(r => matchesTrader(r,[peacekeeper,'level','>=',4]))
    && gates.other?.some(r => r.variableId === '6a5ba4c57cbb93b629051591' && r.value === 1 && r.compare === '>=')) {
    return reviewedNote(quest, source, 'The current start requires Peacekeeper LL4 and one completed quest from his LL4 group. Lend-Lease – Part 2 appears in the older Wiki chain.');
  }
  const rule = wikiStarts.get(quest.id);
  if (!rule || !gates.incomplete || gates.missingFields?.length !== 1 || gates.missingFields[0] !== 'otherRequirements'
    || gates.other?.length !== 0 || !matchesStart(quest, rule, source.mode)) return quest;
  return reviewedNote(quest, source, rule.note, true);
}
