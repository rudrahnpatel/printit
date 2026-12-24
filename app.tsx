import React, { createContext, useState, useContext, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import {
    AlertCircle,
    ChevronDown,
    ChevronUp,
    GripVertical,
    Loader2,
    Maximize,
    Minus,
    MoveHorizontal,
    Plus,
    RotateCcw,
    RotateCw,
    Ruler,
    Trash2,
    X,
} from 'lucide-react';

/**
 * --- BIN PACKING ALGORITHM (MaxRects Heuristic) ---
 */

interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

interface BinImage {
    id: string;
    width: number; // Current physical width in mm
    height: number; // Current physical height in mm
    originalWidth: number; // Base physical width in mm (derived from import)
    originalHeight: number; // Base physical height in mm
    src: string;
    rotated: boolean;
    scale: number; // Individual scale factor (default 1.0)
    name: string;
    /** Set on a photo that was added to fill this empty space: it is sized to fit, and never moves the others. */
    filler?: Space;
}

/** An empty area of a sheet, in mm from the corner of the printable area. */
interface Space extends Rect {
    page: number;
}

interface PackedImage extends BinImage {
    x: number;
    y: number;
    pageIndex: number;
    renderWidth: number;
    renderHeight: number;
    clamped: boolean; // True when the image had to be shrunk to fit the page
}

/** How well a w × h photo suits a free space. Lower is better; the second number breaks ties. */
type FitScore = (free: Rect, w: number, h: number) => [number, number];
const FIT_SCORES: FitScore[] = [
    // Snug on one side
    (free, w, h) => [Math.min(free.width - w, free.height - h), 0],
    // Snug on both sides
    (free, w, h) => [Math.max(free.width - w, free.height - h), Math.min(free.width - w, free.height - h)],
    // Smallest space that will do
    (free, w, h) => [free.width * free.height - w * h, Math.min(free.width - w, free.height - h)],
    // As high up, then as far left as possible
    (free, _w, h) => [free.y + h, free.x],
    // As far left, then as high up as possible
    (free, w) => [free.x + w, free.y],
];

class Packer {
    width: number;
    height: number;
    freeRects: Rect[];

    constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        this.freeRects = [{ x: 0, y: 0, width: width, height: height }];
    }

    pack(width: number, height: number, allowRotation: boolean, score: FitScore = FIT_SCORES[0]): { x: number, y: number, rotated: boolean } | null {
        let best: [number, number] = [Infinity, Infinity];
        let bestRectIndex = -1;
        let bestRotated = false;

        for (let i = 0; i < this.freeRects.length; i++) {
            const free = this.freeRects[i];
            for (const rotated of allowRotation ? [false, true] : [false]) {
                const w = rotated ? height : width;
                const h = rotated ? width : height;
                if (free.width < w || free.height < h) continue;
                const now = score(free, w, h);
                if (now[0] < best[0] || (now[0] === best[0] && now[1] < best[1])) {
                    best = now;
                    bestRectIndex = i;
                    bestRotated = rotated;
                }
            }
        }

        if (bestRectIndex === -1) return null;

        const free = this.freeRects[bestRectIndex];
        const placedWidth = bestRotated ? height : width;
        const placedHeight = bestRotated ? width : height;

        const newNode = { x: free.x, y: free.y, width: placedWidth, height: placedHeight, rotated: bestRotated };

        this.splitFreeRects(newNode);
        this.pruneFreeRects();

        return newNode;
    }

    splitFreeRects(placedRect: Rect) {
        const newFreeRects: Rect[] = [];

        for (let i = 0; i < this.freeRects.length; i++) {
            const free = this.freeRects[i];

            if (!this.intersect(placedRect, free)) {
                newFreeRects.push(free);
                continue;
            }

            if (placedRect.x < free.x + free.width && placedRect.x + placedRect.width > free.x) {
                if (placedRect.y > free.y && placedRect.y < free.y + free.height) {
                    newFreeRects.push({ x: free.x, y: free.y, width: free.width, height: placedRect.y - free.y });
                }
                if (placedRect.y + placedRect.height < free.y + free.height) {
                    newFreeRects.push({ x: free.x, y: placedRect.y + placedRect.height, width: free.width, height: free.y + free.height - (placedRect.y + placedRect.height) });
                }
            }

            if (placedRect.y < free.y + free.height && placedRect.y + placedRect.height > free.y) {
                if (placedRect.x > free.x && placedRect.x < free.x + free.width) {
                    newFreeRects.push({ x: free.x, y: free.y, width: placedRect.x - free.x, height: free.height });
                }
                if (placedRect.x + placedRect.width < free.x + free.width) {
                    newFreeRects.push({ x: placedRect.x + placedRect.width, y: free.y, width: free.x + free.width - (placedRect.x + placedRect.width), height: free.height });
                }
            }
        }
        this.freeRects = newFreeRects;
    }

    intersect(r1: Rect, r2: Rect): boolean {
        return !(r2.x >= r1.x + r1.width || r2.x + r2.width <= r1.x || r2.y >= r1.y + r1.height || r2.y + r2.height <= r1.y);
    }

    pruneFreeRects() {
        for (let i = 0; i < this.freeRects.length; i++) {
            for (let j = 0; j < this.freeRects.length; j++) {
                if (i === j) continue;
                if (this.isContained(this.freeRects[i], this.freeRects[j])) {
                    this.freeRects.splice(i, 1);
                    i--;
                    break;
                }
            }
        }
    }

    isContained(r1: Rect, r2: Rect): boolean {
        return r1.x >= r2.x && r1.y >= r2.y && r1.x + r1.width <= r2.x + r2.width && r1.y + r1.height <= r2.y + r2.height;
    }
}

interface Size { width: number; height: number }
interface Spot { index: number; x: number; y: number; rotated: boolean }

/** Which photo goes in first. */
const PACK_ORDERS: ((a: Size, b: Size) => number)[] = [
    (a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height),
    (a, b) => b.width * b.height - a.width * a.height,
    (a, b) => Math.min(b.width, b.height) - Math.min(a.width, a.height),
    (a, b) => b.height - a.height || b.width - a.width,
];

/** Puts photos on as many sheets as it takes. Sizes and sheet include the gap. */
const packInOrder = (order: number[], sizes: Size[], sheet: Size, allowRotation: boolean, score: FitScore | undefined, refill: boolean) => {
    const open: { packer: Packer, spots: Spot[] }[] = [];
    for (const index of order) {
        const { width, height } = sizes[index];
        let done = false;
        // With refill, a space left on any earlier sheet will do.
        for (let at = refill ? 0 : Math.max(0, open.length - 1); at < open.length && !done; at++) {
            const spot = open[at].packer.pack(width, height, allowRotation, score);
            if (!spot) continue;
            open[at].spots.push({ index, x: spot.x, y: spot.y, rotated: spot.rotated });
            done = true;
        }
        if (done) continue;
        const packer = new Packer(sheet.width, sheet.height);
        const spot = packer.pack(width, height, allowRotation, score) ?? { x: 0, y: 0, rotated: false };
        open.push({ packer, spots: [{ index, x: spot.x, y: spot.y, rotated: spot.rotated }] });
    }
    return open.map(({ spots }) => spots);
};

/** No single recipe is best for every set of photos: try several, keep the one with the fewest sheets. */
const packBest = (sizes: Size[], sheet: Size, allowRotation: boolean) => {
    const area = sizes.reduce((sum, { width, height }) => sum + width * height, 0);
    const fewest = Math.ceil(area / (sheet.width * sheet.height) - 1e-9); // no layout can beat this
    let best: Spot[][] | null = null;
    // Stop looking after a while: with hundreds of photos the sliders must stay smooth.
    const giveUp = performance.now() + 40;
    for (const compare of PACK_ORDERS) {
        const order = sizes.map((_, index) => index).sort((a, b) => compare(sizes[a], sizes[b]));
        for (const score of FIT_SCORES) {
            if (best && (best.length <= fewest || performance.now() > giveUp)) return best;
            const sheets = packInOrder(order, sizes, sheet, allowRotation, score, true);
            if (!best || sheets.length < best.length) best = sheets;
        }
    }
    return best ?? [];
};

/** An empty space has to be at least this wide and high to be worth a photo. */
const MIN_SPACE_MM = 25;
const MAX_SPACES_PER_SHEET = 12;

/** Largest size at which a photo fits in a space, sideways if that is allowed and bigger. */
const fitInSpace = (photo: Size, space: Size, allowRotation: boolean) => {
    const upright = Math.min(space.width / photo.width, space.height / photo.height);
    const sideways = allowRotation ? Math.min(space.width / photo.height, space.height / photo.width) : 0;
    const scale = Math.max(upright, sideways);
    return { width: photo.width * scale, height: photo.height * scale, rotated: sideways > upright };
};

/** The empty areas of one sheet. Sheet and placed photos include the gap. */
class Leftover {
    private packer: Packer;
    constructor(sheet: Size, private page: number, private gap: number) {
        this.packer = new Packer(sheet.width, sheet.height);
    }

    fill(x: number, y: number, width: number, height: number) {
        this.packer.splitFreeRects({ x, y, width: width + this.gap, height: height + this.gap });
        this.packer.pruneFreeRects();
    }

    isEmpty(space: Rect) {
        const slack = 0.001; // for rounding
        return this.packer.freeRects.some((free) => (
            space.x >= free.x - slack && space.y >= free.y - slack &&
            space.x + space.width + this.gap <= free.x + free.width + slack &&
            space.y + space.height + this.gap <= free.y + free.height + slack
        ));
    }

    /** Areas that do not overlap, best one first, none with a side longer than `longest`. */
    spaces(longest: number): Space[] {
        const rest = new Leftover({ width: 0, height: 0 }, this.page, this.gap);
        rest.packer.freeRects = [...this.packer.freeRects];
        const found: Space[] = [];
        while (found.length < MAX_SPACES_PER_SHEET) {
            let best: Space | null = null;
            let most = 0;
            for (const free of rest.packer.freeRects) {
                const width = Math.min(free.width - this.gap, longest);
                const height = Math.min(free.height - this.gap, longest);
                if (Math.min(width, height) < MIN_SPACE_MM) continue;
                // Judged by how big an ordinary 3:2 photo could be, not by area: long slivers are no use.
                const photo = fitInSpace({ width: 3, height: 2 }, { width, height }, true);
                if (photo.width * photo.height <= most) continue;
                most = photo.width * photo.height;
                best = { page: this.page, x: free.x, y: free.y, width, height };
            }
            if (!best) break;
            found.push(best);
            rest.fill(best.x, best.y, best.width, best.height);
        }
        return found;
    }
}

const PAPER_SIZES = {
    A4: { width: 210, height: 297, label: "A4", short: "A4" },
    Letter: { width: 215.9, height: 279.4, label: "Letter", short: "Letter" },
    Legal: { width: 215.9, height: 355.6, label: "Legal", short: "Legal" },
    A3: { width: 297, height: 420, label: "A3", short: "A3" },
    Photo4x6: { width: 101.6, height: 152.4, label: "4×6 Photo", short: "4×6" },
};

type PaperKey = keyof typeof PAPER_SIZES;

/** What sizes are shown in. All state and all layout stays in mm. */
type Unit = 'mm' | 'in';
const UNIT_KEY = 'ezzprint-unit';
const MM_PER_INCH = 25.4;
const SPACES_KEY = 'ezzprint-spaces';
const UnitContext = createContext<Unit>('mm');

/** Everything about a unit that a number field, slider or text needs. */
const UNITS = {
    mm: { inMM: 1, digits: 1, step: 1, bigStep: 5 },
    in: { inMM: MM_PER_INCH, digits: 2, step: 0.05, bigStep: 0.2 },
};
/** mm as a number in the unit. Limits are rounded inwards, so they stay valid. */
const inUnit = (mm: number, unit: Unit, round: (v: number) => number = Math.round) => {
    const { inMM, digits } = UNITS[unit];
    return round(Number((mm / inMM * 10 ** digits).toFixed(6))) / 10 ** digits;
};
const lengthText = (mm: number, unit: Unit) => `${inUnit(mm, unit)} ${unit}`;
const sizeText = (w: number, h: number, unit: Unit) => `${inUnit(w, unit)} × ${inUnit(h, unit)} ${unit}`;
const otherUnit = (unit: Unit): Unit => (unit === 'mm' ? 'in' : 'mm');

/** CSS defines 1mm as exactly 96/25.4 px, so previews line up with print output. */
const PX_PER_MM = 96 / 25.4;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

const MIN_PRINTABLE_MM = 10;
const MAX_GAP_MM = 25;

