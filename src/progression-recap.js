import { questStandingTotals, recordedQuestStates } from './quest-milestones.js';
import { activeSeasonModifiers } from './season-modifiers.js';
import { seasonalSkill, seasonSkillLevel } from './skill-effects.js';
import { hideoutProgress } from './hideout-progress.js';
import { esc } from './ui.js';

const week = 7 * 86400000;
const retention = 2 * week;
const limit = 4096;
const metrics = new Set(['task','skill','hideout','reputation']);
const scale = 1000000;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(id) && id !== 'prototype' && !Object.hasOwn(Object.prototype,id);
const validTime = (at,now) => Number.isSafeInteger(at) && at > 0 && at <= now;
const validDelta = (metric,delta) => Number.isSafeInteger(delta) && delta !== 0 && (
  metric === 'task' ? delta === 1 :
    Math.abs(delta) <= (metric === 'skill' ? 51 : metric === 'hideout' ? 1000 : 1000000000)
);

export function normalizeProgressRecap(raw,now = Date.now()) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(row => {
    if (!row || !metrics.has(row.metric) || !validId(row.id) || !validTime(row.at,now) || row.at < now-retention
      || !validDelta(row.metric,row.delta)) return [];
    return [{at:row.at,metric:row.metric,id:row.id,delta:row.delta}];
  }).sort((a,b)=>a.at-b.at).slice(-limit);
}

// A journal edit records what changed relative to the last saved character.
// Nothing is inferred on loading a profile, importing a backup or switching
// modes. Corrections are negative observations instead of additional gains.
export function recordProgressRecap(data,previous,next,patch,now = Date.now()) {
  const relevant = ['completedQuests','failedQuests','activeQuests','skillLevels','hideoutLevels'];
  if (!relevant.some(field=>Object.hasOwn(patch,field))) return previous.progressRecap || [];
  const history = normalizeProgressRecap(previous.progressRecap,now);
  const add = (metric,id,delta) => {
    if (validId(id) && validDelta(metric,delta)) history.push({at:now,metric,id,delta});
  };

  if (['completedQuests','failedQuests','activeQuests'].some(field=>Object.hasOwn(patch,field))) {
    const before = recordedQuestStates(previous,data.quests);
    const after = recordedQuestStates(next,data.quests);
    for (const id of new Set([...before.keys(),...after.keys()])) {
      if (before.get(id) === after.get(id)) continue;
      // Reopening a task removes its prior undated completion observation.
      // Completing it again records one new observation, never two.
      for (let i=history.length-1;i>=0;i--) {
        if (history[i].metric === 'task' && history[i].id === id) history.splice(i,1);
      }
      if (after.get(id) === 'complete') add('task',id,1);
    }
    if (previous.faction === next.faction) {
      const oldTotals = questStandingTotals(data,previous,before);
      const newTotals = questStandingTotals(data,next,after);
      for (const id of new Set([...oldTotals.keys(),...newTotals.keys()])) {
        add('reputation',id,Math.round(((newTotals.get(id)||0)-(oldTotals.get(id)||0))*scale));
      }
    }
  }

  if (Object.hasOwn(patch,'skillLevels')) {
    const modifiers = activeSeasonModifiers({mode:data.source?.mode,data,state:previous});
    const nextModifiers = activeSeasonModifiers({mode:data.source?.mode,data,state:next});
    for (const skill of data.skills || []) {
      const id = skill.id;
      if (previous.skillLevels?.[id] === next.skillLevels?.[id]) continue;
      const before = seasonSkillLevel(modifiers,previous.skillLevels,id);
      const after = seasonSkillLevel(nextModifiers,next.skillLevels,id);
      // Conflicting starting perks cannot establish a starting measurement.
      if ((before === null && seasonalSkill(modifiers,id).conflict) || (after === null && seasonalSkill(nextModifiers,id).conflict)) continue;
      add('skill',id,(after ?? 0)-(before ?? 0));
    }
  }

  if (Object.hasOwn(patch,'hideoutLevels')) {
    const before = hideoutProgress(data,previous);
    const after = hideoutProgress(data,next);
    for (const [id,row] of after) {
      if (previous.hideoutLevels?.[id] !== next.hideoutLevels?.[id] && before.has(id)) {
        add('hideout',id,row.level-before.get(id).level);
      }
    }
  }
  return normalizeProgressRecap(history,now);
}

