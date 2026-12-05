# Inventory artwork and recognition

The 93 starter images come from Tarkov.dev’s public `gridImageLink` fields. The index records the item ID, source filename, checksum, grid dimensions and native stacking limit for each image. The game and item artwork belong to Battlestate Games. [Tarkov.dev item feed](https://json.tarkov.dev/regular/items) · [Tarkov.dev data service](https://github.com/the-hideout/tarkov-api)

The optional template download reads the IDs in a local Buddy export and fetches available public inventory artwork from that character’s PvP, PvE or Seasonal item feed. The generator validates image files, then writes a new manifest. Keep the starter folder with the application. Downloaded images belong in the user cache. The user’s mode-specific pack supplies item prices, advice and current stacking limits.

## How a crop is matched

Select the visible slots of one grid. The matcher estimates the repeating grid edges inside that rectangle within 6% of the configured cell width. Common pitches are 63 pixels for the public 1080p example and 84 for its 1440p counterpart. Include complete slot edges and change the setting after resizing the game UI. The matcher considers the possible positions of each item’s rectangular footprint and both quarter-turn rotations. It compares interior artwork and color, then rejects weak matches and near ties. English Tesseract, if installed, can corroborate an icon with its short label. Ammo, keys, guns and presets require that matching label.

A cursor lookup considers only candidate footprints containing the pointer. To read a tooltip or an inspect title, explicitly draw its area with the title at the top. Title OCR compares English names against the local export and can present several close matches. Manual item lookup also works without OCR.

A stack of currency or ammunition needs an identifiable numeric badge and a matching native capacity. Unreadable quantities stay unknown, as does Found in Raid status until the player records it. A single-unit fuel can counts as one can regardless of the remaining fuel. Scroll between scans to inspect other slots. Review the selection and candidate quantities before using them to plan surplus sales.

## Image checks

The offline tests compose representative selections from actual item artwork. They cover separate copies of the same item, a rotated GPU, similar templates, empty slots, partial and excluded cells, stack badges and an unrelated title near the pointer. Optional gameplay-image checks use four public examples at pinned revision `006097de98725794faa9c12fbdfa95b9456dce55`. The RatScanner captures are available separately from their publisher. [Gameplay examples and license](https://github.com/RatScanner/RatScanner/tree/006097de98725794faa9c12fbdfa95b9456dce55/examples)

To reproduce the gameplay checks, download `FHD_Container.png`, `QHD_Container.png`, `FHD_Item.png` and `QHD_Item.png` from that revision into one directory. Set `RATSCANNER_EXAMPLES` to that directory, install English Tesseract and run the test below from the repository root.

```bat
python -m unittest discover -s companion/tests -p test_recognition.py -v
```

On the 11-item FHD Tri-Zip selection, the starter library proposed four correct identities. The expanded library proposed five correct identities and left six unresolved. The QHD junkbox selection produced 28 starter matches and 35 expanded matches, including six water filters. OCR identified the GSSh-01 headset and car battery inspection windows. These figures describe those specific captures and game artwork.

In the December 2026 check, 5,375 of 5,498 requested IDs supplied usable templates. On a four-vCPU Linux runner with the pinned Python dependencies, the expanded index took 5.3 seconds to load and peak process memory reached 214 MiB. Across three warm runs, median matching times with English OCR were 0.30 seconds for the FHD container, 1.73 seconds for the QHD junkbox and 0.13 seconds for a 640 × 384 cursor lookup. With OCR disabled, the cursor recognized a water filter in about 0.02 seconds and declined an older fuel-tank icon. Windows hardware, scale, artwork and selection size affect these results.
