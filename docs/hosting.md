# Host Mayotarkov on a Raspberry Pi 5

The Pi hosts the website, profile history and companion API. The Windows companion makes outbound HTTPS requests. The browser and the game can run on different computers. This deployment is for one owner on a trusted LAN or private VPN. Each device signs in to the same journal.

## Start the host

1. Install 64-bit Raspberry Pi OS and Docker Engine with the Compose plugin. Clone this repository, then check out the release tag you plan to run. Use an SSD or persistent volume with room for images and backups.
2. Pick the name the browser and the gaming PC will use. The default is `mayotarkov.local`. Configure local DNS, your router or the clients’ hosts files to resolve it to the Pi. To use a different name, set `MAYOTARKOV_HOST=journal.example.internal` in a `.env` next to `compose.yaml`. Use the same name every time.
3. Run `docker compose up -d --build`. Only HTTPS port 443 is published. Both images support ARM64. The final application image serves prebuilt files and uses Python’s standard library and SQLite. Node runs during the image build.
4. Copy the host’s **public** local certificate authority and trust it on each client. In the repository on the Pi, run the first command below. Transfer `mayotarkov-ca.crt` to Windows over a trusted channel, confirm its SHA-256 fingerprint on both devices, then run the last command in PowerShell. Use your OS trust settings on other devices. Keep the CA private key on the host.

   ```sh
   docker compose cp https:/data/caddy/pki/authorities/local/root.crt mayotarkov-ca.crt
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

The `journal-data` volume holds the journal database, the current and previous full profile, scanner packs, pairing state and pending approvals. `tls-data` holds Caddy’s local CA keys. Keep an encrypted, off-device backup of both; the database includes owner access. `docker compose down` preserves named volumes. The `-v` flag deletes them.

For an online, consistent database copy, use an unused filename and take the copy off the Pi. The following commands keep the intermediate copy in the journal volume. Remove that copy after checking the off-device backup.

```sh
docker compose exec journal python -m server.app backup --output /var/lib/mayotarkov/backup.sqlite3
docker compose cp journal:/var/lib/mayotarkov/backup.sqlite3 ./backup.sqlite3
```

To restore the database, stop the journal (`docker compose stop journal`). Preserve the existing `mayotarkov.sqlite3` and any `-journal` file elsewhere first. Replace the database in the named volume with the backup and ensure it is writable by UID 10001, mode 0600. Start the journal again. Rotate the owner key after restoring an older database to invalidate sessions and device grants from that backup. In profile settings the previous revision or a downloaded profile also supports recovery of progression without replacing the database.

```sh
docker compose exec journal python -m server.app rotate-key
```

To update, back up first, check out the new release tag, then run `docker compose up -d --build`. The API keeps one compressed scanner pack per character and two full-profile revisions. Idle polls retrieve small revision summaries. Keep the device clock and the Pi’s clock synchronized for seasonal cutoffs.

## Existing HTTPS reverse proxy

The default Caddy setup uses a local CA. For an existing trusted HTTPS proxy, run the `journal` service, set `MAYOTARKOV_ORIGIN` to the exact HTTPS origin inside the service, and forward requests with the original `Host` header. Keep the backend port on the private container network or bind it to loopback. The server checks the request host and browser origin. A plain HTTP LAN address will not work. For local development, build with `npm ci && npm run build`, then run `python -m server.app --origin http://localhost:8765` with Python 3.11 or later.
