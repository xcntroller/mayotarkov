import characterFields from './profile-schema.json' with { type: 'json' };

// A portable journal contains progression, never browser permissions, device grants or cached market data.
export const profilePrefix = 'tarkov-buddy.profile.v1';
const rewardPrefix = 'mayotarkov.account.shop-reward.v1.';
export const maxBackupBytes = 8 * 1024 * 1024;
const scopePattern = /^(?:regular|pve|seasonal\.[a-zA-Z0-9][a-zA-Z0-9_-]{0,80})$/;
const rewardPattern = /^[a-z0-9][a-z0-9_-]{0,95}$/;
const record = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const malformed = () =>
  new Error('Choose a Mayotarkov journal backup. Character files for the scanner use a different format.');
export const emptyBackup = () => ({
  format: 'mayotarkov-journal',
  version: 1,
  characters: {},
  shopRewards: []
});
export const characterKey = (scope) => (scope === 'regular' ? profilePrefix : profilePrefix + '.' + scope);
export function backupScope(key) {
  if (key === profilePrefix) return 'regular';
  if (!key?.startsWith(profilePrefix + '.')) return '';
  const scope = key.slice(profilePrefix.length + 1);
  return scope !== 'regular' && scopePattern.test(scope) ? scope : '';
}
export function isBackupKey(key) {
  return Boolean(
    backupScope(key) || (key?.startsWith(rewardPrefix) && rewardPattern.test(key.slice(rewardPrefix.length)))
  );
}
function safeTree(value, depth = 0) {
  if (depth > 40 || (typeof value === 'number' && !Number.isFinite(value))) return false;
  return (
    !value ||
    typeof value !== 'object' ||
    Object.entries(value).every(
      ([key, child]) => !['__proto__', 'prototype', 'constructor'].includes(key) && safeTree(child, depth + 1)
    )
  );
}
// Browser and host interpret the same field rules. Older partial characters omit fields;
// present fields must survive normal loading. Unknown additional character data is retained.
function validField(value, rule) {
  if (rule.anyOf) return rule.anyOf.some((option) => validField(value, option));
  if (rule.enum) return rule.enum.includes(value);
  switch (rule.type) {
    case 'null':
      return value === null;
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return Number.isFinite(value);
    case 'integer':
      return (
        Number.isSafeInteger(value) &&
        value >= rule.minimum &&
        value <= (rule.maximum ?? Number.MAX_SAFE_INTEGER)
      );
    case 'string':
      return (
        typeof value === 'string' &&
        value.length >= (rule.minLength ?? 0) &&
        value.length <= (rule.maxLength ?? Infinity) &&
        (!rule.pattern || new RegExp(rule.pattern).test(value))
      );
    case 'array':
      return (
        Array.isArray(value) &&
        value.length >= (rule.minItems ?? 0) &&
        value.length <= (rule.maxItems ?? Infinity) &&
        value.every((item) => validField(item, rule.items))
      );
    case 'object':
      if (!record(value) || rule.required?.some((key) => !Object.hasOwn(value, key))) return false;
      if (rule.additionalProperties)
        return Object.entries(value).every(([key, v]) => key && validField(v, rule.additionalProperties));
      return Object.entries(rule.properties || {}).every(
        ([key, field]) => !Object.hasOwn(value, key) || validField(value[key], field)
      );
    default:
      return false;
  }
}
export function validateBackup(input) {
  if (
    !record(input) ||
    input.format !== 'mayotarkov-journal' ||
    input.version !== 1 ||
    Object.keys(input).some((key) => !['format', 'version', 'characters', 'shopRewards'].includes(key)) ||
    !record(input.characters) ||
    Object.keys(input.characters).length > 128 ||
    !Array.isArray(input.shopRewards) ||
    input.shopRewards.length > 1024 ||
    !input.shopRewards.every((id) => typeof id === 'string' && rewardPattern.test(id)) ||
    !safeTree(input)
  )
    throw malformed();
  for (const [scope, char] of Object.entries(input.characters)) {
    if (
      !scopePattern.test(scope) ||
      !record(char) ||
      !Object.keys(char).some((key) => Object.hasOwn(characterFields, key))
    )
      throw malformed();
    for (const [field, value] of Object.entries(char)) {
      if (Object.hasOwn(characterFields, field) && !validField(value, characterFields[field])) {
        throw new Error(
          `Invalid ${field} in the ${scopeLabel(scope)} character. Your current journal is unchanged.`
        );
      }
    }
    if (Object.values(char.materialStock || {}).some((row) => row.fir > row.total))
      throw new Error('Found-in-raid counts exceed the saved stock total.');
  }
  return {
    ...emptyBackup(),
    characters: input.characters,
    shopRewards: [...new Set(input.shopRewards)].sort()
  };
}
export function readBackup(storage, unsaved) {
  const backup = emptyBackup();
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i),
      scope = backupScope(key);
    if (scope) backup.characters[scope] = JSON.parse(storage.getItem(key));
    else if (isBackupKey(key) && storage.getItem(key) === '1')
      backup.shopRewards.push(key.slice(rewardPrefix.length));
  }
  for (const [key, char] of unsaved || []) if (backupScope(key)) backup.characters[backupScope(key)] = char;
  return validateBackup(backup);
}
export function backupJson(value) {
  return JSON.stringify(value, (_key, entry) =>
    record(entry)
      ? Object.fromEntries(
          Object.keys(entry)
            .sort()
            .map((key) => [key, entry[key]])
        )
      : entry
  );
}
export function hasProgress(backup) {
  return Object.keys(backup.characters).length > 0 || backup.shopRewards.length > 0;
}
// A failed localStorage write must not leave the first few characters restored and the rest untouched.
export function installBackup(storage, backup) {
  const clean = validateBackup(backup),
    edits = new Map();
  for (const [scope, char] of Object.entries(clean.characters))
    edits.set(characterKey(scope), JSON.stringify(char));
  for (const id of readBackup(storage).shopRewards)
    if (!clean.shopRewards.includes(id)) edits.set(rewardPrefix + id, null);
  for (const id of clean.shopRewards) edits.set(rewardPrefix + id, '1');
  const changed = [];
  try {
    for (const [key, value] of edits) {
      const old = storage.getItem(key);
      if (value === old) continue;
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
      changed.push([key, old]);
    }
  } catch (error) {
    for (const [key, value] of changed.reverse()) {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
    }
    throw error;
  }
  return changed.map(([key]) => key);
}
async function fingerprint(char) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(backupJson(char)));
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}
export async function signatures(backup) {
  const pairs = await Promise.all(
    Object.entries(backup.characters).map(async ([scope, char]) => [scope, await fingerprint(char)])
  );
  return { characters: Object.fromEntries(pairs), shopRewards: backup.shopRewards };
}
// Absence of a character on one device never deletes a character on the other. Resolve
// concurrent edits at character granularity; trader readings and quest receipts are interdependent.
export function mergeJournals(local, remote, base, localHashes, remoteHashes, choice) {
  const result = emptyBackup(),
    conflicts = [];
  for (const scope of new Set([...Object.keys(local.characters), ...Object.keys(remote.characters)])) {
    const ours = localHashes.characters[scope],
      theirs = remoteHashes.characters[scope],
      previous = base?.characters?.[scope];
    if (!theirs || ours === theirs || (theirs === previous && ours))
      result.characters[scope] = local.characters[scope];
    else if (!ours || ours === previous) result.characters[scope] = remote.characters[scope];
    else {
      conflicts.push(scope);
      result.characters[scope] = choice === 'local' ? local.characters[scope] : remote.characters[scope];
    }
  }
  const before = base?.shopRewards || [];
  result.shopRewards = [...new Set([...local.shopRewards, ...remote.shopRewards])]
    .filter(
      (id) => !before.includes(id) || (local.shopRewards.includes(id) && remote.shopRewards.includes(id))
    )
    .sort();
  return { backup: result, conflicts };
}
export function scopeLabel(scope) {
  return scope === 'regular' ? 'PvP' : scope === 'pve' ? 'PvE' : 'Seasonal · ' + scope.slice(9);
}
