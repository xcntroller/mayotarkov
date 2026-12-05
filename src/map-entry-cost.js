const rules = {
  'the-lab': {
    parts:[{id:'5c94bbff86f7747ee735c08f',name:'TerraGroup Labs access keycard',kind:'admission'}],
    description:'Each PMC uses one Labs access keycard to enter.',
    source:'https://escapefromtarkov.fandom.com/wiki/TerraGroup_Labs_access_keycard',
  },
  icebreaker: {
    parts:[{id:'6a8c4c7999baf8bd5802f7fe',name:'Sudak-Tudak marine repair kit',kind:'admission'}],
    description:'Icebreaker entry consumes one Sudak-Tudak marine repair kit.',
    source:'https://steamcommunity.com/games/3932890/announcements/detail/712285688032135503',
  },
  'the-labyrinth': {
    parts:[
      {id:'679b9819a2f2dd4da9023512',name:'Labrys access keycard',kind:'admission'},
      {id:'679b9716597ba2ed120c3d3f',name:'Knossos LLC facility key',kind:'entryDoor'},
    ],
    description:'A solo visit uses one charge of the Knossos key to reach the Shoreline resort transit. Entering consumes one Labrys access keycard per PMC.',
    source:'https://escapefromtarkov.fandom.com/wiki/The_Labyrinth',
  },
};

// The atlas lists the admission item. The key to reach an inbound transit can
// belong to a different map. Story-dependent lists (e.g. Terminal) are not AND lists.
export function mapEntryCostRule(map) {
  const slug = map.slug || map.name.toLowerCase().replaceAll(' ','-');
  const rule = rules[slug];
  if (rule) return {...rule,verified:map.accessKeys?.length === 1 && map.accessKeys[0] === rule.parts[0].id};
  if (map.accessKeys?.length || slug === 'terminal') return {
    parts:[], verified:false, source:map.accessSourceUrl, description:map.accessNote || 'The entry requirements for this route are unverified.',
  };
  return null;
}
