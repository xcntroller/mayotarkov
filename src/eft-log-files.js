import { isEftLogHeader, parseEftLog } from './eft-log-parser.js';

const sessionStamp = String.raw`\d{4}[.-]\d{2}[.-]\d{2}_\d{1,2}-\d{2}-\d{2}(?:[ _]\d+(?:\.\d+)*)?`;
const sessionName = new RegExp('^log_(' + sessionStamp + ')$', 'i');
const logName = new RegExp('^(?:(?:log_)?(' + sessionStamp + ')[ _]+)?(application|backend|push-notifications|notifications|output)(?:_\\d+)?\\.log$', 'i');
const chunkSize = 256 * 1024;
const maxRecord = 512 * 1024;
const maxFile = 128 * 1024 * 1024;
const scanBudget = 256 * 1024 * 1024;

async function* handles(dir) {
  if (dir.values) yield* dir.values();
  else for await (const [,handle] of dir) yield handle;
}

async function listLogs(source) {
  const sessions = new Map();
  const canonicalStamp = stamp => stamp?.replace(/^(\d{4})-(\d{2})-(\d{2})/,'$1.$2.$3').replace(' ','_');
  function add(session, name, getFile) {
    const match = logName.exec(name);
    if (!match) return;
    session = canonicalStamp(session);
    const stamp = canonicalStamp(match[1]);
    if (session && stamp && session !== stamp) return;
    const id = session || stamp || 'single/' + name;
    if (!sessions.has(id)) sessions.set(id, new Map());
    sessions.get(id).set(name,{ key:id + '/' + name, family:match[2].toLowerCase(), getFile });
  }
  async function visitSession(dir, id) {
    for await (const handle of handles(dir)) {
      if (handle.kind === 'file') add(id,handle.name,() => handle.getFile());
    }
  }
  if (source.kind === 'directory') {
    const selected = sessionName.exec(source.name);
    if (selected) await visitSession(source,selected[1]);
    else {
      for await (const handle of handles(source)) {
        const session = sessionName.exec(handle.name);
        if (handle.kind === 'directory' && session) await visitSession(handle,session[1]);
        else if (handle.kind === 'file') add(null,handle.name,() => handle.getFile());
      }
    }
  } else {
    for (const file of source) {
      const parts = (file.webkitRelativePath || file.name).split('/');
      if (parts.at(-1) !== file.name) continue;
      const session = sessionName.exec(parts.at(-2) || '');
      // A folder upload may include unrelated subdirectories. Keep only direct session members.
      if (parts.length > 1 && !session && !(parts.length === 2 && parts[0].toLowerCase() === 'logs')) continue;
      add(session?.[1],file.name,() => file);
    }
  }
  return sessions;
}

function appendRecords(target, record) {
  if (!record) return;
  const parsed = parseEftLog(record);
  for (const row of parsed.markers) target.markers.push(row);
  for (const row of parsed.events) target.events.push(row);
}

const emptyRecords = () => ({ markers:[], events:[] });

