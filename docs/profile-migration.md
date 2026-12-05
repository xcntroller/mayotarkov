# Move your journal to a new host

1. In the browser where you play today, open the **character menu → Journal backups → Download backup**. Use the same website address and browser profile you used to record progress. One file includes PvP, PvE, previous seasonal characters and permanent shop rewards.
2. Open the new host. Choose **Recover a journal** during character setup, or **Journal backups** from the character menu. Use **Restore from file…**, review the list and choose **Restore backup**.
3. Choose **Sign in to sync** and enter the host’s owner key. On another device, open the same host and sign in to recover its saved journal. If both copies contain edits to the same character, the app asks which copy to keep. Download a backup first if you want to keep both.
4. Open **Journal → Desktop companion → Get desktop pairing code** and pair your gaming PC with this host. Pair each game mode or new seasonal character that the desktop should use.

The host keeps the current and previous journal revisions. **Review previous backup** opens the earlier revision for inspection and confirmation. A downloaded backup can be restored while the host is offline. Keep a copy with your other backups when changing browsers or moving the Docker data volume. [Host setup and database backups](hosting.md)

## If your old local build has no Journal backups menu

The saved characters belong to the browser profile and the exact address where you played. Update the old local site to this release while keeping its original address. For example, if you played at `http://localhost:3000`, stop the old development server. From this release’s checkout, run `npm ci`, `npm run build` and `npm start`. Reopen `http://localhost:3000` in the same browser profile. If you used another port, set `PORT` to that number before starting the server. Keep the original hostname and HTTP or HTTPS setting as well.

Check your character name and level at the original address, then download the backup there and restore it on the new host. Keep the original browser data until you see your progress on the new host.
