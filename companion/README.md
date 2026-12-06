# Mayotarkov desktop companion

The Windows companion reads visible inventory pixels when you press a shortcut. It matches icons against a local template library and uses prices and progression from your Mayotarkov journal to show what to keep or sell.

## Install on Windows 10 or 11 (x64)

1. Open **Journal → Desktop companion** on the website. Download the Windows companion ZIP and extract the entire folder.
2. Double-click **Start Mayotarkov.cmd**. The first launch prepares a private Python environment and installs the image libraries. If Python is missing, the launcher offers to install the official Python 3.12 runtime through Windows Package Manager. Alternatively, install 64-bit Python 3.12 with Tcl/Tk from the [Python Windows downloads page](https://www.python.org/downloads/windows/) and rerun the launcher.
3. On your hosted Mayotarkov site, open the correct character and go to **Journal → Desktop companion**. Request a device code. On the gaming PC choose **Link journal… → Hosted journal**, enter the site’s HTTPS address and device code, then choose **Connect to site**. The companion contacts the host directly. It downloads the current scanner data and delivers approved findings even when the browser is closed. Open that character in the web journal to apply the findings.

Each PvP, PvE and Seasonal journal pairs separately. Choose **Link journal… → Use selected journal** to switch on the desktop. **Unpair…** revokes the hosted device. If the site is offline during unpairing, also revoke the device on the site when it returns. Offline, the scanner uses its last saved character and the desktop keeps approved changes for the next connection. The Windows device credential is encrypted for your Windows account.

### Pair a browser on the same PC

On a static HTTPS site or a loopback development address, open **Journal → Desktop companion** in the browser. In the desktop app, open **Link journal… → Same-PC pairing** and enter the site address shown in the journal. Choose **Get pairing code** on the desktop, then enter the code in the browser and select **Pair this character**.

To start on the website, open **Get a pairing code from this site** and select **Get site pairing code**. Enter the code in the desktop app’s **Same-PC pairing** tab, choose **Use website code**, then return to the site and select **Finish pairing** within five minutes.

Allow local-device access if prompted. Quest progress updates the scanner while both apps are open. Either **Forget device** on the site or **Unpair…** on the desktop ends the link.

### If the browser cannot connect

Open the journal as a top-level tab on the PC running the companion. An embedded site preview can prevent local connections even after you have given the full site permission. In recent Chrome versions, check the journal’s site permissions for local-network or loopback access, then use **Check connection** or request a new pairing code. The companion listens on `127.0.0.1:43129` on this PC. A phone or a browser running on another computer cannot connect to it. [Chrome local network access permissions](https://developer.chrome.com/blog/local-network-access)

On a local development site, removing its last pairing in the desktop app can leave the browser showing **Offline**. Choose **Forget device** in that browser to clear the saved connection.

## Review game log changes

1. With the paired character open in the desktop app, choose **Game logs** and select EFT’s **Logs** folder. Select the matching EFT character and the earliest local date to include. Choosing the main Logs folder also picks up later sessions.
2. Select **Start watching**. You can close the Game logs window while the desktop app watches. Select **Pause watching** to stop.
3. Review the quest names, statuses and times. Select the notifications you want and choose **Send to journal**. Approved changes wait on this PC if the browser is closed. When the paired character’s web journal reconnects, it applies matching updates and sends its refreshed item needs back to the scanner. Open **Journal → Desktop companion** to resolve conflicts with recorded progress.

Unreviewed notifications stay in the local review queue. The journal receives quest IDs, statuses, the EFT profile ID and timestamps. Raw log lines, mail text, account IDs and network addresses stay on the PC.

### Using files instead

On **Journal → Desktop companion**, download the character file or link a file for updates. In the desktop app, use **Open journal file…** to select it. For quest updates in file mode, choose a separate changes file in **Game logs**, then open the approved inbox in the website’s **Game log sync**. This option also works with browsers that cannot connect to the desktop app directly.

## Scan a stash or container

Press **Ctrl+Shift+F8**, then drag a rectangle around the visible inventory slots. The image freezes for selection. Include full slot edges for the best grid alignment. Press **Esc** or right-click to cancel. Enable **Reuse the last area with the stash hotkey** to repeat the same crop with the shortcut. **Scan stash** always lets you draw a new rectangle, including on another monitor.

Each item has one row. **Loot priority** sorts required task and hideout allocations first, then later hideout allocations and uncertain needs, followed by known sale value per occupied slot. Turn it off to restore scanning order. The figure uses all measured units and slots in that row, with the best dated accessible trader or after-fee flea quote for each copy. FiR-only flea quotes apply to confirmed FiR copies. Unread quantities, unknown footprints or condition-dependent quotes leave the value unverified. Prices remain estimates; the allocation tells you which copies to protect. **Qty** combines the visible copies and stacks. The scanner reads the white or gold Found in Raid check on each copy. You can correct an identity, quantity or origin when a number is obscured or the screenshot is unclear.

An item can show **Keep 2, Sell 3**. Click the decision to see which tasks and station upgrades need the kept copies. **Hideout Now** covers upgrades whose prerequisites you have met, **Hideout Next** covers later or locked upgrades, and **Tasks** covers outstanding task requirements. The allocation distinguishes FiR and ordinary copies, and applies to the stacks visible in this scan. For a targeted active sale such as Circulate, the item details show how many surplus copies qualify. Generic vendor sales do not reserve stock. Download or link a fresh character file to include the latest progress and source details.

Each copy of the white flash drive icon shared by the Secure and Encrypted variants counts as a **Secure Flash drive** for stash advice and cursor prices.

## Check a price in raid

Hover over an item icon and press **Ctrl+Shift+F9**. The companion reads a small region around the pointer and displays possible matches, per-unit trader proceeds, flea net and quote age. An individual match also shows journal advice and any readable stack details. The shortcut uses the pointer position when you press it and clips the captured area to that monitor. The popup dismisses automatically and leaves the mouse available to the game. Back in the companion, **Last price…** shows the captured pixels and keeps all recognized candidates available for comparison. Search for a different item there to check its price without adding anything to the stash review. Borderless or windowed mode gives Windows a composited image for capture and display. For an unknown item, use manual lookup or enable **Draw a price area** in Settings. That shortcut then lets you drag around a single icon or an inspect title. Put the title along the upper edge of the selection for optional OCR. The window button starts a three-second countdown so you can move the cursor back to the item.

The companion measures repeating slot borders at the current resolution for stash scans and cursor lookups. A 1440p grid can use different spacing from a 1080p grid. Include several complete cells when selecting a region. If no grid can be measured, **Settings → Fallback slot width** accepts the width of one inventory slot in physical screen pixels, from 20 to 192. The initial fallback is 64 pixels. Settings also lets you change both shortcuts. Windows may reserve shortcuts or another program may register them first. Choose a different combination if registration fails.

## Coverage, quotes and storage

- The ZIP includes a compact catalogue of visual signatures and a smaller set of item artwork. Visual matching works offline for items represented in your journal and the included library. **Settings → Download more item templates…** lets you refresh the local artwork for the current export from Tarkov.dev. A full catalogue download may take several minutes. Install Tesseract for Windows, with English recognition data, to also match visible inspect titles and readable stack counts.
- A match score measures visual similarity. Confirm similar variants and stack counts in the review window. Amounts and character access reflect the last journal snapshot. Each cursor result shows the age of its own flea quote. Open the paired web journal to refresh the snapshot, or update your character file in file mode. After the seasonal cutoff, the companion suppresses sale offers. FiR eligibility and used-item condition can also change the payout.
- Screenshots and candidate crops stay in memory. Preferences, the last selected rectangle and optional item images live in `%LOCALAPPDATA%\Mayotarkov\Companion`. To remove the companion, close it and delete that directory and the extracted app folder. Upgraded installations can also reuse preferences, templates and the Python runtime from `%LOCALAPPDATA%\TarkovBuddy\Companion`. Delete that folder too for a complete removal.
- If first-run installation fails, rerun the launcher from a terminal to see the installation output. The first dependency install and optional artwork download require internet access. Local matching uses the saved pack and installed templates.

## Run from source

From the repository’s `companion` directory in a Windows terminal:

```bat
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe buddy.py
.venv\Scripts\python.exe -m unittest discover -s tests
```

The desktop uses Python Tk for review, Pillow for screenshots, OpenCV for image matching and Windows’ global hotkey service. The included launcher runs the same source as the journal download.

The hosted integration test exercises TLS, the desktop pairing controls, server delivery, acknowledgment and restart. With the companion dependencies, OpenSSL and a Tk display available, run `python test/e2e/hosted_desktop.py` from the repository root.