// Hold only parsed evidence between scans. Reread the trailing record on append: the
// game may have written its header before the notification's closing JSON delimiter.
async function readFile(file, old, budget) {
  if (old && file.lastModified === old.modified && file.size === old.size) return old;
  if (file.size > maxFile) return null;
  let previous = null;
  if (old && file.size > old.size) {
    const anchor = await file.slice(Math.max(0,old.size - 256),old.size).arrayBuffer();
    if (fingerprint(anchor) === old.anchor) previous = old;
  }
  const start = previous?.tailStart ?? 0;
  if (file.size - start > budget.bytes) return null;
  budget.bytes -= file.size - start;

  const stable = emptyRecords(), tail = emptyRecords();
  let lineStart = start, line = '', lineTooLarge = false, record = '', tailStart = start, oversized = false;
  const decoder = new TextDecoder();
  function acceptLine(text, at, tooLarge) {
    if (isEftLogHeader(text)) {
      if (!oversized) appendRecords(stable,record);
      record = '';
      tailStart = at;
      oversized = false;
    }
    if (tooLarge || record.length + text.length > maxRecord) { oversized = true; record = ''; }
    else if (!oversized) record += text + '\n';
  }
  for (let offset = start; offset < file.size; offset += chunkSize) {
    const bytes = new Uint8Array(await file.slice(offset,offset+chunkSize).arrayBuffer());
    let from = 0;
    while (from < bytes.length) {
      const lf = bytes.indexOf(10,from);
      const end = lf < 0 ? bytes.length : lf;
      // Preserve the first part of very long lines for recognizing the next record.
      if (!lineTooLarge) {
        line += decoder.decode(bytes.subarray(from,end),{stream:lf < 0});
        if (line.length > maxRecord) { line = line.slice(0,1024); lineTooLarge = true; }
      }
      if (lf < 0) break;
      acceptLine(line,lineStart,lineTooLarge);
      lineStart = offset + lf + 1;
      line = ''; lineTooLarge = false; decoder.decode();
      from = lf + 1;
    }
  }
  if (line || lineTooLarge) acceptLine(line + decoder.decode(),lineStart,lineTooLarge);
  if (!oversized) appendRecords(tail,record);
  else tailStart = lineStart;
  const bytes = await file.slice(Math.max(0,file.size - 256)).arrayBuffer();
  const stableMarkers = previous?.stable.markers || [];
  const stableEvents = previous?.stable.events || [];
  return { size:file.size, modified:file.lastModified, tailStart, anchor:fingerprint(bytes),
    stable:{markers:stableMarkers.concat(stable.markers),events:stableEvents.concat(stable.events)}, tail };
}

function fingerprint(buffer) {
  let hash = 2166136261;
  for (const byte of new Uint8Array(buffer)) hash = Math.imul(hash ^ byte,16777619);
  return hash;
}

function timeline(markers) {
  const times = new Map();
  for (const marker of markers) {
    if (!Number.isFinite(marker.time)) continue;
    if (!times.has(marker.time)) times.set(marker.time,{ modes:new Set(), profiles:new Set(), preparing:new Set() });
    const row = times.get(marker.time);
    if ('mode' in marker) row.modes.add(marker.mode);
    if (marker.preparing) row.preparing.add(marker.preparing);
    else if ('profile' in marker) row.profiles.add(marker.profile);
  }
  const result = [];
  let mode = null, profile = null;
  for (const [time,{modes,profiles,preparing}] of [...times].sort((a,b) => a[0] - b[0])) {
    const oldMode = mode;
    const committed = profiles.size === 1 ? [...profiles][0] : null;
    if (preparing.size && (preparing.size !== 1 || !preparing.has(committed))) profiles.add(null);
    if (modes.size) mode = modes.size === 1 ? [...modes][0] : null;
    if (profiles.size) profile = profiles.size === 1 ? [...profiles][0] : null;
    // Do not carry the previous character across an observed switch. The second
    // dimension may be declared later, or in a different file of this session.
    if (!profiles.size && oldMode && mode !== oldMode) profile = null;
    result.push({ time, mode, profile });
  }
  return result;
}

function lastPointAt(points, time) {
  let low = 0, high = points.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid].time <= time) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

function deliveryBinding(points, entry, observed) {
  const receipt = points[lastPointAt(points,observed)];
  if (!receipt?.mode || !receipt.profile) return null;
  if (entry.timeSource !== 'message') return receipt;
  // dt is the original server second. A later receipt can be a redelivery after
  // switching characters. Check every known context in that second up to receipt.
  const end = entry.time > observed ? entry.time + 999 : Math.min(entry.time + 999,observed);
  const first = Math.max(0,lastPointAt(points,entry.time));
  let confirmed = false;
  for (let i = first; i < points.length && points[i].time <= end; i++) {
    const point = points[i];
    if (point.mode && point.mode !== receipt.mode || point.profile && point.profile !== receipt.profile) return null;
    if (point.mode === receipt.mode && point.profile === receipt.profile) confirmed = true;
  }
  return confirmed ? receipt : null;
}

