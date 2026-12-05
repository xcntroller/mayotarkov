"""Read a visible inventory item's Found in Raid check-circle, including the gold quest version."""
from functools import lru_cache

import cv2
import numpy as np


@lru_cache(maxsize=64)
def _glyph(size):
    # Draw the circular outline and the tick separately so a circle, shield or diagonal
    # item highlight cannot pass on silhouette alone. Supersample at the local UI scale.
    scale = 8
    ring = np.zeros((18*scale,18*scale), np.uint8)
    tick = np.zeros_like(ring)
    square = np.zeros_like(ring)
    def point(x,y):
        return (round(x*scale), round(y*scale))
    cv2.circle(ring,point(7.5,9.3),round(5.8*scale),217,round(1.7*scale),cv2.LINE_AA)
    cv2.rectangle(square,point(1.7,3.5),point(13.3,15.1),217,round(1.3*scale),cv2.LINE_AA)
    path = np.array([point(5.3,8.8),point(8.15,11.3),point(15.7,4.2)])
    cv2.polylines(tick,[path],False,255,round(2.2*scale),cv2.LINE_AA)
    ring,tick,square = [cv2.resize(layer,(size,size),interpolation=cv2.INTER_AREA) for layer in (ring,tick,square)]
    def filtered(outline):
        template = np.maximum(outline,tick).astype(np.float32)
        return template - .78*cv2.GaussianBlur(template,(0,0),size*.16)
    y,x = np.mgrid[:size,:size]
    center = (x/size-.42)**2 + (y/size-.52)**2 < .27**2
    return filtered(ring),filtered(square),(ring>135)&(tick<51),(tick>140)&(ring<51),center&(ring<51)&(tick<51)


def _visible_check(region,pitch):
    square_margin = .12 if pitch<52 else .045
    if pitch < 68:
        # A single screen pixel can shift the thin outline relative to the check.
        # Interpolate this small corner so the comparison also searches half-pixel offsets.
        region = cv2.resize(region,None,fx=2,fy=2,interpolation=cv2.INTER_CUBIC)
        pitch *= 2
    gray = cv2.cvtColor(region, cv2.COLOR_RGB2GRAY).astype(np.float32)
    best_circle, best_square = 0., 0.
    for size in {round(n*pitch/84) for n in (16.5,18,19.5)}:
        if size < 8 or size > min(gray.shape):
            continue
        template,square,ring,tick,gap = _glyph(size)
        if not (ring.any() and tick.any() and gap.any()):
            continue
        detail = gray - .78*cv2.GaussianBlur(gray,(0,0),size*.16)
        scores = cv2.matchTemplate(detail,template,cv2.TM_CCOEFF_NORMED)
        _, score, _, (x,y) = cv2.minMaxLoc(scores)
        if score < .62 or score <= best_circle:
            continue
        patch = gray[y:y+size,x:x+size]
        base = np.median(patch[gap])
        if min(np.median(patch[ring])-base,np.median(patch[tick])-base) < 21:
            continue
        # Both supported versions have bright red and green channels (neutral or gold).
        rgb = region[y:y+size,x:x+size]
        red,green,blue = np.median(rgb[ring | tick],axis=0)
        if min(red,green) >= 55 and .72*green <= red <= 1.4*green and blue <= 1.4*green:
            best_circle = score
            nearby = detail[max(0,y-1):y+size+1,max(0,x-1):x+size+1]
            best_square = float(cv2.matchTemplate(nearby,square,cv2.TM_CCOEFF_NORMED).max())
    # At small sizes a square checkbox and a circular mark can have very similar pixels.
    return best_circle-best_square >= square_margin


