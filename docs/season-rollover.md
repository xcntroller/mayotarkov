# Season rollover

The browser reads the seasonal identity before and after the provider feeds. A changed identity, an undated task or item feed, a feed from before the season, or an inactive season leaves the existing journal available. At the known end time it becomes read-only. A verified new season gets its own character, keyring, desktop pairing and log approvals. PvP and PvE keep their existing saves. Download a profile backup before switching hosts or clearing browser storage.

## Prepare a seasonal release

1. Read the current ID and dates from [the seasonal feed](https://json.tarkov.dev/pvp-season/season). Wait until the game and provider show the new season. Its quest roster and flea rules may be different from permanent PvP.
2. On a build machine with Node 22+, Python and ImageMagick 7, run `npm ci`, then `npm run snapshot -- seasonal`, `node scripts/hideout-snapshot.mjs`, `node scripts/quest-maps.mjs` and `node scripts/raid-spawns.mjs`. Build in a checkout so every feed and atlas reaches players in the same image. The Pi only serves the result.
3. Run `node scripts/check-season.mjs EXPECTED_SEASON_ID`. A mismatch in the atlas, spawns, hideout or traders stops the check. It separately reports the status of quest gates, Lightkeeper and the campaign. Review their sources for the new season before updating those supplements. The journal withholds maps and scoped rules until matching data exists.
4. Run `node scripts/audit-requirements.mjs`, `npm test` and `npm run build`. Keep a copy of the Pi data volume. Sign in, switch to Seasonal and verify a fresh character, then check that the permanent characters still have their progress. Pair the new seasonal character in the companion. Previous-season log receipts remain scoped to their original character.

The current Kord Breach schedule uses the publisher's announced shutdown for its two known timestamp revisions. Remove or extend a dated override only with evidence for its season. [Battlestate announcement](https://t.me/escapefromtarkovEN/7033)

## UNTAR Control

Season 2's six global rules and 56 personal modifiers come from the publisher’s pre-launch announcement. The Seasonal journal offers a draft while Kord Breach is selected. The draft stays with the Kord save and is included in a full profile backup. When the feed opens an UNTAR Control character, **Season modifiers → Use my draft** copies those choices into that character. An archived character is read-only. [Published modifier card](https://t.me/escapefromtarkovEN/7003)

At launch, confirm the official season ID and localized name, compare the live values against the card in `src/untar-control.json`, and update the identity check if needed. Mayotarkov currently requires the exact English season name and a different ID from Kord; unidentified seasons receive no UNTAR rules. The selector counts the signed points printed on the card. Starting skills, market access, and extract information depend on the rules and observations available for that character.
