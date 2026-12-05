# Host Mayotarkov with Docker Compose

The host runs the website, profile history and companion API on a Raspberry Pi 5 or x86-64 Linux machine. The Windows companion makes outbound HTTPS requests. The browser and the game can run on different computers. This deployment is for one owner on a trusted LAN or private VPN. Each device signs in to the same journal.

## Start the host

1. Install Docker Engine with the Compose plugin on 64-bit Raspberry Pi OS or x86-64 Linux. Put the release's `compose.yaml`, `SHA256SUMS`, and the matching image archive in a dedicated directory. To build from source, clone the repository instead and check out the release tag. Use an SSD or persistent volume with room for images and backups. [Latest release](https://github.com/xcntroller/mayotarkov/releases/latest)
2. Pick the name the browser and the gaming PC will use. The default is `mayotarkov.local`. Configure local DNS, your router or the clients’ hosts files to resolve it to the Pi. To use a different name, set `MAYOTARKOV_HOST=journal.example.internal` in a `.env` next to `compose.yaml`. Use the same name every time.
3. Check the files with `sha256sum --ignore-missing --check SHA256SUMS`, then load the image archive with `docker load -i mayotarkov-linux-arm64.tar.gz` (use `mayotarkov-linux-amd64.tar.gz` on x86-64). Run `docker compose up -d --no-build --pull never` in the same directory. From a source checkout, use `docker compose up -d --build`. The stack publishes HTTPS on port 443. The application image serves prebuilt files and uses Python’s standard library and SQLite.
4. Copy the host’s **public** local certificate authority and trust it on each client. Run the first two commands below from the Compose directory. Transfer `mayotarkov-ca.crt` to Windows over a trusted channel, confirm its SHA-256 fingerprint on both devices, then run the last command in PowerShell. Use your OS trust settings on other devices. Keep the CA private key on the host.

   ```sh
   docker compose cp https:/certs/root.crt mayotarkov-ca.crt
   openssl x509 -in mayotarkov-ca.crt -noout -fingerprint -sha256
   ```

   ```powershell
   certutil -user -addstore Root .\mayotarkov-ca.crt
   ```

5. Get the owner key from the Pi terminal. Open `https://mayotarkov.local` (or your chosen name), open **Journal backups**, and choose **Sign in to sync**. The owner key grants access to the full journal. Keep it in a password manager.

   ```sh
   docker compose exec journal python -m server.app owner-key
   ```

When moving an existing journal from a different site, export a full profile backup from the original browser with **Journal backups → Download backup** and use **Restore from file…** on the new host. Browser storage is isolated by website origin. The companion’s scanner export contains item allocations and cannot restore full journal history.

## Connect the companion

Download the companion from the new host. In the web journal, choose the character and request a desktop pairing code. Enter the host’s HTTPS URL and that code in the Windows companion. Each code lasts five minutes and authorizes one device for that character, game mode and season. The host can receive approved log findings while the browser is closed. Opening the corresponding journal applies them. Revoking the device blocks further uploads and downloads. Authenticated owner sessions expire after 30 days.

## Back up and recover

The `journal-data` volume holds the journal database, two full-profile revisions, scanner packs, pairing state and pending approvals. `tls-data` holds the private local CA. Keep encrypted off-device backups of both. The database includes owner access. `docker compose down` preserves named volumes. The `-v` flag deletes them.

A network-isolated issuer renews the 90-day HTTPS certificate during its daily check, about 30 days before expiry. The frontend reads the serving key and public certificates from the separate `tls-leaf` volume. It picks up renewed certificates within a minute. The root is valid for ten years. Replacing it requires trusting the new public certificate on each device.

For an online, consistent database copy, use an unused filename and take the copy off the Pi. The following commands keep the intermediate copy in the journal volume. Remove that copy after checking the off-device backup.

```sh
docker compose exec journal python -m server.app backup --output /var/lib/mayotarkov/backup.sqlite3
docker compose cp journal:/var/lib/mayotarkov/backup.sqlite3 ./backup.sqlite3
```

To restore the database, stop the journal (`docker compose stop journal`). Preserve the existing `mayotarkov.sqlite3` and any `-journal` file elsewhere first. Replace the database in the named volume with the backup and ensure it is writable by UID 10001, mode 0600. Start the journal again. Rotate the owner key after restoring an older database to invalidate sessions and device grants from that backup. In profile settings the previous revision or a downloaded profile also supports recovery of progression without replacing the database.

```sh
docker compose exec journal python -m server.app rotate-key
```

To update from a release candidate or any stable version, back up first. Keep the Compose directory, project name, hostname, and named volumes. Save the previous Compose file and image archive for rollback, then replace the Compose file, load the matching release images, and start with `--no-build --pull never`. Source installations can check out the new release tag and build again. If a rollback requires restoring old data, stop the journal first and use the database recovery procedure above. For a fresh security update of the Alpine base and packages, run `docker compose build --pull --no-cache` from a source checkout, then `docker compose up -d`. Keep the device clock and the Pi’s clock synchronized for seasonal cutoffs.

## Existing HTTPS reverse proxy

The default nginx HTTPS frontend uses a local CA. For an existing trusted HTTPS proxy, run the `journal` service, set `MAYOTARKOV_ORIGIN` to the exact HTTPS origin inside the service, and forward requests with the original `Host` header. Keep the backend port on the private container network or bind it to loopback. The server checks the request host and browser origin. A plain HTTP LAN address will not work. For local development, build with `npm ci && npm run build`, then run `python -m server.app --origin http://localhost:8765` with Python 3.11 or later.

## Share quest progress and prepare squad raids

Open **Squad** while signed in as the host owner, name your squad, and copy its invitation link. Send the same link privately to the friends you want to join. They need to be able to reach your journal HTTPS address (on your LAN or VPN) and trust its public CA. Each friend opens the link from their own browser, chooses a character and display alias, and consents to sharing. Joining creates an individual member credential. The reusable link itself cannot read or publish anyone's progress.

This personal host manages one named squad. You can select a different set of up to four friends for each raid. Generating another link replaces the previous link. Revoking the link stops new joins while preserving existing members. If removing a member who should not rejoin, also rotate or revoke the shared link. Legacy individual invitation codes remain accepted. The owner can revoke a member; a friend can pause or leave. Rotating the owner key revokes all invitations and clears the hosted roster.

Friends keep their full journals on their devices, so they should use **Journal backups**. The host receives the latest shared alias, mode/season, task counts, eligible quest/objective IDs and compatible raid plans. It cannot read a friend's full journal. Friends can explicitly include raid preparation and their recorded in-game keyring. Existing progress-only shares continue to omit those fields. Changing the preparation preference takes effect on the next publication; pausing retains the last published copy. Leaving deletes that member's shared data.

Open **Squad sweep** in Optimal Next Sweep and select the friends joining. The ranking counts common tasks supported by compatible individual plans in overlapping raid windows. Expand a map's **Squad preparation** to see the shared door keys and each recorded owner, per-player supplies, gear and objectives for one consistent set of plans. Copy the squad checklist for discussion. Keys, admission items, quantity, equipment and extraction conditions still need checking in game.

For different hosts and static installs, **Copy or import progress** exchanges the same minimal, optional-preparation snapshot.
