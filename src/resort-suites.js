// The Shoreline map guide and the linked room pages describe which balcony doors can
// actually be traversed. West 219/220 are alternate sightlines for Spa Tour, not a
// shared loot suite. West 301 connects to 304, but 304 has no independent key.
const wiki = title => 'https://escapefromtarkov.fandom.com/wiki/' + title.replaceAll(' ','_');
const suite = (wing, rooms, keys, loot) => ({
  map:'Shoreline',name:wing+' wing · '+rooms.join(' / '),keys,access:'either',loot,
  source:wiki('Health Resort '+wing.toLowerCase()+' wing room '+rooms[0]+' key'),
});

export const east328 = '5a0eee1486f77402aa773226';
export const utilityKey = '5a0ea79b86f7741d4a35298e';

export const resortSuites = [
  suite('East',[205,206],['5a144bdb86f7741d374bbde0','5a0ee4b586f7743698200d22'],
    'A medical case and duffel bag in 205. The balcony leads to weapon boxes and loose supplies in 206.'),
  suite('East',[306,308],['5a145d4786f7744cbb6f4a12','5a145d7b86f7744cbb6f4a13'],
    'Room 306 has PC blocks and a possible LEDX. Across the balcony, 308 has a weapon rack and a medical case.'),
  suite('East',[313,314],['5a0eecf686f7740350630097','5a0eed4386f77405112912aa'],
    'The shared balcony gives access to medical supplies and weapon boxes. A LEDX can appear in 313.'),
  {...suite('East',[328],[east328,utilityKey],'Room 328 has a PC block, duffel bag and possible LEDX. The adjoining utility room has loose valuables.'),
    name:'East wing · 328 and utility room',extraAccess:{[utilityKey]:'The universal key also opens separate utility doors in the west wing.'}},
  suite('West',[203,205],['5a144dfd86f77445cb5a0982','5a0ec6d286f7742c0b518fb5'],
    'These balcony-connected rooms contain medical supplies, a toolbox and possible electronics.'),
  suite('West',[218,221,222],['5a13eebd86f7746fd639aa93','5a0ee37f86f774023657a86f','5a1452ee86f7746f33111763'],
    'One balcony links all three rooms. Room 218 has weapon cabinets, 221 a weapon box, and 222 a duffel bag and medical supplies.'),
];
