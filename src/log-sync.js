import { scanEftLogs } from './eft-log-files.js';
import { planQuestLogImport } from './quest-log-progress.js';

function localDay(time) {
  const date = new Date(time);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

// A connection belongs to this tab and one Mayotarkov character. Closing the dialog leaves it running.
export function createLogSync({ character, commit, changed }) {
  let connection = null;
  let generation = 0;
  let timer;
  let message = '';
  let failed = false;
  let busy = false;
  let lastChecked = null;
  let since = localDay(Date.now());
  let profile = '';
  const resolved = new Map();

  function reset() {
    generation++;
    window.clearInterval(timer);
    timer = undefined;
    connection = null;
    message = '';
    failed = busy = false;
    lastChecked = null;
    profile = '';
    since = localDay(Date.now());
    resolved.clear();
  }
  function valid(job) {
    const current = character();
    return job === generation && connection?.key === current.key && !current.readOnly;
  }
  function cutoff() {
    const value = new Date(since + 'T00:00:00').getTime();
    return Number.isFinite(value) && localDay(value) === since && value <= Date.now() ? value : null;
  }
  function plan(state, resolve) {
    const current = character();
    return planQuestLogImport(current.data,state,connection.result.events,{mode:current.mode,profile,since:cutoff(),now:Date.now(),resolve});
  }
  function sources(result) {
    const {mode,data} = character();
    const quests = new Map(data.quests.map(q => [q.id,q.name]));
    const seen = new Map();
    for (const entry of [...(result.profiles || []),...result.events]) {
      if (entry.mode !== mode || !entry.profile) continue;
      const existing = seen.get(entry.profile) || {last:entry.time};
      existing.last = Math.max(existing.last,entry.time);
      if (quests.has(entry.questId) && (!existing.questTime || existing.questTime < entry.time)) {
        existing.quest = quests.get(entry.questId);
        existing.questTime = entry.time;
      }
      seen.set(entry.profile,existing);
    }
    return [...seen].sort((a,b) => b[1].last - a[1].last || a[0].localeCompare(b[0])).map(([value,{last,quest}],index) => ({
      value, label:'Character ' + (index + 1) + ' · ' + new Date(last).toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'}) + (quest ? ' · ' + quest : ''),
    }));
  }
  function ready() {
    return Boolean(connection?.result && valid(generation) && cutoff() !== null && connection.profiles.some(p => p.value === profile));
  }
  function snapshot() {
    const current = character();
    const preview = ready() ? plan(current.state) : null;
    const rows = (preview?.rows || []).map(row => ({...row,selected:row.resolvable && resolved.get(row.questId) === conflictKey(row)}));
    const selected = rows.filter(row => row.selected).length;
    const counts = preview?.counts;
    const result = connection?.result;
    const changes = (counts?.apply || 0) + selected;
    return {phase:timer !== undefined ? 'watching' : busy ? 'reading' : failed ? 'error' : result ? 'preview' : 'idle', busy,
      watchable:Boolean(connection?.handle), folderName:connection?.folderName || '', profiles:connection?.profiles || [],profile,since,today:localDay(Date.now()),
      rows,counts:{changes,conflicts:(counts?.conflict || 0) - selected,skipped:(counts?.ignored || 0) + (result?.unassigned || 0),unchanged:counts?.unchanged || 0},
      canApply:ready() && (changes > 0 || Object.keys(preview?.patch || {}).length > 0), canWatch:ready() && Boolean(connection?.handle),
      message,lastChecked, skippedFiles:result?.skipped || 0};
  }
  function halt() {
    window.clearInterval(timer);
    timer = undefined;
  }
  async function save(job, choices) {
    if (!valid(job) || !ready()) return null;
    return commit(connection.key, state => {
      if (!valid(job) || !ready()) return null;
      const current = plan(state);
      if (!choices?.size) return current;
      const approved = current.rows.filter(row => row.resolvable && choices.get(row.questId) === conflictKey(row));
      return approved.length ? plan(state,new Set(approved.map(row => row.questId))) : current;
    });
  }
  function reportFailure(text) {
    halt();
    failed = true;
    message = text;
  }
  async function read(job, automatic = false) {
    if (!valid(job) || busy) return;
    busy = true;
    failed = false;
    if (!automatic) { message = ''; changed(); }
    try {
      const result = await scanEftLogs(connection.source,connection.cache);
      if (!valid(job)) return;
      connection.result = result;
      connection.profiles = sources(result);
      resolved.clear();
      if (!profile && connection.profiles.length === 1) profile = connection.profiles[0].value;
      lastChecked = Date.now();
      if (!result.files) message = 'No supported session logs found. Choose EFT’s Logs folder.';
      else if (!connection.profiles.length) message = 'No identified game character for this mode in the selected logs.';
      else if (!connection.profiles.some(p => p.value === profile)) message = automatic ? 'Waiting for logs from the selected game character.' : 'Choose the game character to import.';
      else message = '';
      if (result.skipped) message += (message ? ' ' : '') + result.skipped + (result.skipped === 1 ? ' log file could' : ' log files could') + ' not be fully read.';
      if (automatic && ready()) {
        const applied = await save(job);
        if (valid(job) && applied?.counts.apply) message = updateSummary(applied.counts.apply) + (message ? ' ' + message : '');
      }
    } catch (e) {
      if (valid(job)) reportFailure(e.name === 'QuotaExceededError' ? 'Progress could not be saved in this browser. Watching paused.' : 'Could not read or save this update. Reopen the Logs folder or try again.');
    } finally {
      if (job === generation) { busy = false; changed(); }
    }
  }
  async function open(source, handle) {
    const current = character();
    if (current.readOnly || !source) return;
    reset();
    connection = {key:current.key,source,handle,cache:new Map(),profiles:[],folderName:handle ? source.name : 'Selected logs'};
    await read(generation);
  }
  async function pick() {
    const current = character();
    if (current.readOnly || busy) return;
    const job = generation;
    try {
      const dir = await window.showDirectoryPicker({id:'eft-journal-logs',mode:'read'});
      if (job === generation && character().key === current.key) await open(dir,true);
    } catch (e) {
      if (e.name !== 'AbortError' && job === generation) {
        message = 'Folder watching is unavailable here. Choose a folder for a one-time import, or open Mayotarkov directly in Chrome or Edge.';
        changed();
      }
    }
  }
  async function apply(watch = false) {
    if (busy || timer !== undefined || !ready() || (watch && !connection.handle)) return;
    const job = generation;
    const choices = new Map(resolved);
    busy = true;
    try {
      const applied = await save(job,choices);
      if (!valid(job) || !applied) return;
      resolved.clear();
      failed = false;
      message = applied.counts.apply ? updateSummary(applied.counts.apply) : 'No new quest changes applied.';
      if (watch) timer = window.setInterval(() => {
        if (valid(job)) void read(job,true);
        else if (job === generation) { reset(); changed(); }
      },15000);
    } catch {
      if (valid(job)) reportFailure('Could not save quest progress in this browser. Try again after checking browser storage.');
    } finally {
      if (job === generation) { busy = false; changed(); }
    }
  }
  return {reset,snapshot,get watching() { return timer !== undefined; }, actions:{pick,apply,
    files(files) { if (files?.length) return open(Array.from(files),false); },
    profile(value) { if (!busy && timer === undefined && connection?.profiles.some(p => p.value === value)) { profile = value; resolved.clear(); message = ''; changed(); } },
    since(value) { if (!busy && timer === undefined) { since = value; resolved.clear(); message = ''; changed(); } },
    resolve(id,selected) {
      if (busy || timer !== undefined || !ready()) return;
      const row = selected && plan(character().state).rows.find(row => row.questId === id && row.resolvable);
      if (row) resolved.set(id,conflictKey(row));
      else resolved.delete(id);
      changed();
    },
    stop() { generation++; halt(); busy = false; resolved.clear(); if (connection) connection.cache = new Map(connection.cache); message = 'Watching stopped.'; changed(); },
    refresh() { if (connection) return read(generation,timer !== undefined); },
  }};
}

function updateSummary(count) {
  return 'Updated ' + count + (count === 1 ? ' quest.' : ' quests.');
}

function conflictKey(row) {
  return [row.previous,row.status,row.time].join('/');
}
