# Tarkov Buddy

A browser-based Escape from Tarkov companion for the regular PvP economy. The raid journal starts with three Ground Zero quests and four watchlist items. You can change those selections in the quest tracker and flea market. Progress stays in this browser.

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

- Track quests and individual objectives, check prerequisites, and record completions.
- Browse the quest map by location, floor, or tracked quest. Select a marker to inspect its objective, or use **Show on map** from the quest tracker. Bookmark the current URL to return to the same map, quest and floor. The objective index lists assigned tasks that lack published coordinates.
- Record skill levels and read their effects, including elite perks.
- Search the item database, compare trader and flea prices, and save a personal watchlist. Price changes cover 48 hours.
- Compare hideout crafts by total profit or profit per hour. Estimates use quoted ingredient costs, sale proceeds after the base flea fee, and the recipe's base duration. Fuel, bonuses and trader unlocks affect realized returns.
- Plan up to five Cultist Circle offerings, compare target costs, and check one-time fixed recipes. Random rewards have no guaranteed sale value.
- Browse sourced community meta builds and compare in-game presets by recoil, ergonomics and price. Inspect the preset components and buy offers.

## Data

The primary source is the keyless tarkov.dev JSON feed. It provides shared identifiers for items, tasks, recipes and traders, localized names, and per-item market observations. TarkovTracker uses the same provider for game data and focuses its own API on player progress. Tarkov Market offers a separate Pro-key API with usage restrictions. [tarkov.dev endpoint catalogue](https://json.tarkov.dev/endpoints) · [TarkovTracker data guide](https://tarkovtracker.org/resources/tarkovdev) · [Tarkov Market API](https://tarkov-market.com/dev/api)

A compressed snapshot and selected game images are bundled for the first visit and for feed outages. The client refreshes on startup and during an active session, reuses recent data for 15 minutes, and caches successful responses in IndexedDB. Open the **PvP data · tarkov.dev** footer link to check the source or request a refresh. Refresh the bundled snapshot with `npm run snapshot`, then build again.

Skill descriptions and effects supplement the feed with the game localization referenced in `public/data/skill-reference.json`. Cultist Circle mechanics and fixed recipes link to their references in the planner. Game names and assets belong to Battlestate Games. Tarkov Buddy is an unofficial companion. Local fonts and Lucide icons include their licenses in `public/`.


## Map and image credits

Quest coordinates come from the regular tarkov.dev feed. The bundled atlas projects X/Z coordinates onto versioned map plans and shows reported in-game elevation. Map variants may share a plan. Regenerate the atlas with `node scripts/quest-maps.mjs` using Node 22+, Python 3 and ImageMagick 7. [Atlas credits and licenses](public/data/maps/CREDITS.txt)

The journal photograph is *Ground Zero Showcase 20* by Battlestate Games, cropped from the Escape from Tarkov Wiki. The vector map artwork is distributed under CC BY-NC-SA 4.0 with attribution in the atlas. [Original Ground Zero image](https://escapefromtarkov.fandom.com/wiki/File:Ground_Zero_Showcase_20.png) · [Escape from Tarkov SVG Maps Project](https://github.com/the-hideout/tarkov-dev-svg-maps)
