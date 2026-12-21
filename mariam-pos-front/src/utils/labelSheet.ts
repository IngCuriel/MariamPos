/**
 * Etiquetadora de códigos de barras — motor de distribución y diseño.
 *
 * Todo es puro (sin DOM ni jsPDF) para poder usar el MISMO diseño en la vista
 * previa (SVG) y en el PDF. Unidades: milímetros; tamaños de letra en puntos.
 *
 * Cada etiqueta se describe como una lista de operaciones de dibujo (`Op`):
 * rectángulos, líneas y textos. Los códigos de barras se dibujan como
 * rectángulos (vectoriales), así que salen nítidos a cualquier resolución.
 */
import JsBarcode from "jsbarcode";
import type { Product } from "../types";

export type LabelStyle = "adhesive" | "tab" | "mini" | "shelf";

/** Hoja carta en milímetros. */
export const PAPER = { w: 215.9, h: 279.4 } as const;
/** Margen no imprimible seguro para la mayoría de impresoras. */
export const SHEET_MARGIN = 8;
/** Separación entre etiquetas (espacio para recortar). */
export const LABEL_GAP = 2;

/** Milímetros por punto tipográfico. */
export const PT = 0.3528;

export interface LabelItem {
  id: number;
  code: string;
  name: string;
  price: number;
  qty: number;
}

export interface StyleInfo {
  id: LabelStyle;
  title: string;
  hint: string;
  /** Tamaño por defecto (mm). Para "tab" es el tamaño DESPLEGADO (antes de doblar). */
  w: number;
  h: number;
}

export const STYLES: StyleInfo[] = [
  { id: "adhesive", title: "Etiqueta", hint: "Nombre, precio y código", w: 48, h: 24 },
  { id: "tab", title: "Para engrapar", hint: "Doblez y zona de grapa", w: 60, h: 40 },
  { id: "mini", title: "Mini", hint: "Compacta, más por hoja", w: 36, h: 14 },
  { id: "shelf", title: "Anaquel", hint: "Precio grande y código", w: 70, h: 40 },
];

/* ───────────────────────── Operaciones de dibujo ───────────────────────── */

export interface RectOp {
  k: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: string;
  stroke?: string;
  sw?: number;
  dash?: boolean;
}

export interface LineOp {
  k: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  sw: number;
  dash?: boolean;
}

export interface TextOp {
  k: "text";
  x: number;
  /** Línea base del texto. */
  y: number;
  text: string;
  /** Puntos tipográficos. */
  size: number;
  bold?: boolean;
  /** Alineación VISUAL respecto a `x` (en coordenadas de la página). */
  align: "left" | "center" | "right";
  /** 180 = texto boca abajo (cara trasera de una etiqueta doblada). */
  rot?: 0 | 180;
  color: string;
}

export type Op = RectOp | LineOp | TextOp;

/* ───────────────────────── Utilidades de texto ───────────────────────── */

const INK = "#000000";
const GUIDE = "#9ca3af";
const MUTED = "#6b7280";

/** Deja solo caracteres que Helvetica (WinAnsi) puede imprimir. */
export const cleanText = (text: string): string =>
  text
    .normalize("NFC")
    .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Ancho aproximado (conservador) de un texto Helvetica. */
export const textWidth = (text: string, size: number, bold = false): number =>
  text.length * size * PT * (bold ? 0.6 : 0.55);

export const formatPrice = (value: number): string =>
  "$" +
  (Number.isFinite(value) ? value : 0).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const wrapWords = (text: string, maxW: number, size: number, bold: boolean): string[] => {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(" ")) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || textWidth(candidate, size, bold) <= maxW) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
};

/** Recorta una línea para que, con "...", quepa en `maxW`. */
const withDots = (line: string, maxW: number, size: number, bold: boolean): string => {
  let t = line.replace(/\s+$/, "");
  while (t.length > 1 && textWidth(`${t}...`, size, bold) > maxW) t = t.slice(0, -1);
  return `${t.replace(/\s+$/, "")}...`;
};

