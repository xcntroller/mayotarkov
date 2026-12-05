"""Find separately framed EFT inventory compartments within a selected capture."""
import cv2
import numpy as np


def _frames(gray, threshold):
    contours, _ = cv2.findContours((gray > threshold).astype(np.uint8),
                                    cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    boxes = []
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        if min(w, h) < 20 or cv2.contourArea(contour) < .96 * (w-1) * (h-1):
            continue
        rect = gray[y:y+h, x:x+w].astype(np.int16)
        # A crop boundary, solid-colored rectangle or a patch of item artwork
        # is not a slot edge. Each side needs a bright rail around a darker interior.
        for side in (rect, rect[::-1], rect.T, rect.T[::-1]):
            rail = side[:3, 4:-4].max(axis=0)
            inside = side[3:7, 4:-4].mean(axis=0)
            if np.mean((rail > 38) & (rail - inside > 7)) < .45:
                break
        else:
            boxes.append((x, y, w, h))
    return boxes


def _subgrids(boxes, area):
    # Small pockets and the narrow side of magazine pouches establish one slot.
    # Multi-cell sections must agree with that measurement on both axes.
    if not 2 <= len(boxes) <= 128:
        return []
    # A full equipment page also contains large gear portraits and wide UI
    # panels. Find the slot width supported by the most complete frames.
    candidates = {min(w, h) for _, _, w, h in boxes if 20 <= min(w, h) <= 220}
    if not candidates:
        return []

    def fits(w, h, unit):
        cols, rows = round(w / unit), round(h / unit)
        return (1 <= cols <= 8 and 1 <= rows <= 8 and
                max(abs(w / cols - unit), abs(h / rows - unit)) <= max(2, .055 * unit))

    def support(unit):
        matching = [(w, h) for _, _, w, h in boxes if fits(w, h, unit)]
        single_width = sum(abs(min(w, h) - unit) <= 2 for w, h in matching)
        # A clipped frame can be one third of a real slot and divide every full
        # width exactly. Multiple observed one-slot edges outweigh that harmonic.
        return len(matching) + 2 * single_width, single_width, unit

    unit = max(candidates, key=support)
    regions = []
    for x, y, w, h in boxes:
        cols, rows = round(w / unit), round(h / unit)
        if not fits(w, h, unit):
            continue
        pitch = min((w-2) / cols, (h-2) / rows)
        regions.append((x+1, y+1, x+w-1, y+h-1, pitch))

    def adjacent(a, b):
        # The extra two pixels account for the inset above. Separate groups
        # have a narrow gutter and share an outer edge along the opposite axis.
        x0,y0,x1,y1,_ = a
        bx0,by0,bx1,by1,_ = b
        dx, dy = max(bx0-x1,x0-bx1)-2, max(by0-y1,y0-by1)-2
        aligned_x = min(abs(x0-bx0),abs(x1-bx1)) <= .1 * unit
        aligned_y = min(abs(y0-by0),abs(y1-by1)) <= .1 * unit
        return (aligned_y and 2 <= dx <= .24 * unit) or (aligned_x and 2 <= dy <= .24 * unit)

    # A pocket strip remains four adjacent slots even if the capture includes
    # empty space, a heading, or the rest of the character screen. Require a
    # tight group of at least three, or two slots tightly selected on purpose.
    remaining = set(regions)
    compartments = []
    while remaining:
        group = [remaining.pop()]
        for rect in group:
            touching = {other for other in remaining if adjacent(rect, other)}
            remaining.difference_update(touching)
            group.extend(touching)
        if len(group) < 2:
            continue
        covered = sum((x1-x0)*(y1-y0) for x0,y0,x1,y1,_ in group)
        if len(group) >= 3 or covered >= .55 * area:
            compartments.extend(group)
    return sorted(compartments, key=lambda r: (r[1], r[0]))


def grid_regions(pixels, hint):
    """Return local (left, top, right, bottom, pitch) for complete, disjoint grids.

    A tight selection of uniform stash cells or a scene without a convincing
    set of framed compartments returns an empty list for the normal scanner.
    """
    if pixels is None or pixels.ndim != 3 or min(pixels.shape[:2]) < 20 or not 20 <= hint <= 220:
        return []
    gray = cv2.cvtColor(pixels, cv2.COLOR_RGB2GRAY)
    for threshold in (15, 30, 48, 68):
        regions = _subgrids(_frames(gray, threshold), gray.size)
        if regions:
            return regions
    return []
