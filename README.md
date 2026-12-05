# Tarkov Buddy

An Escape from Tarkov companion for PvP, PvE and PvP Seasonal. Use **Mode** in the header to change character while keeping the current tool open. Each mode has its own PMC level, faction, quest progress, skills, flea watchlist and Cultist Circle offerings. The browser remembers the last selection. Existing progress stays with regular PvP.

On the first visit to a character, choose USEC or BEAR and the game edition. Unheard owners can record whether they previously owned Edge of Darkness. Existing characters keep their recorded progress. **Set up later** defers the prompt for the browser session. Reopen **Edit character** to change these fields.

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

## Desktop companion

Open **Raid journal → Desktop companion** for the Windows x64 download and your character’s item file. Extract the ZIP, run **Start Tarkov Buddy.cmd** and select **Open journal file…**. The first launch installs the Python image libraries. Chrome and Edge can keep a linked character file updated while Buddy is open. Other browsers can download a fresh file.

- Press **Ctrl+Shift+F8** and drag across the visible stash or container cells you want to check. Review the identities, counts and Found in Raid status before relying on the keep/sell totals. Choose whether to reserve for immediate needs or future plans. Unscanned areas stay unknown.
- Hover over an item and press **Ctrl+Shift+F9** for a price lookup. The result uses your character’s exported flea and trader quotes. You can change both hotkeys in Settings.
- Matching runs locally on captured pixels. The ZIP includes starter item artwork. Settings can download additional catalogued templates. [Desktop setup and recognition guide](companion/README.md)

## Personal game log sync

Open **Journal → Game log sync** on the computer where you play. Select the folder named **Logs**, usually under the EFT installation or its `build` directory. Buddy reads existing files locally. The import needs no game login or API token.

1. Switch Buddy to the character’s game mode. Choose the source character if the folder contains more than one. The date starts at today. For older retained sessions, choose your character’s current wipe or prestige start date.
2. Review the quest changes. **Apply once** imports the selected history. A conflict with a manual journal entry stays pending unless you select **Use log**.
3. In a browser that supports folder access, **Apply & watch** checks for new quest notifications about every 15 seconds while the Buddy tab is running. You can close the dialog and use another tool. **Stop watching** pauses polling and keeps the preview in this tab. Reloading the page or switching modes releases the folder. When reopening Buddy, choose the folder again to catch up. If the browser only offers a one-time import, open Buddy directly in desktop Chrome or Edge, including at the localhost address above, for watching.

The reader recognizes acceptance, hand-in and failure for known quests and uses the mode and profile recorded in the same session. Missing logs leave gaps. Quest availability still follows Buddy’s prerequisites. Story choices, individual objectives, skill levels, stash contents and hideout construction still use their existing journal controls. Changes are saved to the current browser profile. Raw game logs stay on the device.