/**
 * Ajusta un texto a un ancho máximo: primero reduce la letra (hasta `minSize`),
 * después parte en líneas y, si aún no cabe, recorta con "...".
 */
export function fitLines(
  text: string,
  maxW: number,
  size: number,
  minSize: number,
  maxLines: number,
  bold = false,
): { lines: string[]; size: number } {
  let s = size;
  for (;;) {
    const lines = wrapWords(text, maxW, s, bold);
    const fits = lines.length <= maxLines && lines.every((l) => textWidth(l, s, bold) <= maxW);
    if (fits) return { lines, size: s };
    if (s <= minSize) {
      const out = lines.slice(0, maxLines);
      const overflow = lines.length > maxLines;
      return {
        lines: out.map((l, i) =>
          (overflow && i === out.length - 1) || textWidth(l, s, bold) > maxW
            ? withDots(l, maxW, s, bold)
            : l,
        ),
        size: s,
      };
    }
    s = Math.max(minSize, s - 0.5);
  }
}

/* ───────────────────────── Código de barras ───────────────────────── */

/** Code128 admite ASCII imprimible. */
export const isPrintableCode = (code: string | null | undefined): code is string =>
  !!code && code.trim() !== "" && /^[\x20-\x7E]+$/.test(code);

const encodeCache = new Map<string, string | null>();

/** Módulos del Code128 como cadena de 0/1 (1 = barra). `null` si no se puede codificar. */
export function encodeCode128(code: string): string | null {
  if (encodeCache.has(code)) return encodeCache.get(code) ?? null;
  let data: string | null = null;
  try {
    const target: { encodings?: { data: string }[] } = {};
    JsBarcode(target as never, code, { format: "CODE128", margin: 0, displayValue: false });
    data = target.encodings?.map((e) => e.data).join("") || null;
  } catch {
    data = null;
  }
  encodeCache.set(code, data);
  return data;
}

/** Ancho mínimo de módulo (mm) con el que un lector común todavía lee bien. */
export const MIN_MODULE_MM = 0.2;
const MAX_MODULE_MM = 0.4;

interface BarcodeResult {
  ops: Op[];
  tight: boolean;
}

function barcodeOps(code: string, x: number, y: number, maxW: number, barH: number): BarcodeResult | null {
  const data = encodeCode128(code);
  if (!data) return null;
  const n = data.length;
  // Múltiplos de 0.05 mm: las barras salen parejas al rasterizar en la impresora.
  const module = Math.max(0.1, Math.min(MAX_MODULE_MM, Math.floor((maxW / n) * 20) / 20));
  const width = n * module;
  const x0 = x + (maxW - width) / 2;
  const ops: Op[] = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const on = i < n && data[i] === "1";
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      ops.push({ k: "rect", x: x0 + start * module, y, w: (i - start) * module, h: barH, fill: INK });
      start = -1;
    }
  }
  return { ops, tight: module < MIN_MODULE_MM };
}

/* ───────────────────────── Diseño de etiquetas ───────────────────────── */

export interface LabelOptions {
  showPrice: boolean;
  guides: boolean;
}

export interface BuiltLabel {
  ops: Op[];
  /** El código quedó demasiado apretado para leerse con seguridad. */
  tight: boolean;
  /** El código no se pudo codificar. */
  invalid: boolean;
}

const guideRect = (w: number, h: number): RectOp => ({
  k: "rect",
  x: 0.1,
  y: 0.1,
  w: w - 0.2,
  h: h - 0.2,
  stroke: GUIDE,
  sw: 0.15,
});

function invalidLabel(w: number, h: number, opts: LabelOptions, message = "Codigo invalido"): BuiltLabel {
  const ops: Op[] = [];
  if (opts.guides) ops.push(guideRect(w, h));
  ops.push({ k: "text", x: w / 2, y: h / 2, text: message, size: 6, bold: true, align: "center", color: "#b91c1c" });
  return { ops, tight: false, invalid: true };
}