export function progressionRecap(ctx,now = Date.now()) {
  const history = normalizeProgressRecap(ctx.state.progressRecap,now);
  const from = now-week;
  const taskDates = new Map(history.filter(row=>row.metric === 'task').map(row=>[row.id,row.at]));
  const tasks = [];
  for (const [id,status] of recordedQuestStates(ctx.state,ctx.data.quests)) {
    if (status !== 'complete') continue;
    // Dated game-log / confirmed completion data takes precedence over a
    // recent journal observation, even when the game completion was earlier.
    const explicit = ctx.state.questCompletedAt?.[id];
    const dated = validTime(explicit,now);
    const at = dated ? explicit : taskDates.get(id);
    if (!validTime(at,now) || at < from) continue;
    const name = ctx.data.quests.find(q=>q.id === id)?.name || ctx.data.retiredQuestHistory?.[id]?.name;
    if (name) tasks.push({id,name,at,dated});
  }
  tasks.sort((a,b)=>b.at-a.at || a.name.localeCompare(b.name));

  const totals = {skill:new Map(),hideout:new Map(),reputation:new Map()};
  for (const row of history) {
    if (row.at < from || row.metric === 'task') continue;
    const values = totals[row.metric];
    values.set(row.id,(values.get(row.id)||0)+row.delta);
  }
  const names = {
    skill:new Map((ctx.data.skills || []).map(row=>[row.id,row.name])),
    hideout:new Map((ctx.data.hideoutStations || []).map(row=>[row.id,row.name])),
    reputation:new Map([...(ctx.traderProgress || [])].map(([id,row])=>[id,row.name]))
  };
  const result = {};
  for (const [metric,values] of Object.entries(totals)) {
    result[metric] = [...values].filter(([,delta])=>delta !== 0)
      .map(([id,delta])=>({id,name:names[metric].get(id) || id,delta:metric === 'reputation' ? delta/scale : delta}))
      .sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta) || a.name.localeCompare(b.name));
  }
  return {tasks,...result,limited:history.length >= limit};
}

const sum = rows => rows.reduce((total,row)=>total+row.delta,0);
function signed(value,digits = 0) {
  const rounded = Number(value.toFixed(digits));
  return (rounded > 0 ? '+' : '')+rounded.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits}).replace('-','−');
}
function changeRows(title,rows,digits = 0) {
  return rows.length ? `<section><h3>${title}</h3><ul>${rows.map(row=>`<li><span>${esc(row.name)}</span><b class="${row.delta>0?'up':'down'}">${signed(row.delta,digits)}</b></li>`).join('')}</ul></section>` : '';
}

export function renderProgressionRecap(ctx,now = Date.now()) {
  const recap = progressionRecap(ctx,now);
  const any = recap.tasks.length || recap.skill.length || recap.hideout.length || recap.reputation.length;
  const date = new Intl.DateTimeFormat(undefined,{dateStyle:'medium'});
  const stats = [['Tasks completed',recap.tasks.length],['Task reputation',signed(sum(recap.reputation),2)],
    ['Hideout tiers',signed(sum(recap.hideout))],['Skill levels',signed(sum(recap.skill))]];
  return `<section class="weekly-recap" aria-labelledby="weekly-recap-title">
    <header class="journal-heading"><h2 id="weekly-recap-title">Weekly recap</h2><span>Last 7 days</span></header>
    <dl class="weekly-recap-stats">${stats.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    ${any ? `<details><summary>Progress details</summary><div class="weekly-recap-details">
      ${recap.tasks.length ? `<section><h3>Completed tasks</h3><ul>${recap.tasks.map(task=>`<li><span>${esc(task.name)}</span><small>${task.dated?'':'Recorded '}${esc(date.format(task.at))}</small></li>`).join('')}</ul></section>`:''}
      ${changeRows('Task reward changes',recap.reputation,2)}
      ${changeRows('Hideout changes',recap.hideout)}
      ${changeRows('Skill changes',recap.skill)}
    </div></details>` : ''}
    <p class="weekly-recap-note">Dated completions and net journal changes. Undated earlier progress is excluded; corrections affect the totals.${recap.limited?' Earliest observations may have reached the history limit.':''}</p>
  </section>`;
}