function resolveSessions(sessions) {
  const identities = new Map(), profiles = new Map();
  function remember(binding, time) {
    if (!binding?.mode || !binding.profile) return;
    const key = binding.mode + '/' + binding.profile;
    if (!profiles.has(key) || profiles.get(key).time < time) profiles.set(key,{mode:binding.mode,profile:binding.profile,time});
  }
  for (const records of sessions) {
    const points = timeline(records.flatMap(r => r.markers));
    for (const point of points) remember(point,point.time);
    for (const entry of records.flatMap(r => r.events)) {
      const observed = entry.observedAt ?? entry.time;
      const binding = deliveryBinding(points,entry,observed);
      const scoped = Boolean(binding);
      const key = entry.eventId || [entry.questId,entry.status,entry.time,binding?.mode,binding?.profile].join('/');
      const candidate = { entry, observed, binding, scoped };
      const previous = identities.get(key);
      // The first delivery gives a replayed notification its character. Conflicting
      // contexts at that receipt time stay unassigned regardless of file order.
      if (!previous || observed < previous.observed) identities.set(key,candidate);
      else if (observed === previous.observed) {
        if (!scoped || binding.mode !== previous.binding?.mode || binding.profile !== previous.binding?.profile
          || entry.questId !== previous.entry.questId || entry.status !== previous.entry.status) previous.scoped = false;
        else if (entry.timeSource === 'message') previous.entry = entry;
      }
    }
  }
  let unassigned = 0;
  const events = [];
  for (const {entry,observed,binding,scoped} of identities.values()) {
    if (!scoped) { unassigned++; continue; }
    events.push({...entry,mode:binding.mode,profile:binding.profile});
    remember(binding,observed);
  }
  return { events:events.sort((a,b) => a.time - b.time), profiles:[...profiles.values()].sort((a,b) => b.time - a.time), unassigned };
}

// Supply the same Map while watching one directory. File uploads are immutable snapshots.
export async function scanEftLogs(source, cache = new Map()) {
  const sessions = await listLogs(source);
  const parsed = [], seen = new Set(), budget = {bytes:scanBudget};
  let files = 0, skipped = 0;
  async function readGroup(entries) {
    const records = [];
    let complete = entries.length > 0;
    for (const entry of entries) {
      files++;
      seen.add(entry.key);
      let result;
      try { result = await readFile(await entry.getFile(),cache.get(entry.key),budget); }
      catch (error) {
        if (error.name === 'NotAllowedError' || error.name === 'SecurityError') throw error;
      }
      if (!result) { skipped++; complete = false; continue; }
      cache.set(entry.key,result);
      records.push(result.stable,result.tail);
    }
    return { records, complete };
  }
  for (const id of [...sessions.keys()].sort((a,b) => b.localeCompare(a,'en',{numeric:true}))) {
    const entries = [...sessions.get(id).values()];
    const family = (...names) => entries.filter(entry => names.includes(entry.family));
    const app = await readGroup(family('application'));
    const notifications = await readGroup(family('notifications','push-notifications'));
    const backend = await readGroup(family('backend'));
    // Output can mirror both context and notifications. Open it only to fill a missing
    // family. An incomplete optional file cannot invalidate intact dedicated records.
    const needMirror = !app.complete || (!notifications.complete && !backend.complete);
    const output = await readGroup(needMirror ? family('output') : []);
    const context = app.complete ? [...app.records,...output.records] : output.complete ? output.records : [];
    const receipts = [...notifications.records,...backend.records,...output.records];
    parsed.push([{ markers:context.flatMap(r => r.markers), events:receipts.flatMap(r => r.events) }]);
  }
  for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
  return { ...resolveSessions(parsed), files, sessions:sessions.size, skipped };
}