/** Etiqueta adhesiva y mini: encabezado (nombre + precio), barras y número. */
function buildInfoLabel(w: number, h: number, item: LabelItem, opts: LabelOptions): BuiltLabel {
  const roomy = h >= 20;
  const pad = roomy ? 1.8 : 1.2;
  const priceSize = roomy ? 11 : 8;
  const nameSize = roomy ? 7 : 5.5;
  const digitSize = roomy ? 6 : 4.5;
  const inner = w - pad * 2;
  const ops: Op[] = [];
  if (opts.guides) ops.push(guideRect(w, h));

  let priceW = 0;
  let priceBase = 0;
  if (opts.showPrice) {
    const price = formatPrice(item.price);
    priceW = textWidth(price, priceSize, true);
    priceBase = pad + priceSize * PT * 0.85;
    ops.push({ k: "text", x: w - pad, y: priceBase, text: price, size: priceSize, bold: true, align: "right", color: INK });
  }

  const nameMaxW = Math.max(8, inner - (opts.showPrice ? priceW + 1.5 : 0));
  const fit = fitLines(cleanText(item.name), nameMaxW, nameSize, Math.max(4.5, nameSize - 1.5), roomy ? 2 : 1, true);
  const lineStep = fit.size * PT * 1.18;
  let nameBase = pad + fit.size * PT * 0.85;
  let lastBase = nameBase;
  fit.lines.forEach((line, i) => {
    lastBase = nameBase + i * lineStep;
    ops.push({ k: "text", x: pad, y: lastBase, text: line, size: fit.size, bold: true, align: "left", color: INK });
  });
  nameBase = lastBase;

  const headerBottom = Math.max(nameBase, priceBase) + 0.9;
  const digitBase = h - pad - 0.2;
  const digitTop = digitBase - digitSize * PT * 0.75;
  const barY = headerBottom;
  const barH = digitTop - 0.7 - barY;
  if (barH < 3) return invalidLabel(w, h, opts, "Etiqueta muy chica");

  const bars = barcodeOps(item.code, pad, barY, inner, barH);
  if (!bars) return invalidLabel(w, h, opts);
  ops.push(...bars.ops);
  ops.push({ k: "text", x: w / 2, y: digitBase, text: cleanText(item.code), size: digitSize, align: "center", color: INK });
  return { ops, tight: bars.tight, invalid: false };
}

const rot180 = (ops: Op[], cx: number, cy: number): Op[] =>
  ops.map((o): Op => {
    if (o.k === "rect") return { ...o, x: 2 * cx - (o.x + o.w), y: 2 * cy - (o.y + o.h) };
    if (o.k === "line") {
      return { ...o, x1: 2 * cx - o.x1, y1: 2 * cy - o.y1, x2: 2 * cx - o.x2, y2: 2 * cy - o.y2 };
    }
    return {
      ...o,
      x: 2 * cx - o.x,
      y: 2 * cy - o.y,
      rot: o.rot === 180 ? 0 : 180,
      align: o.align === "left" ? "right" : o.align === "right" ? "left" : "center",
    };
  });

const shift = (ops: Op[], dy: number): Op[] =>
  ops.map((o): Op => {
    if (o.k === "rect") return { ...o, y: o.y + dy };
    if (o.k === "line") return { ...o, y1: o.y1 + dy, y2: o.y2 + dy };
    return { ...o, y: o.y + dy };
  });

/** Zona de grapa: franja superior de cada cara, con una línea punteada. */
const BAND = 5;
function stapleBand(w: number): Op[] {
  return [
    { k: "line", x1: 2, y1: BAND, x2: w - 2, y2: BAND, color: GUIDE, sw: 0.15, dash: true },
    { k: "text", x: w / 2, y: BAND - 1.4, text: "zona de grapa", size: 4, align: "center", color: MUTED },
  ];
}

/**
 * Para engrapar: se imprime desplegada y se dobla por la mitad.
 * Cara superior: nombre + precio. Cara inferior (girada 180°): código de barras,
 * de modo que al doblar queda derecha. El borde abierto (donde va la grapa) queda
 * arriba en la cara 1 y abajo en la cara 2, que coinciden al doblar.
 */
