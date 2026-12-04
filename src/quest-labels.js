export const statusNames = {
  available: 'Available', active: 'Active', 'needs-confirmation': 'Needs confirmation',
  blocked: 'Locked', completed: 'Completed', failed: 'Failed',
};
const statusIcons = {
  available: 'circle-check', active: 'activity', 'needs-confirmation': 'circle-help',
  blocked: 'lock', completed: 'check-check', failed: 'x',
};

export function statusMark(ctx, status) {
  return `<span class="q-status q-status-${status}">${ctx.icon(statusIcons[status], 14)}${statusNames[status]}</span>`;
}

const goals = [
  { id: 'kappa', field: 'kappaRequired', name: 'Kappa', description: 'Required for Kappa' },
  { id: 'lightkeeper', field: 'lightkeeperRequired', name: 'Lightkeeper', description: 'Required for Lightkeeper access' },
];
export const goalOptions = [['all', 'Any goal'], ...goals.map(goal => [goal.id, goal.name])];

export function matchesGoal(quest, target) {
  if (target === 'all') return true;
  return goals.some(goal => goal.id === target && quest[goal.field] === true);
}

export function goalTags(quest) {
  if (quest.kind === 'story') return '';
  return goals.filter(goal => quest[goal.field] === true).map(goal =>
    `<span class="q-goal-tag q-goal-${goal.id}" title="${goal.description}"><span class="q-sr">${goal.description}</span><span aria-hidden="true">${goal.name}</span></span>`
  ).join('');
}

export function goalCoverage(quests, goal) {
  if (goal === 'all' || quests.some(q => matchesGoal(q, goal))) return '';
  const label = goal === 'lightkeeper' ? 'Lightkeeper access' : 'Kappa';
  return `This catalogue has no confirmed ${label} requirements for the selected mode.`;
}
