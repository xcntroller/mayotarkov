# Quest and hideout requirement audit

Run `node scripts/audit-requirements.mjs` to print the item-origin counts, quest names, objective IDs and reasons for each mode from the shipped data. The report evaluates both factions and low- and high-level characters. It checks events against the timestamp of the reference. Character choices, timers, achievements and progress still depend on the player’s journal.

## December 5, 2026

| Shipped catalogue | PvP | PvE | Kord Breach |
| --- | ---: | ---: | ---: |
| Current side tasks | 481 | 477 | 440 |
| Side starts with missing or conflicting source conditions | 0 | 0 | 13 |
| Historical or unscheduled event tasks excluded | 34 | 34 | 29 |
| Story chapters / checklist steps | 10 / 439 | 10 / 439 | 10 / 439 |
| Story steps needing in-game confirmation of their opening condition | 26 | 26 | 26 |
| Unresolved ordinary-inventory FiR rules | 1 | 1 | 1 |
| FiR-required hideout materials / all material entries | 76 / 317 | 76 / 317 | 0 / 317 |

All 68 tiers across 26 hideout stations have explicit material origin fields. Kord’s hideout rules are season-specific. The current native and Tracker feeds agree on Collector’s minimum PMC level of 40 in Kord. Ragman LL4 is a separate condition, normally reached at level 42. A Helping Hand has a documented PMC minimum of 20 and still needs an in-game check for its seasonal trader requirement. [Mode feeds](https://json.tarkov.dev/endpoints) · [Kord tracker](https://tarkovtracker.org/api/tarkov/tasks-core?gameMode=pvp-season) · [Collector](https://escapefromtarkov.fandom.com/wiki/Collector) · [A Helping Hand](https://escapefromtarkov.fandom.com/wiki/A_Helping_Hand) · [Kord hideout rules](https://tarkov101.com/kordbreach)

The 13 seasonal offers are Rough Tarkov, All This Filth…, Chemical Experiments, Seizing the Initiative, Fuel Shortage, Search Mission, A Helping Hand, Provide Viewership, Green Corridor, The Punisher – Part 1, A Familiar Face…, Scope the Clearing and Ease the Move. The last three have separate historical event entries. Two LL4 counters have known contributors but incomplete membership in all three modes. Their seven quests retain the quota and credit known completions. [Tracker quest conditions](https://tarkovtracker.org/api/tarkov/tasks-core?gameMode=regular) · [Seasonal native conditions](https://json.tarkov.dev/pvp-season/tasks)

A review of all ten chapter equipment lists identified 67 item-objective origin flags. Examples include the original and decrypted Sliderkey drives, the ordinary ARRS backup drive, and the equipment used to place markers or flares. The blank RFID card in The Ticket has no independently documented FiR qualifier. Fixed quest-inventory objects have their own category wherever a separate item-origin flag is absent. [Story chapter catalogue](https://tarkovtracker.org/api/tarkov/editions?gameMode=regular) · [The Unheard](https://escapefromtarkov.fandom.com/wiki/The_Unheard) · [They Are Already Here](https://escapefromtarkov.fandom.com/wiki/They_Are_Already_Here) · [The Ticket](https://escapefromtarkov.fandom.com/wiki/The_Ticket) · [BP Depot](https://escapefromtarkov.fandom.com/wiki/BP_Depot) · [Signal Jammer](https://escapefromtarkov.fandom.com/wiki/Signal_Jammer) · [Gunsmith – Part 1](https://escapefromtarkov.fandom.com/wiki/Gunsmith_-_Part_1)

The first Ticket visit to the Shoreline intercom checks the earlier conversation and Kerman choice. Accepting requires the activated card. Refusing opens the first test with the original card. Boreas includes two manual hand-ins for Mechanic, four FiR Memento Server RAM Modules and two FiR IBX Gigachad cryptographic processors. They have separate journal receipts, support partial delivery and reserve the remaining copies in the companion. The guides establish that Mechanic requests electronics after the C-1 drives. The exact point each later hand-in opens and their native objective identifiers are still unconfirmed. [Ticket walkthrough](https://www.tarkovhead.com/en/quest/regular/the-ticket) · [Boreas equipment](https://escapefromtarkov.fandom.com/wiki/Boreas) · [Boreas walkthrough](https://tarkov.help/en/quest/boreas)

The manual story openings are distributed across Tour (1), Batya (6), The Unheard (2), The Ticket (11), and Boreas (6, including the two manual electronics receipts). The report lists each ID for matching against a live journal. Map and raid planning require an available step. [Story chapters](https://escapefromtarkov.fandom.com/wiki/Story_chapters)
