import { buildCompanionZip } from './companion-zip.mjs';
import { build as bundle } from 'esbuild';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp(new URL('public/', root), dist, { recursive: true });
const source = new URL('src/',root);
const webAssets = new URL('src/',dist);
await mkdir(webAssets);
for (const name of await readdir(source)) {
  if (name.endsWith('.css') || name === 'profile-schema.json') await cp(new URL(name,source),new URL(name,webAssets));
}
await bundle({
  entryPoints: [fileURLToPath(new URL('app.js',source))],
  outfile: fileURLToPath(new URL('app.js',webAssets)),
  bundle: true,
  format: 'esm',
  minify: true,
});
await cp(new URL('index.html', root), new URL('index.html', dist));
await buildCompanionZip(root,dist);
// The fingerprint identifies the actual download and website, including archive builds without Git.
const directory = fileURLToPath(dist);
const files = (await readdir(directory, { recursive:true, withFileTypes:true }))
  .filter(entry => entry.isFile())
  .map(entry => relative(directory,join(entry.parentPath,entry.name)).split('\\').join('/')).sort();
const fingerprint = createHash('sha256');
for (const name of files) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(join(directory,name))) digest.update(chunk);
  fingerprint.update(name + '\0').update(digest.digest());
}
const build = fingerprint.digest('hex').slice(0,10);
const {version} = JSON.parse(await readFile(new URL('package.json',root),'utf8'));
if (!/^[0-9A-Za-z.+-]+$/.test(version)) throw new Error('Invalid release version');
const index = new URL('index.html',dist);
const html = (await readFile(index,'utf8')).replace('name="application-version" content="development"',`name="application-version" content="${version}"`)
  .replace('name="application-build" content=""',`name="application-build" content="${build}"`);
await writeFile(index,html);
console.log(`Built Mayotarkov v${version} (${build}) in dist/`);
