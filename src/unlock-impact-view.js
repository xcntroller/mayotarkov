import { esc } from './ui.js';
import { questLink } from './quest-workspace.js';
import { unlockImpact } from './unlock-impact.js';
import { unlockLink } from './unlock-goals.js';
import { goalTags, statusMark } from './quest-labels.js';

const modes = new Map(), rendered = new WeakMap();
const orders = {
  tasks:'Quest progression', resale:'Recent positive resale quotes', offers:'Trader purchases', tiers:'Trader access and loyalty', crafts:'Craft access',
};
function filters(ctx) {
  const key = ctx.characterKey || ctx.mode + '/' + (ctx.data.source?.season?.id || '');
  if (!modes.has(key)) modes.set(key,{query:'',order:'tasks',status:'all',page:0});
  return modes.get(key);
}
const pageSize = 12;
function dossier(quest) {
  if (quest.kind === 'story') return questLink('storyline',{quest:quest.id});
  if (quest.kind === 'event') return questLink('events',{quest:quest.id,event:quest.eventId});
  return questLink('side',{quest:quest.id});
}
function count(value,label) { return value + ' ' + label + (value === 1 ? '' : 's'); }
function selected(results, view) {
  const query = view.query.trim().toLowerCase();
  const metric = row => view.order === 'tasks' ? row.quests.length + row.later.length :
    view.order === 'resale' ? row.offers.filter(o=>o.positiveResale).length : row[view.order].length;
  return results.filter(row => (view.status === 'all' || view.status === row.status) &&
    (!query || [row.quest.name,row.quest.trader].some(name=>name?.toLowerCase().includes(query))))
    .sort((a,b)=>metric(b)-metric(a) || b.quests.length-a.quests.length ||
      Number(b.status === 'active')-Number(a.status === 'active') || a.quest.name.localeCompare(b.quest.name,'en'));
}
function names(label,rows,render) {
  if (!rows.length) return '';
  const limit = 12;
  const list = rows => '<ul>'+rows.map(row=>'<li>'+render(row)+'</li>').join('')+'</ul>';
  return '<div class="up-impact-list"><h4>'+label+' · '+rows.length+'</h4>'+list(rows.slice(0,limit))+
    (rows.length > limit ? '<details><summary>Show '+(rows.length-limit)+' more</summary>'+list(rows.slice(limit))+'</details>' : '')+'</div>';
}
function questName(q) {
  return '<a href="'+esc(dossier(q))+'">'+esc(q.name)+'</a>';
}
function rowMarkup(ctx,row) {
  const {quest:q,quests,later,offers,crafts,tiers,closes} = row;
  const groups = [
    names('Newly available tasks',quests,questName),
    names('Later prerequisite links',later,questName),
    names('New cash purchase access',offers,o=>'<button type="button" class="up-inline" data-impact-item="'+esc(o.id)+'">'+esc(o.name)+'</button> <small>'+esc(o.vendor)+' LL'+o.level+(o.positiveResale?' · Positive resale quote':'')+'</small>'),
    names('New craft access',crafts,c=>esc(c.name)+' <small>'+esc(c.station)+' Lv. '+c.level+'</small>'),
    names('Trader progression',tiers,t=>'<a href="'+esc(unlockLink({kind:'trader',id:t.id,level:Math.max(t.level,1)}))+'">'+esc(t.name)+' LL'+t.level+'</a>'),
    names('Tasks that would close',closes,questName),
  ].join('');
  return '<article class="up-impact-row"><details><summary><div class="up-impact-title"><strong>'+esc(q.name)+'</strong>'+statusMark(ctx,row.status)+
    (closes.length?'<small class="up-impact-warning">'+count(closes.length,'task')+' would close</small>':'')+'<small>'+esc(q.trader || (q.kind === 'story' ? 'Storyline' : q.eventName || 'Task'))+'</small>'+goalTags(q)+'</div><dl class="up-impact-counts">'+
    [[quests.length,'Open tasks'],[later.length,'Later links'],[offers.length,'Cash offers'],[crafts.length,'Crafts'],[tiers.length,'Traders']]
      .map(([n,label])=>'<div><dt>'+label+'</dt><dd>'+n+(label === 'Cash offers' && offers.some(o=>o.positiveResale)?'<small>'+offers.filter(o=>o.positiveResale).length+' + resale</small>':'')+'</dd></div>').join('')+'</dl></summary>'+
    (closes.length ? '<p class="up-impact-warning">'+count(closes.length,'task')+' would close on this outcome.</p>' : '')+
    '<div class="up-actions"><a class="btn primary" href="'+esc(dossier(q))+'">Quest dossier</a><a href="'+esc(unlockLink({kind:'quest',id:q.id}))+'">Plan quest access</a></div>'+
    (groups ? '<div class="up-impact-groups">'+groups+'</div>' : '<p class="up-muted">No new verified unlocks with your current progression.</p>')+'</details></article>';
}
function results(ctx,model,view) {
  const rows = selected(model,view);
  view.page = Math.min(view.page,Math.max(0,Math.ceil(rows.length/pageSize)-1));
  const page = rows.slice(view.page*pageSize,(view.page+1)*pageSize);
  if (!rows.length) return '<p class="up-muted">No matching active or available tasks.</p>';
  return page.map(row=>rowMarkup(ctx,row)).join('')+'<div class="up-impact-pages"><span>'+
    (view.page*pageSize+1)+'–'+(view.page*pageSize+page.length)+' of '+rows.length+
    '</span><button type="button" class="btn" data-impact-page="-1"'+(view.page===0?' disabled':'')+'>Previous</button><button type="button" class="btn" data-impact-page="1"'+((view.page+1)*pageSize>=rows.length?' disabled':'')+'>Next</button></div>';
}

