# Tarkov Buddy

An Escape from Tarkov companion for PvP, PvE and PvP Seasonal. Use **Mode** in the header to change character while keeping the current tool open. Each mode has its own PMC level, faction, quest progress, skills, flea watchlist and Cultist Circle offerings. The browser remembers the last selection. Existing progress stays with regular PvP.

Seasonal progress belongs to the season ID published by tarkov.dev. When a new season starts, it gets a separate character. Between seasons, the previous character and its last known prices can be viewed read-only.

## Run locally

Use Node.js 22 or later. Run the following in the repository directory.

```sh
npm ci
npm test
npm run build
npm start
```

Open `http://localhost:3000`. Set `PORT` to choose another port. The build outputs static files to `dist/` and can be served from the root of a static host. No API credentials are required.

## Tools

- The journal counts side tasks and their subtasks for the selected mode and faction. Its Story chapters entry shows campaign progress for that character. Set the PMC level and faction in **Edit character**. Enter trader loyalty and standing under **Trader records**, or use the edit link next to a quest requirement. With the faction unset, the journal counts the full mode catalogue.
- Open **Quests → Side tasks** for trader assignments or **Story tasks** for campaign chapters. Each view keeps its own filters. Search by name or objective, or browse chapters in campaign order. The side index also supports trader, location and faction filters and sorting by progression, level, experience, name or trader. Each dossier shows the location, objectives and start requirements. Tracking is a bookmark. Recording a quest as active, failed or completed affects eligibility for related quests.
- The quest map opens on both task categories. Filter by location, floor or tracked quest, and zoom with the scroll wheel or the map controls. Select a marker to inspect its objective, or use **Show on map** from the quest tracker. Bookmark the current URL to return to the same mode, map, quest and floor. The objective index lists assigned tasks that lack published coordinates.
- Record skill levels and read their effects, including elite perks.
- Search the item database, compare trader and flea prices, and save a personal watchlist. Price changes cover 48 hours.
- Compare hideout crafts by cost, net sale proceeds, profit, return on ingredient cost, hourly profit or duration. Filter by station, station level, budget or minimum return. Estimates use quoted ingredient costs, the better of trader proceeds or flea proceeds after the base fee, and the recipe's base duration. Fuel, bonuses and trader unlocks affect realized returns.
- Plan up to five Cultist Circle offerings, compare target costs, and check one-time fixed recipes. Random rewards have no guaranteed sale value.
- Browse sourced community meta builds and compare in-game presets by recoil, ergonomics and price. Inspect the preset components and buy offers.

## Data

The primary source is the keyless tarkov.dev JSON feed. It provides shared identifiers for items, tasks, recipes and traders, localized names, and per-item market observations. TarkovTracker also publishes a campaign chapter catalogue that supplements the trader tasks in this feed. Tarkov Market offers a separate Pro-key API with usage restrictions. [tarkov.dev endpoint catalogue](https://json.tarkov.dev/endpoints) · [TarkovTracker data guide](https://tarkovtracker.org/resources/tarkovdev) · [Tarkov Market API](https://tarkov-market.com/dev/api)

Each mode loads its own compressed snapshot, refreshes from its corresponding tarkov.dev feed, and caches successful responses in IndexedDB. The feed paths are `regular`, `pve` and `pvp-season`. The client reuses recent data for 15 minutes. Open the data link in the footer to see the active source, retrieval time and season. Refresh the bundled snapshots with `npm run snapshot`, then build again.

The Story tasks view uses TarkovTracker’s English chapter catalogue. Completing a chapter records the outcome independently of the objectives you checked, which preserves your route through alternative endings. Some chapter records have partial objective coverage. Refresh the bundled English chapter reference with `node scripts/story-chapters.mjs`, then build again. Side tasks retain their tarkov.dev IDs and existing progress. Repeatable dailies are outside both catalogues. [TarkovTracker chapter data](https://tarkovtracker.org/api/tarkov/editions?gameMode=regular) · [Story chapters on the Escape from Tarkov Wiki](https://escapefromtarkov.fandom.com/wiki/Story_chapters)

The chapter catalogue covers PvP, PvE and Kord Breach Seasonal. Objectives with documented mode-specific alternatives appear only for the corresponding character. Pre-release PvE characters need a post-release reset to access the storyline, including a reset through Prestige. Seasonal progress is tied to the current season ID. In a later season, you can browse the reference and confirm whether your character has access to the campaign. [Battlestate’s PvE patch notes](https://www.escapefromtarkov.com/news/id/411) · [Kord Breach season notice](https://t.me/escapefromtarkovEN/7015)

Quest availability uses the mode’s task feed for level, faction, accepted quest states, competing quest paths and other published gates. The tracker asks for confirmation when it lacks a player record for a condition, such as an unlock delay or a story milestone. A sourced supplement covers the four quests unlocked by handing the Icebreaker C-1 drives to Mechanic, the two steps for *Stick to It* and Edge of Darkness purchase entitlements. Each confirmation belongs to the selected character. For timed quests with a single completed prerequisite, entering its actual completion time lets the tracker calculate the unlock window. [Boreas guide](https://tarkovforge.com/story-guide/boreas) · [Escape from Tarkov Wiki](https://escapefromtarkov.fandom.com/wiki/Stick_to_It#Requirements)

Skill descriptions and effects supplement the feed with the game localization referenced in `public/data/skill-reference.json`. Cultist Circle mechanics and fixed recipes link to their references in the planner. Game names and assets belong to Battlestate Games. Tarkov Buddy is an unofficial companion. Local fonts and Lucide icons include their licenses in `public/`.


## Typography and artwork

The interface uses Bender Regular and Bold by Oleg Zhuravlev and Ivan Gladkikh under the SIL Open Font License. Battlestate Games uses Bender on the Escape from Tarkov website. Numeric tables and raid clocks use IBM Plex Mono. [TypeType Free Fonts](https://typetype.org/freefonts/) · [Bender license](public/fonts/bender-OFL.txt)

Side-task coordinates come from each mode’s tarkov.dev quest and map feeds. Story coordinates come from surveyed community placements matched to individual chapter objectives. A named location without coordinates appears in the objective index. [Story map placements](https://github.com/szepiz/tarkov-quest-data/tree/26e334a29f68743eedce4bd175a6e608354afb59/api/firstparty)

The bundled atlas projects X/Z coordinates onto versioned map plans and shows reported in-game elevation. Map variants may share a plan. Regenerate the atlas with `node scripts/quest-maps.mjs` using Node 22+, Python 3 and ImageMagick 7. [Atlas credits and licenses](public/data/maps/CREDITS.txt)

The Cultist Circle planner uses the in-game station icon and an altar screenshot by カレンの探索ログ (@k4ren_log). Game artwork by Battlestate Games. [Hideout station icon](https://assets.tarkov.dev/station-cultist-circle.png) · [Original altar screenshot](https://pbs.twimg.com/media/G9J2zdHa4AAzcRt?format=jpg&name=orig)

The journal photograph is *Ground Zero Showcase 20* by Battlestate Games, cropped from the Escape from Tarkov Wiki. The vector map artwork is distributed under CC BY-NC-SA 4.0 with attribution in the atlas. [Original Ground Zero image](https://escapefromtarkov.fandom.com/wiki/File:Ground_Zero_Showcase_20.png) · [Escape from Tarkov SVG Maps Project](https://github.com/the-hideout/tarkov-dev-svg-maps)
