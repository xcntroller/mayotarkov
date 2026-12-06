import { validPoint } from './map-reference.js';

// Reviewed notes keyed to the exact marker objective. The quest's Wiki link
// leads to the full walkthrough and in-game screenshots.
const notes = {
  '5968ec9986f7741ddd6c1012': 'Find the tanker at the Customs construction site. Unlock the driver’s door with the Machinery key and look on the cab floor by the seat.',
  '6575a62a62028c6d5cb43cb7': 'In the TerraGroup entrance hall, look behind the large TerraGroup sign. The scientist is under the rubble and carries the key to office 4.',
  '6575a64d3fc09bdfb38b713d': 'Go upstairs from the TerraGroup lobby to office 4. Use the science office key from the scientist.',
  '65817fbbb454159976c91917': 'Inside office 4, find the desk with its monitors on. Check the desktop and the shelf on its right for the hard drive.',
};

export function objectiveGuide(ctx,map,quest,objective,point) {
  const reference = [quest.wikiUrl,quest.url].find(url => typeof url === 'string' && url.startsWith('https://'));
  const note = notes[objective.providerId || objective.id];
  const floor = point?.floorIds?.length === 1 && map.floors?.find(row => row.id === point.floorIds[0]);
  const image = floor?.image || map.image;
  const preview = point && validPoint(point) && image?.startsWith('/data/maps/') && map.width > 0 && map.height > 0
    ? `<figure class="qm-guide-map"><div style="--guide-x:${point.x}%;--guide-y:${point.y}%;aspect-ratio:${Number(map.width)}/${Number(map.height)};max-width:${9.5 * map.width / map.height}rem">
      <img src="${ctx.esc(image)}" alt="" loading="lazy"><span aria-hidden="true"></span>
    </div><figcaption>${ctx.esc(floor?.image ? floor.name : map.name)} · ${point.vertices ? 'Search area overview' : 'Map close-up'}</figcaption></figure>` : '';
  return `${note || preview ? `<div class="qm-location-guide">${note ? `<p><b>How to find it</b> ${ctx.esc(note)}</p>` : ''}${preview}</div>` : ''}
    ${reference ? `<a class="qm-guide-link" href="${ctx.esc(reference)}" target="_blank" rel="noopener noreferrer">${ctx.icon('external-link',13)} ${reference === quest.wikiUrl ? 'Wiki guide' : 'Quest reference'}</a>` : ''}`;
}
