import jsPDF from "jspdf";
import {
  PAPER,
  buildLabel,
  computeGrid,
  layoutPages,
  slotPosition,
  type LabelItem,
  type LabelOptions,
  type LabelStyle,
  type Op,
} from "./labelSheet";

export interface LabelPdfInput extends LabelOptions {
  style: LabelStyle;
  w: number;
  h: number;
  queue: LabelItem[];
  /** Posición (1-based) de la primera etiqueta en la primera hoja. */
  startAt: number;
}

export interface LabelPdfResult {
  doc: jsPDF;
  pages: number;
  labels: number;
  /** Etiquetas cuyo código quedó muy apretado para leerse bien. */
  tight: number;
  /** Etiquetas cuyo código no se pudo generar. */
  invalid: number;
}

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};

const DASH = [0.8, 0.8];

function drawOps(doc: jsPDF, ops: Op[], dx: number, dy: number) {
  for (const op of ops) {
    if (op.k === "rect") {
      if (op.fill) {
        const [r, g, b] = hexToRgb(op.fill);
        doc.setFillColor(r, g, b);
      }
      if (op.stroke) {
        const [r, g, b] = hexToRgb(op.stroke);
        doc.setDrawColor(r, g, b);
        doc.setLineWidth(op.sw ?? 0.15);
      }
      if (op.dash) doc.setLineDashPattern(DASH, 0);
      const mode = op.fill && op.stroke ? "FD" : op.fill ? "F" : "S";
      doc.rect(op.x + dx, op.y + dy, op.w, op.h, mode);
      if (op.dash) doc.setLineDashPattern([], 0);
    } else if (op.k === "line") {
      const [r, g, b] = hexToRgb(op.color);
      doc.setDrawColor(r, g, b);
      doc.setLineWidth(op.sw);
      if (op.dash) doc.setLineDashPattern(DASH, 0);
      doc.line(op.x1 + dx, op.y1 + dy, op.x2 + dx, op.y2 + dy);
      if (op.dash) doc.setLineDashPattern([], 0);
    } else {
      const [r, g, b] = hexToRgb(op.color);
      doc.setTextColor(r, g, b);
      doc.setFont("helvetica", op.bold ? "bold" : "normal");
      doc.setFontSize(op.size);
      const width = doc.getTextWidth(op.text);
      const left = op.align === "center" ? op.x - width / 2 : op.align === "right" ? op.x - width : op.x;
      if (op.rot === 180) {
        // Con 180° el texto se extiende hacia la izquierda desde el punto de anclaje.
        doc.text(op.text, left + width + dx, op.y + dy, { angle: 180 });
      } else {
        doc.text(op.text, left + dx, op.y + dy);
      }
    }
  }
}

/** Genera el PDF (hoja carta, medidas reales en mm). */
export function buildLabelPdf(input: LabelPdfInput): LabelPdfResult | null {
  const grid = computeGrid(input.w, input.h);
  if (!grid || input.queue.length === 0) return null;

  const layout = layoutPages(input.queue, grid.perSheet, input.startAt);
  const doc = new jsPDF({ unit: "mm", format: [PAPER.w, PAPER.h], orientation: "portrait" });
  const opts: LabelOptions = { showPrice: input.showPrice, guides: input.guides };

  let tight = 0;
  let invalid = 0;
  layout.pages.forEach((page, pageIndex) => {
    if (pageIndex > 0) doc.addPage([PAPER.w, PAPER.h], "portrait");
    page.forEach((cell, slot) => {
      if (typeof cell !== "number") return;
      const built = buildLabel(input.style, input.w, input.h, input.queue[cell], opts);
      if (built.tight) tight++;
      if (built.invalid) invalid++;
      const pos = slotPosition(grid, slot);
      drawOps(doc, built.ops, pos.x, pos.y);
    });
  });

  return { doc, pages: layout.pages.length, labels: layout.totalLabels, tight, invalid };
}