let idCounter = 0;
const nextId = () => `img-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

type Theme = 'light' | 'dark' | 'system';
const THEME_KEY = 'ezzprint-theme';
const THEME_ORDER: Theme[] = ['system', 'light', 'dark'];
const THEME_META: Record<Theme, { label: string, short: string }> = {
    system: { label: 'Mat colour: match system', short: 'System' },
    light: { label: 'Mat colour: green', short: 'Green' },
    dark: { label: 'Mat colour: black', short: 'Black' },
};
/** Browser chrome colour: the panel colour of each mat. */
const PANEL_HEX = { light: '#0A4739', dark: '#111514' };

type Tab = 'settings' | 'sequence';
type FitMode = 'page' | 'width' | 'real' | null; // null = manual zoom

interface RemovedImage {
    image: BinImage;
    index: number;
}

/** Height of the "Sheet 1 · 8 images" caption above each sheet, incl. its margin. */
const SHEET_LABEL_PX = 28;

/** Thickness of the cm rulers along the top and left of each sheet. */
const RULER_PX = 20;

/** Things that are the same size in most of the world, in mm. */
const OBJECTS = {
    // ISO/IEC 7810 ID-1: bank cards, and many licences and student IDs.
    card: { label: 'Bank card or student ID', tag: 'Card', width: 85.6, height: 53.98 },
    // 6 inches of scale (a bit more than 15 cm), plus the blank ends that real rulers have.
    ruler: { label: 'Ruler', tag: 'Ruler', width: 158.4, height: 28 },
    passport: { label: 'Passport photo', tag: 'Passport photo', width: 35, height: 45 },
};
type ObjectKind = keyof typeof OBJECTS;
const RULER_END_MM = 3;
const objectText = (kind: ObjectKind, unit: Unit) => (
    kind === 'ruler' ? '15 cm and 6 inches' : sizeText(OBJECTS[kind].width, OBJECTS[kind].height, unit)
);

/** Smallest longest side when several photos are resized together. */
const MIN_SIDE_MM = 10;

/** An object lying on a sheet to compare with. x/y: its top left corner in mm. */
interface PlacedObject {
    kind: ObjectKind;
    page: number;
    x: number;
    y: number;
    turned: boolean;
}

const objectSize = ({ kind, turned }: Pick<PlacedObject, 'kind' | 'turned'>) => {
    const { width, height } = OBJECTS[kind];
    return turned ? { width: height, height: width } : { width, height };
};

/** The printed check line needs this much margin to sit in. */
const CHECK_LINE = {
    mm: { length: 50, tick: 10, text: '5 cm' },
    in: { length: 2 * MM_PER_INCH, tick: MM_PER_INCH / 4, text: '2 inches' },
};
const CHECK_LINE_MARGIN_MM = 8;

const SCREEN_KEY = 'ezzprint-screen-px-per-mm';
const REMIND_KEY = 'ezzprint-print-reminder';
const CHECK_LINE_KEY = 'ezzprint-check-line';

const readStored = (key: string) => {
    try { return localStorage.getItem(key); } catch { return null; }
};
const writeStored = (key: string, value: string) => {
    try { localStorage.setItem(key, value); } catch { /* private mode: just not remembered */ }
};


/** Everyday things to compare a print with. Longest side first, in mm. */
const FAMILIAR: [string, number, number][] = [
    ['a passport photo', 45, 35],
    ['a bank card', OBJECTS.card.width, OBJECTS.card.height],
    ['a postcard', 148, 105],
    ['a 4×6 photo', 152.4, 101.6],
    ['half an A4 sheet', 210, 148.5],
];
const familiarSize = (w: number, h: number) => {
    const [long, short] = [Math.max(w, h), Math.min(w, h)];
    const off = ([, l, s]: [string, number, number]) => Math.max(Math.abs(long / l - 1), Math.abs(short / s - 1));
    const best = [...FAMILIAR].sort((a, b) => off(a) - off(b))[0];
    return off(best) <= 0.1 ? best[0] : null;
};
const familiarLength = (mm: number) => FAMILIAR.find(([, long]) => Math.abs(mm / long - 1) <= 0.04)?.[0];

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** --- SMALL UI PRIMITIVES --------------------------------------------- */

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-fg';
const MUTED = 'text-mute';
const ICON_BUTTON = `h-9 w-9 touch:h-10 touch:w-10 shrink-0 flex items-center justify-center rounded-cut text-fg hover:bg-line/15 disabled:opacity-30 transition-colors ${FOCUS}`;
const LABEL = 'text-[15px] font-semibold text-fg';
const SECTION = 'space-y-4 pt-5 border-t border-line/25';

function Logo({ className }: { className: string }) {
    return <h1 className="shrink-0"><img src="/logo.svg" alt="EzzPrint" className={`block w-auto ${className}`} /></h1>;
}

function Scissors({ className = '' }: { className?: string }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" className={className}>
            <circle cx="18.5" cy="6.5" r="3" />
            <circle cx="18.5" cy="17.5" r="3" />
            <path d="M16 8.2L3 17M16 15.8L3 7" />
        </svg>
    );
}

/** A photo with a plus: "add a photo", as opposed to "zoom in". */
function ImagePlusMark({ className = '' }: { className?: string }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="square" className={className}>
            <path d="M12 4H3v16h16v-8M3 17l5-5 7 7M18 2v7M14.5 5.5h7" />
        </svg>
    );
}

/** A little square of the current mat. Split in two when it follows the system. */
function MatSwatch({ theme }: { theme: Theme }) {
    const [green, black] = ['#0F6350', '#111514'];
    return (
        <svg aria-hidden="true" viewBox="0 0 20 20" className="w-5 h-5">
            <rect width="20" height="20" fill={theme === 'dark' ? black : green} />
            {theme === 'system' && <path d="M20 0V20H0Z" fill={black} />}
            <path d="M7 1V19M13 1V19M1 7H19M1 13H19" stroke="#fff" strokeOpacity={0.35} />
            <rect x="1" y="1" width="18" height="18" fill="none" stroke="#fff" strokeWidth={2} />
        </svg>
    );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
    return <h2 className="font-display text-2xl leading-none font-bold">{children}</h2>;
}

/** A whole-row switch: the label text is part of the hit area. */
function ToggleRow({ id, label, hint, checked, onChange }: {
    id: string, label: string, hint?: string, checked: boolean, onChange: (v: boolean) => void
}) {
    return (
        <button
            id={id}
            type="button"
            role="switch"
            aria-checked={checked}
            onClick={() => onChange(!checked)}
            className={`w-full min-h-[2.75rem] flex items-center justify-between gap-4 text-left rounded-cut ${FOCUS}`}
        >
            <span className={LABEL}>
                {label}
                {hint && <span className={`block text-sm font-normal leading-snug mt-0.5 ${MUTED}`}>{hint}</span>}
            </span>
            <span className={`w-12 h-[1.625rem] shrink-0 rounded-cut border-[1.5px] transition-colors relative ${checked ? 'bg-handle border-handle' : 'border-line/70'}`}>
                <span className={`absolute top-[3px] left-[3px] w-[17px] h-[17px] rounded-[1px] transition-transform ${checked ? 'translate-x-[22px] bg-ink' : 'bg-line'}`} />
            </span>
        </button>
    );
}

/**
 * Number input that keeps a local draft while typing, so a field with a
 * minimum of 20 can still be typed as "1", "15", "150" without the first
 * keystroke being clamped. 16px text on touch stops iOS zooming on focus.
 */
function NumberField({ id, label, value, min, max, digits = 1, onChange, className = '', hug = false }: {
    id: string, label?: string, value: number, min: number, max: number, digits?: number,
    onChange: (v: number) => void, className?: string, hug?: boolean // hug: as wide as its digits
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const round = (v: number) => Number(v.toFixed(digits));
    const shown = String(draft ?? value);
    const points = shown.split('.').length - 1; // much narrower than a digit
    return (
        <input
            id={id}
            type="number"
            inputMode="decimal"
            step="any"
            aria-label={label}
            min={min}
            max={max}
            value={draft ?? value}
            style={hug ? { width: `${(shown.length - points) * 0.46 + points * 0.22 + 0.1}em` } : undefined}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
                const raw = e.target.value;
                setDraft(raw);
                const next = Number(raw);
                if (raw !== '' && next >= min && next <= max) onChange(round(next));
            }}
            onBlur={() => {
                if (draft !== null && draft !== '') onChange(clamp(round(Number(draft)), min, max));
                setDraft(null);
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            className={`min-w-0 p-0 border-0 rounded-none bg-transparent text-fg font-display font-bold tabular-nums focus:outline-none focus:ring-0 ${className}`}
        />
    );
}

const RANGE = `w-full h-6 touch:h-8 appearance-none bg-transparent cursor-pointer touch-manipulation rounded-cut ${FOCUS}`;
const rangeFill = (value: number, min: number, max: number) => ({ ['--fill' as string]: `${((value - min) / (max - min)) * 100}%` });

/** The one number that matters most: big enough to read from across the desk. */
function SizeDial({ id, label, value, unit, min, max, step = 1, digits = 1, onChange, notes, aside }: {
    id: string, label: string, value: number, unit: string, min: number, max: number, step?: number, digits?: number,
    onChange: (v: number) => void, notes: string[], aside: React.ReactNode
}) {
    let ticks = '';
    const [tick, perMiddle, perLong] = unit === 'in' ? [0.25, 2, 4] : [5, 2, 10];
    for (let i = Math.ceil(min / tick); i * tick <= max; i++) {
        if (i % perMiddle && max - min > tick * 60) continue;
        ticks += `M${i * tick} 14v${i % perLong === 0 ? -14 : i % perMiddle === 0 ? -9 : -5}`;
    }
    return (
        <div>
            <div className="flex items-center justify-between gap-2">
                <label htmlFor={`${id}-value`} className={LABEL}>{label}</label>
                {aside}
            </div>
            <div className="flex items-end justify-between gap-3 mt-1">
                <span className="flex items-baseline gap-2 font-display font-bold border-b-2 border-dashed border-line/50 focus-within:border-solid focus-within:border-handle">
                    <NumberField id={`${id}-value`} label={`${label} in ${unit}`} value={value} min={min} max={max} digits={digits} onChange={onChange} hug className="h-[4.5rem] max-desk:h-14 text-[5.25rem] max-desk:text-6xl" />
                    <span className="text-3xl select-none">{unit}</span>
                </span>
                <span className={`text-sm leading-snug text-right pb-1 ${MUTED}`}>
                    {notes.map((note, i) => <span key={i} className={`block ${i === 0 ? 'font-semibold text-fg' : ''}`}>{note}</span>)}
                </span>
            </div>
            {/* Ticks are inset by half the handle, so they line up with it. */}
            <svg aria-hidden="true" viewBox={`${min} 0 ${max - min} 14`} preserveAspectRatio="none" className="block w-[calc(100%-14px)] h-3.5 mx-[7px] mt-4 overflow-visible text-line/70">
                <path d={ticks} stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke" fill="none" />
            </svg>
            <input
                id={id}
                type="range"
                aria-label={label}
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={(e) => onChange(Number(e.target.value))}
                style={rangeFill(value, min, max)}
                className={`${RANGE} block mt-0.5`}
            />
        </div>
    );
}

/** A length in mm, shown and changed in the chosen unit. */
function Stepper({ id, label, value, min, max, onChange }: {
    id: string, label: string, value: number, min: number, max: number, onChange: (mm: number) => void
}) {
    const unit = useContext(UnitContext);
    const { inMM, digits, step } = UNITS[unit];
    const shown = inUnit(value, unit);
    const set = (v: number) => onChange(clamp(Number(v.toFixed(digits)) * inMM, min, max));
    return (
        <div>
            <label htmlFor={id} className={LABEL}>{label}</label>
            <div className="flex items-center justify-between border-b-[1.5px] border-line/70 focus-within:border-handle">
                <button type="button" aria-label={`Decrease ${label}`} onClick={() => set(shown - step)} disabled={value <= min} className={`${ICON_BUTTON} -ml-2`}>
                    <Minus className="w-4 h-4" />
                </button>
                <span className="flex items-baseline gap-1">
                    <NumberField id={id} value={shown} min={inUnit(min, unit, Math.ceil)} max={inUnit(max, unit, Math.floor)} digits={digits} onChange={set} hug className="h-11 text-3xl text-center" />
                    <span className="text-[15px] font-semibold select-none">{unit}</span>
                </span>
                <button type="button" aria-label={`Increase ${label}`} onClick={() => set(shown + step)} disabled={value >= max} className={`${ICON_BUTTON} -mr-2`}>
                    <Plus className="w-4 h-4" />
                </button>
            </div>
        </div>
    );
}

function Segmented<T extends string>({ label, value, options, onChange }: {
    label: string, value: T, options: { value: T, label: string }[], onChange: (v: T) => void
}) {
    return (
        <div role="group" aria-label={label} className="flex rounded-cut border-[1.5px] border-line/50">
            {options.map(({ value: option, label: text }) => (
                <button
                    key={option}
                    type="button"
                    aria-pressed={value === option}
                    onClick={() => onChange(option)}
                    className={`flex-1 h-10 text-[15px] font-semibold transition-colors ${FOCUS} ${value === option ? 'bg-chalk text-ink' : 'hover:bg-line/10'}`}
                >
                    {text}
                </button>
            ))}
        </div>
    );
}

function UnitSwitch({ value, onChange }: { value: Unit, onChange: (unit: Unit) => void }) {
    return (
        <div role="group" aria-label="Unit" className="flex shrink-0 rounded-cut border-[1.5px] border-line/50">
            {(['mm', 'in'] as const).map((unit) => (
                <button
                    key={unit}
                    type="button"
                    aria-pressed={value === unit}
                    aria-label={unit === 'mm' ? 'Millimetres' : 'Inches'}
                    onClick={() => onChange(unit)}
                    className={`h-7 w-9 touch:h-9 touch:w-11 text-sm font-semibold transition-colors ${FOCUS} ${value === unit ? 'bg-chalk text-ink' : 'hover:bg-line/10'}`}
                >
                    {unit}
                </button>
            ))}
        </div>
    );
}

/** Paper sizes drawn to a common scale, so the choice is visual. */
function PaperPicker({ value, onChange }: { value: PaperKey, onChange: (v: PaperKey) => void }) {
    const unit = useContext(UnitContext);
    return (
        <fieldset>
            <legend className={`w-full flex items-baseline justify-between mb-1.5 ${LABEL}`}>
                Paper size
                <span className={`text-sm font-normal ${MUTED}`}>{sizeText(PAPER_SIZES[value].width, PAPER_SIZES[value].height, unit)}</span>
            </legend>
            <div className="grid grid-cols-5 gap-1.5">
                {(Object.keys(PAPER_SIZES) as PaperKey[]).map((key) => {
                    const paper = PAPER_SIZES[key];
                    const active = key === value;
                    return (
                        <label
                            key={key}
                            title={sizeText(paper.width, paper.height, unit)}
                            className={`h-[4.25rem] flex flex-col items-center justify-end gap-1.5 pb-2 rounded-cut border-[1.5px] cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-fg
                                ${active ? 'border-handle bg-handle/15' : 'border-dashed border-line/45 hover:border-line/80 hover:bg-line/10'}`}
                        >
                            <input
                                type="radio"
                                name="paper-size"
                                value={key}
                                checked={active}
                                onChange={() => onChange(key)}
                                aria-label={`${paper.label}, ${sizeText(paper.width, paper.height, unit)}`}
                                className="sr-only"
                            />
                            <span
                                aria-hidden="true"
                                className={`border-[1.5px] border-white ${active ? 'bg-white' : ''}`}
                                style={{ width: paper.width * 0.075, height: paper.height * 0.075 }}
                            />
                            <span className="text-sm font-semibold leading-none whitespace-nowrap">{paper.short}</span>
                        </label>
                    );
                })}
            </div>
        </fieldset>
    );
}

/** Marks of a ruler: how far apart to number them, how finely to divide, and how long mark i is (0 to 1). */
const rulerMarks = (unit: Unit, mm: number) => {
    const major = unit === 'in' ? MM_PER_INCH : 10;
    const parts = unit === 'in'
        ? [16, 8, 4, 2].find((n) => major * mm / n >= 4) ?? 1
        : mm >= 3 ? 10 : mm >= 0.9 ? 2 : 1;
    const weight = (i: number) => (i % parts === 0 ? 1 : (i * 2) % parts === 0 ? 0.66 : unit === 'in' && (i * 4) % parts === 0 ? 0.5 : 0.33);
    return { major, parts, weight };
};

/** cm or inch ruler. `mark` highlights the span of the selected image. */
const SheetRuler = React.memo(function SheetRuler({ lengthMM, scale, vertical = false, markStart, markLength }: {
    lengthMM: number, scale: number, vertical?: boolean, markStart?: number, markLength?: number
}) {
    const mm = PX_PER_MM * scale;
    const { major, parts, weight } = rulerMarks(useContext(UnitContext), mm);
    const labelEvery = [1, 2, 5, 10].find((n) => n * major * mm >= 20) ?? 10;
    let ticks = '';
    const labels: number[] = [];
    for (let i = 0; i * major / parts <= lengthMM; i++) {
        const at = i * major / parts;
        const size = Math.round(weight(i) * 6);
        const pos = (at * mm).toFixed(2);
        ticks += vertical ? `M${RULER_PX} ${pos}h${-size}` : `M${pos} ${RULER_PX}v${-size}`;
        if (i % (labelEvery * parts) === 0 && i > 0 && (lengthMM - at) * mm > 6) labels.push(i / parts);
    }
    const length = lengthMM * mm;
    return (
        <svg
            aria-hidden="true"
            className="block text-chalk"
            width={vertical ? RULER_PX : length}
            height={vertical ? length : RULER_PX}
        >
            {markStart !== undefined && markLength !== undefined && (
                <rect
                    className="fill-handle/50"
                    {...(vertical
                        ? { x: 0, y: markStart * mm, width: RULER_PX, height: markLength * mm }
                        : { x: markStart * mm, y: 0, width: markLength * mm, height: RULER_PX })}
                />
            )}
            <path d={ticks} stroke="currentColor" strokeWidth={1} fill="none" />
            {labels.map((n) => (
                <text
                    key={n}
                    className="fill-current font-display font-semibold"
                    fontSize={12}
                    textAnchor="middle"
                    {...(vertical ? { x: 6, y: n * major * mm + 4 } : { x: n * major * mm, y: 10 })}
                >
                    {n}
                </text>
            ))}
        </svg>
    );
});

/** Marks along the edge of the steel ruler, true to the preview. */
function EdgeTicks({ scale }: { scale: number }) {
    const mm = PX_PER_MM * scale;
    const { major, parts, weight } = rulerMarks(useContext(UnitContext), mm);
    const span = major * (major === 10 ? 5 : 2); // the longest mark repeats every 5 cm or 2 inches
    let ticks = '';
    for (let i = 0; i * major / parts < span - 0.01; i++) ticks += `M${(i * major / parts * mm + 0.5).toFixed(2)} 0v${i === 0 ? 12 : Math.round(weight(i) * 9)}`;
    return (
        <svg aria-hidden="true" className="absolute top-0 left-3 w-[calc(100%-1.5rem)] h-3 text-ink">
            <defs>
                <pattern id="edge-ticks" width={span * mm} height={12} patternUnits="userSpaceOnUse">
                    <path d={ticks} stroke="currentColor" strokeWidth={1} />
                </pattern>
            </defs>
            <rect width="100%" height={12} fill="url(#edge-ticks)" />
        </svg>
    );
}

/** The cut mark and size tag of the selected photo, at a constant on-screen size. */
function CutMarks({ left, top, width, height, scale, scissors, text }: { left: number, top: number, width: number, height: number, scale: number, scissors: boolean, text: string }) {
    const w = width * PX_PER_MM * scale;
    const h = height * PX_PER_MM * scale;
    return (
        <div
            aria-hidden="true"
            className="no-print absolute pointer-events-none z-[31]"
            style={{ left: `${left}mm`, top: `${top}mm`, width: w, height: h, transform: `scale(${1 / scale})`, transformOrigin: 'top left' }}
        >
            {scissors && (
                <span className="absolute -top-3.5 -right-3.5 w-7 h-7 rounded-full bg-white text-[#C24E00] flex items-center justify-center">
                    <Scissors className="w-5 h-5" />
                </span>
            )}
            {w >= 120 && h >= 48 && (
                <span className="absolute left-2 bottom-2 px-2 py-1 bg-handle text-ink font-display text-lg leading-none font-bold tabular-nums whitespace-nowrap">
                    {text}
                </span>
            )}
        </div>
    );
}

/** Two things of different size, side by side. */
function CompareMark({ className = '' }: { className?: string }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="square" className={className}>
            <path d="M11 17H2V5h17v4" />
            <circle cx="17.5" cy="16.5" r="4.5" />
        </svg>
    );
}

/** The object drawn in mm, so it is true to size at whatever size it is shown. */
const ObjectDrawing = React.memo(function ObjectDrawing({ kind, className, style }: { kind: ObjectKind, className?: string, style?: React.CSSProperties }) {
    const { width: w, height: h } = OBJECTS[kind];
    const text = { textAnchor: 'middle' as const, className: 'font-display font-bold' };
    return (
        <svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`} className={`block ${className ?? ''}`} style={style}>
            {kind === 'card' && (
                <>
                    <rect width={w} height={h} rx={3.18} fill="#FF7A1A" />
                    <rect x={9} y={17} width={11.5} height={9} rx={1.4} fill="#D3DAD7" />
                    <path d="M9 35H58M9 42H37" stroke="#10201C" strokeOpacity={0.55} strokeWidth={2.6} />
                </>
            )}
            {kind === 'ruler' && (
                <>
                    <rect width={w} height={h} rx={1.5} fill="#F3D98B" fillOpacity={0.9} />
                    <path
                        d={Array.from({ length: 151 }, (_, mm) => `M${RULER_END_MM + mm} 0v${mm % 10 === 0 ? 7 : mm % 5 === 0 ? 5 : 3}`).join('')
                            + Array.from({ length: 97 }, (_, i) => `M${RULER_END_MM + i * MM_PER_INCH / 16} ${h}v${-(i % 16 === 0 ? 7 : i % 8 === 0 ? 5.5 : i % 4 === 0 ? 4 : i % 2 === 0 ? 3 : 2)}`).join('')}
                        stroke="#10201C"
                        strokeWidth={0.25}
                    />
                    {Array.from({ length: 16 }, (_, cm) => (
                        <text key={cm} x={RULER_END_MM + cm * 10} y={12} fontSize={5.5} fill="#10201C" {...text}>{cm}</text>
                    ))}
                    {Array.from({ length: 7 }, (_, inch) => (
                        <text key={inch} x={RULER_END_MM + inch * MM_PER_INCH} y={20} fontSize={5.5} fill="#10201C" {...text}>{inch}</text>
                    ))}
                    <text x={RULER_END_MM + 5} y={12} fontSize={3.5} fill="#10201C" {...text}>cm</text>
                    <text x={RULER_END_MM + 5} y={20} fontSize={3.5} fill="#10201C" {...text}>in</text>
                </>
            )}
            {kind === 'passport' && (
                <>
                    <rect width={w} height={h} fill="#fff" />
                    <rect x={0.5} y={0.5} width={w - 1} height={h - 1} fill="#CFE0EA" stroke="#5E6A64" strokeWidth={0.4} />
                    <path d="M4 44.5C4 34 11 31 17.5 31S31 34 31 44.5Z" fill="#4C6A7C" />
                    <ellipse cx={17.5} cy={19.5} rx={7.5} ry={9.5} fill="#4C6A7C" />
                </>
            )}
        </svg>
    );
});