def _clear_background(crop,pitch,raised):
    h,w = crop.shape[:2]
    shift = .215 if raised else 0
    x1,x2 = w-round(.23*pitch), w-round(.045*pitch)
    y1,y2 = h-round((.23+shift)*pitch), h-round((.045+shift)*pitch)
    patch = crop[y1:y2,x1:x2].astype(np.int16)
    color = np.median(patch.reshape(-1,3),axis=0)
    if color.mean() < 12 or color.max() > 110:
        return False
    # Flat paint/opaque tooltips can cover the entire badge with a plausible dark color.
    # Real unmarked slots show a small amount of underlying texture on the badge itself.
    low,high = np.percentile(patch[1:-1,1:-1],(5,95),axis=(0,1))
    if (high-low).max() < 2:
        return False
    def nearby(block):
        return np.abs(block-color).max(axis=2) <= 12
    if nearby(patch).mean() < .90:
        return False
    # A flat cursor, tooltip or blackout confined to the badge box is not the slot
    # background. Require its color to continue into surrounding interior pixels.
    pad = max(2, round(.045*pitch))
    adjacent = crop[y1-pad:y2+pad,x1-pad:x2+pad]
    return nearby(adjacent).mean() >= .75


def _stack_counter(crop,pitch):
    # Bright yellow-green digits on dark outlines are the ordinary stack overlay.
    # A counter moves the badge one line up; its digits are never evidence of FiR.
    h,w = crop.shape[:2]
    band = crop[h-round(.20*pitch):h-1,w-round(.38*pitch):w-1].astype(np.int16)
    red,green,blue = band.transpose(2,0,1)
    bright = (green>80)&(red>65)&(green-blue>45)&(red-blue>35)
    dark = band.max(axis=2)<30
    return (.10 <= bright.mean() <= .65 and dark.mean() >= .12
            and np.count_nonzero(bright.any(axis=0)) >= pitch*.12)


def _usage_counter(crop,pitch):
    # Read the layout of "used/total" without guessing either number. Look for an
    # isolated forward slash between two number-shaped glyphs on the same baseline.
    h,w = crop.shape[:2]
    band = crop[h-round(.235*pitch):h-1,w-round(.86*pitch):w-1]
    red,green,blue = band.astype(np.int16).transpose(2,0,1)
    light = cv2.cvtColor(band,cv2.COLOR_RGB2GRAY) > 110
    ink = ((red>100)&(red>1.3*blue)&(red>1.6*green)) | (light&(red<1.6*green)&(blue<1.6*green))
    _,labels,stats,_ = cv2.connectedComponentsWithStats(ink.astype(np.uint8))
    letters = sorted((x,y,w,h,idx) for idx,(x,y,w,h,_) in enumerate(stats[1:],1)
                     if .034*pitch <= w <= .17*pitch and .09*pitch <= h <= .18*pitch)
    for left,slash,right in zip(letters,letters[1:],letters[2:]):
        x,y,w,h,idx = slash
        if (max(abs(y-left[1]),abs(y-right[1]),abs(h-left[3]),abs(h-right[3])) > max(1,pitch*.023)
                or not (0 <= x-left[0]-left[2] <= .05*pitch and 0 <= right[0]-x-w <= .05*pitch)):
            continue
        py,px = np.nonzero(labels[y:y+h,x:x+w] == idx)
        if .38 <= w/h <= .86 and len(px)/(w*h) <= .51 and np.corrcoef(px,py)[0,1] < -.90:
            return True
    return False


def found_in_raid(crop,pitch,*,grid_observed,complete,stackable=False,count_read=False):
    """Return True for a visible check, False for a readable empty badge position, else None."""
    h,w = crop.shape[:2]
    if not complete or pitch < 42 or min(h,w) < pitch-.05*pitch:
        return None
    # Always anchor to the bottom right of the physical footprint. Item art can be
    # rotated; the overlay and stack/uses display remain upright in screen space.
    corner = crop[h-round(.51*pitch):h-1,w-round(.28*pitch):w-1]
    if _visible_check(corner,pitch):
        return True
    if not grid_observed:
        return None
    if _clear_background(crop,pitch,raised=False):
        return False
    if _clear_background(crop,pitch,raised=True):
        if (stackable and (count_read or _stack_counter(crop,pitch))) or _usage_counter(crop,pitch):
            return False
    return None
