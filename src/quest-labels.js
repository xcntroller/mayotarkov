import { KAPPA_REWORK_SOURCE } from './kappa.js';

export const statusNames = {
  available: 'Available', active: 'Active', 'needs-confirmation': 'Needs confirmation',
  blocked: 'Locked', completed: 'Completed', failed: 'Failed', unavailable: 'Unavailable',
};
const statusIcons = {
  available: 'circle-check', active: 'activity', 'needs-confirmation': 'circle-help',
  blocked: 'lock', completed: 'check-check', failed: 'x', unavailable: 'minus',
};

export const statusOptions = [['all', 'All statuses'], ['remaining', 'Remaining'], ['tracked', 'Tracked'], ...Object.entries(statusNames)];

export function countsForProgress(status) {
  return status !== 'failed' && status !== 'unavailable';
}

export function matchesStatus(scope, status, tracked) {
  if (scope === 'remaining') return countsForProgress(status) && status !== 'completed';
  if (scope === 'tracked') return tracked;
  return scope === 'all' || scope === status;
}

export function statusRank(status, tracked) {
  if (status === 'active') return 0;
  if (tracked && matchesStatus('remaining', status)) return 1;
  return {available:2, 'needs-confirmation':3, blocked:4, completed:5, failed:6, unavailable:7}[status] ?? 8;
}

export function statusMark(ctx, status) {
  return `<span class="q-status q-status-${status}">${ctx.icon(statusIcons[status], 14)}${statusNames[status]}</span>`;
}

const goals = [
  { id: 'kappa', name: 'Kappa', description: 'Required for Kappa', matches: q => Boolean(q.kappaPath) || q.kappaRequired === true },
  { id: 'kappa-options', name: 'Kappa progression options', tag: 'Kappa option',
    description: 'Optional quest for a Kappa trader group', matches: q => Boolean(q.kappaOptions?.length) },
  { id: 'lightkeeper', name: 'Lightkeeper', description: 'Required for Lightkeeper access', matches: q => q.lightkeeperRequired === true },
];
export const goalOptions = [['all', 'Any goal'], ...goals.map(goal => [goal.id, goal.name])];
const permanentSideTask = quest => (quest.kind ?? 'side') === 'side';

export function matchesGoal(quest, target) {
  if (target === 'all') return true;
  return permanentSideTask(quest) && goals.some(goal => goal.id === target && goal.matches(quest));
}

export function goalTags(quest) {
  if (!permanentSideTask(quest)) return '';
  return goals.filter(goal => goal.matches(quest)).map(goal =>
    `<span class="q-goal-tag q-goal-${goal.id}" title="${goal.description}"><span class="q-sr">${goal.description}</span><span aria-hidden="true">${goal.tag || goal.name}</span></span>`
  ).join('');
}

export function goalCoverage(quests, goal) {
  if (goal === 'all') return '';
  const count = quests.filter(q => matchesGoal(q, goal)).length;
  if (goal === 'kappa-options') {
    const incomplete = quests.filter(q => permanentSideTask(q) && q.kappaPath && q.gates?.other?.some(r => r.taskPool && !r.counter));
    const note = incomplete.length ? ' Unverified trader groups remain in the dossiers for ' + incomplete.map(q => q.name).join(', ') + '.' : '';
    return (count ? 'Each task can help unlock a required Kappa quest through a verified trader group. Check its dossier for the group and threshold.'
      : 'This catalogue has no verified optional quests for Kappa trader groups in the selected mode.') + note;
  }
  if (goal === 'kappa' && count && quests.some(q => permanentSideTask(q) && q.kappaPath?.role === 'collector')) {
    return 'Patch 1.1.0.0 shortened the Kappa quest chain. Collector also checks trader loyalty, Fence standing and found-in-raid hand-ins. Choose Kappa progression options to see which quests count toward trader groups along the way.';
  }
  if (count) return '';
  const label = goal === 'lightkeeper' ? 'Lightkeeper access' : 'Kappa';
  return `This catalogue has no confirmed ${label} requirements for the selected mode.`;
}

export function goalNote(ctx, quests, goal) {
  const note = ctx.esc(goalCoverage(quests, goal));
  return note && goal === 'kappa' ? `${note} <a href="${KAPPA_REWORK_SOURCE}" target="_blank" rel="noopener noreferrer">Battlestate announcement</a>` : note;
}