/** List of things that can be laid on the sheet. */
function CompareMenu({ onSheet, onToggle, onClose }: {
    onSheet: PlacedObject[], onToggle: (kind: ObjectKind) => void, onClose: () => void
}) {
    const unit = useContext(UnitContext);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        ref.current?.querySelector<HTMLButtonElement>('[aria-pressed]')?.focus({ preventScroll: true });
        const onPointerDown = (e: PointerEvent) => {
            const target = e.target as Element;
            // The Compare button closes the menu by itself.
            if (!ref.current?.contains(target) && !target.closest('[data-compare-button]')) onClose();
        };
        window.addEventListener('pointerdown', onPointerDown);
        return () => window.removeEventListener('pointerdown', onPointerDown);
    }, [onClose]);
    return (
        <div
            ref={ref}
            id="compare-menu"
            role="group"
            aria-label="Compare with a real object"
            className="no-print absolute z-50 right-3 bottom-[4.5rem] desk:bottom-auto desk:top-2 desk:right-5 w-[min(19rem,calc(100%-1.5rem))] max-h-[calc(100%-5.25rem)] desk:max-h-[calc(100%-1rem)] overflow-y-auto rounded-cut bg-panel text-fg shadow-[4px_5px_0_rgb(0_0_0/.3)] border border-line/30"
        >
            <div className="px-4 pt-4 pb-2">
                <p className="font-display text-2xl leading-none font-bold">Compare size</p>
                <p className={`mt-1.5 text-[15px] leading-snug ${MUTED}`}>Put one on the sheet, then drag it next to a photo. It never prints.</p>
            </div>
            <ul className="pb-2">
                {(Object.keys(OBJECTS) as ObjectKind[]).map((kind) => {
                    const { label, width, height } = OBJECTS[kind];
                    const on = onSheet.some((o) => o.kind === kind);
                    const fit = Math.min(48 / width, 32 / height);
                    return (
                        <li key={kind}>
                            <button
                                type="button"
                                aria-pressed={on}
                                onClick={() => onToggle(kind)}
                                className={`w-full min-h-[3.25rem] px-4 py-1.5 flex items-center gap-3 text-left hover:bg-line/10 transition-colors ${FOCUS} focus-visible:ring-inset`}
                            >
                                <span className="w-12 shrink-0 flex justify-center">
                                    <ObjectDrawing kind={kind} style={{ width: width * fit, height: height * fit }} />
                                </span>
                                <span className="flex-1 min-w-0">
                                    <span className="block text-[15px] leading-tight font-semibold">{label}</span>
                                    <span className={`block text-sm ${MUTED}`}>{objectText(kind, unit)}</span>
                                </span>
                                <span className={`text-[15px] font-bold ${on ? '' : 'text-accent'}`}>{on ? 'Remove' : 'Add'}</span>
                            </button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 3;

/** Has the browser itself zoomed the page in? Then a pinch must be able to undo that. */
const pageIsZoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;

/** How close to the edge of the preview a drag starts to scroll it, in px. */
const DRAG_SCROLL_PX = 40;

/** A real-life object lying on a sheet. Drag it, or move it with the arrow keys. */
function SheetObject({ object, mm, pageWidth, pageHeight, active, scrollRef, onActivate, onMove, onTurn, onRemove }: {
    object: PlacedObject,
    /** Screen pixels per mm of paper. */
    mm: number,
    pageWidth: number,
    pageHeight: number,
    active: boolean,
    scrollRef: React.RefObject<HTMLDivElement>,
    onActivate: () => void,
    /** New top left corner. It may lie over another sheet: the parent sorts that out. */
    onMove: (x: number, y: number) => void,
    onTurn: () => void,
    onRemove: () => void,
}) {
    const { label, tag } = OBJECTS[object.kind];
    const unit = useContext(UnitContext);
    const { width, height } = objectSize(object);
    // Kept here while dragging, so the sheets do not re-render on every move.
    const [dragged, setDragged] = useState<{ x: number, y: number } | null>(null);
    const drag = useRef<{ startX: number, startY: number, x: number, y: number, frame: number } | null>(null);
    useEffect(() => {
        const stop = () => {
            if (drag.current) cancelAnimationFrame(drag.current.frame);
            drag.current = null;
        };
        // A second finger makes it a pinch: put the object back.
        const onTouchStart = (e: TouchEvent) => {
            if (e.touches.length < 2 || !drag.current) return;
            stop();
            setDragged(null);
        };
        window.addEventListener('touchstart', onTouchStart, { passive: true });
        return () => {
            stop();
            window.removeEventListener('touchstart', onTouchStart);
        };
    }, []);

    const { x, y } = dragged ?? object;

    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || drag.current) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        onActivate();
        const scroller = scrollRef.current;
        // Measured in the scrolled content, so scrolling mid-drag keeps the object under the finger.
        const startX = e.clientX + (scroller?.scrollLeft ?? 0);
        const startY = e.clientY + (scroller?.scrollTop ?? 0);
        const state = { startX, startY, x: e.clientX, y: e.clientY, frame: 0 };
        drag.current = state;
        const step = () => {
            if (scroller) {
                const box = scroller.getBoundingClientRect();
                const pull = (at: number, from: number, to: number) => (
                    at < from + DRAG_SCROLL_PX ? Math.max(-12, (at - from - DRAG_SCROLL_PX) / 4)
                        : at > to - DRAG_SCROLL_PX ? Math.min(12, (at - to + DRAG_SCROLL_PX) / 4) : 0
                );
                const moved = Math.hypot(state.x + scroller.scrollLeft - startX, state.y + scroller.scrollTop - startY) > 3;
                if (moved) {
                    scroller.scrollLeft += pull(state.x, box.left, box.right);
                    scroller.scrollTop += pull(state.y, box.top, box.bottom);
                }
            }
            setDragged(position());
            state.frame = requestAnimationFrame(step);
        };
        state.frame = requestAnimationFrame(step);
    };
    const position = () => {
        const { startX, startY, x: atX, y: atY } = drag.current!;
        return {
            x: object.x + (atX + (scrollRef.current?.scrollLeft ?? 0) - startX) / mm,
            y: object.y + (atY + (scrollRef.current?.scrollTop ?? 0) - startY) / mm,
        };
    };
    const onPointerMove = (e: React.PointerEvent) => {
        if (!drag.current) return;
        drag.current.x = e.clientX;
        drag.current.y = e.clientY;
    };
    const endDrag = (e: React.PointerEvent, keep: boolean) => {
        if (!drag.current) return;
        if (keep) onPointerMove(e);
        cancelAnimationFrame(drag.current.frame);
        const to = position();
        drag.current = null;
        setDragged(null);
        if (keep) onMove(to.x, to.y);
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        const step = e.shiftKey ? 10 : 1;
        const by: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
        };
        if (by[e.key]) onMove(object.x + by[e.key][0], object.y + by[e.key][1]);
        else if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey) onTurn();
        else if (e.key === 'Delete' || e.key === 'Backspace') onRemove();
        else return;
        e.preventDefault();
        e.stopPropagation(); // Delete would also remove the selected photo
    };

    const turn = object.turned ? { width: height * mm, height: width * mm, transform: `translate(${width * mm}px) rotate(90deg)`, transformOrigin: 'top left' } : { width: '100%', height: '100%' };
    // The controls go under the object, or over it near the end of the sheet.
    const barWidth = 80;
    const below = (y + height) * mm + 52 < pageHeight * mm + 24;
    return (
        <div onClick={(e) => e.stopPropagation()} className="no-print">
            <div
                role="button"
                tabIndex={0}
                aria-label={`${label}, ${objectText(object.kind, unit)}. Drag to move. Arrow keys move it, R turns it, Delete removes it.`}
                data-object={object.kind}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={(e) => endDrag(e, true)}
                onPointerCancel={(e) => endDrag(e, false)}
                onFocus={onActivate}
                onKeyDown={onKeyDown}
                className={`sheet-object absolute touch-none select-none ${dragged ? 'cursor-grabbing z-[42] is-dragged' : `cursor-grab ${active ? 'z-[41]' : 'z-40'}`} ${active ? 'is-active' : ''}`}
                style={{ left: x * mm, top: y * mm, width: width * mm, height: height * mm }}
            >
                <ObjectDrawing kind={object.kind} style={turn} />
            </div>
            {active && !dragged && (
                <div
                    className="on-paper absolute z-[43] h-10 flex items-center justify-center bg-white text-fg shadow-[3px_4px_0_rgb(0_0_0/.25)]"
                    style={{
                        width: barWidth,
                        left: clamp((x + width / 2) * mm - barWidth / 2, 0, Math.max(0, pageWidth * mm - barWidth)),
                        top: below ? (y + height) * mm + 10 : y * mm - 50,
                    }}
                >
                    <button type="button" onClick={onTurn} aria-label={`Turn ${tag}`} title="Turn" className={ICON_BUTTON}>
                        <RotateCw className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={onRemove} aria-label={`Remove ${tag}`} title="Remove" className={ICON_BUTTON}>
                        <X className="w-5 h-5" />
                    </button>
                </div>
            )}
        </div>
    );
}

function FillerTag() {
    return <span className="shrink-0 px-1.5 py-1 rounded-[2px] bg-chalk text-ink border border-ink/40 text-xs leading-none font-semibold">Filler</span>;
}

/** Where a photo is or was on a sheet, in mm from the corner of the paper. */
interface Lying extends Rect {
    page: number;
    rotated: boolean;
}

const MOVE: KeyframeAnimationOptions = { duration: 480, easing: 'cubic-bezier(.3, 0, .2, 1)' };
const canMove = () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A filler lying on the mat. It slides there from the place it had on the sheet. */
function AsideSticker({ image, from, to, mm, selected, onSelect }: {
    image: BinImage, from: Lying, to: Rect, mm: number, selected: boolean,
    onSelect: (e: React.MouseEvent) => void
}) {
    const ref = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (!canMove()) return;
        const x = (from.x + from.width / 2 - to.x - to.width / 2) * mm;
        const y = (from.y + from.height / 2 - to.y - to.height / 2) * mm;
        const animation = ref.current?.animate([
            { transform: `translate(${x}px, ${y}px) scale(${from.width / to.width})` },
            { transform: 'rotate(3deg)' },
        ], MOVE);
        return () => animation?.cancel();
        // Only when it leaves the sheet, not when it shifts on the mat.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const [width, height] = [to.width * mm, to.height * mm];
    return (
        <button
            ref={ref}
            type="button"
            onClick={(e) => { e.stopPropagation(); onSelect(e); }}
            aria-label={`${image.name}, does not fit on the sheet`}
            aria-pressed={selected}
            title={`${image.name} does not fit any more`}
            data-aside={image.id}
            className={`aside-sticker absolute z-[34] rotate-3 ${selected ? 'is-selected' : ''}`}
            style={{ left: to.x * mm, top: to.y * mm, width, height }}
        >
            <img
                src={image.src}
                alt=""
                draggable={false}
                className="absolute top-1/2 left-1/2 max-w-none object-cover"
                style={{
                    width: from.rotated ? height : width,
                    height: from.rotated ? width : height,
                    transform: `translate(-50%, -50%)${from.rotated ? ' rotate(90deg)' : ''}`,
                }}
            />
            {width >= 100 && <span className="absolute top-1 left-1 flex"><FillerTag /></span>}
        </button>
    );
}

/** Fillers that no longer fit, on the mat beside the sheet they were on. */
function SetAside({ images, lying, mm, paper, scrollRef, selectedIds, onSelect, onPlaced }: {
    images: BinImage[], lying: (img: BinImage) => Lying, mm: number, paper: Size,
    scrollRef: React.RefObject<HTMLDivElement>, selectedIds: string[],
    onSelect: (id: string, e: React.MouseEvent) => void,
    onPlaced: (id: string, at: Rect) => void
}) {
    const ref = useRef<HTMLDivElement>(null);
    /** Free mat on both sides of the sheet, in px. */
    const [room, setRoom] = useState<{ left: number, right: number } | null>(null);
    // After every render: zoom, window size and the number of sheets all change it.
    useLayoutEffect(() => {
        const sheet = ref.current?.parentElement;
        const view = scrollRef.current;
        if (!sheet || !view) return;
        const box = sheet.getBoundingClientRect();
        const edge = view.getBoundingClientRect();
        let left = edge.left;
        let right = edge.left + view.clientWidth;
        view.querySelectorAll('.page-block').forEach((other) => {
            const next = other.getBoundingClientRect();
            if (other === sheet || next.bottom <= box.top || next.top >= box.bottom) return;
            if (next.left >= box.right) right = Math.min(right, next.left - RULER_PX);
            else left = Math.max(left, next.right);
        });
        const now = { left: Math.round(box.left - RULER_PX - left), right: Math.round(right - box.right) };
        setRoom((prev) => (prev && prev.left === now.left && prev.right === now.right ? prev : now));
    });

    const margin = 12;
    const spots: { image: BinImage, from: Lying, to: Rect }[] = [];
    if (room) {
        const items = images.map((image) => ({ image, from: lying(image) })).sort((a, b) => a.from.y - b.from.y);
        const widest = Math.max(...items.map(({ from }) => from.width)) * mm;
        const onRight = room.right >= Math.min(widest + margin * 2, room.left);
        const free = onRight ? room.right : room.left;
        // As big as it was on the sheet, if there is room for that. On a narrow
        // screen it stays big enough to recognise and hangs over the edge of the sheet.
        const tall = items.reduce((sum, { from }) => sum + from.height * mm + margin, 0);
        const shrink = Math.min(1, paper.height * mm / tall);
        let below = 0;
        for (const { image, from } of items) {
            const fit = Math.min(shrink, Math.max(free - margin * 2, 60) / (from.width * mm));
            const [width, height] = [from.width * fit, from.height * fit];
            const outside = free >= width * mm + margin;
            const beside = outside ? margin : free - width * mm - 4; // px from the edge of the sheet
            const x = onRight ? paper.width + beside / mm : -width - (beside + RULER_PX) / mm;
            const y = Math.max(below, from.y + (from.height - height) / 2);
            below = y + height + margin / mm;
            spots.push({ image, from, to: { x, y, width, height } });
        }
        // Do not run past the end of the sheet.
        const over = below - margin / mm - paper.height;
        if (over > 0) {
            let end = paper.height;
            for (const { to } of [...spots].reverse()) {
                to.y = Math.max(0, Math.min(to.y, end - to.height));
                end = to.y - margin / mm;
            }
        }
    }
    useEffect(() => spots.forEach(({ image, to }) => onPlaced(image.id, to)));

    return (
        <div ref={ref} className="no-print contents">
            {spots.map(({ image, from, to }) => (
                <AsideSticker
                    key={image.id}
                    image={image}
                    from={from}
                    to={to}
                    mm={mm}
                    selected={selectedIds.includes(image.id)}
                    onSelect={(e) => onSelect(image.id, e)}
                />
            ))}
        </div>
    );
}

/** An empty space on a sheet: click it, or drop a file on it, to add a photo that fits. */
function SpaceButton({ space, left, top, mm, onPick, onDropFiles }: {
    space: Space, left: number, top: number, /** Screen pixels per mm of paper. */ mm: number,
    onPick: () => void, onDropFiles: (files: FileList) => void
}) {
    const text = sizeText(space.width, space.height, useContext(UnitContext));
    const [width, height] = [space.width * mm, space.height * mm];
    return (
        <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onPick(); }}
            onDrop={(e) => {
                if (!e.dataTransfer.types.includes('Files')) return;
                e.preventDefault();
                e.stopPropagation(); // or it is added as an ordinary photo too
                onDropFiles(e.dataTransfer.files);
            }}
            aria-label={`Add a photo to the empty space on sheet ${space.page + 1}, ${text}`}
            title={`Add a photo that fits here (up to ${text})`}
            className="space-button no-print absolute z-[32] flex flex-col items-center justify-center gap-1 overflow-hidden text-ink"
            style={{ left: left * mm, top: top * mm, width, height }}
        >
            <Plus className="w-6 h-6 shrink-0 text-[#C24E00]" strokeWidth={2.5} aria-hidden="true" />
            {width >= 84 && height >= 56 && <span className="font-display text-lg leading-none font-bold">Add photo</span>}
            {width >= 104 && height >= 84 && <span className="text-sm leading-none tabular-nums">{text}</span>}
        </button>
    );
}

/** Printed in the bottom margin, so the real print size can be measured. */
function CheckLine({ left, top }: { left: number, top: number }) {
    const { length, tick, text } = CHECK_LINE[useContext(UnitContext)];
    const count = Math.round(length / tick);
    const ticks = Array.from({ length: count + 1 }, (_, i) => {
        const end = i === 0 || i === count;
        return `M${i * tick} ${end ? 0 : 1}V${end ? 4 : 3}`;
    }).join('');
    return (
        <svg
            className="check-line absolute overflow-visible"
            role="img"
            aria-label={`${text} check line`}
            viewBox="0 0 80 4"
            style={{ left: `${left}mm`, top: `${top}mm`, width: '80mm', height: '4mm' }}
        >
            <path d={`M0 2H${length}${ticks}`} stroke="#18181b" strokeWidth={0.2} fill="none" />
            <text x={length + 2} y={2.9} fontSize={2.6} fill="#18181b">This line is {text}</text>
        </svg>
    );
}

function Modal({ open, onClose, title, className = '', children }: {
    open: boolean, onClose: () => void, title: string, className?: string, children: React.ReactNode
}) {
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const dialog = ref.current;
        if (!dialog) return;
        if (open && !dialog.open) dialog.showModal();
        if (!open && dialog.open) dialog.close();
    }, [open]);
    return (
        <dialog
            ref={ref}
            aria-label={title}
            onClose={onClose}
            onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
            className={`no-print w-[calc(100vw-1.5rem)] max-w-none max-h-[calc(100dvh-1.5rem)] rounded-[4px] border border-line/40 bg-panel text-fg shadow-2xl backdrop:bg-black/60 ${className}`}
        >
            {open && children}
        </dialog>
    );
}

const PRIMARY = `h-11 px-5 rounded-cut bg-handle hover:bg-[#FF9040] text-ink font-display text-[1.375rem] leading-none font-bold flex items-center justify-center gap-2 transition-colors disabled:bg-line/15 disabled:text-mute disabled:cursor-not-allowed focus-visible:ring-offset-2 focus-visible:ring-offset-panel ${FOCUS}`;
const SECONDARY = `h-11 px-4 rounded-cut border-[1.5px] border-line/50 text-[15px] font-semibold text-fg hover:bg-line/10 flex items-center justify-center gap-2 transition-colors ${FOCUS}`;

