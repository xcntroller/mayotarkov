# Mayotarkov

A personal Escape from Tarkov journal for PvP, PvE and Seasonal. Track quests, their keys and hideout upgrades, plan a raid around your available objectives, and price the items you bring home. The Windows companion scans a selected inventory region and sends game-log updates you approve.

## Self-host with Docker Compose

The stable release includes standalone images for 64-bit Raspberry Pi OS (ARM64) and x86-64 Linux (AMD64). Download `compose.yaml`, `SHA256SUMS`, and the image archive for your architecture from the same release. The commands below use the Pi archive. [Latest release](https://github.com/xcntroller/mayotarkov/releases/latest)

```sh
sha256sum --ignore-missing --check SHA256SUMS
docker load -i mayotarkov-linux-arm64.tar.gz
docker compose up -d --no-build --pull never
docker compose exec journal python -m server.app owner-key
```

Point a local hostname at the Pi, trust its public HTTPS certificate authority on your devices, and sign in to the journal with the owner key. The server stores profile history in a persistent volume. The hosting guide covers building from source, certificates, backups and recovery. [Pi setup and recovery](docs/hosting.md)

## Bring your character

Open your current journal and choose **Profile → Journal backups → Download backup**. On the new host, sign in and choose **Restore from file…**. The preview lists the characters included before you confirm. If your old local build has no backup menu, update it at its original address before exporting. [Profile migration](docs/profile-migration.md)

Download the Windows app from **Journal → Desktop companion**. Request a pairing code there and enter the Pi’s HTTPS address and code in the companion. Its scanner follows your character, and the journal receives the log findings you approve. [Companion setup and recognition](companion/README.md)

## Development

```sh
npm ci
npm test
npm run build
npm start
```

The static development site runs at `http://localhost:3000` with Node.js 22 or later. Run the hosted API for cross-device profiles and approvals. [Host configuration](docs/hosting.md)

## Data and maintenance

Tarkov.dev supplies the mode-specific catalogues. Curated sources cover quest starts, story decisions, maps and item rules. Bundled snapshots keep the journal usable between updates. [Sources and artwork credits](docs/data-sources.md) · [Requirement audit](docs/requirements.md) · [Season rollover](docs/season-rollover.md) · [Raid routes](docs/raid-routes.md) · [Flea calculations](docs/stonks.md)
