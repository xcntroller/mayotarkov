import { cashRewardIndex, offerRewardStages } from './market-data.js';

const validCount = value => Number.isSafeInteger(value) && value > 0;
const amount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

// The native barter feeds name an exact output (including preset ids), batch
// size and ingredient attributes. A quest-linked output may occur in multiple
// trader assortments; its reward cannot be assigned to all of them.
export function normalizeBarters(feeds, traderNames = {}) {
  if (!Array.isArray(feeds.barters)) return null;
  const tasks = feeds.tasks?.tasks || {};
  const rewards = cashRewardIndex(tasks,feeds.barters);
  return feeds.barters.flatMap(row => {
    const result = row.offeredItem;
    if (!row.id || !row.trader || !result?.item || !validCount(result.count) ||
        !Array.isArray(row.requiredItems) || !row.requiredItems.length ||
        row.requiredItems.some(part => !part.item || !Number.isFinite(part.count) || part.count < 0 || part.count > Number.MAX_SAFE_INTEGER)) return [];
    const itemId = result.item;
    const candidates = rewards.rewards.get([itemId,row.trader,row.minTraderLevel].join('/')) || [];
    const unlock = row.taskUnlock;
    // Keep a declared task even when its reward phase is unavailable. It can
    // still be shown under locked/unverified offers.
    const stages = unlock ? offerRewardStages(tasks[unlock],itemId,row.trader,row.minTraderLevel) : [];
    const unlockUnverified = unlock ? stages.length !== 1 :
      !Object.hasOwn(row,'taskUnlock') || candidates.length > 0;
    return [{
      id:row.id,itemId,count:result.count,traderId:row.trader,
      vendor:traderNames[row.trader] || 'Trader',level:amount(row.minTraderLevel),
      taskUnlock:unlock || null,unlockStages:unlock && !unlockUnverified ? stages : [],
      unlockUnverified,buyLimit:amount(row.buyLimit),restockAmount:amount(row.restockAmount),
      outputAttributes:result.attributes || null,
      inputs:row.requiredItems.map(part=>({itemId:part.item,count:part.count,attributes:part.attributes || null})),
      ...('gameEditions' in row && {gameEditions:row.gameEditions}),
    }];
  });
}