export function renderUnlockImpact(ctx) {
  const view = filters(ctx), model = unlockImpact(ctx);
  rendered.set(ctx,model);
  return '<section class="up-page up-impact"><header class="up-heading"><h2>Quest unlock impact</h2><a href="'+questLink('unlock')+'">Plan an unlock</a></header>'+
    (ctx.readOnly ? '<p class="up-muted">This character is archived.</p>' :
      '<p class="up-muted">Preview one quest completion. Later links have verified prerequisites but may need other steps or a choice. Cash offers show access, and resale flags use recent positive Stonks quotes, not predicted prices.</p>'+
      '<div class="up-picker up-impact-filters"><label>Find quest<input type="search" data-impact-search value="'+esc(view.query)+'" placeholder="Name or trader"></label>'+
      '<label>Rank by<select data-impact-order>'+Object.entries(orders).map(([value,label])=>'<option value="'+value+'"'+(view.order===value?' selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
      '<label>Status<select data-impact-status>'+[['all','Active + available'],['active','Active'],['available','Available']].map(([value,label])=>'<option value="'+value+'"'+(view.status===value?' selected':'')+'>'+label+'</option>').join('')+'</select></label></div>'+
      '<div data-impact-results>'+results(ctx,model,view)+'</div>')+'</section>';
}
export function bindUnlockImpact(ctx,container) {
  const page = container.querySelector('.up-impact');
  if (!page || ctx.readOnly) return;
  const view = filters(ctx), model = rendered.get(ctx);
  const paint = () => { page.querySelector('[data-impact-results]').innerHTML = results(ctx,model,view); };
  page.querySelector('[data-impact-search]').addEventListener('input',event=>{view.query=event.target.value;view.page=0;paint();});
  for (const field of ['order','status']) page.querySelector('[data-impact-'+field+']').addEventListener('change',event=>{
    view[field]=event.target.value;view.page=0;paint();
  });
  page.addEventListener('click',event=>{
    const button = event.target.closest('button');
    if (button?.dataset.impactPage) {
      view.page+=Number(button.dataset.impactPage);paint();
      const next = page.querySelector('[data-impact-page="'+button.dataset.impactPage+'"]:not(:disabled)') || page.querySelector('[data-impact-page]:not(:disabled)');
      next?.focus({preventScroll:true});
    } else if (button?.dataset.impactItem) ctx.openItem(button.dataset.impactItem);
  });
}
