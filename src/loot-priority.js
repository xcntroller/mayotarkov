// Catalogue values per unit occupying its listed footprint. Stack quantities and
// condition can only be confirmed by the player/scanner, never by market data.
export function lootSlotQuote(item,sale,foundInRaid=false,now=Date.now()) {
  if (!item || sale?.caution !== '' || ![item.width,item.height].every(n=>Number.isSafeInteger(n) && n>0)) return null;
  const slots=item.width*item.height;
  if (!Number.isSafeInteger(slots)) return null;
  const choices=[];
  const add=(quote,stamp,source)=>{
    const at=Date.parse(stamp);
    if (Number.isFinite(quote?.net) && quote.net>0 && Number.isFinite(at) && at<=now) choices.push({value:quote.net/slots,source,at});
  };
  add(sale.trader,sale.trader?.quotedAt,'Trader quote');
  const flea=sale.flea;
  if (flea?.access===true && (flea.requiresFiR===false || flea.requiresFiR===true && foundInRaid)) {
    add(flea,flea.scannedAt,'Flea net');
  }
  return choices.sort((a,b)=>b.value-a.value)[0] || null;
}

export function lootNeed(advice,stock,future) {
  const reserve=future ? advice.all : advice.reserve;
  const conditional=future ? advice.reasonCounts.conditional : advice.reasonCounts.conditionalNow;
  const deficit=stock ? stock.missing : reserve.total;
  if (deficit) return {type:'reserve',label:stock ? 'Need '+deficit+' more qualifying '+(deficit===1 ? 'copy' : 'copies') : 'Needed · '+deficit+' required'};
  if (stock?.verifyFiR) return {type:'review',label:'Check origin'};
  if (conditional) return {type:'review',label:'Check conditional uses'};
  return {type:'sale',label:'No additional required reserve shown'};
}
