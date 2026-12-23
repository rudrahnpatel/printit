import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import {
    Upload,
    Printer,
    Settings,
    Trash2,
    RotateCcw,
    Ruler,
    Layout,
    AlertCircle,
    Scaling,
    List,
    GripVertical,
    ImagePlus,
    Loader2,
    ZoomIn,
    ZoomOut,
    Maximize,
    MoveHorizontal,
    ChevronUp,
    ChevronDown,
    Plus,
    Minus,
    X,
    Wand2,
    Sun,
    Moon,
    Monitor,
    Palette,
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
}

interface PackedImage extends BinImage {
    x: number;
    y: number;
    pageIndex: number;
    renderWidth: number;
    renderHeight: number;
    clamped: boolean; // True when the image had to be shrunk to fit the page
}

class Packer {
    width: number;
    height: number;
    freeRects: Rect[];

    constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        this.freeRects = [{ x: 0, y: 0, width: width, height: height }];
    }

    pack(width: number, height: number, allowRotation: boolean): { x: number, y: number, rotated: boolean } | null {
        let bestScore = Number.MAX_VALUE;
        let bestRectIndex = -1;
        let bestRotated = false;

        for (let i = 0; i < this.freeRects.length; i++) {
            const free = this.freeRects[i];

            // Check normal orientation
            if (free.width >= width && free.height >= height) {
                const score = Math.min(free.width - width, free.height - height);
                if (score < bestScore) {
                    bestScore = score;
                    bestRectIndex = i;
                    bestRotated = false;
                }
            }

            // Check rotated
            if (allowRotation && free.width >= height && free.height >= width) {
                const score = Math.min(free.width - height, free.height - width);
                if (score < bestScore) {
                    bestScore = score;
                    bestRectIndex = i;
                    bestRotated = true;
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

const PAPER_SIZES = {
    A4: { width: 210, height: 297, label: "A4", short: "A4", sub: "210 × 297 mm" },
    Letter: { width: 215.9, height: 279.4, label: "Letter", short: "Letter", sub: "8.5 × 11 in" },
    Legal: { width: 215.9, height: 355.6, label: "Legal", short: "Legal", sub: "8.5 × 14 in" },
    A3: { width: 297, height: 420, label: "A3", short: "A3", sub: "297 × 420 mm" },
    Photo4x6: { width: 101.6, height: 152.4, label: "4×6 Photo", short: "4×6", sub: "4 × 6 in" },
};

type PaperKey = keyof typeof PAPER_SIZES;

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
const THEME_META: Record<Theme, { icon: React.ElementType, label: string, short: string }> = {
    system: { icon: Monitor, label: 'Theme: match system', short: 'System' },
    light: { icon: Sun, label: 'Theme: light', short: 'Light' },
    dark: { icon: Moon, label: 'Theme: dark', short: 'Dark' },
};

type Tab = 'settings' | 'sequence';
type FitMode = 'page' | 'width' | 'real' | null; // null = manual zoom

interface RemovedImage {
    image: BinImage;
    index: number;
}

/** Height of the "Sheet 1 · 8 images" caption above each sheet, incl. its margin. */
const SHEET_LABEL_PX = 28;

/** Thickness of the cm rulers along the top and left of each sheet. */
const RULER_PX = 18;

/** Every bank card, PAN card and driving licence is this size (ISO/IEC 7810 ID-1). */
const CARD_MM = { width: 85.6, height: 53.98, radius: 3.18 };

/** The printed check line needs this much margin to sit in. */
const CHECK_LINE_MM = 50;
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

const round1 = (v: number) => Math.round(v * 10) / 10;
const sizeMM = (w: number, h: number) => `${round1(w)} × ${round1(h)} mm`;
const sizeInches = (w: number, h: number) => `${(w / 25.4).toFixed(1)} × ${(h / 25.4).toFixed(1)} in`;

/** Everyday things to compare a print with. Longest side first, in mm. */
const FAMILIAR: [string, number, number][] = [
    ['a passport photo', 45, 35],
    ['a bank card', CARD_MM.width, CARD_MM.height],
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

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** --- SMALL UI PRIMITIVES --------------------------------------------- */

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';
const MUTED = 'text-zinc-500 dark:text-zinc-400';
const ICON_BUTTON = `h-9 w-9 touch:h-10 touch:w-10 shrink-0 flex items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-30 transition-colors ${FOCUS}`;

function SectionTitle({ icon: Icon, children }: { icon: React.ElementType, children: React.ReactNode }) {
    return (
        <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-100 flex items-center gap-2">
            <Icon className="w-4 h-4 text-zinc-400 dark:text-zinc-500" aria-hidden="true" /> {children}
        </h2>
    );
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
            className={`w-full min-h-[2.75rem] flex items-center justify-between gap-3 text-left rounded-lg ${FOCUS}`}
        >
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
                {label}
                {hint && <span className={`block text-xs font-normal mt-0.5 ${MUTED}`}>{hint}</span>}
            </span>
            <span className={`w-11 h-6 shrink-0 rounded-full transition-colors relative ${checked ? 'bg-indigo-600' : 'bg-zinc-300 dark:bg-zinc-700'}`}>
                <span className={`absolute top-0.5 left-0.5 bg-white w-5 h-5 rounded-full transition-transform shadow-sm ${checked ? 'translate-x-5' : ''}`} />
            </span>
        </button>
    );
}

/**
 * Number input that keeps a local draft while typing, so a field with a
 * minimum of 20 can still be typed as "1", "15", "150" without the first
 * keystroke being clamped. 16px text on touch stops iOS zooming on focus.
 */
function NumberField({ id, label, value, min, max, onChange, className = '' }: {
    id: string, label?: string, value: number, min: number, max: number,
    onChange: (v: number) => void, className?: string
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const round = (v: number) => Math.round(v * 10) / 10;
    return (
        <input
            id={id}
            type="number"
            inputMode="decimal"
            aria-label={label}
            min={min}
            max={max}
            value={draft ?? value}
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
            className={`min-w-0 text-sm touch:text-base text-center border-0 bg-transparent text-zinc-900 dark:text-zinc-100 tabular-nums focus:outline-none focus:ring-0 ${className}`}
        />
    );
}

const RANGE = `w-full h-6 touch:h-8 appearance-none bg-transparent cursor-pointer touch-manipulation rounded-full ${FOCUS}`;

function SliderRow({ id, label, value, unit, min, max, onChange, hint }: {
    id: string, label: string, value: number, unit: string, min: number, max: number,
    onChange: (v: number) => void, hint?: string
}) {
    return (
        <div className="space-y-1.5">
            <div className="flex justify-between items-center gap-2">
                <label htmlFor={id} className="text-sm font-medium text-zinc-700 dark:text-zinc-200">{label}</label>
                <span className="flex items-center h-9 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 pr-2.5 focus-within:border-indigo-500 focus-within:ring-1 focus-within:ring-indigo-500">
                    <NumberField id={`${id}-value`} label={`${label} in ${unit}`} value={value} min={min} max={max} onChange={onChange} className="w-14 h-full font-semibold" />
                    <span className={`text-xs select-none ${MUTED}`}>{unit}</span>
                </span>
            </div>
            <input
                id={id}
                type="range"
                min={min}
                max={max}
                value={value}
                onChange={(e) => onChange(Number(e.target.value))}
                className={RANGE}
            />
            {hint && <p className={`text-xs leading-snug ${MUTED}`}>{hint}</p>}
        </div>
    );
}

function Stepper({ id, label, value, min, max, step = 1, unit, onChange }: {
    id: string, label: string, value: number, min: number, max: number, step?: number, unit: string,
    onChange: (v: number) => void
}) {
    const set = (v: number) => onChange(clamp(Math.round(v * 10) / 10, min, max));
    const button = `w-10 shrink-0 flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-700 active:bg-zinc-100 dark:active:bg-zinc-600 disabled:opacity-30 disabled:hover:bg-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500`;
    return (
        <div>
            <label htmlFor={id} className="text-sm font-medium text-zinc-700 dark:text-zinc-200 mb-1.5 block">
                {label} <span className={`text-xs font-normal ${MUTED}`}>({unit})</span>
            </label>
            <div className="flex items-stretch h-10 touch:h-11 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 overflow-hidden focus-within:border-indigo-500">
                <button type="button" aria-label={`Decrease ${label}`} onClick={() => set(value - step)} disabled={value <= min} className={button}>
                    <Minus className="w-4 h-4" />
                </button>
                <NumberField id={id} value={value} min={min} max={max} onChange={onChange} className="flex-1 font-semibold" />
                <button type="button" aria-label={`Increase ${label}`} onClick={() => set(value + step)} disabled={value >= max} className={button}>
                    <Plus className="w-4 h-4" />
                </button>
            </div>
        </div>
    );
}

function Segmented<T extends string>({ label, value, options, onChange }: {
    label: string, value: T, options: { value: T, label: string, icon: React.ElementType }[], onChange: (v: T) => void
}) {
    return (
        <div role="group" aria-label={label} className="flex p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg gap-1">
            {options.map(({ value: option, label: text, icon: Icon }) => (
                <button
                    key={option}
                    type="button"
                    aria-pressed={value === option}
                    onClick={() => onChange(option)}
                    className={`flex-1 h-9 text-xs font-semibold rounded-md transition-colors flex items-center justify-center gap-1.5 ${FOCUS} ${value === option
                        ? 'bg-white dark:bg-zinc-700 text-indigo-600 dark:text-indigo-300 shadow-sm'
                        : 'text-zinc-600 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'}`}
                >
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" /> {text}
                </button>
            ))}
        </div>
    );
}

/** Paper sizes drawn to a common scale, so the choice is visual. */
function PaperPicker({ value, onChange }: { value: PaperKey, onChange: (v: PaperKey) => void }) {
    return (
        <fieldset>
            <legend className="w-full flex items-baseline justify-between text-sm font-medium text-zinc-700 dark:text-zinc-200 mb-1.5">
                Paper size
                <span className={`text-xs font-normal ${MUTED}`}>{PAPER_SIZES[value].sub}</span>
            </legend>
            <div className="grid grid-cols-5 gap-1.5">
                {(Object.keys(PAPER_SIZES) as PaperKey[]).map((key) => {
                    const paper = PAPER_SIZES[key];
                    const active = key === value;
                    return (
                        <label
                            key={key}
                            title={paper.sub}
                            className={`h-[4.25rem] flex flex-col items-center justify-end gap-1.5 pb-1.5 rounded-lg border cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-indigo-500
                                ${active
                                    ? 'border-indigo-600 dark:border-indigo-400 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                                    : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-600 hover:bg-zinc-50 dark:hover:bg-zinc-800'}`}
                        >
                            <input
                                type="radio"
                                name="paper-size"
                                value={key}
                                checked={active}
                                onChange={() => onChange(key)}
                                aria-label={`${paper.label}, ${paper.sub}`}
                                className="sr-only"
                            />
                            <span
                                aria-hidden="true"
                                className={`rounded-[2px] border-[1.5px] ${active ? 'border-indigo-500 bg-white dark:bg-indigo-300/20' : 'border-zinc-400 dark:border-zinc-500'}`}
                                style={{ width: paper.width * 0.075, height: paper.height * 0.075 }}
                            />
                            <span className="text-xs font-medium leading-none whitespace-nowrap">{paper.short}</span>
                        </label>
                    );
                })}
            </div>
        </fieldset>
    );
}

/** cm ruler. `mark` highlights the span of the selected image. */
const SheetRuler = React.memo(function SheetRuler({ lengthMM, scale, vertical = false, markStart, markLength }: {
    lengthMM: number, scale: number, vertical?: boolean, markStart?: number, markLength?: number
}) {
    const mm = PX_PER_MM * scale;
    const labelEvery = [1, 2, 5, 10].find((cm) => cm * 10 * mm >= 20) ?? 10;
    const tickEvery = mm >= 3 ? 1 : mm >= 0.9 ? 5 : 10;
    let ticks = '';
    const labels: number[] = [];
    for (let at = 0; at <= lengthMM; at += tickEvery) {
        const size = at % 10 === 0 ? 6 : at % 5 === 0 ? 4 : 2;
        const pos = (at * mm).toFixed(2);
        ticks += vertical ? `M${RULER_PX} ${pos}h${-size}` : `M${pos} ${RULER_PX}v${-size}`;
        if (at % (labelEvery * 10) === 0 && at > 0 && (lengthMM - at) * mm > 6) labels.push(at);
    }
    const length = lengthMM * mm;
    return (
        <svg
            aria-hidden="true"
            className="block text-zinc-500 dark:text-zinc-400"
            width={vertical ? RULER_PX : length}
            height={vertical ? length : RULER_PX}
        >
            {markStart !== undefined && markLength !== undefined && (
                <rect
                    className="fill-indigo-200 dark:fill-indigo-500/50"
                    {...(vertical
                        ? { x: 0, y: markStart * mm, width: RULER_PX, height: markLength * mm }
                        : { x: markStart * mm, y: 0, width: markLength * mm, height: RULER_PX })}
                />
            )}
            <path d={ticks} stroke="currentColor" strokeWidth={1} fill="none" />
            {labels.map((at) => (
                <text
                    key={at}
                    className="fill-current"
                    fontSize={9}
                    textAnchor="middle"
                    {...(vertical ? { x: 6, y: at * mm + 3 } : { x: at * mm, y: 9 })}
                >
                    {at / 10}
                </text>
            ))}
        </svg>
    );
});

/** Width and height drawn on the image itself, at a constant on-screen size. */
function DimensionMarks({ width, height, scale }: { width: number, height: number, scale: number }) {
    const w = width * PX_PER_MM * scale;
    const h = height * PX_PER_MM * scale;
    const label = 'absolute px-1.5 py-0.5 rounded bg-indigo-600 text-white text-xs leading-none font-semibold tabular-nums whitespace-nowrap';
    return (
        <div
            aria-hidden="true"
            className="no-print absolute top-0 left-0 pointer-events-none z-10"
            style={{ width: w, height: h, transform: `scale(${1 / scale})`, transformOrigin: 'top left' }}
        >
            {w >= 64 && h >= 28 && (
                <>
                    <span className="absolute top-3 inset-x-0 border-t border-indigo-600" />
                    <span className={`${label} top-3 left-1/2 -translate-x-1/2 -translate-y-1/2`}>{round1(width)} mm</span>
                </>
            )}
            {h >= 84 && w >= 64 && (
                <>
                    <span className="absolute left-3 inset-y-0 border-l border-indigo-600" />
                    <span className={`${label} left-3 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90`}>{round1(height)} mm</span>
                </>
            )}
        </div>
    );
}

/** Printed in the bottom margin, so the real print size can be measured. */
function CheckLine({ left, top }: { left: number, top: number }) {
    const ticks = Array.from({ length: CHECK_LINE_MM / 10 + 1 }, (_, cm) => {
        const end = cm === 0 || cm * 10 === CHECK_LINE_MM;
        return `M${cm * 10} ${end ? 0 : 1}V${end ? 4 : 3}`;
    }).join('');
    return (
        <svg
            className="check-line absolute overflow-visible"
            role="img"
            aria-label="5 cm check line"
            viewBox="0 0 80 4"
            style={{ left: `${left}mm`, top: `${top}mm`, width: '80mm', height: '4mm' }}
        >
            <path d={`M0 2H${CHECK_LINE_MM}${ticks}`} stroke="#18181b" strokeWidth={0.2} fill="none" />
            <text x={CHECK_LINE_MM + 2} y={2.9} fontSize={2.6} fill="#18181b">This line is 5 cm</text>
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
            className={`no-print w-[calc(100vw-1.5rem)] max-w-none max-h-[calc(100dvh-1.5rem)] rounded-2xl bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-2xl backdrop:bg-black/50 ${className}`}
        >
            {open && children}
        </dialog>
    );
}

const PRIMARY = `h-11 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 ${FOCUS}`;
const SECONDARY = `h-11 px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 text-sm font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 flex items-center justify-center gap-2 transition-colors ${FOCUS}`;

/**
 * Browsers cannot know how big a screen physically is, so the user matches an
 * outline to a real card. The controls sit above the outline: they stay put
 * while it grows, and stay reachable while a card is held over it.
 */
function CalibrateScreen({ initial, onSave, onCancel }: { initial: number, onSave: (pxPerMM: number) => void, onCancel: () => void }) {
    const [pxPerMM, setPxPerMM] = useState(initial);
    const [areaWidth, setAreaWidth] = useState(Infinity);
    const areaRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const update = () => setAreaWidth(areaRef.current?.clientWidth ?? Infinity);
        update();
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);
    const cut = CARD_MM.width * pxPerMM > areaWidth;
    const set = (v: number) => setPxPerMM(clamp(v, 2.5, 8));
    return (
        <div className="flex flex-col land:flex-row">
            <div className="contents land:block land:w-72 land:shrink-0">
                <div className="px-5 pt-5 space-y-2">
                    <h2 className="text-lg font-bold">Match your screen</h2>
                    <p className={`text-sm leading-relaxed ${MUTED}`}>
                        Hold a bank card, PAN card or driving licence sideways, flat on the drawing. Move the slider until
                        {cut ? ' the drawing is exactly as tall as your card.' : ' the drawing is exactly as big as your card.'}
                    </p>
                </div>
                {/* Sticky, so on short phones the whole card and the slider fit together. */}
                <div className="sticky top-0 z-10 bg-white dark:bg-zinc-900 px-5 pt-2 pb-4 space-y-2">
                    <div className="flex items-center gap-1 -mx-2">
                        <button type="button" onClick={() => set(pxPerMM * 0.995)} aria-label="Drawing slightly smaller" className={ICON_BUTTON}>
                            <Minus className="w-4 h-4" />
                        </button>
                        <input type="range" aria-label="Drawing size" min={2.5} max={8} step={0.01} value={pxPerMM} onChange={(e) => set(Number(e.target.value))} className={`${RANGE} min-w-0 flex-1`} />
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
            <div ref={areaRef} className="flex-1 min-w-0 overflow-hidden flex justify-center items-center py-4 bg-zinc-100 dark:bg-zinc-950">
                <div
                    data-testid="card"
                    aria-hidden="true"
                    className="relative shrink-0 bg-indigo-600"
                    style={{ width: CARD_MM.width * pxPerMM, height: CARD_MM.height * pxPerMM, borderRadius: CARD_MM.radius * pxPerMM }}
                >
                    <span className="absolute rounded bg-amber-300" style={{ left: '22%', top: '34%', width: '13%', height: '17%' }} />
                    <span className="absolute rounded-full bg-white/50" style={{ left: '22%', top: '66%', width: '56%', height: '5%' }} />
                    <span className="absolute rounded-full bg-white/50" style={{ left: '22%', top: '78%', width: '32%', height: '4%' }} />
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
    const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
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
    const [checkLine, setCheckLine] = useState(() => readStored(CHECK_LINE_KEY) === 'on');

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
            document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
            document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#18181b' : '#ffffff');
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
    useEffect(() => writeStored(CHECK_LINE_KEY, checkLine ? 'on' : 'off'), [checkLine]);

    const realScale = screenPxPerMM ? screenPxPerMM / pixelRatio / PX_PER_MM : 1;
    const previewScale = fitMode === 'real' ? realScale : fitMode ? fitScale[fitMode] : zoom;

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

    const setManualZoom = (next: number) => {
        setFitMode(null);
        setZoom(clamp(next, 0.1, 3));
    };

    // Bring the selected image into view, e.g. when picked from the list.
    useEffect(() => {
        if (!selectedImageId) return;
        const frame = requestAnimationFrame(() => {
            document.getElementById(`sheet-${selectedImageId}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
        return () => cancelAnimationFrame(frame);
    }, [selectedImageId, fitMode]);

    // --- HANDLERS ---

    const handleFileUpload = useCallback(async (files: FileList | File[] | null) => {
        if (!files || files.length === 0) return;

        const fileList = Array.from(files);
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
            notify(`${plural(skipped, 'file')} skipped: not a readable image.`);
        } else if (loaded.length > 0) {
            notify(`${plural(loaded.length, 'image')} added.`);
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

    const openFilePicker = () => fileInputRef.current?.click();

    const cycleTheme = () => setTheme((t) => THEME_ORDER[(THEME_ORDER.indexOf(t) + 1) % THEME_ORDER.length]);

    const removeImage = useCallback((id: string) => {
        const index = imagesRef.current.findIndex((img) => img.id === id);
        if (index === -1) return;
        const image = imagesRef.current[index];
        setImages((prev) => prev.filter((img) => img.id !== id));
        setSelectedImageId((current) => (current === id ? null : current));
        notify(`Removed ${image.name}`, [{ image, index }]);
    }, [notify]);

    const clearAll = () => {
        const removed = images.map((image, index) => ({ image, index }));
        setImages([]);
        setSelectedImageId(null);
        notify(`Removed ${plural(removed.length, 'image')}`, removed);
    };

    const updateImageScale = (id: string, newScale: number) => {
        setImages((prev) => prev.map((img) => (img.id === id ? { ...img, scale: newScale } : img)));
    };

    const selectImage = (id: string) => setSelectedImageId(id);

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
        const visible = activeTab === tab && showMobilePanel && !selectedImageId;
        setSelectedImageId(null); // the panel and the image editor share the same slot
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

    const packedPages = useMemo<PackedImage[][]>(() => {
        if (images.length === 0) return [];

        const paper = PAPER_SIZES[paperSize];
        const safeMargin = clamp(margin, 0, maxMargin);
        const safeGap = clamp(gap, 0, MAX_GAP_MM);
        const printableWidth = Math.max(MIN_PRINTABLE_MM, paper.width - safeMargin * 2);
        const printableHeight = Math.max(MIN_PRINTABLE_MM, paper.height - safeMargin * 2);

        // 1. Resolve each image to its physical print size
        const todoList = images.map((img) => {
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

        // 2. Order
        if (sortStrategy === 'smart') {
            todoList.sort((a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height));
        }

        // 3. Pack. The bin is grown by one gap so the trailing gap of the last
        // row/column falls outside the printable area rather than stealing
        // space from it (this is what made full-width images spill onto their
        // own page before).
        const pages: PackedImage[][] = [];
        let currentPageIndex = 0;
        let currentPacker = new Packer(printableWidth + safeGap, printableHeight + safeGap);
        let currentPageImages: PackedImage[] = [];

        for (const img of todoList) {
            const wWithGap = img.width + safeGap;
            const hWithGap = img.height + safeGap;

            let node = currentPacker.pack(wWithGap, hWithGap, allowRotation);

            if (!node) {
                if (currentPageImages.length > 0) {
                    pages.push(currentPageImages);
                    currentPageIndex++;
                }
                currentPacker = new Packer(printableWidth + safeGap, printableHeight + safeGap);
                currentPageImages = [];
                node = currentPacker.pack(wWithGap, hWithGap, allowRotation);
                if (!node) node = { x: 0, y: 0, rotated: false }; // Fallback
            }

            currentPageImages.push({
                ...img,
                x: node.x,
                y: node.y,
                rotated: node.rotated,
                pageIndex: currentPageIndex,
                renderWidth: node.rotated ? img.height : img.width,
                renderHeight: node.rotated ? img.width : img.height,
            });
        }

        if (currentPageImages.length > 0) pages.push(currentPageImages);

        return pages;
    }, [images, paperSize, margin, gap, allowRotation, baseSize, sortStrategy, maxMargin]);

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
            saved: Math.max(0, images.length - packedPages.length),
            clamped: packedPages.some((page) => page.some((img) => img.clamped)),
        };
    }, [packedPages, currentPaper, margin, maxMargin, images.length]);

    const selectedImage = images.find((i) => i.id === selectedImageId);
    const selectedPlaced = selectedImageId ? placedById.get(selectedImageId) : undefined;

    const printNow = useCallback(() => {
        if (images.length === 0) return;
        setDialog(null);
        setShowMobilePanel(false);
        setSelectedImageId(null);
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
                target.tagName === 'INPUT' || target.tagName === 'SELECT' ||
                target.tagName === 'TEXTAREA' || target.isContentEditable
            );

            if (dialog) return; // the dialog handles its own keys
            if (e.key === 'Escape') {
                if (selectedImageId) setSelectedImageId(null);
                else setShowMobilePanel(false);
                return;
            }
            if (typing) return;
            if ((e.key === 'Delete' || e.key === 'Backspace') && selectedImageId) {
                e.preventDefault();
                removeImage(selectedImageId);
            }
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p' && images.length > 0) {
                e.preventDefault();
                handlePrint();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [selectedImageId, showMobilePanel, removeImage, handlePrint, images.length, dialog]);

    // --- RENDER ---

    const paperWidthPx = currentPaper.width * PX_PER_MM;
    const paperHeightPx = currentPaper.height * PX_PER_MM;
    const safeMargin = clamp(margin, 0, maxMargin);
    const hasImages = images.length > 0;
    // On phones the image editor replaces the panel while an image is selected.
    const mobilePanelOpen = showMobilePanel && !selectedImage;
    const selectedPercent = selectedImage ? Math.round(selectedImage.scale * 100) : 100;

    const printableWidth = currentPaper.width - safeMargin * 2;
    const printableHeight = currentPaper.height - safeMargin * 2;
    const checkLineFits = safeMargin >= CHECK_LINE_MARGIN_MM && printableWidth >= CHECK_LINE_MM;
    const checkLineHint = checkLineFits
        ? 'Measure it on the print. If it is 5 cm, every image is the size shown here.'
        : `Needs a margin of at least ${CHECK_LINE_MARGIN_MM} mm and a ${CHECK_LINE_MM} mm wide print area.`;
    const shrunk = Array.from(placedById.values()).filter((img) => img.clamped);

    // Largest scale of the selected image that still fits on the paper.
    const selectedBase = selectedImage ? baseSize(selectedImage) : null;
    const selectedMaxScale = selectedBase
        ? Math.max(
            Math.min(printableWidth / selectedBase.width, printableHeight / selectedBase.height),
            allowRotation ? Math.min(printableHeight / selectedBase.width, printableWidth / selectedBase.height) : 0
        )
        : 1;
    const setSelectedSide = (side: 'width' | 'height', mm: number) => {
        if (selectedImage && selectedBase) updateImageScale(selectedImage.id, Math.min(mm / selectedBase[side], selectedMaxScale));
    };
    const selectedLike = selectedPlaced ? familiarSize(selectedPlaced.width, selectedPlaced.height) : null;

    const setSelectedPercent = (percent: number) => {
        if (selectedImage) updateImageScale(selectedImage.id, clamp(percent, 10, 200) / 100);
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

    const zoomControls = (
        <>
            <button onClick={() => setManualZoom(previewScale - 0.1)} aria-label="Zoom out" disabled={previewScale <= 0.1} className={ICON_BUTTON}>
                <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 tabular-nums w-10 text-center select-none">
                {Math.round(previewScale * 100)}%
            </span>
            <button onClick={() => setManualZoom(previewScale + 0.1)} aria-label="Zoom in" disabled={previewScale >= 3} className={ICON_BUTTON}>
                <ZoomIn className="w-4 h-4" />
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
                    className={`${ICON_BUTTON} xl:w-auto xl:px-2.5 xl:gap-1.5 ${fitMode === mode ? '!bg-indigo-50 dark:!bg-indigo-500/15 !text-indigo-600 dark:!text-indigo-300' : ''}`}
                >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span className="hidden xl:inline text-xs font-semibold">{label}</span>
                </button>
            ))}
        </>
    );

    return (
        <div className="app-container overflow-hidden bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100 selection:bg-indigo-100 selection:text-indigo-900">

            {/* Single shared file input so every "add images" affordance works. */}
            <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    handleFileUpload(e.target.files);
                    e.target.value = ''; // allow re-picking the same file
                }}
            />

            {/* --- PHONE TOP BAR --- */}
            <header className="[grid-area:header] desk:hidden no-print bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 px-4 py-2 land:py-1 flex items-center gap-3">
                <div className="bg-indigo-600 rounded-lg p-1.5">
                    <Layout className="w-4 h-4 text-white" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 land:flex land:items-baseline land:gap-3">
                    <h1 className="text-base font-bold tracking-tight leading-tight">EzzPrint</h1>
                    <p className={`text-xs leading-tight truncate ${MUTED}`}>
                        {hasImages
                            ? `${plural(images.length, 'image')} on ${plural(stats.pages, 'sheet')}`
                            : `${currentPaper.label} · ${currentPaper.sub}`}
                    </p>
                </div>
                <button
                    onClick={handlePrint}
                    disabled={!hasImages}
                    className={`h-11 land:h-10 px-5 shrink-0 flex items-center gap-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold disabled:bg-zinc-200 disabled:text-zinc-500 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500 active:bg-indigo-700 transition-colors focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 ${FOCUS}`}
                >
                    <Printer className="w-4 h-4" aria-hidden="true" />
                    Print
                </button>
            </header>

            {/* --- CONTROLS: sidebar on desktop, docked panel on phones.
                The phone panel takes its own space instead of covering the
                preview, so every change stays visible while it is made. --- */}
            <aside
                id="controls"
                aria-label="Layout controls"
                className={`[grid-area:panel] no-print bg-white dark:bg-zinc-900 min-h-0 flex-col
                    ${mobilePanelOpen ? 'flex panel-enter' : 'hidden'}
                    h-[46dvh] border-t border-zinc-200 dark:border-zinc-800
                    land:h-auto land:w-80 land:border-t-0 land:border-l
                    desk:flex desk:h-auto desk:w-80 lg:desk:w-[22rem] desk:border-t-0 desk:border-r`}
            >
                {/* Phone panel header */}
                <div className="desk:hidden shrink-0 h-12 pl-4 pr-2 flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800">
                    <h2 className="text-base font-semibold">
                        {activeTab === 'settings' ? 'Settings' : `Images (${images.length})`}
                    </h2>
                    <button onClick={() => setShowMobilePanel(false)} aria-label="Close panel" className={ICON_BUTTON}>
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Desktop header + tabs */}
                <div className="hidden desk:block px-5 pt-5 pb-1 space-y-4">
                    <div className="flex items-center gap-2.5">
                        <div className="bg-indigo-600 rounded-lg p-1.5">
                            <Layout className="w-5 h-5 text-white" aria-hidden="true" />
                        </div>
                        <h1 className="text-xl font-bold tracking-tight">EzzPrint</h1>
                    </div>

                    <div role="tablist" aria-label="Controls" className="flex p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg gap-1">
                        {([
                            { key: 'settings' as const, label: 'Settings' },
                            { key: 'sequence' as const, label: `Images (${images.length})` },
                        ]).map(({ key, label }) => (
                            <button
                                key={key}
                                role="tab"
                                aria-selected={activeTab === key}
                                onClick={() => setActiveTab(key)}
                                className={`flex-1 h-9 text-sm font-semibold rounded-md transition-colors ${FOCUS} ${activeTab === key ? 'bg-white dark:bg-zinc-700 text-indigo-600 dark:text-indigo-300 shadow-sm' : 'text-zinc-600 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200'}`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 desk:px-5 py-4">
                    {/* TAB: SETTINGS */}
                    {activeTab === 'settings' && (
                        <div className="space-y-6">
                            <section className="space-y-3">
                                <SectionTitle icon={Scaling}>Image size</SectionTitle>
                                <ToggleRow
                                    id="uniform-size"
                                    label="Same size for all"
                                    hint={useUniformSize ? 'Every image gets the same longest side' : 'Images keep their relative sizes'}
                                    checked={useUniformSize}
                                    onChange={setUseUniformSize}
                                />
                                {useUniformSize ? (
                                    <SliderRow
                                        id="target-size"
                                        label="Longest side"
                                        value={clamp(targetSize, 20, maxTargetSize)}
                                        unit="mm"
                                        min={20}
                                        max={maxTargetSize}
                                        onChange={setTargetSize}
                                        hint={`${round1(targetSize / 10)} cm, or ${(targetSize / 25.4).toFixed(1)} inches`}
                                    />
                                ) : (
                                    <SliderRow
                                        id="global-scale"
                                        label="Scale"
                                        value={globalScale}
                                        unit="%"
                                        min={10}
                                        max={200}
                                        onChange={setGlobalScale}
                                        hint="100% prints each image at its natural size (96 DPI)."
                                    />
                                )}
                            </section>

                            <section className="space-y-4 pt-5 border-t border-zinc-100 dark:border-zinc-800">
                                <SectionTitle icon={Settings}>Paper and layout</SectionTitle>
                                <PaperPicker value={paperSize} onChange={setPaperSize} />
                                <div className="grid grid-cols-2 gap-3">
                                    <Stepper id="margin" label="Margin" value={margin} min={0} max={maxMargin} unit="mm" onChange={setMargin} />
                                    <Stepper id="gap" label="Gap" value={gap} min={0} max={MAX_GAP_MM} unit="mm" onChange={setGap} />
                                </div>
                                <ToggleRow
                                    id="auto-rotate"
                                    label="Rotate to fit"
                                    hint="Turn images sideways when it saves paper"
                                    checked={allowRotation}
                                    onChange={setAllowRotation}
                                />
                                <div className="space-y-1.5">
                                    <span className="text-sm font-medium text-zinc-700 dark:text-zinc-200 block">Arrangement</span>
                                    <Segmented
                                        label="Arrangement"
                                        value={sortStrategy}
                                        onChange={setSortStrategy}
                                        options={[
                                            { value: 'smart', label: 'Automatic', icon: Wand2 },
                                            { value: 'manual', label: 'My order', icon: List },
                                        ]}
                                    />
                                    <p className={`text-xs leading-snug ${MUTED}`}>
                                        {sortStrategy === 'smart'
                                            ? 'Largest first, which usually fits the most per sheet.'
                                            : 'Placed in the order shown under Images.'}
                                    </p>
                                </div>
                            </section>

                            <section className="space-y-3 pt-5 border-t border-zinc-100 dark:border-zinc-800">
                                <SectionTitle icon={Ruler}>Exact size</SectionTitle>
                                <ToggleRow
                                    id="check-line"
                                    label="Print a 5 cm check line"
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

                            {/* Desktop has a theme button in the toolbar instead. */}
                            <section className="desk:hidden space-y-3 pt-5 border-t border-zinc-100 dark:border-zinc-800">
                                <SectionTitle icon={Palette}>Theme</SectionTitle>
                                <Segmented
                                    label="Theme"
                                    value={theme}
                                    onChange={setTheme}
                                    options={THEME_ORDER.map((t) => ({ value: t, label: THEME_META[t].short, icon: THEME_META[t].icon }))}
                                />
                            </section>
                        </div>
                    )}

                    {/* TAB: IMAGES */}
                    {activeTab === 'sequence' && (!hasImages ? (
                        <div className="text-center py-10 flex flex-col items-center">
                            <ImagePlus className="w-9 h-9 mb-3 text-zinc-300 dark:text-zinc-600" aria-hidden="true" />
                            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">No images yet</p>
                            <p className={`text-xs mt-1 ${MUTED}`}>Images you add are listed here.</p>
                        </div>
                    ) : (
                        <div className="space-y-3">
                            <div className="flex justify-between items-center gap-2">
                                <span className={`text-xs ${MUTED}`}>
                                    {sortStrategy === 'smart' ? 'Arranged automatically' : 'Placed in this order'}
                                </span>
                                <span className="flex items-center gap-1 -mr-2">
                                    {sortStrategy === 'smart' && (
                                        <button onClick={() => setSortStrategy('manual')} className={`h-9 px-2 rounded-lg text-xs font-semibold text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors ${FOCUS}`}>
                                            Reorder
                                        </button>
                                    )}
                                    <button onClick={clearAll} className={`h-9 px-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors ${FOCUS}`}>
                                        Clear all
                                    </button>
                                </span>
                            </div>

                            <ul className="space-y-1.5">
                                {images.map((img, index) => {
                                    const placed = placedById.get(img.id);
                                    const manual = sortStrategy === 'manual';
                                    const moveButton = `h-5 w-8 touch:h-11 touch:w-9 flex items-center justify-center rounded text-zinc-500 dark:text-zinc-400 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 disabled:opacity-25 transition-colors ${FOCUS}`;
                                    return (
                                        <li
                                            key={img.id}
                                            draggable={manual}
                                            onDragStart={() => { dragItem.current = index; setDragIndex(index); }}
                                            onDragEnter={() => { dragOverItem.current = index; }}
                                            onDragEnd={handleSort}
                                            onDragOver={(e) => e.preventDefault()}
                                            className={`flex items-center gap-1.5 p-1.5 rounded-xl border transition-colors
                                                ${selectedImageId === img.id ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-500/10' : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'}
                                                ${dragIndex === index ? 'opacity-50' : ''}`}
                                        >
                                            {manual && (
                                                <span className="touch:hidden flex w-4 shrink-0 items-center justify-center text-zinc-400 dark:text-zinc-500 cursor-grab active:cursor-grabbing" title="Drag to reorder">
                                                    <GripVertical className="w-4 h-4" aria-hidden="true" />
                                                </span>
                                            )}

                                            <button
                                                onClick={() => selectImage(img.id)}
                                                className={`flex items-center gap-3 flex-1 min-w-0 text-left rounded-lg ${FOCUS}`}
                                            >
                                                <img src={img.src} alt="" className="w-11 h-11 shrink-0 rounded-lg object-cover bg-zinc-100 dark:bg-zinc-700" />
                                                <span className="flex-1 min-w-0">
                                                    <span className="block text-sm font-medium text-zinc-800 dark:text-zinc-100 truncate">{img.name}</span>
                                                    <span className={`block text-xs tabular-nums truncate ${MUTED}`}>
                                                        {placed && sizeMM(placed.width, placed.height)}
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
                                                onClick={() => removeImage(img.id)}
                                                aria-label={`Remove ${img.name}`}
                                                className={`h-10 w-10 shrink-0 flex items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors ${FOCUS}`}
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

                {/* Desktop footer: summary + actions */}
                <div className="hidden desk:block px-5 py-4 border-t border-zinc-200 dark:border-zinc-800 space-y-3">
                    {hasImages && (
                        <div className="space-y-1.5">
                            <div className={`flex items-center justify-between text-xs ${MUTED}`}>
                                <span>
                                    <strong className="font-semibold text-zinc-800 dark:text-zinc-100">{plural(stats.pages, 'sheet')}</strong> · {stats.coverage}% filled
                                </span>
                                {stats.saved > 0 && (
                                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                        Saves {plural(stats.saved, 'sheet')}
                                    </span>
                                )}
                            </div>
                            <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden" aria-hidden="true">
                                <div className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-[width] duration-300" style={{ width: `${stats.coverage}%` }} />
                            </div>
                        </div>
                    )}
                    <div className="flex gap-2">
                        <button
                            onClick={openFilePicker}
                            className={`h-11 px-4 shrink-0 rounded-xl border border-zinc-300 dark:border-zinc-700 text-sm font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 flex items-center justify-center gap-2 transition-colors ${hasImages ? '' : 'hidden'} ${FOCUS}`}
                        >
                            {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <ImagePlus className="w-4 h-4" aria-hidden="true" />}
                            Add
                        </button>
                        <button
                            onClick={handlePrint}
                            disabled={!hasImages}
                            className={`h-11 flex-1 bg-indigo-600 hover:bg-indigo-700 disabled:bg-zinc-200 disabled:text-zinc-500 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500 disabled:cursor-not-allowed text-white rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 ${FOCUS}`}
                        >
                            <Printer className="w-4 h-4" aria-hidden="true" />
                            {hasImages ? `Print ${plural(stats.pages, 'sheet')}` : 'Print'}
                        </button>
                    </div>
                </div>
            </aside>

            {/* --- MAIN PREVIEW AREA --- */}
            <main className="[grid-area:main] print-main min-w-0 min-h-0 flex flex-col overflow-hidden relative" {...dropHandlers}>

                {/* Desktop toolbar (phones get a floating zoom pill) */}
                <div className="hidden desk:flex no-print shrink-0 h-14 items-center justify-between gap-3 px-5 bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800">
                    <p className={`min-w-0 truncate text-sm ${MUTED}`}>
                        <strong className="font-semibold text-zinc-800 dark:text-zinc-100">{currentPaper.label}</strong> · {currentPaper.sub}
                    </p>
                    <div className="flex items-center gap-1 shrink-0">
                        {hasImages && (
                            <>
                                {zoomControls}
                                <span className="w-px h-5 bg-zinc-200 dark:bg-zinc-700 mx-1" aria-hidden="true" />
                            </>
                        )}
                        <button onClick={cycleTheme} aria-label={THEME_META[theme].label} title={THEME_META[theme].label} className={ICON_BUTTON}>
                            {React.createElement(THEME_META[theme].icon, { className: 'w-4 h-4' })}
                        </button>
                    </div>
                </div>

                {fitMode === 'real' && hasImages && (
                    <div className="no-print shrink-0 min-h-[2.5rem] pl-4 desk:pl-5 pr-2 flex items-center justify-between gap-2 bg-indigo-50 dark:bg-indigo-950 text-indigo-900 dark:text-indigo-100 text-xs">
                        <span><strong className="font-semibold">Real size.</strong> Hold a ruler to the screen to check.</span>
                        <button type="button" onClick={() => setDialog('calibrate')} className={`h-9 px-3 shrink-0 rounded-lg font-semibold hover:bg-indigo-100 dark:hover:bg-indigo-900 transition-colors ${FOCUS}`}>
                            Adjust
                        </button>
                    </div>
                )}

                <div className="print-stage relative flex-1 min-h-0">
                    {/* Scroll surface */}
                    <div
                        ref={scrollRef}
                        onClick={() => setSelectedImageId(null)}
                        className={`print-scroll preview-scroll h-full overflow-auto flex bg-zinc-100 dark:bg-zinc-950 px-4 desk:px-8 pt-3 desk:pt-6 desk:pb-8 ${mobilePanelOpen || selectedImage ? 'pb-3' : 'pb-16 land:pb-3'}`}
                    >
                        {!hasImages ? (
                            <button
                                onClick={openFilePicker}
                                className={`m-auto w-full max-w-lg flex flex-col land:flex-row items-center justify-center gap-5 desk:gap-6 px-6 py-6 desk:py-10 land:py-5 rounded-3xl border-2 border-dashed transition-colors ${FOCUS}
                                    ${isDraggingFile ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-500/10' : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-indigo-400'}
                                    ${showMobilePanel ? 'max-desk:py-4 max-desk:gap-3' : ''}`}
                            >
                                {/* A miniature packed sheet: shows what the app does. */}
                                <span aria-hidden="true" className={`w-20 desk:w-24 aspect-[210/297] shrink-0 bg-white rounded-md shadow-md ring-1 ring-zinc-900/10 p-2 grid grid-cols-5 grid-rows-6 gap-1 ${showMobilePanel ? 'max-desk:hidden' : ''}`}>
                                    <span className="col-span-3 row-span-2 rounded-sm bg-indigo-500" />
                                    <span className="col-span-2 row-span-3 rounded-sm bg-amber-400" />
                                    <span className="col-span-3 row-span-2 rounded-sm bg-emerald-500" />
                                    <span className="col-span-2 row-span-3 rounded-sm bg-rose-400" />
                                    <span className="col-span-3 row-span-2 rounded-sm bg-sky-400" />
                                </span>
                                <span className="flex flex-col items-center land:items-start gap-4 text-center land:text-left">
                                    <span className={showMobilePanel ? 'max-desk:hidden' : ''}>
                                        <span className="block text-xl font-bold text-zinc-800 dark:text-zinc-100 mb-1.5">
                                            Print more photos on less paper
                                        </span>
                                        <span className={`block text-sm leading-relaxed max-w-xs ${MUTED}`}>
                                            Add your images and they are arranged to fill each sheet, ready to print and cut.
                                        </span>
                                    </span>
                                    <span className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-indigo-600 text-white text-sm font-semibold">
                                        {isProcessing
                                            ? <><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Loading images…</>
                                            : <><Upload className="w-4 h-4" aria-hidden="true" /> Choose images</>}
                                    </span>
                                    <span className={`touch:hidden text-xs ${MUTED}`}>or drop them here, or paste from the clipboard</span>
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
                                        <div className={`no-print h-5 mb-2 flex items-center justify-between gap-2 text-xs whitespace-nowrap ${MUTED}`} style={{ marginLeft: RULER_PX }}>
                                            <span className="font-semibold text-zinc-700 dark:text-zinc-300">Sheet {pageIdx + 1}</span>
                                            {paperWidthPx * previewScale > 130 && <span>{plural(pageImages.length, 'image')}</span>}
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
                                                    className="print-sheet bg-white shadow-xl shadow-zinc-300/50 dark:shadow-black/50 relative overflow-hidden ring-1 ring-zinc-900/5 dark:ring-white/10"
                                                    style={{
                                                        width: `${currentPaper.width}mm`,
                                                        height: `${currentPaper.height}mm`,
                                                    }}
                                                >
                                                    {/* Margin guide (screen only) */}
                                                    <div
                                                        className="absolute border-dashed border-zinc-300 pointer-events-none no-print"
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
                                                            aria-pressed={selectedImageId === img.id}
                                                            onClick={(e) => { e.stopPropagation(); selectImage(img.id); }}
                                                            onKeyDown={(e) => {
                                                                if (e.key === 'Enter' || e.key === ' ') {
                                                                    e.preventDefault();
                                                                    selectImage(img.id);
                                                                }
                                                            }}
                                                            className={`sheet-item absolute overflow-hidden cursor-pointer ${selectedImageId === img.id ? 'is-selected' : ''}`}
                                                            style={{
                                                                left: `${img.x + safeMargin}mm`,
                                                                top: `${img.y + safeMargin}mm`,
                                                                width: `${img.renderWidth}mm`,
                                                                height: `${img.renderHeight}mm`,
                                                            }}
                                                            title={`${img.name} (${sizeMM(img.width, img.height)})`}
                                                        >
                                                            {img.rotated ? (
                                                                <img
                                                                    src={img.src}
                                                                    alt=""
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
                                                                <img src={img.src} alt="" className="w-full h-full object-cover block" />
                                                            )}
                                                            {selectedImageId === img.id && (
                                                                <DimensionMarks width={img.renderWidth} height={img.renderHeight} scale={previewScale} />
                                                            )}
                                                        </div>
                                                    ))}

                                                    {/* One line is enough: all sheets print at the same scale. */}
                                                    {checkLine && checkLineFits && pageIdx === 0 && (
                                                        <CheckLine left={safeMargin} top={currentPaper.height - safeMargin + 0.5} />
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    );
                                })}
                                {/* Room to scroll the last sheet clear of the floating editor. */}
                                {selectedImage && <div className="hidden desk:block no-print w-full h-24 xl:h-14" aria-hidden="true" />}
                            </div>
                        )}
                    </div>

                    {/* Phone zoom pill */}
                    {hasImages && !mobilePanelOpen && !selectedImage && (
                        <div className="desk:hidden no-print absolute bottom-3 right-3 flex items-center p-1 rounded-xl bg-white dark:bg-zinc-900 shadow-lg ring-1 ring-zinc-900/10 dark:ring-white/10">
                            {zoomControls}
                        </div>
                    )}

                    {/* Toast. The live region stays mounted so changes are announced. */}
                    <div role="status" aria-live="polite" className="no-print pointer-events-none absolute top-3 inset-x-3 z-[60] flex justify-center">
                        {notice && (
                            <div className="pointer-events-auto max-w-full flex items-center gap-1 pl-4 pr-1.5 min-h-[2.75rem] rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-sm shadow-xl">
                                <span className="truncate pr-2">{notice.text}</span>
                                {notice.canUndo && (
                                    <button onClick={undoRemove} className="h-9 px-3 shrink-0 rounded-lg font-semibold text-indigo-300 dark:text-indigo-700 hover:bg-white/10 dark:hover:bg-black/5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-current">
                                        Undo
                                    </button>
                                )}
                                <button onClick={dismissNotice} aria-label="Dismiss" className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg opacity-70 hover:opacity-100 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-current">
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                {/* --- IMAGE EDITOR: floats over the preview on desktop, docks
                    under it on phones, so the image stays in sight. --- */}
                {selectedImage && (
                    <section
                        aria-label={`Edit ${selectedImage.name}`}
                        className="no-print shrink-0 z-40 bg-white dark:bg-zinc-900 px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1
                            border-t border-zinc-200 dark:border-zinc-800 land:flex-nowrap
                            desk:absolute desk:bottom-4 desk:left-1/2 desk:-translate-x-1/2 desk:w-[min(28rem,calc(100%-2rem))] xl:desk:w-[min(47rem,calc(100%-2rem))]
                            desk:rounded-2xl desk:border desk:shadow-xl xl:desk:flex-nowrap"
                    >
                        <img src={selectedImage.src} alt="" className="w-11 h-11 shrink-0 object-cover rounded-lg bg-zinc-100" />
                        <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold truncate">{selectedImage.name}</p>
                            {selectedPlaced && (
                                <p className={`text-xs tabular-nums truncate ${MUTED}`}>
                                    {selectedPlaced.clamped && (
                                        <span className="text-amber-700 dark:text-amber-400 font-medium">
                                            <AlertCircle className="inline w-3 h-3 -mt-0.5" aria-hidden="true" /> Largest that fits ·{' '}
                                        </span>
                                    )}
                                    {selectedLike && `Like ${selectedLike} · `}
                                    {sizeInches(selectedPlaced.width, selectedPlaced.height)}
                                </p>
                            )}
                        </div>

                        <div className="order-last w-full flex items-center gap-2 land:order-none land:w-auto xl:desk:order-none xl:desk:w-auto">
                            {selectedPlaced && selectedBase && (
                                <div role="group" aria-label="Printed size in mm" className="flex items-center h-9 touch:h-10 shrink-0 pr-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 focus-within:border-indigo-500 focus-within:ring-1 focus-within:ring-indigo-500">
                                    {(['width', 'height'] as const).map((side) => (
                                        <React.Fragment key={side}>
                                            {side === 'height' && <span className={`text-xs ${MUTED}`}>×</span>}
                                            <NumberField
                                                id={`selected-${side}`}
                                                label={`Printed ${side} in mm`}
                                                value={round1(selectedPlaced[side])}
                                                min={round1(selectedBase[side] * 0.1)}
                                                max={Math.floor(selectedBase[side] * selectedMaxScale * 10) / 10}
                                                onChange={(mm) => setSelectedSide(side, mm)}
                                                className="w-14 h-full font-semibold"
                                            />
                                        </React.Fragment>
                                    ))}
                                    <span className={`text-xs select-none ${MUTED}`}>mm</span>
                                </div>
                            )}
                            <div className="flex-1 min-w-0 flex items-center land:w-44 land:flex-none xl:desk:w-48 xl:desk:flex-none">
                                <button onClick={() => setSelectedPercent(selectedPercent - 5)} disabled={selectedPercent <= 10} aria-label="Smaller" className={ICON_BUTTON}>
                                    <Minus className="w-4 h-4" />
                                </button>
                                <input
                                    type="range"
                                    aria-label="Image scale"
                                    aria-valuetext={`${selectedPercent}%`}
                                    min={10}
                                    max={200}
                                    step={5}
                                    value={selectedPercent}
                                    onChange={(e) => setSelectedPercent(Number(e.target.value))}
                                    className={`${RANGE} min-w-0 flex-1`}
                                />
                                <button onClick={() => setSelectedPercent(selectedPercent + 5)} disabled={selectedPercent >= 200} aria-label="Bigger" className={ICON_BUTTON}>
                                    <Plus className="w-4 h-4" />
                                </button>
                            </div>
                        </div>

                        <div className="flex items-center shrink-0">
                            <button
                                onClick={() => (fitMode === 'real' ? setFitMode('page') : showRealSize())}
                                aria-pressed={fitMode === 'real'}
                                aria-label="See real size on screen"
                                title="See real size on screen"
                                className={`${ICON_BUTTON} ${fitMode === 'real' ? '!bg-indigo-50 dark:!bg-indigo-500/15 !text-indigo-600 dark:!text-indigo-300' : ''}`}
                            >
                                <Ruler className="w-4 h-4" />
                            </button>
                            <button onClick={() => setSelectedPercent(100)} disabled={selectedPercent === 100} aria-label="Reset size" title="Reset size" className={`${ICON_BUTTON} ${selectedPercent === 100 ? 'max-desk:hidden' : ''}`}>
                                <RotateCcw className="w-4 h-4" />
                            </button>
                            <button onClick={() => removeImage(selectedImage.id)} aria-label="Remove image" title="Remove image" className={`${ICON_BUTTON} !text-rose-600 dark:!text-rose-400`}>
                                <Trash2 className="w-4 h-4" />
                            </button>
                            <button onClick={() => setSelectedImageId(null)} aria-label="Done" title="Done" className={ICON_BUTTON}>
                                <X className="w-5 h-5" />
                            </button>
                        </div>
                    </section>
                )}

                {/* Drop overlay while dragging files anywhere over the preview */}
                {isDraggingFile && hasImages && (
                    <div className="no-print absolute inset-0 z-50 bg-indigo-600/10 border-4 border-dashed border-indigo-400 pointer-events-none flex items-center justify-center">
                        <span className="px-4 py-2 rounded-xl bg-white dark:bg-zinc-800 shadow-lg text-sm font-semibold text-indigo-600 dark:text-indigo-300">
                            Drop to add images
                        </span>
                    </div>
                )}
            </main>

            {/* --- PHONE TAB BAR (a left rail in landscape) --- */}
            <nav
                aria-label="Panels"
                className="[grid-area:nav] desk:hidden no-print bg-white dark:bg-zinc-900 border-t land:border-t-0 land:border-r border-zinc-200 dark:border-zinc-800 flex land:flex-col land:w-[4.5rem] land:justify-center land:gap-2"
            >
                {([
                    { key: 'settings' as const, label: 'Settings', Icon: Settings },
                    { key: 'add' as const, label: 'Add', Icon: Plus },
                    { key: 'sequence' as const, label: 'Images', Icon: List },
                ]).map(({ key, label, Icon }) => {
                    if (key === 'add') {
                        return (
                            <button key={key} onClick={openFilePicker} aria-label="Add images" className={`flex-1 land:flex-none h-16 flex flex-col items-center justify-center gap-0.5 text-zinc-600 dark:text-zinc-400 rounded-lg ${FOCUS}`}>
                                <span className="h-8 w-14 text-indigo-600 dark:text-indigo-300 flex items-center justify-center rounded-full bg-indigo-100 dark:bg-indigo-500/25">
                                    {isProcessing ? <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" /> : <Icon className="w-5 h-5" aria-hidden="true" />}
                                </span>
                                <span className="text-xs font-semibold">{label}</span>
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
                            className={`flex-1 land:flex-none h-16 flex flex-col items-center justify-center gap-0.5 transition-colors rounded-lg ${FOCUS} ${active ? 'text-indigo-600 dark:text-indigo-300' : 'text-zinc-600 dark:text-zinc-400'}`}
                        >
                            <span className="relative h-8 flex items-center">
                                <Icon className="w-5 h-5" aria-hidden="true" />
                                {key === 'sequence' && hasImages && (
                                    <span className="absolute top-0 -right-3.5 bg-indigo-600 text-white text-[10px] leading-4 font-bold px-1 rounded-full min-w-[1rem] text-center">
                                        {images.length}
                                    </span>
                                )}
                            </span>
                            <span className="text-xs font-semibold">{label}</span>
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
                        <h2 className="text-lg font-bold">Print at exact size</h2>
                        <p className={`mt-1 text-sm leading-relaxed ${MUTED}`}>
                            In the print window that opens next, check these two settings. Otherwise the printer may resize your images.
                        </p>
                    </div>

                    <dl className="rounded-xl border border-zinc-200 dark:border-zinc-700 divide-y divide-zinc-200 dark:divide-zinc-700 text-sm">
                        <div className="px-4 py-3 flex items-baseline justify-between gap-4">
                            <dt className={MUTED}>Paper size</dt>
                            <dd className="font-semibold text-right">{currentPaper.label} <span className={`font-normal ${MUTED}`}>({currentPaper.sub})</span></dd>
                        </div>
                        <div className="px-4 py-3 flex items-baseline justify-between gap-4">
                            <dt className={MUTED}>Scale</dt>
                            <dd className="font-semibold text-right">
                                100% or “Actual size”
                                <span className="block font-normal text-rose-700 dark:text-rose-400">Not “Fit to page”</span>
                            </dd>
                        </div>
                    </dl>

                    {shrunk.length > 0 && (
                        <p className="text-sm leading-relaxed rounded-xl px-4 py-3 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200">
                            <strong className="font-semibold">{plural(shrunk.length, 'image')} did not fit {currentPaper.label}</strong> and will print smaller:{' '}
                            {shrunk[0].name} at {sizeMM(shrunk[0].width, shrunk[0].height)}{shrunk.length > 1 && ` and ${shrunk.length - 1} more`}.
                        </p>
                    )}

                    <ToggleRow id="dialog-check-line" label="Print a 5 cm check line" hint={checkLineHint} checked={checkLine} onChange={setCheckLine} />

                    <label className={`flex items-center gap-2.5 min-h-[2.75rem] text-sm cursor-pointer ${MUTED}`}>
                        <input type="checkbox" checked={!remindBeforePrint} onChange={(e) => setRemindBeforePrint(!e.target.checked)} className="w-4 h-4 accent-indigo-600" />
                        Don’t show this again
                    </label>

                    <div className="flex gap-2">
                        <button type="button" onClick={() => setDialog(null)} className={SECONDARY}>Cancel</button>
                        <button type="button" autoFocus onClick={printNow} className={`${PRIMARY} flex-1`}>
                            <Printer className="w-4 h-4" aria-hidden="true" /> Print {plural(stats.pages, 'sheet')}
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

                    /* Never print the on-screen selection outline. */
                    .sheet-item { outline: none !important; }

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
    );
}
