import { EDITIONS, eodEntitlement } from './editions.js';
import { esc } from './ui.js';

export function characterFields({ required = false, locked = false } = {}) {
  const attrs = (required ? ' required' : '') + (locked ? ' disabled' : '');
  return `<div class="character-identity">
    <label>Faction<select name="faction"${attrs}><option value="">Choose faction</option><option>USEC</option><option>BEAR</option></select></label>
    <label>Game edition<select name="edition"${attrs}><option value="">Choose edition</option>${EDITIONS.map(({id,name}) => `<option value="${esc(id)}">${esc(name)}</option>`).join('')}</select></label>
    <label class="ownership-field" hidden>Previous Edge of Darkness ownership<select name="eodEntitlement"${locked ? ' disabled' : ''}>
      <option value="">Unknown</option><option value="yes">Owned, including upgrades</option><option value="no">Never owned</option>
    </select></label></div>`;
}

export function readCharacterFields(form) {
  const {faction, edition, eodEntitlement: ownership} = form.elements;
  const previous = ownership.value === '' ? null : ownership.value === 'yes';
  return {faction:faction.value, edition:edition.value, eodEntitlement:eodEntitlement({edition:edition.value,eodEntitlement:previous})};
}

export function bindCharacterFields(form, profile, onChange = () => {}) {
  const {faction, edition, eodEntitlement: ownership} = form.elements;
  faction.value = profile.faction;
  edition.value = profile.edition;
  const entitlement = eodEntitlement(profile);
  ownership.value = entitlement == null ? '' : entitlement ? 'yes' : 'no';
  const refresh = () => {
    ownership.closest('label').hidden = !(edition.value === 'unheard' || (!edition.value && form.id === 'profile-form'));
    onChange();
  };
  edition.addEventListener('change',refresh);
  refresh();
}
