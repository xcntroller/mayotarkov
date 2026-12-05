# Mayotarkov desktop companion

The Windows companion reads visible inventory pixels when you press a shortcut. It matches icons against a local template library and uses prices and progression from your Mayotarkov journal to show what to keep or sell.

## Install on Windows 10 or 11 (x64)

1. Open **Journal → Desktop companion** on the website. Download the Windows companion ZIP and extract the entire folder.
2. Double-click **Start Mayotarkov.cmd**. The first launch prepares a private Python environment and installs the image libraries. If Python is missing, the launcher offers to install the official Python 3.12 runtime through Windows Package Manager. Alternatively, install 64-bit Python 3.12 with Tcl/Tk from the [Python Windows downloads page](https://www.python.org/downloads/windows/) and rerun the launcher.
3. In the browser, export a companion file for the character and game mode you want. Where supported, linking a writable file from the journal lets the site update the same file while the page is open.
4. Choose **Open journal…** in the desktop app and select that JSON. The window shows the character, mode and export time. The companion checks for updates to this file before each capture. Run the launcher again to reopen the companion.

## Review game log changes

1. Open a character export in the desktop app and choose **Game logs**. Select the game’s **Logs** folder. Select the EFT character for this journal mode and the earliest local date to include.
2. Choose a separate JSON changes file and click **Start watching**. Use the suggested filename to link its folder from the web journal. The companion watches while it is running, including when you close the Game logs window. **Pause watching** stops the connection.
3. When **Game logs** shows a count, review the quest names, statuses and times. Select the notifications you want and click **Send to journal**. Unreviewed notifications stay in the companion’s local review queue across game log rotation and app restarts. Only approved notifications are written to the changes file. You can reopen that file after restarting the app.
4. In the web journal’s **Game log sync**, choose the companion inbox or link its folder where supported. Review the proposed changes before applying them. The journal checks your current progress and flags conflicts with manual edits.

Choose the main **Logs** directory to follow new game sessions. An individual session folder only tracks that session. Quest notifications without a confirmed character and mode are left unassigned. The inbox carries quest IDs, statuses, game profile ID and timestamps. Raw log lines, mail text, account IDs and network addresses stay out of it.

## Scan a stash or container

Press **Ctrl+Shift+F8**, then drag a rectangle around the visible inventory slots. The image freezes for selection. Include full slot edges for the best grid alignment. Press **Esc** or right-click to cancel. Enable **Reuse the last area with the stash hotkey** to repeat the same crop with the shortcut. **Scan stash** always lets you draw a new rectangle, including on another monitor.

Each item has one row. **Qty** combines the visible copies and stacks. The scanner reads the white or gold Found in Raid check on each copy. You can correct an identity, quantity or origin when a number is obscured or the screenshot is unclear.

An item can show **Keep 2, Sell 3**. Click the decision to see which tasks and station upgrades need the kept copies. **Hideout Now** covers upgrades whose prerequisites you have met, **Hideout Next** covers later or locked upgrades, and **Tasks** covers outstanding task requirements. The allocation distinguishes FiR and ordinary copies, and applies to the stacks visible in this scan. For a targeted active sale such as Circulate, the item details show how many surplus copies qualify. Generic vendor sales do not reserve stock. Download or link a fresh character file to include the latest progress and source details.

Each copy of the white flash drive icon shared by the Secure and Encrypted variants counts as a **Secure Flash drive** for stash advice and cursor prices.

## Check a price in raid

Hover over an item icon and press **Ctrl+Shift+F9**. The companion reads a smaller region around the pointer and displays possible matches, per-unit trader proceeds, flea net and the leading match’s journal advice. The shortcut uses the pointer position when you press it and clips the captured area to that monitor. The popup dismisses automatically and leaves the mouse available to the game. Back in the companion, **Last price…** shows the captured pixels. Search for a different item there to check its price without adding anything to the stash review. Borderless or windowed mode gives Windows a composited image for capture and display. For an unknown item, use manual lookup or enable **Draw a price area** in Settings. That shortcut then lets you drag around a single icon or an inspect title. Put the title along the upper edge of the selection for optional OCR. The window button starts a three-second countdown so you can move the cursor back to the item.

The companion measures repeating slot borders at the current resolution for stash scans and cursor lookups. A 1440p grid can use different spacing from a 1080p grid. Include several complete cells when selecting a region. If no grid can be measured, **Settings → Fallback slot width** accepts the width of one inventory slot in physical screen pixels, from 20 to 192. The initial fallback is 64 pixels. Settings also lets you change both shortcuts. Windows may reserve shortcuts or another program may register them first. Choose a different combination if registration fails.

## Coverage, quotes and storage

- The ZIP includes a compact catalogue of visual signatures and a smaller set of item artwork. Visual matching works offline for items represented in your journal and the included library. **Settings → Download more item templates…** lets you refresh the local artwork for the current export from Tarkov.dev. A full catalogue download may take several minutes. Install Tesseract for Windows, with English recognition data, to also match visible inspect titles and readable stack counts.
- A match score measures visual similarity. Confirm similar variants and stack counts in the review window. Amounts and character access reflect the export time shown. Each cursor result shows the age of its own flea quote. Re-export or keep the linked file current for fresh quotes. After the exported seasonal cutoff, the companion suppresses sale offers. FiR eligibility and used-item condition can also change the payout.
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