/** What to hold against the screen, and how. */
const MATCH_WITH: { kind: Exclude<ObjectKind, 'passport'>, label: string, how: string, noun: string }[] = [
    { kind: 'card', label: 'Card', how: 'Hold a bank card sideways, flat on the drawing. A student ID works too if it is the size of a bank card.', noun: 'card' },
    { kind: 'ruler', label: 'Ruler', how: 'Hold any ruler against the cm or inch marks, with the zeros lined up.', noun: 'ruler' },
];

/**
 * Browsers cannot know how big a screen physically is, so the user matches a
 * drawing to a real object. The controls sit above the outline: they stay put
 * while it grows, and stay reachable while the object is held over it.
 */
function CalibrateScreen({ initial, onSave, onCancel }: { initial: number, onSave: (pxPerMM: number) => void, onCancel: () => void }) {
    const [pxPerMM, setPxPerMM] = useState(initial);
    const [areaWidth, setAreaWidth] = useState(Infinity);
    const [kind, setKind] = useState<ObjectKind>('card');
    const areaRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const update = () => setAreaWidth(areaRef.current?.clientWidth ?? Infinity);
        update();
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);
    const { how, noun } = MATCH_WITH.find((m) => m.kind === kind)!;
    const { width, height } = OBJECTS[kind];
    const cut = width * pxPerMM > areaWidth;
    const set = (v: number) => setPxPerMM(clamp(v, 2.5, 8));
    return (
        <div className="flex flex-col land:flex-row">
            <div className="contents land:block land:w-72 land:shrink-0">
                <div className="px-5 pt-5 space-y-3">
                    <h2 className="font-display text-3xl leading-none font-bold">Match your screen</h2>
                    <Segmented
                        label="Match with"
                        value={kind}
                        onChange={setKind}
                        options={MATCH_WITH.map(({ kind: value, label }) => ({ value: value as ObjectKind, label }))}
                    />
                    <p className={`text-base leading-snug ${MUTED}`}>
                        {how} Move the slider until{' '}
                        {kind === 'ruler' ? 'every mark lines up.' : `the drawing is exactly as ${cut ? 'tall' : 'big'} as your ${noun}.`}
                    </p>
                </div>
                {/* Sticky, so on short phones the whole card and the slider fit together. */}
                <div className="sticky top-0 z-10 bg-panel px-5 pt-2 pb-4 space-y-2">
                    <div className="flex items-center gap-1 -mx-2">
                        <button type="button" onClick={() => set(pxPerMM * 0.995)} aria-label="Drawing slightly smaller" className={ICON_BUTTON}>
                            <Minus className="w-4 h-4" />
                        </button>
                        <input type="range" aria-label="Drawing size" min={2.5} max={8} step={0.01} value={pxPerMM} onChange={(e) => set(Number(e.target.value))} style={rangeFill(pxPerMM, 2.5, 8)} className={`${RANGE} min-w-0 flex-1`} />
                        <button type="button" onClick={() => set(pxPerMM * 1.005)} aria-label="Drawing slightly bigger" className={ICON_BUTTON}>
                            <Plus className="w-4 h-4" />
                        </button>
                    </div>
                    <div className="flex gap-2">
                        <button type="button" onClick={onCancel} className={SECONDARY}>Cancel</button>
                        <button type="button" onClick={() => onSave(pxPerMM)} className={`${PRIMARY} flex-1`}>It matches</button>
                    </div>
                </div>
            </div>
            {/* A ruler too long for the screen keeps its zero in sight. */}
            <div ref={areaRef} className={`flex-1 min-w-0 overflow-hidden flex items-center py-4 bg-mat ${cut && kind === 'ruler' ? 'justify-start' : 'justify-center'}`}>
                <div data-testid="card" className="relative shrink-0" style={{ width: width * pxPerMM, height: height * pxPerMM }}>
                    <ObjectDrawing kind={kind} className="w-full h-full" />
                </div>
            </div>
        </div>
    );
}

/** --- MAIN APP --------------------------------------------------------- */

