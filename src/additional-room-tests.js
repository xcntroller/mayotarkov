import { KORD_SEASON_ID } from './modes.js';

// RaidSignal publishes the measured gross, opening count, game mode and recording or video date.
// Keep samples on the exact key and map. The source slug identifies the public test.
function reading(mode,date,openings,mean,slug,costCaveat) {
  return {mode,date,openings,mean,url:'https://raidsignal.com/keys/' + slug,
    ...(mode === 'seasonal' && {seasonId:KORD_SEASON_ID}), ...(costCaveat && {costCaveat})};
}

const tests = {
  'Customs': {
    '6761a6f90575f25e020816a4': [ // company directors room key
      reading('seasonal','2026-11-02',10,516160,'company-directors-room-s1-pvp',
        'The room has separately keyed safes. The test does not specify whether those safes contributed loot.'),
    ],
    '59136a4486f774447a1ed172': [ // dorm guard desk key
      reading('seasonal','2026-08-24',10,148367,'gdesk-dorm-guard-desk-s1-pvp'),
    ],
    '664d4b0103ef2c61246afb56': [ // dorm overseer key
      reading('regular','2026-07-21',10,378073,'dorm-overseer-pvp'),
      reading('seasonal','2026-08-12',10,393670,'dorm-overseer-s1-pvp'),
      reading('seasonal','2026-11-16',10,495398,'dorm-overseer-key-s1-pvp'),
    ],
    '68e95f4fa4a577e907015787': [ // reshalas bunkhouse key
      reading('seasonal','2026-09-21',10,217017,'reshalas-bunkhouse-key-s1-pvp'),
    ],
    '5780d0532459777a5108b9a2': [ // tarcone directors office key
      reading('seasonal','2026-08-16',10,244638,'tarcone-directors-office-s1-pvp'),
    ],
    '5da743f586f7744014504f72': [ // usec stash key
      reading('seasonal','2026-09-23',10,345266,'usec-stash-key-s1-pvp',
        'This key opens two stashes. The test does not specify the number of unlocks per run.'),
    ],
  },
  'Factory': {
    '66acd6702b17692df20144c0': [ // terragroup storage room keycard
      reading('regular','2026-06-10',10,215310,'polikhim-pvp',
        'The room contains separately locked safes. The test does not isolate their contents.'),
      reading('seasonal','2026-09-22',10,219537,'terragroup-storage-room-keycard-s1-pvp',
        'The room contains separately locked safes. The test does not isolate their contents.'),
    ],
  },
  'Ground Zero': {
    '658199972dc4e60f6d556a2f': [ // underground parking utility room key
      reading('seasonal','2026-09-04',10,314260,'underground-parking-utility-s1-pvp'),
    ],
  },
  'Interchange': {
    '664d3dd590294949fe2d81b7': [ // grumpys hideout key
      reading('regular','2026-06-23',10,386199,'grumpys-hideout-pvp'),
    ],
    '5ad7242b86f7740a6a3abd43': [ // idea cash register key
      reading('seasonal','2026-09-14',10,383630,'idea-cash-register-s1-pvp',
        'The test covers a checkout run. The number of register unlocks per run is unreported.'),
    ],
    '5e42c83786f7742a021fdf3c': [ // object 21ws keycard
      reading('regular','2026-06-25',10,469303,'object-21ws-keycard-pvp'),
    ],
    '5e42c71586f7747f245e1343': [ // ultra medical storage key
      reading('seasonal','2026-09-25',10,640832,'ultra-medical-storage-key-s1-pvp'),
    ],
  },
  'Lighthouse': {
    '61a6444b8c141d68246e2d2f': [ // hillside house key
      reading('seasonal','2026-10-26',10,226662,'hillside-house-key-s1-pvp'),
    ],
    '664d3de85f2355673b09aed5': [ // leons hideout key
      reading('regular','2026-06-25',10,596174,'leons-hideout-pvp'),
    ],
    '61aa5b518f5e7a39b41416e2': [ // merin car trunk key
      reading('seasonal','2026-10-14',10,86719,'merin-car-trunk-key-s1-pvp'),
    ],
    '62987da96188c076bc0d8c51': [ // operating room key
      reading('seasonal','2026-10-07',10,256713,'operating-room-key-s1-pvp'),
    ],
    '62987dfc402c7f69bf010923': [ // substation marked key
      reading('seasonal','2026-10-02',10,614643,'substation-marked-key-s1-pvp'),
    ],
    '62987e26a77ec735f90a2995': [ // water treatment plant storage room key
      reading('seasonal','2026-10-19',10,350540,'water-treatment-plant-storage-room-key-s1-pvp'),
    ],
  },
  'Reserve': {
    '5d8e0e0e86f774321140eb56': [ // rb kprl key
      reading('seasonal','2026-09-26',10,306477,'rb-kprl-s1-pvp'),
    ],
    '5d80ccac86f77470841ff452': [ // rb orb1 key
      reading('regular','2026-06-05',10,309372,'rb-orb1-pvp'),
    ],
    '5d80ccdd86f77474f7575e02': [ // rb orb2 key
      reading('regular','2026-06-08',10,433718,'rb-orb2-pvp'),
    ],
    '5d80cd1a86f77402aa362f42': [ // rb orb3 key
      reading('regular','2026-06-13',10,279130,'rb-orb3-pvp'),
    ],
    '68e9654d72488961110dbf69': [ // rb pkpts key
      reading('seasonal','2026-10-05',10,354439,'rb-pkpts-s1-pvp'),
    ],
    '5d9f1fa686f774726974a992': [ // rb st key
      reading('seasonal','2026-10-12',10,599898,'rb-st-s1-pvp'),
    ],
  },
  'Shoreline': {
    '5a0eb6ac86f7743124037a28': [ // cottage back door key
      reading('seasonal','2026-08-06',11,430551,'cottage-back-door-s1-pvp',
        'The cottage has a separately keyed safe. The test does not isolate its contents.'),
    ],
    '5eff09cd30a7dc22fd1ddfed': [ // health resort office key with a blue tape
      reading('regular','2026-07-15',10,174532,'blue-tape-e110-pvp'),
      reading('seasonal','2026-08-13',10,229131,'blue-tape-e110-s1-pvp'),
    ],
    '5a13ef7e86f7741290491063': [ // health resort west wing room 301 key
      reading('regular','2026-07-14',10,471315,'west-301-w301-pvp'),
    ],
    '664d3ddfdda2e85aca370d75': [ // vorons hideout key
      reading('regular','2026-07-15',10,988282,'vorons-hideout-pvp'),
      reading('seasonal','2026-08-15',10,649467,'vorons-hideout-s1-pvp'),
    ],
  },
  'Streets of Tarkov': {
    '63a39fdf1e21260da44a0256': [ // cargo container mesh door key
      reading('regular','2026-05-26',10,446880,'cargo-container-mesh-door-pvp'),
    ],
    '64ccc1d4a0f13c24561edf27': [ // concordia apartment 34 room key
      reading('regular','2026-06-05',10,91187,'concordia-ap-34-pvp'),
    ],
    '63a39c7964283b5e9c56b280': [ // concordia security room key
      reading('seasonal','2026-09-16',10,525541,'concordia-security-room-s1-pvp'),
    ],
    '68e95d71a3d110355b03e529': [ // elektroniks key
      reading('seasonal','2026-11-09',10,270755,'elektroniks-key-s1-pvp'),
    ],
    '63a39f6e64283b5e9c56b289': [ // iron gate key
      reading('regular','2026-07-23',10,209610,'iron-gate-pvp',
        'This key opens three cells. The test does not specify how many cells were opened per run.'),
    ],
    '6582dc4b6ba9e979af6b79f4': [ // mvd academy entrance hall guard room key
      reading('seasonal','2026-09-05',10,248480,'mvd-academy-guard-room-s1-pvp'),
    ],
    '64ccc24de61ea448b507d34d': [ // terragroup security armory key
      reading('seasonal','2026-09-08',10,541633,'terragroup-security-armory-s1-pvp'),
    ],
    '63a39df18a56922e82001f25': [ // zmeisky 5 apartment 20 key
      reading('seasonal','2026-11-23',10,283072,'zmeisky-5-apartment-20-key-s1-pvp'),
    ],
  },
  'The Lab': {
    '5efde6b4f5448336730dbd61': [ // keycard with a blue marking
      reading('seasonal','2026-11-04',10,187033,'keycard-with-a-blue-marking-s1-pvp'),
    ],
    '5c1d0f4986f7744bb01837fa': [ // terragroup labs keycard black
      reading('seasonal','2026-11-25',10,1341230,'terragroup-labs-keycard-black-s1-pvp'),
    ],
    '5c1d0c5f86f7744bb2683cf0': [ // terragroup labs keycard blue
      reading('seasonal','2026-11-11',10,328310,'terragroup-labs-keycard-blue-s1-pvp'),
    ],
    '5c1d0dc586f7744baf2e7b79': [ // terragroup labs keycard green
      reading('seasonal','2026-11-27',10,1331892,'terragroup-labs-keycard-green-s1-pvp'),
    ],
    '5c1d0efb86f7744baf2e7b7b': [ // terragroup labs keycard red
      reading('seasonal','2026-11-20',10,1001421,'key-testterragroup-labs-keycard-red-s1-pvp',
        'The arsenal has a separately keyed storage area. The test does not isolate its contents.'),
    ],
    '5c1e495a86f7743109743dfb': [ // terragroup labs keycard violet
      reading('seasonal','2026-12-02',10,1213059,'terragroup-labs-keycard-violet-s1-pvp'),
    ],
    '5c1d0d6d86f7744bb2683e1f': [ // terragroup labs keycard yellow
      reading('seasonal','2026-11-18',10,760502,'terragroup-labs-keycard-yellow-s1-pvp'),
    ],
    '6711039f9e648049e50b3307': [ // terragroup labs residential unit keycard
      reading('seasonal','2026-10-28',10,559607,'terragroup-labs-residential-unit-keycard-s1-pvp'),
    ],
    '5c1e2d1f86f77431e9280bee': [ // terragroup labs weapon testing area key
      reading('seasonal','2026-11-30',10,684293,'terragroup-labs-weapon-testing-area-key-s1-pvp'),
    ],
  },
  'Woods': {
    '664d3db6db5dea2bad286955': [ // shatuns hideout key
      reading('regular','2026-06-14',10,621574,'shatuns-hideout-pvp'),
    ],
    '5d08d21286f774736e7c94c3': [ // shturmans stash key
      reading('regular','2026-06-24',10,390617,'shturmans-stash-pvp'),
    ],
  },
};

export function additionalRoomTests(mapName,keyId) {
  return tests[mapName]?.[keyId] || [];
}