function buildTabLabel(w: number, h: number, item: LabelItem, opts: LabelOptions): BuiltLabel {
  const half = h / 2;
  const ops: Op[] = [];
  if (opts.guides) ops.push(guideRect(w, h));

  // Cara 1
  const front: Op[] = [...stapleBand(w)];
  const nameMaxW = w - 6;
  const priceSize = 13;
  const fit = fitLines(cleanText(item.name), nameMaxW, 8.5, 6, opts.showPrice ? 2 : 3, true);
  let cursor = BAND + 1.1;
  fit.lines.forEach((line) => {
    cursor += fit.size * PT * 0.95;
    front.push({ k: "text", x: w / 2, y: cursor, text: line, size: fit.size, bold: true, align: "center", color: INK });
    cursor += fit.size * PT * 0.2;
  });
  if (opts.showPrice) {
    front.push({
      k: "text",
      x: w / 2,
      y: half - 1.6,
      text: formatPrice(item.price),
      size: priceSize,
      bold: true,
      align: "center",
      color: INK,
    });
  }

  // Cara 2 (se construye derecha y se gira)
  const digitSize = 6.5;
  const digitBase = half - 1.6;
  const digitTop = digitBase - digitSize * PT * 0.75;
  const barY = BAND + 1.4;
  const barH = digitTop - 0.8 - barY;
  if (barH < 3) return invalidLabel(w, h, opts, "Etiqueta muy chica");
  const bars = barcodeOps(item.code, 3, barY, w - 6, barH);
  if (!bars) return invalidLabel(w, h, opts);
  const back: Op[] = [
    ...stapleBand(w),
    ...bars.ops,
    { k: "text", x: w / 2, y: digitBase, text: cleanText(item.code), size: digitSize, align: "center", color: INK },
  ];

  ops.push(...front);
  ops.push(...rot180(shift(back, half), w / 2, half + half / 2));
  ops.push({ k: "line", x1: 0, y1: half, x2: w, y2: half, color: GUIDE, sw: 0.2, dash: true });
  return { ops, tight: bars.tight, invalid: false };
}

/** Anaquel: nombre arriba, precio grande a la izquierda y código a la derecha. */
function buildShelfLabel(w: number, h: number, item: LabelItem, opts: LabelOptions): BuiltLabel {
  const pad = 2.5;
  const ops: Op[] = [];
  if (opts.guides) ops.push(guideRect(w, h));

  const fit = fitLines(cleanText(item.name), w - pad * 2, 10, 6.5, 2, true);
  let cursor = pad;
  fit.lines.forEach((line) => {
    cursor += fit.size * PT * 0.95;
    ops.push({ k: "text", x: pad, y: cursor, text: line, size: fit.size, bold: true, align: "left", color: INK });
    cursor += fit.size * PT * 0.2;
  });

  const digitSize = 6;
  const digitBase = h - pad;
  const digitTop = digitBase - digitSize * PT * 0.75;
  const barH = Math.min(12, Math.max(4, digitTop - 0.8 - (cursor + 2)));
  const barY = digitTop - 0.8 - barH;
  if (barY < cursor) return invalidLabel(w, h, opts, "Etiqueta muy chica");

  const codeX = opts.showPrice ? w * 0.5 : pad;
  const codeW = w - pad - codeX;
  const bars = barcodeOps(item.code, codeX, barY, codeW, barH);
  if (!bars) return invalidLabel(w, h, opts);
  ops.push(...bars.ops);
  ops.push({
    k: "text",
    x: codeX + codeW / 2,
    y: digitBase,
    text: cleanText(item.code),
    size: digitSize,
    align: "center",
    color: INK,
  });

  if (opts.showPrice) {
    const price = formatPrice(item.price);
    const maxW = w * 0.5 - pad - 1.5;
    let size = 30;
    while (size > 9 && textWidth(price, size, true) > maxW) size -= 1;
    ops.push({ k: "text", x: pad, y: digitBase, text: price, size, bold: true, align: "left", color: INK });
  }
  return { ops, tight: bars.tight, invalid: false };
}

