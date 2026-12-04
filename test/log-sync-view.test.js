import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { bindLogSync, renderLogSync } from '../src/log-sync-view.js';

function dialog(t, sync = {}, context = {}) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.createElement('dialog');
  window.document.body.append(container);
  const calls = [];
  const actions = Object.fromEntries(['pick','files','since','profile','apply','stop','refresh','resolve'].map(
    name => [name,(...args) => { calls.push([name,...args]); }]
  ));
  const ctx = {canPickFolder:true,modeLabel:'PvE',actions,...context,
    sync:{phase:'preview',folderName:'/private/folder',watchable:true,profile:'private-account-1',
      profiles:[{value:'private-account-1',label:'Character 1'},{value:'private-account-2',label:'Character 2'}],
      today:'2026-12-04',since:'2026-12-01',rows:[],counts:{},canApply:true,canWatch:true,...sync}};
  function render() { container.innerHTML = renderLogSync(ctx); bindLogSync(ctx,container); }
  const get = selector => container.querySelector(selector);
  const change = el => el.dispatchEvent(new window.Event('change',{bubbles:true}));
  render();
  return {ctx,container,window,get,render,change,calls};
}

test('folder selection only requests a preview and source character fields keep private IDs out of the DOM', t => {
  const {container,ctx,get,calls,change,render,window} = dialog(t);
  assert.doesNotMatch(container.innerHTML,/private-account|\/private\/folder/);
  assert.match(get('.ls-target').textContent,/PvE/);
  const picker = get('[data-ls-files]');
  assert.equal(picker.type,'file');
  assert.ok(picker.hasAttribute('webkitdirectory') && picker.multiple);
  assert.match(picker.closest('label').textContent,/one-time import/);
  get('[data-ls-pick]').click();
  const chosen = new window.File(['example'],'application.log');
  Object.defineProperty(picker,'files',{value:[chosen]});
  change(picker);
  const character = get('[data-ls-profile]');
  assert.equal(character.value,'0');
  character.value = '1';
  change(character);
  const date = get('[data-ls-since]');
  assert.equal(date.max,ctx.sync.today);
  date.value = '2026-11-01';
  change(date);
  assert.deepEqual(calls,[['pick'],['files',[chosen]],['profile','private-account-2'],['since','2026-11-01']]);
  ctx.sync.since = '2026-12-05';
  ctx.sync.profiles[0].label = '<img src=x>';
  render();
  assert.equal(get('[data-ls-since]').getAttribute('aria-describedby'),'ls-date-help');
  assert.match(get('#ls-date-help').textContent,/today or an earlier date/);
  assert.equal(get('img'),null);
  assert.match(get('[data-ls-profile]').textContent,/<img src=x>/);
});

test('one shot and watching require separate explicit actions, including a watch with no initial changes', t => {
  const {ctx,get,calls,render} = dialog(t,{counts:{changes:2}});
  assert.equal(calls.length,0);
  get('[data-ls-apply]').click();
  assert.match(get('[data-ls-watch]').textContent,/Apply & watch/);
  get('[data-ls-watch]').click();
  assert.deepEqual(calls,[['apply',false],['apply',true]]);
  Object.assign(ctx.sync,{counts:{changes:0},canApply:false});
  render();
  assert.equal(get('[data-ls-apply]').disabled,true);
  assert.equal(get('[data-ls-watch]').disabled,false);
  assert.match(get('[data-ls-watch]').textContent,/Start watching/);
  ctx.sync.watchable = false;
  ctx.canPickFolder = false;
  render();
  assert.equal(get('[data-ls-watch]'),null);
  assert.equal(get('[data-ls-pick]'),null);
  assert.match(get('[data-ls-files]').closest('label').textContent,/Choose Logs folder/);
  ctx.sync.phase = 'idle';
  render();
  assert.equal(get('[data-ls-apply]'),null);
  assert.ok(get('[data-dismiss]'));
});