export default function PrintNest() {
    const [images, setImages] = useState<BinImage[]>([]);

    // Settings
    const [paperSize, setPaperSize] = useState<PaperKey>('A4');
    const [margin, setMargin] = useState(10); // mm
    const [gap, setGap] = useState(2); // mm
    const [allowRotation, setAllowRotation] = useState(true);
    const [sortStrategy, setSortStrategy] = useState<'smart' | 'manual'>('smart');

    // Scaling
    const [useUniformSize, setUseUniformSize] = useState(true);
    const [targetSize, setTargetSize] = useState(85); // mm
    const [globalScale, setGlobalScale] = useState(100); // %

    // Selection & UI State
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    /** Set while exactly one photo is selected. */
    const selectedImageId = selectedIds.length === 1 ? selectedIds[0] : null;
    const [activeTab, setActiveTab] = useState<Tab>('settings');
    const [showMobilePanel, setShowMobilePanel] = useState(false);
    const [isDraggingFile, setIsDraggingFile] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [notice, setNotice] = useState<{ text: string, canUndo: boolean } | null>(null);
    const [dragIndex, setDragIndex] = useState<number | null>(null);

    // Theme
    const [theme, setTheme] = useState<Theme>(() => {
        try {
            const saved = localStorage.getItem(THEME_KEY);
            return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
        } catch {
            return 'system';
        }
    });

    // Real-size view: device pixels per mm, so browser zoom does not break it.
    const [screenPxPerMM, setScreenPxPerMM] = useState<number | null>(() => {
        const saved = Number(readStored(SCREEN_KEY));
        return saved > 0 && Number.isFinite(saved) ? saved : null;
    });
    const [pixelRatio, setPixelRatio] = useState(() => window.devicePixelRatio || 1);
    const [dialog, setDialog] = useState<'calibrate' | 'print' | null>(null);
    const [remindBeforePrint, setRemindBeforePrint] = useState(() => readStored(REMIND_KEY) !== 'off');
    const [unit, setUnit] = useState<Unit>(() => (readStored(UNIT_KEY) === 'in' ? 'in' : 'mm'));
    const { inMM, digits, step, bigStep } = UNITS[unit];
    const size = (w: number, h: number) => sizeText(w, h, unit);
    const [showSpaces, setShowSpaces] = useState(() => readStored(SPACES_KEY) === 'on');
    /** The space that the next picked photo is meant for. */
    const pickForRef = useRef<Space | null>(null);
    const [checkLine, setCheckLine] = useState(() => readStored(CHECK_LINE_KEY) === 'on');

    // Real-life objects lying on the sheets to compare with (never printed)
    const [objects, setObjects] = useState<PlacedObject[]>([]);
    const [activeObject, setActiveObject] = useState<ObjectKind | null>(null);
    const [compareOpen, setCompareOpen] = useState(false);
    const closeCompare = useCallback(() => setCompareOpen(false), []);

    // Preview zoom
    const [fitMode, setFitMode] = useState<FitMode>('page');
    const [zoom, setZoom] = useState(1);
    const [fitScale, setFitScale] = useState({ page: 1, width: 1 });

    const scrollRef = useRef<HTMLDivElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const dragItem = useRef<number | null>(null);
    const dragOverItem = useRef<number | null>(null);
    const imagesRef = useRef<BinImage[]>(images);
    imagesRef.current = images;
    // Removed images whose blobs stay alive until the undo window closes.
    const trashRef = useRef<RemovedImage[]>([]);

    const currentPaper = PAPER_SIZES[paperSize];
    const maxMargin = Math.max(0, Math.floor((Math.min(currentPaper.width, currentPaper.height) - MIN_PRINTABLE_MM) / 2));
    const maxTargetSize = Math.max(20, Math.floor(Math.max(currentPaper.width, currentPaper.height) - margin * 2));

    // --- KEEP SETTINGS VALID WHEN PAPER CHANGES ---
    useEffect(() => {
        setMargin((m) => clamp(m, 0, maxMargin));
    }, [maxMargin]);

    useEffect(() => {
        setTargetSize((t) => clamp(t, 20, maxTargetSize));
    }, [maxTargetSize]);

    // --- THEME ---
    useEffect(() => {
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const apply = () => {
            const dark = theme === 'dark' || (theme === 'system' && media.matches);
            document.documentElement.classList.toggle('dark', dark);
            document.querySelector('meta[name="theme-color"]')?.setAttribute('content', PANEL_HEX[dark ? 'dark' : 'light']);
        };
        apply();
        try {
            localStorage.setItem(THEME_KEY, theme);
        } catch {
            /* private mode: theme just will not persist */
        }
        media.addEventListener('change', apply);
        return () => media.removeEventListener('change', apply);
    }, [theme]);

    // --- NOTICES + UNDO ---
    const emptyTrash = useCallback(() => {
        trashRef.current.forEach(({ image }) => URL.revokeObjectURL(image.src));
        trashRef.current = [];
    }, []);

    const notify = useCallback((text: string, removed: RemovedImage[] = []) => {
        emptyTrash();
        trashRef.current = removed;
        setNotice({ text, canUndo: removed.length > 0 });
    }, [emptyTrash]);

    const dismissNotice = useCallback(() => {
        emptyTrash();
        setNotice(null);
    }, [emptyTrash]);

    const undoRemove = () => {
        const removed = trashRef.current;
        trashRef.current = [];
        setNotice(null);
        setImages((prev) => {
            const next = [...prev];
            removed.forEach(({ image, index }) => next.splice(Math.min(index, next.length), 0, image));
            return next;
        });
    };

    useEffect(() => {
        if (!notice) return;
        const timer = window.setTimeout(dismissNotice, notice.canUndo ? 8000 : 4000);
        return () => window.clearTimeout(timer);
    }, [notice, dismissNotice]);

    // --- REVOKE OBJECT URLS ON UNMOUNT (avoids leaking blobs) ---
    useEffect(() => {
        return () => {
            imagesRef.current.forEach((img) => URL.revokeObjectURL(img.src));
            emptyTrash();
        };
    }, [emptyTrash]);

    // --- RESPONSIVE PREVIEW SCALE ---
    // Measured from the real preview area, so the sheet re-fits whenever the
    // window, the paper or the mobile panel changes size.
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;

        const update = () => {
            const style = getComputedStyle(el);
            const width = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - RULER_PX;
            const height = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - SHEET_LABEL_PX - RULER_PX;
            if (width <= 0) return;
            const byWidth = width / (currentPaper.width * PX_PER_MM);
            const byHeight = height / (currentPaper.height * PX_PER_MM);
            setFitScale({
                page: clamp(Math.min(byWidth, byHeight), 0.08, 1),
                width: clamp(byWidth, 0.08, 1),
            });
        };

        update();
        const observer = new ResizeObserver(update);
        observer.observe(el);
        return () => observer.disconnect();
    }, [currentPaper.width, currentPaper.height]);

    useEffect(() => {
        const update = () => setPixelRatio(window.devicePixelRatio || 1);
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);

    useEffect(() => writeStored(REMIND_KEY, remindBeforePrint ? 'on' : 'off'), [remindBeforePrint]);
    useEffect(() => writeStored(UNIT_KEY, unit), [unit]);
    useEffect(() => writeStored(SPACES_KEY, showSpaces ? 'on' : 'off'), [showSpaces]);
    useEffect(() => writeStored(CHECK_LINE_KEY, checkLine ? 'on' : 'off'), [checkLine]);

    const realScale = screenPxPerMM ? screenPxPerMM / pixelRatio / PX_PER_MM : 1;
    const previewScale = fitMode === 'real' ? realScale : fitMode ? fitScale[fitMode] : zoom;

    // Pinching zooms the sheets, not the page, and keeps the spot under the
    // fingers where it is. A trackpad pinch arrives as Ctrl + wheel, or as
    // gesture events in Safari on a Mac.
    const anchorRef = useRef<{ page: number, across: number, down: number, x: number, y: number } | null>(null);
    const liveRef = useRef({ scale: 1, canZoom: false });
    liveRef.current = { scale: previewScale, canZoom: images.length > 0 && !dialog };

    // Before alignMat, which has to see the final scroll position.
    useLayoutEffect(() => {
        const el = scrollRef.current;
        const anchor = anchorRef.current;
        const sheet = anchor && el?.querySelectorAll('.page-block')[anchor.page]?.getBoundingClientRect();
        if (!el || !anchor || !sheet) return;
        el.scrollLeft += sheet.left + anchor.across * sheet.width - anchor.x;
        el.scrollTop += sheet.top + anchor.down * sheet.height - anchor.y;
    }, [previewScale]);

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        type Anchor = NonNullable<typeof anchorRef.current>;
        let pending: { scale: number, anchor: Anchor | null } | null = null;
        let frame = 0;

        /** The spot of the nearest sheet at x, y on the screen. */
        const anchorAt = (x: number, y: number): Anchor | null => {
            let nearest: Anchor | null = null;
            let least = Infinity;
            el.querySelectorAll('.page-block').forEach((block, page) => {
                const box = block.getBoundingClientRect();
                const away = Math.hypot(x - clamp(x, box.left, box.right), y - clamp(y, box.top, box.bottom));
                if (away >= least) return;
                least = away;
                nearest = { page, across: (x - box.left) / box.width, down: (y - box.top) / box.height, x, y };
            });
            return nearest;
        };
        // From outside the preview: zoom around its middle.
        const anchorFor = (x: number, y: number) => {
            const box = el.getBoundingClientRect();
            const inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
            return inside ? anchorAt(x, y) : anchorAt((box.left + box.right) / 2, (box.top + box.bottom) / 2);
        };
        // At most once a frame: a trackpad sends far more events than that.
        const zoomTo = (scale: number, anchor: Anchor | null) => {
            pending = { scale: clamp(scale, MIN_ZOOM, MAX_ZOOM), anchor };
            frame ||= requestAnimationFrame(() => {
                frame = 0;
                const next = pending!;
                pending = null;
                if (!liveRef.current.canZoom || next.scale === liveRef.current.scale) return;
                anchorRef.current = next.anchor;
                setFitMode(null);
                setZoom(next.scale);
            });
        };
        const scaleNow = () => pending?.scale ?? liveRef.current.scale;

        // One pinch is many wheel events. They share an anchor: a sheet that still
        // fits is centred, so its spot slides away and has to be brought back.
        let wheel: { x: number, y: number, time: number, anchor: Anchor | null } | null = null;
        const onWheel = (e: WheelEvent) => {
            if (!e.ctrlKey) wheel = null;
            if (!e.ctrlKey || (pageIsZoomed() && e.deltaY > 0)) return;
            e.preventDefault();
            if (!liveRef.current.canZoom) return;
            const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
            // A notch of a mouse wheel is a far bigger step than a trackpad's.
            const { clientX: x, clientY: y, timeStamp: time } = e;
            const same = wheel && time - wheel.time < 300 && Math.hypot(x - wheel.x, y - wheel.y) < 4;
            wheel = same ? { ...wheel!, time } : { x, y, time, anchor: anchorFor(x, y) };
            zoomTo(scaleNow() * Math.exp(-clamp(delta, -20, 20) / 100), wheel.anchor);
        };

        let pinch: { distance: number, scale: number, anchor: Anchor | null } | null = null;
        const fingers = ({ touches: [a, b] }: TouchEvent) => ({
            distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
            x: (a.clientX + b.clientX) / 2,
            y: (a.clientY + b.clientY) / 2,
        });
        const onTouchStart = (e: TouchEvent) => {
            pinch = null;
            if (e.touches.length !== 2 || !liveRef.current.canZoom || pageIsZoomed()) return;
            const { distance, x, y } = fingers(e);
            pinch = { distance, scale: scaleNow(), anchor: anchorAt(x, y) };
        };
        const onTouchMove = (e: TouchEvent) => {
            if (!pinch || e.touches.length !== 2) return;
            if (e.cancelable) e.preventDefault();
            const { distance, x, y } = fingers(e);
            zoomTo(pinch.scale * distance / pinch.distance, pinch.anchor && { ...pinch.anchor, x, y });
        };
        const onTouchEnd = () => { pinch = null; };

        type GestureEvent = MouseEvent & { scale: number };
        let gestureFrom = 1;
        const onGesture = (event: Event) => {
            if (pageIsZoomed()) return;
            event.preventDefault();
            // On iPhones and iPads the touch events above do the work.
            if (navigator.maxTouchPoints > 0 || !liveRef.current.canZoom) return;
            const e = event as GestureEvent;
            if (e.type === 'gesturestart') gestureFrom = scaleNow();
            else zoomTo(gestureFrom * e.scale, anchorFor(e.clientX, e.clientY));
        };

        // CSS stops touch browsers from zooming the page, unless it already is zoomed.
        const onPageZoom = () => document.documentElement.classList.toggle('page-zoomed', pageIsZoomed());
        onPageZoom();

        const active = { passive: false };
        window.addEventListener('wheel', onWheel, active);
        window.addEventListener('gesturestart', onGesture, active);
        window.addEventListener('gesturechange', onGesture, active);
        el.addEventListener('touchstart', onTouchStart, { passive: true });
        el.addEventListener('touchmove', onTouchMove, active);
        el.addEventListener('touchend', onTouchEnd);
        el.addEventListener('touchcancel', onTouchEnd);
        window.visualViewport?.addEventListener('resize', onPageZoom);
        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener('wheel', onWheel);
            window.removeEventListener('gesturestart', onGesture);
            window.removeEventListener('gesturechange', onGesture);
            el.removeEventListener('touchstart', onTouchStart);
            el.removeEventListener('touchmove', onTouchMove);
            el.removeEventListener('touchend', onTouchEnd);
            el.removeEventListener('touchcancel', onTouchEnd);
            window.visualViewport?.removeEventListener('resize', onPageZoom);
        };
    }, []);

    const showRealSize = () => {
        if (screenPxPerMM) setFitMode('real');
        else setDialog('calibrate');
    };

    const saveCalibration = (cssPxPerMM: number) => {
        const physical = cssPxPerMM * pixelRatio;
        setScreenPxPerMM(physical);
        writeStored(SCREEN_KEY, String(physical));
        setDialog(null);
        setFitMode('real');
    };

    // Line the mat's grid up with the corner of the first sheet. The grid on
    // the scroll surface moves with the sheet by itself; the one on the stage
    // behind it only shows in the scrollbar gutters and has to be told.
    const alignMat = useCallback(() => {
        const el = scrollRef.current;
        const stage = el?.parentElement;
        const sheet = el?.querySelector('.page-block');
        if (!el || !stage || !sheet) return;
        const from = el.getBoundingClientRect();
        const to = sheet.getBoundingClientRect();
        const [x, y] = [to.left - from.left, to.top - from.top];
        stage.style.setProperty('--mat-x', `${x}px`);
        stage.style.setProperty('--mat-y', `${y}px`);
        el.style.setProperty('--mat-x', `${x - el.clientLeft + el.scrollLeft}px`);
        el.style.setProperty('--mat-y', `${y - el.clientTop + el.scrollTop}px`);
    }, []);
    // After every render: anything from a resize to a new photo can move it.
    useLayoutEffect(alignMat);

    /** Keep the middle of the object on the paper, so it can always be grabbed. */
    const onPaper = (object: PlacedObject): PlacedObject => {
        const { width, height } = objectSize(object);
        return {
            ...object,
            page: clamp(object.page, 0, Math.max(0, packedPages.length - 1)),
            x: clamp(object.x, -width / 2, currentPaper.width - width / 2),
            y: clamp(object.y, -height / 2, currentPaper.height - height / 2),
        };
    };

    const updateObject = (kind: ObjectKind, change: (o: PlacedObject) => PlacedObject) => {
        setObjects((prev) => prev.map((o) => (o.kind === kind ? onPaper(change(onPaper(o))) : o)));
    };

    const removeObject = (kind: ObjectKind) => {
        setObjects((prev) => prev.filter((o) => o.kind !== kind));
        setActiveObject(null);
    };

    /** Let go over another sheet: from now on the object lies on that one. */
    const moveObject = (kind: ObjectKind, x: number, y: number) => updateObject(kind, (o) => {
        const sheets = Array.from(scrollRef.current?.querySelectorAll('.page-block') ?? [], (el) => el.getBoundingClientRect());
        const from = sheets[o.page];
        if (!from) return { ...o, x, y };
        const mm = PX_PER_MM * previewScale;
        const { width, height } = objectSize(o);
        const [midX, midY] = [from.left + (x + width / 2) * mm, from.top + (y + height / 2) * mm];
        const over = sheets.findIndex((s) => midX >= s.left && midX <= s.right && midY >= s.top && midY <= s.bottom);
        if (over < 0) return { ...o, x, y };
        return { ...o, page: over, x: x + (from.left - sheets[over].left) / mm, y: y + (from.top - sheets[over].top) / mm };
    });

    const turnObject = (kind: ObjectKind) => updateObject(kind, (o) => {
        const { width, height } = objectSize(o);
        return { ...o, turned: !o.turned, x: o.x + (width - height) / 2, y: o.y + (height - width) / 2 };
    });

    const toggleObject = (kind: ObjectKind) => {
        setCompareOpen(false);
        if (objects.some((o) => o.kind === kind)) {
            removeObject(kind);
            return;
        }
        const { width, height } = OBJECTS[kind];
        const placed = selectedImageId ? placedById.get(selectedImageId) : undefined;
        let spot = { page: 0, x: (currentPaper.width - width) / 2, y: (currentPaper.height - height) / 2 };
        if (placed) {
            // Side by side with the selected photo, tops level. No room: on top of it.
            const margins = clamp(margin, 0, maxMargin);
            const left = placed.x + margins;
            const right = left + placed.renderWidth + 2;
            const x = right + width <= currentPaper.width ? right : left - 2 - width >= 0 ? left - 2 - width : left;
            spot = { page: placed.pageIndex, x, y: placed.y + margins };
        } else if (scrollRef.current) {
            // Otherwise the middle of whatever part of a sheet is in view.
            const view = scrollRef.current.getBoundingClientRect();
            const mm = PX_PER_MM * previewScale;
            let most = 0;
            scrollRef.current.querySelectorAll('.page-block').forEach((el, page) => {
                const sheet = el.getBoundingClientRect();
                const [left, right] = [Math.max(sheet.left, view.left), Math.min(sheet.right, view.right)];
                const [top, bottom] = [Math.max(sheet.top, view.top), Math.min(sheet.bottom, view.bottom)];
                const seen = Math.max(0, right - left) * Math.max(0, bottom - top);
                if (seen <= most) return;
                most = seen;
                spot = {
                    page,
                    x: ((left + right) / 2 - sheet.left) / mm - width / 2,
                    y: ((top + bottom) / 2 - sheet.top) / mm - height / 2,
                };
            });
        }
        // Not exactly on top of an object that is already there.
        const taken = () => objects.some((o) => o.page === spot.page && Math.hypot(o.x - spot.x, o.y - spot.y) < 5);
        while (taken()) spot = { ...spot, x: spot.x + 6, y: spot.y + 6 };
        setObjects((prev) => [...prev, onPaper({ kind, turned: false, ...spot })]);
        setActiveObject(kind);
    };

    const setManualZoom = (next: number) => {
        setFitMode(null);
        setZoom(clamp(next, MIN_ZOOM, MAX_ZOOM));
    };

    // Bring the selected image into view, e.g. when picked from the list.
    useEffect(() => {
        // A pinch already decides what is in view.
        if (!selectedImageId || anchorRef.current) return;
        const frame = requestAnimationFrame(() => {
            document.getElementById(`sheet-${selectedImageId}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
        return () => cancelAnimationFrame(frame);
    }, [selectedImageId, fitMode]);

    // The pinch step is on screen: forget it. Has to stay after its users above.
    useEffect(() => { anchorRef.current = null; });

    // --- HANDLERS ---

    const handleFileUpload = useCallback(async (files: FileList | File[] | null, space: Space | null = null) => {
        if (!files || files.length === 0) return;

        const fileList = Array.from(files).slice(0, space ? 1 : undefined);
        setIsProcessing(true);

        // Index-keyed slots so the imported order matches the order picked,
        // instead of whichever image happened to decode first.
        const slots: (BinImage | null)[] = new Array(fileList.length).fill(null);
        let skipped = 0;

        await Promise.all(fileList.map((file, index) => new Promise<void>((resolve) => {
            if (!file.type.startsWith('image/')) {
                skipped++;
                resolve();
                return;
            }

            const objectUrl = URL.createObjectURL(file);
            const img = new Image();

            const finish = (ok: boolean) => {
                if (ok) {
                    const widthMM = (img.naturalWidth / 96) * 25.4;
                    const heightMM = (img.naturalHeight / 96) * 25.4;
                    slots[index] = {
                        id: nextId(),
                        src: objectUrl,
                        width: widthMM,
                        height: heightMM,
                        originalWidth: widthMM,
                        originalHeight: heightMM,
                        rotated: false,
                        scale: 1.0,
                        name: file.name,
                        ...(space && { filler: space }),
                    };
                } else {
                    // Decode failed: release the blob so it does not leak.
                    URL.revokeObjectURL(objectUrl);
                    skipped++;
                }
                resolve();
            };

            img.onload = () => finish(true);
            img.onerror = () => finish(false); // without this a bad file hung the upload forever
            img.src = objectUrl;
        })));

        const loaded = slots.filter((s): s is BinImage => s !== null);
        if (loaded.length > 0) setImages((prev) => [...prev, ...loaded]);
        setIsProcessing(false);

        if (skipped > 0) {
            notify(`${plural(skipped, 'file')} skipped: not a readable photo.`);
        } else if (loaded.length > 0) {
            notify(space ? 'Photo added to the empty space.' : `${plural(loaded.length, 'photo')} added.`);
        }
    }, [notify]);

    // Paste screenshots or copied files straight onto the sheet.
    useEffect(() => {
        const onPaste = (e: ClipboardEvent) => {
            const files = Array.from(e.clipboardData?.files ?? []);
            if (files.length === 0) return;
            e.preventDefault();
            handleFileUpload(files);
        };
        window.addEventListener('paste', onPaste);
        return () => window.removeEventListener('paste', onPaste);
    }, [handleFileUpload]);

    const pickFiles = (space: Space | null) => {
        const input = fileInputRef.current;
        if (!input) return;
        pickForRef.current = space;
        input.multiple = !space;
        input.click();
    };
    const openFilePicker = () => pickFiles(null);

    const cycleTheme = () => setTheme((t) => THEME_ORDER[(THEME_ORDER.indexOf(t) + 1) % THEME_ORDER.length]);

    const removeImages = useCallback((ids: string[]) => {
        const removed = imagesRef.current
            .map((image, index) => ({ image, index }))
            .filter(({ image }) => ids.includes(image.id));
        if (removed.length === 0) return;
        setImages((prev) => prev.filter((img) => !ids.includes(img.id)));
        setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
        notify(`Removed ${removed.length === 1 ? removed[0].image.name : plural(removed.length, 'photo')}`, removed);
    }, [notify]);

    const updateImageScale = (id: string, newScale: number) => {
        setImages((prev) => prev.map((img) => (img.id === id ? { ...img, scale: newScale } : img)));
    };

    /** With Ctrl, Cmd or Shift held, add the photo to the selection or take it out. */
    const selectImage = (id: string, e: { ctrlKey: boolean, metaKey: boolean, shiftKey: boolean }) => {
        const several = e.ctrlKey || e.metaKey || e.shiftKey;
        setSelectedIds((prev) => (!several ? [id] : prev.includes(id) ? prev.filter((other) => other !== id) : [...prev, id]));
    };

    const selectAll = useCallback(() => setSelectedIds(imagesRef.current.map((img) => img.id)), []);

    // --- REORDERING ---

    const moveImage = useCallback((from: number, to: number) => {
        setImages((prev) => {
            if (from < 0 || from >= prev.length || to < 0 || to >= prev.length || from === to) return prev;
            const next = [...prev];
            const [moved] = next.splice(from, 1);
            next.splice(to, 0, moved);
            return next;
        });
        if (sortStrategy !== 'manual') setSortStrategy('manual');
    }, [sortStrategy]);

    const handleSort = () => {
        const from = dragItem.current;
        const to = dragOverItem.current;
        dragItem.current = null;
        dragOverItem.current = null;
        setDragIndex(null);
        if (from === null || to === null) return; // guards the old `splice(null, 1)` corruption
        moveImage(from, to);
    };

    const toggleMobileTab = (tab: Tab) => {
        const visible = activeTab === tab && showMobilePanel && selectedIds.length === 0;
        setSelectedIds([]); // the panel and the image editor share the same slot
        setActiveTab(tab);
        setShowMobilePanel(!visible);
    };

    // --- PACKING ---

    /** Physical size in mm before the image's own scale is applied. */
    const baseSize = useCallback((img: BinImage) => {
        if (!useUniformSize) {
            const factor = globalScale / 100;
            return { width: img.originalWidth * factor, height: img.originalHeight * factor };
        }
        const aspectRatio = img.originalWidth / img.originalHeight;
        return aspectRatio > 1
            ? { width: targetSize, height: targetSize / aspectRatio }
            : { width: targetSize * aspectRatio, height: targetSize };
    }, [useUniformSize, globalScale, targetSize]);

    // With only fillers left there is nothing to fill around: they become ordinary photos.
    const hasMain = images.some((img) => !img.filler);
    const isFiller = (img: BinImage) => hasMain && !!img.filler;

    const { packedPages, spaces } = useMemo<{ packedPages: PackedImage[][], spaces: Space[] }>(() => {
        if (images.length === 0) return { packedPages: [], spaces: [] };

        const paper = PAPER_SIZES[paperSize];
        const safeMargin = clamp(margin, 0, maxMargin);
        const safeGap = clamp(gap, 0, MAX_GAP_MM);
        const printableWidth = Math.max(MIN_PRINTABLE_MM, paper.width - safeMargin * 2);
        const printableHeight = Math.max(MIN_PRINTABLE_MM, paper.height - safeMargin * 2);

        // 1. Resolve each image to its physical print size
        const todoList = images.filter((img) => !hasMain || !img.filler).map((img) => {
            const base = baseSize(img);
            let finalW = base.width * img.scale;
            let finalH = base.height * img.scale;

            // Shrink to fit the printable area. When rotation is on, take the
            // better of the two orientations so a wide image is not needlessly
            // squashed just because it does not fit upright.
            const upright = Math.min(printableWidth / finalW, printableHeight / finalH);
            const sideways = allowRotation ? Math.min(printableHeight / finalW, printableWidth / finalH) : 0;
            const ratio = Math.max(upright, sideways);
            let clamped = false;
            if (ratio < 1) {
                finalW *= ratio;
                finalH *= ratio;
                clamped = true;
            }

            return { ...img, width: finalW, height: finalH, clamped };
        });

        // 2. Pack. The sheet is grown by one gap so the trailing gap of the last
        // row/column falls outside the printable area rather than stealing
        // space from it (this is what made full-width images spill onto their
        // own page before).
        const sheet = { width: printableWidth + safeGap, height: printableHeight + safeGap };
        const sizes = todoList.map(({ width, height }) => ({ width: width + safeGap, height: height + safeGap }));
        const pages = sortStrategy === 'smart'
            ? packBest(sizes, sheet, allowRotation)
            // The user's own order: never put a photo on a sheet before the previous one.
            : packInOrder(sizes.map((_, index) => index), sizes, sheet, allowRotation, undefined, false);

        const packed: PackedImage[][] = pages.map((spots, pageIndex) => spots.map(({ index, x, y, rotated }) => {
            const img = todoList[index];
            return {
                ...img,
                x,
                y,
                rotated,
                pageIndex,
                renderWidth: rotated ? img.height : img.width,
                renderHeight: rotated ? img.width : img.height,
            };
        }));

        // 3. What is left over. Fillers go in there last, so they can never
        // move or resize the photos above, or take up a new sheet.
        const leftovers = packed.map((page, pageIndex) => {
            const leftover = new Leftover(sheet, pageIndex, safeGap);
            page.forEach((img) => leftover.fill(img.x, img.y, img.renderWidth, img.renderHeight));
            return leftover;
        });
        const longest = Math.max(MIN_SPACE_MM, ...todoList.map((img) => Math.max(img.width, img.height)));
        const place = (img: BinImage, space: Space) => {
            const photo = { width: img.originalWidth, height: img.originalHeight };
            const { width, height, rotated } = fitInSpace(photo, space, allowRotation);
            const [renderWidth, renderHeight] = rotated ? [height, width] : [width, height];
            packed[space.page].push({ ...img, x: space.x, y: space.y, width, height, rotated, pageIndex: space.page, renderWidth, renderHeight, clamped: false });
            leftovers[space.page].fill(space.x, space.y, renderWidth, renderHeight);
        };
        const fillers = hasMain ? images.filter((img) => img.filler) : [];
        const homeless = fillers.filter((img) => {
            const space = img.filler!;
            if (!leftovers[space.page]?.isEmpty(space)) return true;
            place(img, space);
            return false;
        });
        // The space it was added to is gone, after a change of size or paper:
        // take the best other one, on the same sheet if possible.
        homeless.forEach((img) => {
            const photo = { width: img.originalWidth, height: img.originalHeight };
            const area = (space: Space) => {
                const { width, height } = fitInSpace(photo, space, allowRotation);
                return width * height;
            };
            const home = Math.min(img.filler!.page, leftovers.length - 1);
            const options = leftovers[home].spaces(longest);
            const all = options.length > 0 ? options : leftovers.flatMap((leftover) => leftover.spaces(longest));
            if (all.length > 0) place(img, all.reduce((best, space) => (area(space) > area(best) ? space : best)));
        });

        return { packedPages: packed, spaces: leftovers.flatMap((leftover) => leftover.spaces(longest)) };
    }, [images, hasMain, paperSize, margin, gap, allowRotation, baseSize, sortStrategy, maxMargin]);

    // --- DERIVED ---

    const placedById = useMemo(() => {
        const map = new Map<string, PackedImage>();
        packedPages.forEach((page) => page.forEach((img) => map.set(img.id, img)));
        return map;
    }, [packedPages]);

    const stats = useMemo(() => {
        const safeMargin = clamp(margin, 0, maxMargin);
        const printableArea = Math.max(1, (currentPaper.width - safeMargin * 2) * (currentPaper.height - safeMargin * 2));
        const usedArea = packedPages.reduce(
            (sum, page) => sum + page.reduce((s, img) => s + img.width * img.height, 0),
            0
        );
        const coverage = packedPages.length ? Math.round((usedArea / (printableArea * packedPages.length)) * 100) : 0;
        return {
            pages: packedPages.length,
            coverage: clamp(coverage, 0, 100),
            saved: Math.max(0, placedById.size - packedPages.length),
            clamped: packedPages.some((page) => page.some((img) => img.clamped)),
        };
    }, [packedPages, placedById, currentPaper, margin, maxMargin]);

    const selection = images.filter((img) => selectedIds.includes(img.id));
    const selectedImage = selection.length === 1 ? selection[0] : undefined;
    const selectedPlaced = selectedImageId ? placedById.get(selectedImageId) : undefined;

    const printNow = useCallback(() => {
        if (images.length === 0) return;
        setDialog(null);
        setShowMobilePanel(false);
        setSelectedIds([]);
        // Let React flush the selection chrome out of the DOM before printing.
        setTimeout(() => window.print(), 120);
    }, [images.length]);

    const handlePrint = useCallback(() => {
        if (images.length === 0) return;
        if (remindBeforePrint) setDialog('print');
        else printNow();
    }, [images.length, remindBeforePrint, printNow]);

    // --- KEYBOARD SHORTCUTS ---
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            const typing = !!target && (
                // Not sliders and switches: there is no text in those.
                target.matches('input:not([type=range], [type=radio], [type=checkbox])') || target.tagName === 'SELECT' ||
                target.tagName === 'TEXTAREA' || target.isContentEditable
            );

            if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a' && !typing) {
                e.preventDefault(); // or the browser marks all the text in the app
                if (dialog) return;
                // Delete is now meant for the photos, not for a compare object.
                if (target?.closest('.sheet-object')) target.blur();
                setActiveObject(null);
                setCompareOpen(false);
                selectAll();
                return;
            }
            if (dialog) return; // the dialog handles its own keys
            if (e.key === 'Escape') {
                if (compareOpen) setCompareOpen(false);
                else if (activeObject) setActiveObject(null);
                else if (selectedIds.length > 0) setSelectedIds([]);
                else setShowMobilePanel(false);
                return;
            }
            if (typing) return;
            if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length > 0) {
                e.preventDefault();
                removeImages(selectedIds);
            }
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p' && images.length > 0) {
                e.preventDefault();
                handlePrint();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [selectedIds, showMobilePanel, removeImages, selectAll, handlePrint, images.length, dialog, compareOpen, activeObject]);

    // --- RENDER ---

    const paperWidthPx = currentPaper.width * PX_PER_MM;
    const paperHeightPx = currentPaper.height * PX_PER_MM;
    const safeMargin = clamp(margin, 0, maxMargin);
    const hasImages = images.length > 0;
    // On phones the image editor replaces the panel while an image is selected.
    const mobilePanelOpen = showMobilePanel && selection.length === 0;
    const selectedPercent = selectedImage ? Math.round(selectedImage.scale * 100) : 100;

    const printableWidth = currentPaper.width - safeMargin * 2;
    const printableHeight = currentPaper.height - safeMargin * 2;
    const checkLineFits = safeMargin >= CHECK_LINE_MARGIN_MM && printableWidth >= CHECK_LINE[unit].length;
    const checkLineHint = checkLineFits
        ? `Measure it on the print. If it is ${CHECK_LINE[unit].text}, every photo is the size shown here.`
        : `Needs a margin of at least ${lengthText(CHECK_LINE_MARGIN_MM, unit)} and a ${lengthText(CHECK_LINE[unit].length, unit)} wide print area.`;
    const shrunk = Array.from(placedById.values()).filter((img) => img.clamped);
    /** Fillers for which there is no empty space any more. */
    const leftOut = images.filter((img) => !placedById.has(img.id));
    /** Where each filler was last seen on a sheet, and where it lies on the mat now. */
    const lyingRef = useRef(new Map<string, Lying>());
    const asideRef = useRef(new Map<string, Rect>());
    const lying = (img: BinImage): Lying => {
        const { page, x, y, width, height } = img.filler!;
        const at = lyingRef.current.get(img.id) ?? { page, x: x + safeMargin, y: y + safeMargin, ...fitInSpace({ width: img.originalWidth, height: img.originalHeight }, { width, height }, false) };
        return { ...at, page: clamp(at.page, 0, Math.max(0, packedPages.length - 1)) };
    };
    useLayoutEffect(() => {
        placedById.forEach((img) => {
            const from = asideRef.current.get(img.id);
            if (!img.filler && !from) return;
            const at = { x: img.x + safeMargin, y: img.y + safeMargin, width: img.renderWidth, height: img.renderHeight };
            const samePage = lyingRef.current.get(img.id)?.page === img.pageIndex;
            lyingRef.current.set(img.id, { ...at, page: img.pageIndex, rotated: img.rotated });
            asideRef.current.delete(img.id);
            // Back from the mat beside this sheet: slide in again.
            if (!from || !samePage || !canMove()) return;
            const x = from.x + from.width / 2 - at.x - at.width / 2;
            const y = from.y + from.height / 2 - at.y - at.height / 2;
            document.getElementById(`sheet-${img.id}`)?.animate([
                { transform: `translate(${x}mm, ${y}mm) scale(${from.width / at.width}) rotate(3deg)` },
                { transform: 'none' },
            ], MOVE);
        });
    }, [placedById, safeMargin]);
    const leftOutText = `${plural(leftOut.length, 'filler')} no longer ${leftOut.length === 1 ? 'fits' : 'fit'}.`;

    /** Largest scale of an image that still fits on the paper. */
    const maxScale = (img: BinImage) => {
        const { width, height } = baseSize(img);
        return Math.max(
            Math.min(printableWidth / width, printableHeight / height),
            allowRotation ? Math.min(printableHeight / width, printableWidth / height) : 0
        );
    };
    const selectedBase = selectedImage ? baseSize(selectedImage) : null;
    const selectedMaxScale = selectedImage ? maxScale(selectedImage) : 1;
    const setSelectedSide = (side: 'width' | 'height', mm: number) => {
        if (selectedImage && selectedBase) updateImageScale(selectedImage.id, Math.min(mm / selectedBase[side], selectedMaxScale));
    };
    const selectedLike = selectedPlaced ? familiarSize(selectedPlaced.width, selectedPlaced.height) : null;

    const setSelectedPercent = (percent: number) => {
        if (selectedImage) updateImageScale(selectedImage.id, clamp(percent, 10, 200) / 100);
    };

    // Several photos: one longest side for all of them, in mm.
    const longestSide = (img: BinImage) => {
        const { width, height } = baseSize(img);
        return Math.max(width, height);
    };
    const resizable = selection.filter((img) => !isFiller(img));
    const longestSides = resizable.map((img) => longestSide(img) * Math.min(img.scale, maxScale(img)));
    const [shortestSelected, longestSelected] = [Math.min(...longestSides), Math.max(...longestSides)].map((mm) => inUnit(mm, unit));
    const longestPossible = Math.floor(Math.max(MIN_SIDE_MM, ...resizable.map((img) => longestSide(img) * maxScale(img))));
    const [longestMin, longestMax] = [inUnit(MIN_SIDE_MM, unit, Math.ceil), inUnit(longestPossible, unit, Math.floor)];
    /** In the chosen unit. */
    const setSelectedLongest = (length: number) => {
        const wanted = clamp(length, longestMin, longestMax) * inMM;
        setImages((prev) => prev.map((img) => (
            selectedIds.includes(img.id) && !isFiller(img) ? { ...img, scale: Math.min(wanted / longestSide(img), maxScale(img)) } : img
        )));
    };
    const resized = selection.some((img) => Math.round(img.scale * 100) !== 100);
    /** From filling a space to an ordinary photo, sized and placed like the rest. */
    const makeOrdinary = (ids: string[]) => {
        setImages((prev) => prev.map((img) => (ids.includes(img.id) ? { ...img, filler: undefined } : img)));
    };
    const resetSelected = () => {
        setImages((prev) => prev.map((img) => (selectedIds.includes(img.id) ? { ...img, scale: 1 } : img)));
    };

    const dropHandlers = {
        onDragOver: (e: React.DragEvent) => {
            if (!e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            setIsDraggingFile(true);
        },
        onDragLeave: (e: React.DragEvent) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            setIsDraggingFile(false);
        },
        onDrop: (e: React.DragEvent) => {
            if (!e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            setIsDraggingFile(false);
            handleFileUpload(e.dataTransfer.files);
        },
    };

    // Every fifth line of the mat is bold: 5 cm, or 1 inch.
    const matLine = (unit === 'mm' ? 10 : MM_PER_INCH / 5) * PX_PER_MM * previewScale;
    const unitSwitch = <UnitSwitch value={unit} onChange={setUnit} />;

    /** In the edit bar, instead of the size controls. */
    const fillerNote = (text: string) => (
        <div className="order-last w-full flex items-center justify-between gap-3 land:order-none land:w-auto xl:desk:order-none xl:desk:w-auto">
            <span className="flex items-center gap-2 text-[15px] leading-tight"><FillerTag />{text}</span>
            <button type="button" onClick={() => makeOrdinary(selectedIds)} title="Size and place it like the other photos" className={`h-10 px-3 shrink-0 rounded-cut border-[1.5px] border-ink text-[15px] font-semibold hover:bg-ink/10 transition-colors ${FOCUS}`}>
                Make normal
            </button>
        </div>
    );

    /** What to do with fillers that no longer fit. */
    const leftOutButtons = ([
        ['Make normal', 'Size and place like the other photos', makeOrdinary],
        ['Remove', 'You can undo this', removeImages],
    ] as const).map(([text, title, act]) => (
        <button key={text} type="button" title={title} onClick={() => act(leftOut.map((img) => img.id))} className={`h-9 touch:h-10 px-3 shrink-0 rounded-cut border-[1.5px] border-current text-[15px] font-semibold hover:bg-line/10 transition-colors ${FOCUS}`}>
            {text}
        </button>
    ));

    const zoomControls = (
        <>
            <button onClick={() => setManualZoom(previewScale - 0.1)} aria-label="Zoom out" disabled={previewScale <= MIN_ZOOM} className={ICON_BUTTON}>
                <Minus className="w-4 h-4" />
            </button>
            <span className="font-display text-lg leading-none font-bold tabular-nums w-10 text-center select-none">
                {Math.round(previewScale * 100)}%
            </span>
            <button onClick={() => setManualZoom(previewScale + 0.1)} aria-label="Zoom in" disabled={previewScale >= MAX_ZOOM} className={ICON_BUTTON}>
                <Plus className="w-4 h-4" />
            </button>
            {([
                { mode: 'page' as const, label: 'Fit sheet', Icon: Maximize },
                { mode: 'width' as const, label: 'Fit width', Icon: MoveHorizontal },
                { mode: 'real' as const, label: 'Real size', Icon: Ruler },
            ]).map(({ mode, label, Icon }) => (
                <button
                    key={mode}
                    onClick={() => (mode === 'real' ? showRealSize() : setFitMode(mode))}
                    aria-pressed={fitMode === mode}
                    aria-label={label}
                    title={label}
                    className={`${ICON_BUTTON} lg:w-auto lg:px-2 xl:px-3 border-b-[3px] rounded-b-none ${fitMode === mode ? 'border-handle' : 'border-transparent'}`}
                >
                    <Icon className="w-4 h-4 lg:hidden" aria-hidden="true" />
                    <span className="hidden lg:inline text-[15px] font-semibold">{label}</span>
                </button>
            ))}
        </>
    );

    const compareButton = (
        <button
            data-compare-button
            onClick={() => setCompareOpen((open) => !open)}
            aria-expanded={compareOpen}
            aria-controls="compare-menu"
            aria-label="Compare size"
            title="Compare size with a real object"
            className={`${ICON_BUTTON} lg:w-auto lg:px-2 xl:px-3 border-b-[3px] rounded-b-none ${compareOpen || objects.length > 0 ? 'border-handle' : 'border-transparent'}`}
        >
            <CompareMark className="w-5 h-5 lg:hidden" />
            <span className="hidden lg:inline text-[15px] font-semibold">Compare</span>
        </button>
    );

    return (
        <UnitContext.Provider value={unit}>
        <div className="app-container overflow-hidden bg-panel text-fg selection:bg-handle selection:text-ink">

            {/* Single shared file input so every "add images" affordance works. */}
            <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    handleFileUpload(e.target.files, pickForRef.current);
                    pickForRef.current = null;
                    e.target.value = ''; // allow re-picking the same file
                }}
            />

            {/* --- PHONE TOP BAR --- */}
            <header className="[grid-area:header] desk:hidden no-print px-4 py-2.5 land:py-1.5 flex items-center justify-between gap-3">
                <Logo className="h-10 land:h-9" />
                <button onClick={handlePrint} disabled={!hasImages} className={`${PRIMARY} land:h-10 shrink-0`}>
                    {hasImages ? `Print ${plural(stats.pages, 'sheet')}` : 'Print'}
                </button>
            </header>

            {/* --- CONTROLS: sidebar on desktop, docked panel on phones.
                The phone panel takes its own space instead of covering the
                preview, so every change stays visible while it is made. --- */}
            <aside
                id="controls"
                aria-label="Layout controls"
                className={`[grid-area:panel] no-print bg-panel min-h-0 flex-col
                    ${mobilePanelOpen ? 'flex panel-enter' : 'hidden'}
                    h-[46dvh] land:h-auto land:w-80
                    desk:flex desk:h-auto desk:w-80 lg:desk:w-[22rem]`}
            >
                {/* Phone panel header */}
                <div className="desk:hidden shrink-0 h-12 pl-4 pr-2 flex items-center justify-between border-b border-line/25">
                    <h2 className="font-display text-2xl leading-none font-bold">
                        {activeTab === 'settings' ? 'Size & paper' : `Photos (${images.length})`}
                    </h2>
                    <button onClick={() => setShowMobilePanel(false)} aria-label="Close panel" className={ICON_BUTTON}>
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Desktop header + tabs */}
                <div className="hidden desk:block px-6 pt-6 space-y-4">
                    <Logo className="h-[3.25rem]" />

                    <div role="tablist" aria-label="Controls" className="flex gap-6 border-b border-line/25">
                        {([
                            { key: 'settings' as const, label: 'Size & paper' },
                            { key: 'sequence' as const, label: `Photos (${images.length})` },
                        ]).map(({ key, label }) => (
                            <button
                                key={key}
                                role="tab"
                                aria-selected={activeTab === key}
                                onClick={() => setActiveTab(key)}
                                className={`h-11 -mb-px border-b-[3px] font-display text-[1.375rem] leading-none font-bold transition-colors ${FOCUS} ${activeTab === key ? 'border-handle' : 'border-transparent text-mute hover:text-fg'}`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 desk:px-6 py-5">
                    {/* TAB: SETTINGS */}
                    {activeTab === 'settings' && (
                        <div className="space-y-6">
                            <section className="space-y-4">
                                {useUniformSize ? (
                                    <SizeDial
                                        id="target-size"
                                        label="Longest side of every photo"
                                        aside={unitSwitch}
                                        value={inUnit(clamp(targetSize, 20, maxTargetSize), unit)}
                                        unit={unit}
                                        digits={digits}
                                        step={step}
                                        min={inUnit(20, unit, Math.ceil)}
                                        max={inUnit(maxTargetSize, unit, Math.floor)}
                                        onChange={(v) => setTargetSize(v * inMM)}
                                        notes={[
                                            ...(familiarLength(targetSize) ? [`As long as ${familiarLength(targetSize)}`] : []),
                                            lengthText(targetSize, otherUnit(unit)),
                                        ]}
                                    />
                                ) : (
                                    <SizeDial
                                        id="global-scale"
                                        label="Scale of every photo"
                                        aside={unitSwitch}
                                        value={globalScale}
                                        unit="%"
                                        min={10}
                                        max={200}
                                        onChange={setGlobalScale}
                                        notes={['100% is natural size', 'at 96 DPI']}
                                    />
                                )}
                                <ToggleRow
                                    id="uniform-size"
                                    label="Same size for all"
                                    hint={useUniformSize ? 'Every photo gets the same longest side' : 'Photos keep their relative sizes'}
                                    checked={useUniformSize}
                                    onChange={setUseUniformSize}
                                />
                            </section>

                            <section className={SECTION}>
                                <PaperPicker value={paperSize} onChange={setPaperSize} />
                                <div className="grid grid-cols-2 gap-6">
                                    <Stepper id="margin" label="Margin" value={margin} min={0} max={maxMargin} onChange={setMargin} />
                                    <Stepper id="gap" label="Gap" value={gap} min={0} max={MAX_GAP_MM} onChange={setGap} />
                                </div>
                                <ToggleRow
                                    id="auto-rotate"
                                    label="Rotate to fit"
                                    hint="Turn photos sideways when it saves paper"
                                    checked={allowRotation}
                                    onChange={setAllowRotation}
                                />
                                <div className="space-y-1.5">
                                    <span className={`block ${LABEL}`}>Arrange photos</span>
                                    <Segmented
                                        label="Arrange photos"
                                        value={sortStrategy}
                                        onChange={setSortStrategy}
                                        options={[
                                            { value: 'smart', label: 'Best fit' },
                                            { value: 'manual', label: 'My order' },
                                        ]}
                                    />
                                    <p className={`text-sm leading-snug ${MUTED}`}>
                                        {sortStrategy === 'smart'
                                            ? 'Uses as few sheets as possible.'
                                            : 'Placed in the order shown under Photos.'}
                                    </p>
                                </div>
                                <ToggleRow
                                    id="show-spaces"
                                    label="Show empty spaces"
                                    hint={!hasImages ? 'Marks where one more photo would fit'
                                        : spaces.length === 0 ? 'No space left that is big enough for a photo'
                                            : showSpaces ? 'Choose a marked space to add a photo that fits it'
                                                : `There is room for ${spaces.length} more ${spaces.length === 1 ? 'photo' : 'photos'}`}
                                    checked={showSpaces}
                                    onChange={setShowSpaces}
                                />
                            </section>

                            <section className={SECTION}>
                                <SectionTitle>Exact size</SectionTitle>
                                <ToggleRow
                                    id="check-line"
                                    label={`Print a ${unit === 'mm' ? '5 cm' : '2 inch'} check line`}
                                    hint={checkLineHint}
                                    checked={checkLine}
                                    onChange={setCheckLine}
                                />
                                <ToggleRow
                                    id="print-reminder"
                                    label="Remind me before printing"
                                    hint="Shows the printer settings that keep sizes exact"
                                    checked={remindBeforePrint}
                                    onChange={setRemindBeforePrint}
                                />
                                <button type="button" onClick={() => setDialog('calibrate')} className={`${SECONDARY} w-full`}>
                                    {screenPxPerMM ? 'Match my screen again' : 'Match my screen to real size'}
                                </button>
                            </section>

                            {/* Desktop has a mat colour button in the toolbar instead. */}
                            <section className={`desk:hidden ${SECTION}`}>
                                <SectionTitle>Mat colour</SectionTitle>
                                <Segmented
                                    label="Mat colour"
                                    value={theme}
                                    onChange={setTheme}
                                    options={THEME_ORDER.map((t) => ({ value: t, label: THEME_META[t].short }))}
                                />
                            </section>
                        </div>
                    )}

                    {/* TAB: IMAGES */}
                    {activeTab === 'sequence' && (!hasImages ? (
                        <div className="text-center py-10 flex flex-col items-center">
                            <span aria-hidden="true" className="w-16 h-11 mb-4 border-2 border-dashed border-line/50" />
                            <p className="font-display text-2xl leading-none font-bold">Nothing on the mat yet</p>
                            <p className={`text-[15px] mt-2 ${MUTED}`}>Photos you add are listed here.</p>
                        </div>
                    ) : (
                        <div className="space-y-3">
                            <div className="flex flex-wrap justify-between items-center gap-x-2">
                                <span className={`text-sm ${MUTED}`}>
                                    {sortStrategy === 'smart' ? 'Arranged for best fit' : 'Placed in this order'}
                                </span>
                                <span className="flex items-center gap-1 -mx-2 shrink-0 whitespace-nowrap">
                                    {images.length > 1 && (
                                        <button onClick={selectAll} title="Select all photos (Ctrl+A)" className={`h-9 px-2 rounded-cut text-[15px] font-semibold text-accent hover:bg-line/10 transition-colors ${FOCUS}`}>
                                            Select all
                                        </button>
                                    )}
                                    {sortStrategy === 'smart' && (
                                        <button onClick={() => setSortStrategy('manual')} className={`h-9 px-2 rounded-cut text-[15px] font-semibold text-accent hover:bg-line/10 transition-colors ${FOCUS}`}>
                                            Reorder
                                        </button>
                                    )}
                                    <button onClick={() => removeImages(images.map((img) => img.id))} className={`h-9 px-2 rounded-cut text-[15px] font-semibold text-danger hover:bg-line/10 transition-colors ${FOCUS}`}>
                                        Clear all
                                    </button>
                                </span>
                            </div>

                            <ul>
                                {images.map((img, index) => {
                                    const placed = placedById.get(img.id);
                                    const manual = sortStrategy === 'manual';
                                    const moveButton = `h-5 w-8 touch:h-11 touch:w-9 flex items-center justify-center rounded-cut hover:bg-line/15 disabled:opacity-25 transition-colors ${FOCUS}`;
                                    return (
                                        <li
                                            key={img.id}
                                            draggable={manual}
                                            onDragStart={() => { dragItem.current = index; setDragIndex(index); }}
                                            onDragEnter={() => { dragOverItem.current = index; }}
                                            onDragEnd={handleSort}
                                            onDragOver={(e) => e.preventDefault()}
                                            className={`select-none flex items-center gap-1.5 -mx-2 px-2 py-2 border-b border-line/25 transition-colors
                                                ${selectedIds.includes(img.id) ? 'bg-handle/20' : 'hover:bg-line/10'}
                                                ${dragIndex === index ? 'opacity-50' : ''}`}
                                        >
                                            {manual && (
                                                <span className="touch:hidden flex w-4 shrink-0 items-center justify-center text-mute cursor-grab active:cursor-grabbing" title="Drag to reorder">
                                                    <GripVertical className="w-4 h-4" aria-hidden="true" />
                                                </span>
                                            )}

                                            <button
                                                onClick={(e) => selectImage(img.id, e)}
                                                aria-pressed={selectedIds.includes(img.id)}
                                                className={`flex items-center gap-3 flex-1 min-w-0 text-left rounded-cut ${FOCUS}`}
                                            >
                                                <img src={img.src} alt="" draggable={false} className="w-12 h-12 shrink-0 object-cover bg-white border-2 border-white" />
                                                <span className="flex-1 min-w-0">
                                                    <span className="flex items-center gap-2 text-[15px] font-semibold">
                                                        <span className="truncate">{img.name}</span>
                                                        {isFiller(img) && <FillerTag />}
                                                    </span>
                                                    <span className={`block text-sm tabular-nums truncate ${MUTED}`}>
                                                        {placed && size(placed.width, placed.height)}
                                                        {!placed && <span className="text-danger font-semibold">No longer fits, won’t print</span>}
                                                        {placed && stats.pages > 1 && ` · Sheet ${placed.pageIndex + 1}`}
                                                        {img.scale !== 1 && ` · ${(img.scale * 100).toFixed(0)}%`}
                                                    </span>
                                                </span>
                                            </button>

                                            {manual && (
                                                <div className="flex flex-col touch:flex-row shrink-0">
                                                    <button onClick={() => moveImage(index, index - 1)} disabled={index === 0} aria-label={`Move ${img.name} up`} className={moveButton}>
                                                        <ChevronUp className="w-4 h-4" />
                                                    </button>
                                                    <button onClick={() => moveImage(index, index + 1)} disabled={index === images.length - 1} aria-label={`Move ${img.name} down`} className={moveButton}>
                                                        <ChevronDown className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            )}
                                            <button
                                                onClick={() => removeImages([img.id])}
                                                aria-label={`Remove ${img.name}`}
                                                className={`h-10 w-10 shrink-0 flex items-center justify-center rounded-cut hover:text-danger hover:bg-line/15 transition-colors ${FOCUS}`}
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ))}
                </div>

                {/* Desktop footer: summary + print */}
                <div className="hidden desk:block px-6 pt-4 pb-6 border-t border-line/25 space-y-3">
                    {hasImages && (
                        <p className="text-base leading-snug">
                            {plural(placedById.size, 'photo')} on {plural(stats.pages, 'sheet')}, {stats.coverage}% full.
                            {leftOut.length > 0 && <strong className="block font-bold text-danger">{leftOutText}</strong>}
                            {stats.saved > 0 && <strong className="block font-bold">You save {plural(stats.saved, 'sheet')}.</strong>}
                        </p>
                    )}
                    <button onClick={handlePrint} disabled={!hasImages} className={`${PRIMARY} cut-edge w-full !h-[3.75rem] !text-[1.75rem]`}>
                        {hasImages ? `Print ${plural(stats.pages, 'sheet')}` : 'Print'}
                    </button>
                </div>
            </aside>

            {/* --- MAIN PREVIEW AREA --- */}
            <main className="[grid-area:main] print-main min-w-0 min-h-0 flex flex-col overflow-hidden relative" {...dropHandlers}>

                {/* Desktop toolbar (phones get a floating zoom pill) */}
                <div className="hidden desk:flex no-print shrink-0 h-14 items-center justify-between gap-3 px-5 bg-mat border-b border-line/30">
                    <p className="min-w-0 truncate font-display text-[1.375rem] leading-tight font-bold">
                        {currentPaper.label}<span className="hidden xl:inline">, {size(currentPaper.width, currentPaper.height)}</span>
                    </p>
                    <div className="flex items-center gap-1 shrink-0">
                        {hasImages && (
                            <>
                                {zoomControls}
                                {compareButton}
                                <button onClick={openFilePicker} aria-label="Add photos" title="Add photos" className={`${ICON_BUTTON} lg:w-auto lg:px-2 xl:px-3 border-y-[3px] border-transparent`}>
                                    {isProcessing
                                        ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                                        : <><ImagePlusMark className="w-5 h-5 lg:hidden" /><span className="hidden lg:inline text-[15px] font-semibold">Add photos</span></>}
                                </button>
                            </>
                        )}
                        <button onClick={cycleTheme} aria-label={THEME_META[theme].label} title={THEME_META[theme].label} className={ICON_BUTTON}>
                            <MatSwatch theme={theme} />
                        </button>
                    </div>
                </div>

                {fitMode === 'real' && hasImages && (
                    <div className="no-print shrink-0 min-h-[2.5rem] pl-4 desk:pl-5 pr-2 flex items-center justify-between gap-2 bg-handle text-ink text-[15px]">
                        <span><strong className="font-bold">Real size.</strong> Hold a ruler to the screen to check.</span>
                        <button type="button" onClick={() => setDialog('calibrate')} className={`h-9 px-3 shrink-0 rounded-cut font-bold underline underline-offset-4 decoration-2 hover:bg-ink/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ink`}>
                            Adjust
                        </button>
                    </div>
                )}

                <div
                    className="print-stage mat-grid relative flex-1 min-h-0"
                    style={{
                        ['--cm' as string]: `${matLine}px`,
                        // Too small to tell apart: leave only the bold lines.
                        ['--small-line' as string]: matLine < 7 ? 0 : 0.12,
                    }}
                >
                    {/* Scroll surface */}
                    <div
                        ref={scrollRef}
                        onScroll={alignMat}
                        onClick={() => { setSelectedIds([]); setActiveObject(null); }}
                        className={`print-scroll preview-scroll select-none h-full overflow-auto flex mat-grid px-4 desk:px-8 pt-3 desk:pt-6 desk:pb-8 ${mobilePanelOpen || selection.length > 0 ? 'pb-3' : 'pb-16 land:pb-3'}`}
                    >
                        {!hasImages ? (
                            <button
                                onClick={openFilePicker}
                                className={`on-paper m-auto w-full max-w-md land:max-w-xl flex flex-col land:flex-row items-center justify-center gap-5 land:gap-12 desk:gap-6 px-6 desk:px-10 py-6 desk:py-12 land:py-5 bg-white text-fg shadow-[5px_6px_0_rgb(0_0_0/.25)] outline-dashed outline-[3px] -outline-offset-[12px] transition-colors focus:outline-none focus-visible:ring-4 focus-visible:ring-handle
                                    ${isDraggingFile ? 'outline-handle bg-[#FFF1E6]' : 'outline-ink/25 hover:outline-handle'}
                                    ${showMobilePanel ? 'max-desk:py-5 max-desk:gap-3' : ''}`}
                            >
                                {/* A miniature packed sheet, about to be cut: shows what the app does. */}
                                <span aria-hidden="true" className={`relative w-20 desk:w-28 aspect-[210/297] shrink-0 bg-white ring-2 ring-ink p-1.5 desk:p-2 grid grid-cols-5 grid-rows-6 gap-1 ${showMobilePanel ? 'max-desk:hidden' : ''}`}>
                                    <span className="col-span-3 row-span-2 bg-[#0F6350]" />
                                    <span className="col-span-2 row-span-3 bg-handle" />
                                    <span className="col-span-3 row-span-2 bg-[#F3B65B]" />
                                    <span className="col-span-2 row-span-3 bg-[#8FC7B5]" />
                                    <span className="col-span-3 row-span-2 bg-[#10201C]" />
                                    <Scissors className="absolute w-9 h-9 desk:w-11 desk:h-11 top-[55%] -right-6 desk:-right-8 text-[#C24E00]" />
                                </span>
                                <span className="flex flex-col items-center land:items-start gap-4 text-center land:text-left">
                                    <span className={showMobilePanel ? 'max-desk:hidden' : ''}>
                                        <span className="block font-display text-4xl desk:text-5xl !leading-none font-bold mb-2.5">
                                            Lay it out once.<br />Cut it right.
                                        </span>
                                        <span className={`block text-base leading-snug max-w-xs ${MUTED}`}>
                                            Your photos go on the sheet at their true size, packed close to save paper.
                                        </span>
                                    </span>
                                    <span className="inline-flex items-center gap-2 h-12 px-6 rounded-cut bg-handle text-ink font-display text-2xl leading-none font-bold">
                                        {isProcessing
                                            ? <><Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" /> Opening photos…</>
                                            : 'Add photos'}
                                    </span>
                                    <span className={`touch:hidden text-[15px] ${MUTED}`}>or drop them here, or paste from the clipboard</span>
                                </span>
                            </button>
                        ) : (
                            <div className="print-container m-auto min-w-full flex flex-wrap gap-x-8 gap-y-6">
                                {packedPages.map((pageImages, pageIdx) => {
                                    const marked = pageImages.find((img) => img.id === selectedImageId);
                                    return (
                                    <div
                                        key={pageIdx}
                                        className="page-wrapper mx-auto shrink-0"
                                        style={{ width: paperWidthPx * previewScale + RULER_PX }}
                                    >
                                        <div className={`no-print h-5 mb-2 flex items-center justify-between gap-2 font-display text-lg leading-none font-bold whitespace-nowrap`} style={{ marginLeft: RULER_PX }}>
                                            <span className="bg-mat pr-1.5">Sheet {pageIdx + 1}</span>
                                            {paperWidthPx * previewScale > 130 && <span className="bg-mat pl-1.5">{plural(pageImages.length, 'photo')}</span>}
                                        </div>

                                        <div className="no-print" style={{ marginLeft: RULER_PX }}>
                                            <SheetRuler
                                                lengthMM={currentPaper.width}
                                                scale={previewScale}
                                                markStart={marked && marked.x + safeMargin}
                                                markLength={marked?.renderWidth}
                                            />
                                        </div>

                                        {/* The outer block reserves the scaled footprint so the
                                            document flows correctly; the inner one renders the sheet
                                            at true physical size and is scaled down with a transform
                                            (works in Firefox, unlike the old CSS `zoom` hack). */}
                                        <div
                                            className="page-block relative"
                                            style={{ height: paperHeightPx * previewScale, marginLeft: RULER_PX }}
                                        >
                                            <div className="no-print absolute top-0" style={{ left: -RULER_PX }}>
                                                <SheetRuler
                                                    vertical
                                                    lengthMM={currentPaper.height}
                                                    scale={previewScale}
                                                    markStart={marked && marked.y + safeMargin}
                                                    markLength={marked?.renderHeight}
                                                />
                                            </div>
                                            <div
                                                className="sheet-scaler absolute top-0 left-0"
                                                style={{
                                                    width: paperWidthPx,
                                                    height: paperHeightPx,
                                                    transform: `scale(${previewScale})`,
                                                    transformOrigin: 'top left',
                                                    // Keeps outlines 1 screen pixel wide at any zoom.
                                                    ['--px' as string]: `${1 / previewScale}px`,
                                                }}
                                            >
                                                <div
                                                    className="print-sheet bg-white relative overflow-hidden"
                                                    style={{
                                                        boxShadow: 'calc(var(--px) * 5) calc(var(--px) * 6) 0 rgb(0 0 0 / .28)',
                                                        width: `${currentPaper.width}mm`,
                                                        height: `${currentPaper.height}mm`,
                                                    }}
                                                >
                                                    {/* Margin guide (screen only) */}
                                                    <div
                                                        className="absolute border-dashed border-ink/25 pointer-events-none no-print"
                                                        style={{
                                                            borderWidth: 'var(--px)',
                                                            inset: `${safeMargin}mm`,
                                                        }}
                                                    />

                                                    {pageImages.map((img) => (
                                                        <div
                                                            key={img.id}
                                                            id={`sheet-${img.id}`}
                                                            role="button"
                                                            tabIndex={0}
                                                            aria-label={`Select ${img.name}`}
                                                            aria-pressed={selectedIds.includes(img.id)}
                                                            onClick={(e) => { e.stopPropagation(); selectImage(img.id, e); }}
                                                            onKeyDown={(e) => {
                                                                if (e.key === 'Enter' || e.key === ' ') {
                                                                    e.preventDefault();
                                                                    selectImage(img.id, e);
                                                                }
                                                            }}
                                                            className={`sheet-item absolute overflow-hidden cursor-pointer ${selectedIds.includes(img.id) ? 'is-selected' : ''}`}
                                                            style={{
                                                                left: `${img.x + safeMargin}mm`,
                                                                top: `${img.y + safeMargin}mm`,
                                                                width: `${img.renderWidth}mm`,
                                                                height: `${img.renderHeight}mm`,
                                                            }}
                                                            title={`${img.name} (${size(img.width, img.height)})`}
                                                        >
                                                            {img.rotated ? (
                                                                <img
                                                                    src={img.src}
                                                                    alt=""
                                                                    draggable={false}
                                                                    className="absolute object-cover"
                                                                    style={{
                                                                        width: `${img.width}mm`,
                                                                        height: `${img.height}mm`,
                                                                        left: '50%',
                                                                        top: '50%',
                                                                        transform: 'translate(-50%, -50%) rotate(90deg)',
                                                                        maxWidth: 'none',
                                                                    }}
                                                                />
                                                            ) : (
                                                                <img src={img.src} alt="" draggable={false} className="w-full h-full object-cover block" />
                                                            )}
                                                        </div>
                                                    ))}

                                                    {pageImages.filter((img) => selectedIds.includes(img.id)).map((img) => (
                                                        <CutMarks
                                                            key={img.id}
                                                            left={img.x + safeMargin}
                                                            top={img.y + safeMargin}
                                                            width={img.renderWidth}
                                                            height={img.renderHeight}
                                                            scale={previewScale}
                                                            scissors={img === marked}
                                                            text={size(img.renderWidth, img.renderHeight)}
                                                        />
                                                    ))}

                                                    {/* One line is enough: all sheets print at the same scale. */}
                                                    {checkLine && checkLineFits && pageIdx === 0 && (
                                                        <CheckLine left={safeMargin} top={currentPaper.height - safeMargin + 0.5} />
                                                    )}
                                                </div>
                                            </div>
                                            {showSpaces && spaces.filter((space) => space.page === pageIdx).map((space) => (
                                                <SpaceButton
                                                    key={`${space.x} ${space.y}`}
                                                    space={space}
                                                    left={space.x + safeMargin}
                                                    top={space.y + safeMargin}
                                                    mm={PX_PER_MM * previewScale}
                                                    onPick={() => pickFiles(space)}
                                                    onDropFiles={(files) => { setIsDraggingFile(false); handleFileUpload(files, space); }}
                                                />
                                            ))}
                                            {showSpaces && pageImages.filter((img) => isFiller(img) && img.renderWidth * PX_PER_MM * previewScale >= 52).map((img) => (
                                                <span
                                                    key={img.id}
                                                    aria-hidden="true"
                                                    className="no-print absolute z-[33] pointer-events-none flex"
                                                    style={{ left: (img.x + safeMargin) * PX_PER_MM * previewScale + 4, top: (img.y + safeMargin) * PX_PER_MM * previewScale + 4 }}
                                                >
                                                    <FillerTag />
                                                </span>
                                            ))}
                                            {leftOut.some((img) => lying(img).page === pageIdx) && (
                                                <SetAside
                                                    images={leftOut.filter((img) => lying(img).page === pageIdx)}
                                                    lying={lying}
                                                    mm={PX_PER_MM * previewScale}
                                                    paper={currentPaper}
                                                    scrollRef={scrollRef}
                                                    selectedIds={selectedIds}
                                                    onSelect={selectImage}
                                                    onPlaced={(id, at) => asideRef.current.set(id, at)}
                                                />
                                            )}
                                            {objects.map(onPaper).filter((o) => o.page === pageIdx).map((object) => (
                                                <SheetObject
                                                    key={object.kind}
                                                    object={object}
                                                    mm={PX_PER_MM * previewScale}
                                                    pageWidth={currentPaper.width}
                                                    pageHeight={currentPaper.height}
                                                    active={activeObject === object.kind}
                                                    scrollRef={scrollRef}
                                                    onActivate={() => setActiveObject(object.kind)}
                                                    onMove={(x, y) => moveObject(object.kind, x, y)}
                                                    onTurn={() => turnObject(object.kind)}
                                                    onRemove={() => removeObject(object.kind)}
                                                />
                                            ))}
                                        </div>
                                    </div>
                                    );
                                })}
                                {/* Room to scroll the last sheet clear of the floating editor. */}
                                {selection.length > 0 && <div className="hidden desk:block no-print w-full h-24 xl:h-14" aria-hidden="true" />}
                            </div>
                        )}
                    </div>

                    {/* Phone zoom pill */}
                    {hasImages && !mobilePanelOpen && (
                        <div className="desk:hidden no-print absolute z-[45] bottom-3 right-3 flex items-center p-1 rounded-cut bg-panel shadow-[3px_4px_0_rgb(0_0_0/.25)]">
                            {selection.length === 0 && zoomControls}
                            {compareButton}
                        </div>
                    )}

                    {compareOpen && hasImages && !mobilePanelOpen && (
                        <CompareMenu onSheet={objects} onToggle={toggleObject} onClose={closeCompare} />
                    )}

                    {/* Toast. The live region stays mounted so changes are announced. */}
                    <div role="status" aria-live="polite" className="no-print pointer-events-none absolute top-3 inset-x-3 z-[60] flex flex-col items-center gap-2">
                        {leftOut.length > 0 && !dialog && (
                            <div className="pointer-events-auto max-w-full flex flex-wrap items-center justify-center gap-x-4 gap-y-2 px-4 py-2 on-paper bg-white text-fg text-[15px] font-semibold border-2 border-dashed border-handle shadow-[4px_5px_0_rgb(0_0_0/.25)]">
                                <span className="flex items-center gap-3">
                                    <span aria-hidden="true" className="flex shrink-0 -space-x-3">
                                        {leftOut.slice(0, 3).map((img) => (
                                            <img key={img.id} src={img.src} alt="" draggable={false} className="w-9 h-9 object-cover bg-white border-2 border-white shadow-[0_0_0_1px_rgb(16_32_28/.35)]" />
                                        ))}
                                    </span>
                                    {leftOutText}
                                </span>
                                <span className="flex gap-2">{leftOutButtons}</span>
                            </div>
                        )}
                        {notice && (
                            <div className="pointer-events-auto max-w-full flex items-center gap-1 pl-4 pr-1.5 min-h-[2.75rem] on-paper bg-white text-fg text-[15px] font-medium shadow-[4px_5px_0_rgb(0_0_0/.25)]">
                                <span className="truncate pr-2">{notice.text}</span>
                                {notice.canUndo && (
                                    <button onClick={undoRemove} className="h-9 px-3 shrink-0 rounded-cut font-bold text-accent underline underline-offset-4 decoration-2 hover:bg-line/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-current">
                                        Undo
                                    </button>
                                )}
                                <button onClick={dismissNotice} aria-label="Dismiss" className="h-9 w-9 shrink-0 flex items-center justify-center rounded-cut hover:bg-line/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-current">
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                {/* --- IMAGE EDITOR: floats over the preview on desktop, docks
                    under it on phones, so the image stays in sight. --- */}
                {selection.length > 0 && (
                    <section
                        aria-label={`Edit ${selectedImage ? selectedImage.name : plural(selection.length, 'photo')}`}
                        className="on-steel no-print relative shrink-0 z-40 bg-steel text-fg px-3 pt-4 pb-2 flex flex-wrap items-center gap-x-3 gap-y-1
                            land:flex-nowrap
                            desk:absolute desk:bottom-4 desk:left-1/2 desk:-translate-x-1/2 desk:w-[min(28rem,calc(100%-2rem))] xl:desk:w-[min(54rem,calc(100%-2rem))]
                            desk:rounded-cut desk:shadow-[5px_6px_0_rgb(0_0_0/.3)] xl:desk:flex-nowrap"
                    >
                        <EdgeTicks scale={previewScale} />
                        {selectedImage ? (<>
                            <img src={selectedImage.src} alt="" draggable={false} className="w-11 h-11 tiny:hidden shrink-0 object-cover bg-white border-2 border-white" />
                            <div className="flex-1 min-w-0">
                                <p className="text-base leading-tight font-bold truncate">{selectedImage.name}</p>
                                {selectedPlaced && (
                                    <p className={`text-sm tabular-nums truncate ${MUTED}`}>
                                        {selectedPlaced.clamped && (
                                            <span className="text-accent font-semibold">
                                                <AlertCircle className="inline w-3 h-3 -mt-0.5" aria-hidden="true" /> Largest that fits ·{' '}
                                            </span>
                                        )}
                                        {sizeText(selectedPlaced.width, selectedPlaced.height, otherUnit(unit))}
                                        {selectedLike && ` · like ${selectedLike}`}
                                    </p>
                                )}
                            </div>

                            {isFiller(selectedImage) ? fillerNote(selectedPlaced ? 'Fits its space by itself' : 'No space for it now') : (
                            <div className="order-last w-full flex items-center gap-2 land:order-none land:w-auto xl:desk:order-none xl:desk:w-auto">
                                {selectedPlaced && selectedBase && (
                                    <div role="group" aria-label={`Printed size in ${unit}`} className="flex items-center gap-1.5 shrink-0">
                                        {(['width', 'height'] as const).map((side) => (
                                            <React.Fragment key={side}>
                                                {side === 'height' && <span className="text-[15px] font-semibold">×</span>}
                                                <NumberField
                                                    id={`selected-${side}`}
                                                    label={`Printed ${side} in ${unit}`}
                                                    value={inUnit(selectedPlaced[side], unit)}
                                                    digits={digits}
                                                    min={inUnit(selectedBase[side] * 0.1, unit)}
                                                    max={inUnit(selectedBase[side] * selectedMaxScale, unit, Math.floor)}
                                                    onChange={(v) => setSelectedSide(side, v * inMM)}
                                                    className="w-16 h-10 text-center text-[1.375rem] !bg-white !rounded-[2px] border-[1.5px] !border-ink focus:!ring-2 focus:!ring-handle"
                                                />
                                            </React.Fragment>
                                        ))}
                                        <span className="text-[15px] font-semibold select-none">{unit}</span>
                                    </div>
                                )}
                                <div className="flex-1 min-w-0 flex items-center land:w-44 land:flex-none xl:desk:w-48 xl:desk:flex-none">
                                    <button onClick={() => setSelectedPercent(selectedPercent - 5)} disabled={selectedPercent <= 10} aria-label="Smaller" className={`${ICON_BUTTON} tiny:hidden`}>
                                        <Minus className="w-4 h-4" />
                                    </button>
                                    <input
                                        type="range"
                                        aria-label="Photo size"
                                        aria-valuetext={`${selectedPercent}%`}
                                        min={10}
                                        max={200}
                                        step={5}
                                        value={selectedPercent}
                                        onChange={(e) => setSelectedPercent(Number(e.target.value))}
                                        style={rangeFill(selectedPercent, 10, 200)}
                                        className={`${RANGE} min-w-0 flex-1`}
                                    />
                                    <button onClick={() => setSelectedPercent(selectedPercent + 5)} disabled={selectedPercent >= 200} aria-label="Bigger" className={`${ICON_BUTTON} tiny:hidden`}>
                                        <Plus className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                            )}
                        </>) : (<>
                            <span aria-hidden="true" className="w-11 h-11 tiny:hidden shrink-0 flex items-center justify-center bg-white shadow-[3px_3px_0_#fff,3px_3px_0_1px_rgb(16_32_28/.35)] border border-ink/35 font-display text-2xl leading-none font-bold tabular-nums">
                                {selection.length}
                            </span>
                            <div className="flex-1 min-w-0 pl-1 tiny:pl-0">
                                <p className="text-base leading-tight font-bold truncate">
                                    {selection.length === images.length ? 'All ' : ''}{plural(selection.length, 'photo')} selected
                                </p>
                                <p className={`text-sm tabular-nums truncate ${MUTED}`}>
                                    {resizable.length > 0 && (shortestSelected === longestSelected
                                        ? `Longest side ${longestSelected} ${unit}`
                                        : `Longest side ${shortestSelected} to ${longestSelected} ${unit}`)}
                                </p>
                            </div>

                            {resizable.length === 0 ? fillerNote('Fit their spaces by themselves') : (
                            <div className="order-last w-full flex items-center gap-2 land:order-none land:w-auto xl:desk:order-none xl:desk:w-auto">
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <NumberField
                                        id="selected-longest"
                                        label={`Longest side of the selected photos in ${unit}`}
                                        digits={digits}
                                        value={longestSelected}
                                        min={longestMin}
                                        max={longestMax}
                                        onChange={setSelectedLongest}
                                        className="w-16 h-10 text-center text-[1.375rem] !bg-white !rounded-[2px] border-[1.5px] !border-ink focus:!ring-2 focus:!ring-handle"
                                    />
                                    <span className="text-[15px] font-semibold select-none">{unit}</span>
                                </div>
                                <div className="flex-1 min-w-0 flex items-center land:w-44 land:flex-none xl:desk:w-48 xl:desk:flex-none">
                                    <button onClick={() => setSelectedLongest(longestSelected - bigStep)} disabled={longestSelected <= longestMin} aria-label="Smaller" className={`${ICON_BUTTON} tiny:hidden`}>
                                        <Minus className="w-4 h-4" />
                                    </button>
                                    <input
                                        type="range"
                                        aria-label="Size of the selected photos"
                                        aria-valuetext={`${longestSelected} ${unit}`}
                                        step={step}
                                        min={longestMin}
                                        max={longestMax}
                                        value={longestSelected}
                                        onChange={(e) => setSelectedLongest(Number(e.target.value))}
                                        style={rangeFill(longestSelected, longestMin, longestMax)}
                                        className={`${RANGE} min-w-0 flex-1`}
                                    />
                                    <button onClick={() => setSelectedLongest(longestSelected + bigStep)} disabled={longestSelected >= longestMax} aria-label="Bigger" className={`${ICON_BUTTON} tiny:hidden`}>
                                        <Plus className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                            )}
                        </>)}

                        <div className="flex items-center shrink-0">
                            <button
                                onClick={() => (fitMode === 'real' ? setFitMode('page') : showRealSize())}
                                aria-pressed={fitMode === 'real'}
                                aria-label="See real size on screen"
                                title="See real size on screen"
                                className={`${ICON_BUTTON} ${fitMode === 'real' ? '!bg-handle !text-ink' : ''}`}
                            >
                                <Ruler className="w-4 h-4" />
                            </button>
                            <button onClick={resetSelected} disabled={!resized} aria-label="Reset size" title="Reset size" className={`${ICON_BUTTON} ${resized ? '' : 'max-desk:hidden'}`}>
                                <RotateCcw className="w-4 h-4" />
                            </button>
                            <button onClick={() => removeImages(selectedIds)} aria-label={selectedImage ? 'Remove photo' : 'Remove photos'} title={selectedImage ? 'Remove photo' : 'Remove photos'} className={`${ICON_BUTTON} !text-danger`}>
                                <Trash2 className="w-4 h-4" />
                            </button>
                            <button onClick={() => setSelectedIds([])} aria-label="Done" title="Done" className={ICON_BUTTON}>
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                    </section>
                )}

                {/* Drop overlay while dragging files anywhere over the preview */}
                {isDraggingFile && hasImages && (
                    <div className="no-print absolute inset-0 z-50 bg-black/30 border-4 border-dashed border-handle pointer-events-none flex items-center justify-center">
                        <span className="px-5 py-3 bg-handle text-ink font-display text-3xl leading-none font-bold">
                            Drop to add photos
                        </span>
                    </div>
                )}
            </main>

            {/* --- PHONE TAB BAR (a left rail in landscape) --- */}
            <nav
                aria-label="Panels"
                className="[grid-area:nav] desk:hidden no-print grid grid-cols-3 land:grid-cols-1 land:w-[5.5rem] land:content-center land:gap-2"
            >
                {([
                    { key: 'settings' as const, label: 'Size & paper' },
                    { key: 'add' as const, label: 'Add photos' },
                    { key: 'sequence' as const, label: hasImages ? plural(images.length, 'photo') : 'Photos' },
                ]).map(({ key, label }) => {
                    const item = `h-16 px-1 font-display text-xl leading-none font-bold border-t-[3px] land:border-t-0 land:border-l-[3px] transition-colors ${FOCUS}`;
                    if (key === 'add') {
                        return (
                            <button key={key} onClick={openFilePicker} className={`${item} border-transparent text-accent`}>
                                {isProcessing ? 'Opening…' : label}
                            </button>
                        );
                    }
                    const active = activeTab === key && mobilePanelOpen;
                    return (
                        <button
                            key={key}
                            onClick={() => toggleMobileTab(key)}
                            aria-expanded={active}
                            aria-controls="controls"
                            className={`${item} ${active ? 'border-handle bg-line/10' : 'border-transparent'}`}
                        >
                            {label}
                        </button>
                    );
                })}
            </nav>

            {/* --- DIALOGS --- */}
            <Modal open={dialog === 'calibrate'} onClose={() => setDialog(null)} title="Match your screen" className="mt-3 sm:w-[36rem] land:w-[calc(100vw-1.5rem)]">
                <CalibrateScreen
                    // Phones pack far more CSS pixels into a mm than monitors do.
                    initial={screenPxPerMM ? screenPxPerMM / pixelRatio : window.matchMedia('(pointer: coarse)').matches ? 6 : PX_PER_MM}
                    onSave={saveCalibration}
                    onCancel={() => setDialog(null)}
                />
            </Modal>

            <Modal open={dialog === 'print'} onClose={() => setDialog(null)} title="Print at exact size" className="m-auto sm:w-[28rem]">
                <div className="p-5 space-y-4">
                    <div>
                        <h2 className="font-display text-3xl leading-none font-bold">Print at exact size</h2>
                        <p className={`mt-2 text-base leading-snug ${MUTED}`}>
                            In the print window that opens next, check these two settings. Otherwise the printer may resize your photos.
                        </p>
                    </div>

                    <dl className="on-paper bg-white text-fg divide-y-2 divide-dashed divide-line/25 text-base">
                        <div className="px-4 py-3 flex items-baseline justify-between gap-4">
                            <dt className={MUTED}>Paper size</dt>
                            <dd className="font-semibold text-right">{currentPaper.label} <span className={`font-normal ${MUTED}`}>({size(currentPaper.width, currentPaper.height)})</span></dd>
                        </div>
                        <div className="px-4 py-3 flex items-baseline justify-between gap-4">
                            <dt className={MUTED}>Scale</dt>
                            <dd className="font-semibold text-right">
                                100% or “Actual size”
                                <span className="block font-normal text-danger">Not “Fit to page”</span>
                            </dd>
                        </div>
                    </dl>

                    {shrunk.length > 0 && (
                        <p className="text-[15px] leading-snug px-4 py-3 border-2 border-dashed border-handle">
                            <strong className="font-semibold">{plural(shrunk.length, 'photo')} did not fit {currentPaper.label}</strong> and will print smaller:{' '}
                            {shrunk[0].name} at {size(shrunk[0].width, shrunk[0].height)}{shrunk.length > 1 && ` and ${shrunk.length - 1} more`}.
                        </p>
                    )}

                    {leftOut.length > 0 && (
                        <p className="text-[15px] leading-snug px-4 py-3 border-2 border-dashed border-handle">
                            <strong className="font-semibold">{leftOutText}</strong> {leftOut.length === 1 ? 'It' : 'They'} will not print.{' '}
                            <span className="flex gap-2 mt-3">{leftOutButtons}</span>
                        </p>
                    )}

                    <ToggleRow id="dialog-check-line" label={`Print a ${unit === 'mm' ? '5 cm' : '2 inch'} check line`} hint={checkLineHint} checked={checkLine} onChange={setCheckLine} />

                    <label className={`flex items-center gap-2.5 min-h-[2.75rem] text-[15px] cursor-pointer ${MUTED}`}>
                        <input type="checkbox" checked={!remindBeforePrint} onChange={(e) => setRemindBeforePrint(!e.target.checked)} className="w-5 h-5 accent-[#FF7A1A]" />
                        Don’t show this again
                    </label>

                    <div className="flex gap-2">
                        <button type="button" onClick={() => setDialog(null)} className={SECONDARY}>Cancel</button>
                        <button type="button" autoFocus onClick={printNow} className={`${PRIMARY} flex-1`}>
                            Print {plural(stats.pages, 'sheet')}
                        </button>
                    </div>
                </div>
            </Modal>

            {/* --- PRINT STYLES --- */}
            <style>{`
                @media print {
                    /* Only the sheets should survive */
                    .no-print { display: none !important; }

                    /* Paper is paper: print output ignores the dark theme. */
                    :root, html, body {
                        color-scheme: light !important;
                        color: #18181b !important;
                    }

                    body, html, #root, .app-container {
                        height: auto !important;
                        overflow: visible !important;
                        display: block !important;
                        background: #fff !important;
                    }

                    @page {
                        size: ${currentPaper.width}mm ${currentPaper.height}mm;
                        margin: 0;
                    }

                    .print-main, .print-stage, .print-scroll {
                        display: block !important;
                        height: auto !important;
                        overflow: visible !important;
                        padding: 0 !important;
                        margin: 0 !important;
                        background: #fff !important;
                    }

                    .print-container {
                        display: block !important;
                        padding: 0 !important;
                        margin: 0 !important;
                        width: 100% !important;
                    }

                    /* Undo the on-screen preview scaling — printing from a phone
                       used to emit tiny, shrunken pages. */
                    .page-wrapper, .page-block, .sheet-scaler {
                        width: auto !important;
                        height: auto !important;
                        max-width: none !important;
                        transform: none !important;
                        position: static !important;
                        margin: 0 !important;
                        padding: 0 !important;
                    }

                    .page-wrapper {
                        break-after: page;
                        page-break-after: always;
                    }
                    .page-wrapper:last-child {
                        break-after: auto;
                        page-break-after: auto;
                    }

                    /* Never print the on-screen selection marks. */
                    .sheet-item { outline: none !important; box-shadow: none !important; }

                    .print-sheet {
                        box-shadow: none !important;
                        border: none !important;
                        outline: none !important;
                        overflow: hidden !important;
                        print-color-adjust: exact;
                        -webkit-print-color-adjust: exact;
                    }
                }
            `}</style>
        </div>
        </UnitContext.Provider>
    );
}