export function buildLabel(style: LabelStyle, w: number, h: number, item: LabelItem, opts: LabelOptions): BuiltLabel {
  switch (style) {
    case "tab":
      return buildTabLabel(w, h, item, opts);
    case "shelf":
      return buildShelfLabel(w, h, item, opts);
    default:
      return buildInfoLabel(w, h, item, opts);
  }
}

/* ───────────────────────── Hoja y distribución ───────────────────────── */

export interface Grid {
  cols: number;
  rows: number;
  perSheet: number;
  w: number;
  h: number;
  originX: number;
  originY: number;
}

/** Cuántas etiquetas de `w`×`h` caben en una hoja carta (centradas). */
export function computeGrid(w: number, h: number): Grid | null {
  if (!(w > 0) || !(h > 0)) return null;
  const usableW = PAPER.w - SHEET_MARGIN * 2;
  const usableH = PAPER.h - SHEET_MARGIN * 2;
  const cols = Math.floor((usableW + LABEL_GAP) / (w + LABEL_GAP));
  const rows = Math.floor((usableH + LABEL_GAP) / (h + LABEL_GAP));
  if (cols < 1 || rows < 1) return null;
  const usedW = cols * w + (cols - 1) * LABEL_GAP;
  const usedH = rows * h + (rows - 1) * LABEL_GAP;
  return {
    cols,
    rows,
    perSheet: cols * rows,
    w,
    h,
    originX: SHEET_MARGIN + (usableW - usedW) / 2,
    originY: SHEET_MARGIN + (usableH - usedH) / 2,
  };
}

export const slotPosition = (grid: Grid, index: number): { x: number; y: number } => ({
  x: grid.originX + (index % grid.cols) * (grid.w + LABEL_GAP),
  y: grid.originY + Math.floor(index / grid.cols) * (grid.h + LABEL_GAP),
});

/** Una celda de la hoja: índice del producto en la cola, "used" (ya usada) o null (libre). */
export type Cell = number | "used" | null;

export interface SheetLayout {
  pages: Cell[][];
  totalLabels: number;
  /** Etiquetas libres en la última hoja (para completarla). */
  freeInLast: number;
  /** Posición (1-based) donde empezaría la siguiente impresión. */
  nextStart: number;
}

/**
 * Reparte las etiquetas en hojas. `startAt` (1-based) deja vacías las primeras
 * posiciones de la primera hoja, para reaprovechar una hoja ya usada.
 */
export function layoutPages(queue: LabelItem[], perSheet: number, startAt: number): SheetLayout {
  const sequence: number[] = [];
  queue.forEach((item, index) => {
    for (let i = 0; i < item.qty; i++) sequence.push(index);
  });
  const offset = Math.min(Math.max(0, Math.floor(startAt) - 1), perSheet - 1);
  const slots = offset + sequence.length;
  const pageCount = Math.max(1, Math.ceil(slots / perSheet));
  const pages: Cell[][] = [];
  for (let p = 0; p < pageCount; p++) {
    const page: Cell[] = [];
    for (let i = 0; i < perSheet; i++) {
      const s = p * perSheet + i;
      page.push(s < offset ? "used" : (sequence[s - offset] ?? null));
    }
    pages.push(page);
  }
  const freeInLast = sequence.length === 0 ? 0 : pageCount * perSheet - slots;
  return {
    pages,
    totalLabels: sequence.length,
    freeInLast,
    nextStart: (slots % perSheet) + 1,
  };
}

/* ───────────────────────── Productos ───────────────────────── */

/** Precio vigente: el promocional si está activo y no venció. */
export function effectivePrice(p: Product): number {
  const promoActive =
    !!p.isPromo &&
    typeof p.promoPrice === "number" &&
    p.promoPrice > 0 &&
    (!p.promoEndsAt || new Date(p.promoEndsAt).getTime() >= Date.now());
  return promoActive ? (p.promoPrice as number) : p.price;
}

export function toLabelItem(p: Product): LabelItem | null {
  if (!isPrintableCode(p.code)) return null;
  return { id: p.id, code: p.code, name: p.name, price: effectivePrice(p), qty: 1 };
}
