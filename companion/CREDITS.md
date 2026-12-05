# Inventory artwork and recognition

The companion includes offline visual signatures for 5,375 inventory icons and 93 full starter images. The signatures were generated from the public inventory artwork exposed through Tarkov.dev’s `gridImageLink` fields. The game and item artwork belong to Battlestate Games. Each signature is tied to an item ID and a source-image checksum. A journal export determines which items the matcher can identify in the selected mode. [Tarkov.dev item feed](https://json.tarkov.dev/regular/items) · [Tarkov.dev data service](https://github.com/the-hideout/tarkov-api)

**Download more item templates** retrieves current artwork for the exported IDs. A locally downloaded image can replace a bundled signature when its checksum changes. The companion still requires a visible item label for easily confused categories, including weapons, ammunition and keys. A maintainer can regenerate the index with `python companion/build_signatures.py <prepared-template-directory>` from the repository. The command reads the item types in the bundled mode snapshots, including when a prepared template is older than its classification metadata. The packaged Bender Bold font is distributed under the SIL Open Font License. Its copyright and license are in `bender-OFL.txt` in the download. [Font license](https://openfontlicense.org/open-font-license-official-text/)

## Reading a selection

Drag around the complete visible slots of the stash, a container, or a rig. The companion measures the repeating horizontal and vertical borders. Separately framed rig compartments and pockets can have their own origins. The matcher supports fractional slot widths, rotated item footprints and crops that start between grid lines. The configured slot width supplies a fallback for small selections with little border evidence. In the public RatScanner examples, the 1080p inventory measures 63 pixels per slot, the 1440p inventory measures 84, and the 2160p inventory measures 126. Your display and game UI can use a different scale.

The visual comparison masks the common screen positions of short names, status icons and stack/condition badges. Candidate items with similar artwork are compared against the lettering actually visible at the top right of that same footprint. A narrow or rotated item may show only the beginning of its name. The matcher can leave a slot unresolved when the visible evidence fits multiple items. A cursor lookup only searches footprints containing the pointer. Optional English Tesseract can also read a title under or immediately beside the pointer, a selected inspect title, and readable stack counts. The scanner checks the status corner of each matched footprint for the Found in Raid badge, including its position above a stack or durability counter. An unreadable origin or quantity can be corrected in the review.

## Reproducing the image checks

The offline tests compose grids from published inventory art and exercise fractional pitch, slot overlays, repeated items, quarter turns, clipped selections and duplicate identities. To run the optional genuine gameplay checks, download `FHD_Container.png`, `QHD_Container.png`, `FHD_Item.png` and `QHD_Item.png` from the linked RatScanner revision. Set `RATSCANNER_EXAMPLES` to that directory. The captures stay outside this repository. [RatScanner examples at revision 006097d](https://github.com/RatScanner/RatScanner/tree/006097de98725794faa9c12fbdfa95b9456dce55/examples) · [RatScanner license](https://github.com/RatScanner/RatScanner/blob/006097de98725794faa9c12fbdfa95b9456dce55/LICENSE)

```bat
python -m unittest discover -s companion/tests -p test_recognition.py -v
```

The genuine-image checks cover the 1440p junkbox, including two adjacent water filters with a 64-pixel fallback and a resized copy with fractional slot spacing. With English Tesseract installed they also check the FHD medical kit and the headset and car battery inspection windows. Recognition is compared against the visible item and slot, so a response for a neighboring item is counted as a failure.
