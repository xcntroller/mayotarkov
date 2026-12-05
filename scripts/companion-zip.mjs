import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { zipSync } from 'fflate';

export async function buildCompanionZip(root, dist) {
  const app = new URL('companion/',root);
  const files = ['Start Mayotarkov.cmd','check_runtime.py','buddy.py','desktop_style.py','capture_windows.py','companion_core.py','stash_choices.py',
    'local_api.py','hosted_link.py','journal_link.py','quest_sales.py','eft_log_watch.py','quest_inbox.py','log_sync_window.py','recognition.py','grid_regions.py','raid_badge.py',
    'prepare_templates.py','build_signatures.py','requirements.txt','starter-items.txt','item-signatures.npz','README.md'];
  const templates = JSON.parse(await readFile(new URL('item-templates/manifest.json',app),'utf8'));
  files.push('item-templates/manifest.json',...templates.items.map(row => 'item-templates/' + row.file));
  const entries = {};
  for (const name of files.sort()) {
    if (name.includes('..') || name.startsWith('/')) throw new Error('Invalid companion archive path');
    entries[name] = await readFile(new URL(name,app));
  }
  for (const name of ['bender-bold.woff2','bender-OFL.txt']) {
    entries[name] = await readFile(new URL('public/fonts/' + name,root));
  }
  for (const name of await readdir(app)) {
    if (/^(?:LICENSE|CREDITS)(?:\.|$)/.test(name)) entries[name] = await readFile(new URL(name,app));
  }
  await mkdir(new URL('downloads/',dist),{recursive:true});
  const archive = zipSync(entries,{level:5,mtime:new Date(2020,0,1)});
  await Promise.all(['mayotarkov-companion.zip','tarkov-buddy-companion.zip'].map(name =>
    writeFile(new URL('downloads/' + name,dist),archive)));
}