test('conflicts compare journal and log, and a replay keeps a manually corrected journal status visible', t => {
  const {get,change,calls} = dialog(t,{counts:{conflicts:2,unchanged:1},rows:[
    {questId:'first',name:'First in Line',time:4,status:'completed',previous:'active',action:'conflict',resolvable:true,selected:true,reason:'Different journal status.'},
    {questId:'second',name:'<script>unsafe</script>',time:3,status:'failed',previous:'completed',action:'conflict',resolvable:false,reason:'Conflicting timestamps.'},
    {questId:'third',name:'Saving the Mole',time:2,status:'completed',previous:'active',action:'unchanged',reason:'This notification was already processed or superseded.'},
    {questId:'fourth',name:'Debut',time:1,status:'completed',previous:'completed',action:'unchanged'},
  ]});
  const rows = [...get('.ls-rows').children];
  assert.match(rows[0].textContent,/Journal · Active.*Log · Completed/s);
  assert.ok(get('[data-ls-resolve="first"]').checked);
  get('[data-ls-resolve="first"]').checked = false;
  change(get('[data-ls-resolve="first"]'));
  assert.deepEqual(calls,[['resolve','first',false]]);
  assert.equal(get('[data-ls-resolve="second"]'),null);
  assert.equal(get('script'),null);
  assert.match(rows[2].textContent,/Journal · Active.*Log · Completed.*superseded/s);
  assert.doesNotMatch(rows[2].textContent,/Already recorded/);
  assert.match(rows[3].textContent,/Completed · Already recorded/);
});

test('the most recent thirty rows render first, paging exposes every record and retains position on redraw', t => {
  const rows = Array.from({length:65},(_,i) => ({questId:'q'+i,name:'Quest '+i,time:i+1,status:'active',action:'apply'}));
  const {ctx,get,window,render} = dialog(t,{rows,since:'2026-10-01'});
  const names = () => [...get('.ls-rows').querySelectorAll('strong')].map(el => el.textContent);
  assert.equal(names().length,30);
  assert.equal(names()[0],'Quest 64');
  assert.equal(get('#ls-prev').disabled,true);
  assert.equal(get('.ls-rows').tabIndex,0);
  get('#ls-next').click();
  assert.equal(names()[0],'Quest 34');
  const list = get('.ls-rows');
  list.scrollTop = 100;
  list.dispatchEvent(new window.Event('scroll'));
  render();
  assert.equal(names()[0],'Quest 34');
  assert.equal(get('.ls-rows').scrollTop,100);
  get('#ls-next').click();
  assert.deepEqual(names(),['Quest 4','Quest 3','Quest 2','Quest 1','Quest 0']);
  assert.equal(get('#ls-next').disabled,true);
  assert.equal(window.document.activeElement,get('#ls-prev'));
  get('#ls-prev').click();
  assert.equal(names()[0],'Quest 34');
  ctx.sync.profile = 'private-account-2';
  render();
  assert.equal(names()[0],'Quest 64');
  assert.equal(get('.ls-rows').scrollTop,0);
});

test('watching exposes a manual check and stop, and failure allows picking a fresh folder or retrying', t => {
  const {ctx,get,render,calls} = dialog(t,{phase:'watching',lastChecked:'2026-12-04T05:30:00Z'});
  assert.equal(get('[data-ls-since]').disabled,true);
  assert.equal(get('[data-ls-profile]').disabled,true);
  assert.ok(get('.ls-source-label time').dateTime);
  assert.equal(get('[data-ls-apply]'),null);
  get('[data-ls-refresh]').click();
  get('[data-ls-stop]').click();
  assert.deepEqual(calls,[['refresh'],['stop']]);
  Object.assign(ctx.sync,{phase:'error',message:'Could not read <b>file</b>.'});
  render();
  assert.equal(get('[role=alert]').textContent,'Could not read <b>file</b>.');
  assert.equal(get('[role=alert] b'),null);
  assert.ok(get('[data-ls-pick]') && get('[data-ls-files]') && get('[data-dismiss]'));
  get('[data-ls-refresh]').click();
  assert.deepEqual(calls.at(-1),['refresh']);
});

test('read-only or busy previews cannot apply, watch, select a source or resolve a conflict', t => {
  const {ctx,get,render,calls,change} = dialog(t,{rows:[
    {questId:'q',name:'Debut',action:'conflict',status:'completed',previous:'active',resolvable:true}
  ]},{readOnly:true});
  for (const reason of ['readOnly','busy']) {
    ctx.readOnly = reason === 'readOnly';
    ctx.sync.busy = reason === 'busy';
    render();
    for (const selector of ['pick','apply','watch','files','profile','since','resolve']) {
      const el = get('[data-ls-'+selector+']');
      assert.equal(el.disabled,true,selector);
      if (el.tagName === 'BUTTON') el.click(); else change(el);
    }
    assert.deepEqual(calls,[]);
  }
});