Overwolf documents a separate quest-status feed triggered when the trader screen opens. Its public EFT documentation describes the delivered fields but does not identify their underlying source. Buddy’s reader uses the ordinary log files independently. Battlestate’s licence addresses external data retrieval, and no public exception specific to personal plaintext log readers was identified. [Overwolf EFT events](https://dev.overwolf.com/ow-electron/live-game-data-gep/supported-games/escape-from-tarkov/) · [TarkovMonitor](https://github.com/the-hideout/TarkovMonitor) · [Battlestate licence](https://www.escapefromtarkov.com/legals/license_agreement)

## Tools

- The journal counts the current character’s quests, objectives and story chapters. Set the PMC level, faction and edition in **Edit character**. Completing a quest applies its signed standing rewards to every affected trader, including completions imported from game logs. Undoing a completion reverses its contribution. Loyalty follows trader access, PMC level and standing. Under **Trader records**, enter your in-game standing to account for other activity, or clear the field for the journal estimate. Fence starts at 0.00 for Standard and Left Behind, 0.20 for Prepare for Escape and Edge of Darkness, and 0.50 for The Unheard Edition. Other documented edition bonuses and permanent trader unlocks are applied separately.
- **Quests → Task overview** groups side tasks by trader. **All statuses** opens the full faction-appropriate side-task catalogue, including offers from locked traders. Each dossier explains the outstanding requirements. Filter by availability or progress, or follow the **Kappa** and **Lightkeeper** tags. Open **Side tasks** for the full trader dossiers and **Storyline** for the campaign journal. Documented storyline prerequisites show as locked until the character records the required milestone or hand-in. Marking a side quest completed checks every objective, including optional ones. Clearing a check reopens the quest and keeps the other checks. Tracking a quest saves a bookmark.
- **Quests → Events** lists event questlines for the selected mode. Select an event to see its dates, sources, task objectives and branching requirements. Task recording is available during verified active windows. Archived dossiers keep the character’s recorded history.
- **Quests → Storyline** opens with active and available chapters first. Jump to a chapter decision to compare its paths. Record the choice you made in game, or check an objective that establishes it. To correct a choice, select the other path and review any steps that would be cleared. Shared objectives carry over.
- **Quest map** opens on available quests and shows their objectives alongside extracts. Hover or focus a quest to highlight its markers. A faint marker takes you to the objective’s floor at the current zoom. Select an extract for its entry conditions, fees and required keys, or browse the extract list by operator. Quest dossiers and raid packing lists also keep the keys you need. Bookmarks restore the game mode, map, floor, quest and filter. Unsurveyed objectives appear in the index. Quests that still need confirmation stay in their dossiers.
- **Optimal Next Sweep** ranks maps by the number of unfinished raid objectives the current character can work on together. The plan shows the shared raid time, loadout, and any quests to accept before deploying. Its packing checklist separates markers and supplies to bring, access keys, loot to find, and applicable entry or extraction costs. Turn off **Include quests to accept** to plan from the active journal alone. If a target would fail another active quest, the plan identifies the conflict and leaves that objective out. Unknown restrictions and unresolved story routes appear separately.
- Open a quest map’s **key comparison** to see how many unfinished objectives each key serves on that map, which are available now, and the asking price in your mode. Mark keys you already own to keep track of what to buy.
- **Quests → Plan an unlock** follows a quest offer, trader tier or specific purchase back to the character’s outstanding prerequisites. Pin a target to prioritize compatible objectives in the next sweep.
- **Save raid plan** in Optimal Next Sweep sends that map’s objectives to the Journal. The **After-raid debrief** records changes from game logs and manual journal updates, shows newly available quests, and lets you check the objectives you finished. A recorded quest pickup stays in your cargo reminders until you mark its placement or handover.
- In **Hideout → Shopping list**, pin the upgrade levels you want, enter materials on hand, and set a rouble budget. Pins share one stock pool. Reorder them to change allocation priority. **Record built & use stock** consumes the tracked materials when you record an eligible, fully supplied upgrade.
- Open an item’s **Can I sell this?** panel to compare current and future needs with your FiR, ordinary and unknown-origin copies, then compare trader payouts with flea proceeds after the listing fee.
- **Hideout** tracks each character’s installed stations. Select a station to inspect its upgrade levels, construction time, materials and prerequisites. Record the level you have built in game. Changes carry through to Needed items.
- **Needed items** is a main navigation tab for unfinished quests, chapters, active events and hideout upgrades. Filter by source or Found in Raid, then expand an item to see quantities and follow its quest or station link. The hideout list can show the next upgrade or all remaining levels. The tracker uses recorded progress and does not read your in-game inventory.
- Record skill levels and read their effects, including elite perks.
- Search the item database, compare trader and flea prices, and save a personal watchlist. Price changes cover 48 hours.
- **Stonks** compares buying from a trader to resell on the flea, buying on the flea to sell to a trader, and buying below the usual asking price. Inspect the quote time, eligibility and ₽ breakdown before choosing a trade. [Data and calculations](docs/stonks.md)
- Compare hideout crafts by cost, net sale proceeds, profit, return on ingredient cost, hourly profit or duration. Filter by station, station level, budget or minimum return. Estimates use quoted ingredient costs, the better of trader proceeds or flea proceeds after the base fee, and the recipe's base duration. Fuel, bonuses and trader unlocks affect realized returns.
- Plan up to five Cultist Circle offerings, compare target costs, and check one-time fixed recipes. Random rewards have no guaranteed sale value.
- Browse sourced community meta builds and compare in-game presets by recoil, ergonomics and price. Inspect the preset components and buy offers.

## Data

The primary source is the keyless tarkov.dev JSON feed. It provides shared identifiers for items, tasks, recipes and traders, localized names, and per-item market observations. TarkovTracker also publishes a campaign chapter catalogue that supplements the trader tasks in this feed. Tarkov Market offers a separate Pro-key API with usage restrictions. [tarkov.dev endpoint catalogue](https://json.tarkov.dev/endpoints) · [TarkovTracker data guide](https://tarkovtracker.org/resources/tarkovdev) · [Tarkov Market API](https://tarkov-market.com/dev/api)

Each mode loads its own compressed snapshot, refreshes from its corresponding tarkov.dev feed, and caches successful responses in IndexedDB. The feed paths are `regular`, `pve` and `pvp-season`. The client reuses recent data for 15 minutes. Open the data link in the footer to see the active source, retrieval time and season. Refresh the bundled snapshots with `npm run snapshot`, then build again.

Hideout station levels and construction requirements come from each mode’s tarkov.dev hideout feed. The offline station reference and icons can be refreshed separately with `node scripts/hideout-snapshot.mjs`. For Seasonal, the bundled data is tied to its source season. [PvP stations](https://json.tarkov.dev/regular/hideout) · [PvE stations](https://json.tarkov.dev/pve/hideout) · [Seasonal stations](https://json.tarkov.dev/pvp-season/hideout)

The Storyline view uses TarkovTracker’s English chapter catalogue. Completing a chapter records the outcome independently of the objectives you checked, which preserves your route through alternative endings. Some chapter records have partial objective coverage. Refresh the bundled English chapter reference with `node scripts/story-chapters.mjs`, then build again. Side tasks retain their tarkov.dev IDs. Retired offers are excluded from the current journal and planners. Previously recorded standings and trader access still count. Repeatable dailies are outside both catalogues. [TarkovTracker chapter data](https://tarkovtracker.org/api/tarkov/editions?gameMode=regular) · [Story chapters on the Escape from Tarkov Wiki](https://escapefromtarkov.fandom.com/wiki/Story_chapters)

The event catalogue in `src/event-reference.json` groups tasks by a stable event ID. Each event records its supported modes, schedule and sources. Tasks are linked by identifier. Archive-only records carry their own source references. Calendar-day boundaries retain their original precision. When only a closure report is available, the dossier shows the latest date by which the event had ended. The catalogue is curated and bundled for offline use. A returning event gets a new event ID and new journal task IDs. Set `providerQuestId` when the game reuses a task ID across runs. Objectives tied to one branch carry a `route`, so recording task completion preserves the character’s actual route choices. Use a separate archive ID when a task returns as a permanent offer. The original game ID continues to track the current offer and its prerequisites. [Shifting Balance archive](https://tarkov-market.com/events/shifting-balance) · [Current A Familiar Face requirements](https://raidsignal.com/tasks/a-familiar-face?mode=regular)

The chapter catalogue covers PvP, PvE and Kord Breach Seasonal. Objectives with documented mode-specific alternatives appear only for the corresponding character. Pre-release PvE characters need a post-release reset to access the storyline, including a reset through Prestige. Seasonal progress is tied to the current season ID. In a later season, you can browse the reference and confirm whether your character has access to the campaign. [Battlestate’s PvE patch notes](https://www.escapefromtarkov.com/news/id/411) · [Kord Breach season notice](https://t.me/escapefromtarkovEN/7015)

Quest availability also uses reviewed, mode-specific TarkovTracker start conditions. Verified trader quest groups can require a count of individual completions, a complete set, or one finish from a choice of quests. Unconfirmed source rules and missing character records are identified in the dossier. Native quest rewards establish which trader unlocks at acceptance or turn-in. Completing Mechanic’s Introduction opens Jaeger. Permanent PvP and PvE use their own versions of Easy Money – Part 1 for Ref. The campaign journal also checks Tour unlocks and Lightkeeper’s access chain. Edition and previous ownership determine access to the 12 Edge of Darkness tasks. Old Patterns excludes Unheard owners, including those who upgraded. Prepare for Escape, Edge of Darkness and Unheard also waive the Prapor loyalty objective in Falling Skies. You can record Prestige separately in the character editor. Refresh the start-condition supplement with `node scripts/quest-start-reference.mjs`. [TarkovTracker’s task data](https://tarkovtracker.org/api/tarkov/tasks-core?gameMode=regular)

Standing rewards come from each mode’s quest outcomes. Their recipient can differ from the quest giver, and a single hand-in can help one trader while hurting another. The trader feed supplies the permanent loyalty thresholds. Patch 1.1.0 removed the sales-volume requirement. If a trader has no documented starting reputation, Buddy shows the earned change and lets you enter an in-game reading to establish the total. [PvP quest rewards](https://json.tarkov.dev/regular/tasks) · [Trader thresholds](https://json.tarkov.dev/regular/traders) · [Battlestate’s patch notes](https://store.steampowered.com/news/app/3932890/view/1839676055896016)

Trader bonuses and edition-specific quests use the three mode-specific TarkovTracker edition catalogues. Unheard’s 0.50 Fence standing comes from Battlestate’s edition description. Ref and the in-raid contacts have no verified edition baseline in those tables. [TarkovTracker editions](https://tarkovtracker.org/api/tarkov/editions?gameMode=regular) · [The Unheard Edition](https://www.escapefromtarkov.com/support/knowledge/537) · [Falling Skies](https://escapefromtarkov.fandom.com/wiki/Falling_Skies)

Quest availability checks the mode’s level, faction, trader records, prerequisite states, mutually exclusive choices and unlock delays. Recorded story objectives can establish specific milestones, including the Icebreaker C-1 handover to Mechanic. Completing an entire branching chapter does not identify which optional route the character took. When a published requirement or player record is incomplete, the dossier explains what still needs confirmation. [TarkovTracker task data](https://tarkovtracker.org/api/tarkov/tasks-core?gameMode=regular) · [Boreas guide](https://tarkovforge.com/story-guide/boreas) · [Stick to It requirements](https://escapefromtarkov.fandom.com/wiki/Stick_to_It#Requirements)

The Kappa filter follows Collector and its named prerequisites through the selected mode’s task graph. **Kappa progression options** lists quests that earn credits toward a required trader group. Open a dossier to see the threshold, the qualifying quests and your recorded credit. The trader loyalty rework substantially shortened the named chain. [Battlestate’s Kappa announcement](https://t.me/escapefromtarkovEN/6680)

The Lightkeeper tags follow the mandatory prerequisites to *Getting Acquainted* in TarkovTracker’s *To the Light* chain. Refresh this supplement with `node scripts/lightkeeper.mjs`. The importer checks all three mode catalogues and stops if their access paths differ. [Lightkeeper update](https://steamdb.info/patchnotes/25187105/) · [TarkovTracker task catalogue](https://tarkovtracker.org/api/tarkov/tasks-core?gameMode=regular)

Skill descriptions and effects supplement the feed with the game localization referenced in `public/data/skill-reference.json`. Cultist Circle mechanics and fixed recipes link to their references in the planner. Game names and assets belong to Battlestate Games. Tarkov Buddy is an unofficial companion. Local fonts and Lucide icons include their licenses in `public/`.


## Typography and artwork

The interface uses Bender Regular and Bold by Oleg Zhuravlev and Ivan Gladkikh under the SIL Open Font License. Battlestate Games uses Bender on the Escape from Tarkov website. Numeric tables and raid clocks use IBM Plex Mono. [TypeType Free Fonts](https://typetype.org/freefonts/) · [Bender license](public/fonts/bender-OFL.txt)

Side-task coordinates come from each mode’s tarkov.dev quest and map feeds. Story coordinates come from surveyed community placements matched to individual chapter objectives. A named location without coordinates appears in the objective index. [Story map placements](https://github.com/szepiz/tarkov-quest-data/tree/26e334a29f68743eedce4bd175a6e608354afb59/api/firstparty)

The bundled atlas projects X/Z coordinates onto versioned map plans and shows reported in-game elevation. Map variants may share a plan. Regenerate the atlas with `node scripts/quest-maps.mjs` using Node 22+, Python 3 and ImageMagick 7. [Atlas credits and licenses](public/data/maps/CREDITS.txt)

The Hideout illustration is a Battlestate Games promotional screenshot, reproduced from DSOGaming’s coverage of the Hideout. [Original image](https://www.dsogaming.com/news/escape-from-tarkov-open-beta-will-feature-the-hideout-new-screenshots-released/attachment/19221801_1703588489935464_7626782554102448679_o/)

The Cultist Circle planner uses the in-game station icon and an altar screenshot by カレンの探索ログ (@k4ren_log). Game artwork by Battlestate Games. [Hideout station icon](https://assets.tarkov.dev/station-cultist-circle.png) · [Original altar screenshot](https://pbs.twimg.com/media/G9J2zdHa4AAzcRt?format=jpg&name=orig)

The journal photograph is *Ground Zero Showcase 20* by Battlestate Games, cropped from the Escape from Tarkov Wiki. The vector map artwork is distributed under CC BY-NC-SA 4.0 with attribution in the atlas. [Original Ground Zero image](https://escapefromtarkov.fandom.com/wiki/File:Ground_Zero_Showcase_20.png) · [Escape from Tarkov SVG Maps Project](https://github.com/the-hideout/tarkov-dev-svg-maps)
