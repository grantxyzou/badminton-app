/**
 * BPM Replay's share picture (docs/plans/season-wrapped.md): the season score
 * sheet as a 9:16 story, 1080 × 1920, drawn on a canvas for
 * `shareOrSaveImage` (lib/shareImage.ts) to hand to the share sheet.
 *
 * It carries ONLY the member's own lines — their name, their nights as enamel
 * shuttle pins, their hours, their game, their racket and string. Never a
 * regular's name (the person did not agree to be on someone else's story),
 * never money. The sheet decides the words; this file only draws what it is
 * handed, so a fact it is not given cannot reach the picture.
 *
 * Colours are literal on purpose, as in lib/setupShareCanvas.ts: the picture
 * leaves the app, and a CSS custom property means nothing to a 2D context.
 */

export interface ReplayShareRow {
  label: string;
  value: string;
}

export interface ReplayShareContent {
  /** "BPM REPLAY", beside the bird. */
  brand: string;
  /** "BPM Core · Thursday nights". */
  kicker: string;
  /** "Lin's 2026 season". */
  title: string;
  /** "Season score sheet", the sheet's own heading. */
  heading: string;
  /** "Thursdays played · 31". */
  pinsLabel: string;
  /** Nights played: one pin each, up to the grid's room. */
  pins: number;
  /** The sheet's other lines, already in words; an unknown one is left out by the caller. */
  rows: ReplayShareRow[];
  /** The stamp's lines: the club and the year. */
  seal: [string, string];
}

export interface ReplayShareArt {
  pin: CanvasImageSource | null;
  bird: CanvasImageSource | null;
}

// eslint-disable-next-line no-restricted-syntax -- canvas pixels: var() does not resolve in a 2D context, and the PNG leaves the app. One line, so the exemption covers exactly this palette (the Replay's own gold-on-ink).
const INK = { night: '#0b0b0e', deep: '#050506', top: '#1b1b21', gold: '#e3b341', goldLight: '#ffe9a3', goldWash: 'rgba(227,179,65,0.18)', goldClear: 'rgba(227,179,65,0)', paper: '#f8f2e2', paperShade: '#efe5cb', ink: '#1c1a14', inkSoft: '#7d6f4f', pen: '#1d3f8f', rule: 'rgba(28,26,20,0.3)', felt: '#1d6b3f', feltDeep: '#0f3f23', text: '#f6f1e3', muted: '#cfc6ad', shadow: 'rgba(0,0,0,0.45)', sealDeep: '#a87400', sealInk: '#5a3d00' } as const;

/** The frame in layout units; exported at `SCALE`. */
export const REPLAY_SHARE_W = 360;
export const REPLAY_SHARE_H = 640;
const SCALE = 3;
/** Story apps draw their own controls over the top and bottom of the frame. */
const SAFE_TOP = 78;
const SHEET_X = 22;
const SHEET_W = REPLAY_SHARE_W - SHEET_X * 2;
const MAX_PINS = 60;

interface Faces {
  display: string;
  sans: string;
}
const FALLBACK: Faces = {
  display: "'Space Grotesk', 'IBM Plex Sans', -apple-system, sans-serif",
  sans: "'IBM Plex Sans', -apple-system, sans-serif",
};
/** next/font serves the faces under generated names; the type tokens on <html> carry them. */
function readFaces(): Faces {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return FALLBACK;
  const css = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => css.getPropertyValue(name).replace(/\s+/g, ' ').trim() || fallback;
  return { display: read('--font-display', FALLBACK.display), sans: read('--font-sans', FALLBACK.sans) };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Sets the largest font from `size` down to `min` at which `text` fits in `max`. */
function shrinkTo(ctx: CanvasRenderingContext2D, text: string, max: number, font: (px: number) => string, size: number, min: number): void {
  let px = size;
  ctx.font = font(px);
  while (px > min && ctx.measureText(text).width > max) {
    px -= 1;
    ctx.font = font(px);
  }
}

/**
 * One line no wider than `max`, and every word of it shows: nothing is cut
 * to an ellipsis. With a `font`, it steps down from `size` to `min` first;
 * whatever is still too wide is drawn a little narrower (the canvas's own
 * maxWidth), never shortened.
 */
function fillLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  max: number,
  font?: { face: (px: number) => string; size: number; min: number },
): void {
  if (font) shrinkTo(ctx, text, max, font.face, font.size, font.min);
  ctx.fillText(text, x, y, max);
}

/** Pins per row and their size, for how many nights there are to pin. */
export function pinGrid(n: number): { cols: number; cell: number; shown: number; rows: number } {
  const shown = Math.min(n, MAX_PINS);
  const cols = shown <= 32 ? 8 : 10;
  const cell = (SHEET_W - 32 - 16) / cols;
  return { cols, cell, shown, rows: Math.ceil(shown / cols) };
}

/** Draws the share picture onto `canvas`, sized 1080 × 1920. */
export function drawReplayShare(canvas: HTMLCanvasElement, c: ReplayShareContent, art: ReplayShareArt): void {
  canvas.width = REPLAY_SHARE_W * SCALE;
  canvas.height = REPLAY_SHARE_H * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const F = readFaces();
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);

  // The ground: ink, warmed by a gold glow behind the sheet.
  const ground = ctx.createLinearGradient(0, 0, 0, REPLAY_SHARE_H);
  ground.addColorStop(0, INK.top);
  ground.addColorStop(0.6, INK.night);
  ground.addColorStop(1, INK.deep);
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, REPLAY_SHARE_W, REPLAY_SHARE_H);
  const glow = ctx.createRadialGradient(180, 330, 10, 180, 330, 260);
  glow.addColorStop(0, INK.goldWash);
  glow.addColorStop(1, INK.goldClear);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, REPLAY_SHARE_W, REPLAY_SHARE_H);

  // The brand: the bird alone, and the words beside it.
  let y = SAFE_TOP;
  if (art.bird) ctx.drawImage(art.bird, SHEET_X, y - 15, 20, 20);
  ctx.fillStyle = INK.gold;
  ctx.font = `700 10px ${F.sans}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(c.brand.toUpperCase().split('').join(String.fromCharCode(8202)), SHEET_X + 26, y);

  y += 40;
  ctx.fillStyle = INK.text;
  // A long name shrinks the line before anything is cut from it.
  const titleW = REPLAY_SHARE_W - SHEET_X * 2;
  fillLine(ctx, c.title, SHEET_X, y, titleW, { face: (px) => `700 ${px}px ${F.display}`, size: 30, min: 20 });

  // The sheet.
  const grid = pinGrid(c.pins);
  const rowH = 46;
  const rowsH = Math.ceil(c.rows.length / 2) * rowH;
  const feltH = grid.rows > 0 ? grid.rows * grid.cell + 16 : 0;
  const top = y + 24;
  // The seal has its own row at the sheet's foot, so it never covers a field.
  const SEAL_R = 32;
  const footH = SEAL_R * 2 + 12;
  const sheetH = 64 + (grid.rows > 0 ? 20 + feltH + 12 : 0) + rowsH + footH;
  ctx.save();
  ctx.shadowColor = INK.shadow;
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  const paper = ctx.createLinearGradient(0, top, 0, top + sheetH);
  paper.addColorStop(0, INK.paper);
  paper.addColorStop(1, INK.paperShade);
  ctx.fillStyle = paper;
  roundRect(ctx, SHEET_X, top, SHEET_W, sheetH, 6);
  ctx.fill();
  ctx.restore();

  const x0 = SHEET_X + 16;
  const inner = SHEET_W - 32;
  let sy = top + 22;
  ctx.fillStyle = INK.inkSoft;
  fillLine(ctx, c.kicker.toUpperCase(), x0, sy, inner, { face: (px) => `700 ${px}px ${F.sans}`, size: 8.5, min: 7 });
  sy += 24;
  ctx.fillStyle = INK.ink;
  ctx.font = `700 20px ${F.display}`;
  const year = c.seal[1];
  const yearW = ctx.measureText(year).width;
  ctx.fillText(year, x0 + inner - yearW, sy);
  fillLine(ctx, c.heading, x0, sy, inner - yearW - 12, { face: (px) => `700 ${px}px ${F.display}`, size: 20, min: 15 });
  ctx.fillRect(x0, sy + 9, inner, 1);
  ctx.fillRect(x0, sy + 12, inner, 1);
  sy += 18;

  if (grid.rows > 0) {
    sy += 18;
    ctx.fillStyle = INK.inkSoft;
    fillLine(ctx, c.pinsLabel.toUpperCase(), x0, sy, inner, { face: (px) => `700 ${px}px ${F.sans}`, size: 8.5, min: 7 });
    sy += 6;
    const felt = ctx.createLinearGradient(0, sy, 0, sy + feltH);
    felt.addColorStop(0, INK.felt);
    felt.addColorStop(1, INK.feltDeep);
    ctx.fillStyle = felt;
    roundRect(ctx, x0, sy, inner, feltH, 8);
    ctx.fill();
    if (art.pin) {
      const pw = grid.cell * 0.9;
      const ph = pw * (222 / 240);
      for (let i = 0; i < grid.shown; i++) {
        const cx = x0 + 8 + (i % grid.cols) * grid.cell + grid.cell / 2;
        const cy = sy + 8 + Math.floor(i / grid.cols) * grid.cell + grid.cell / 2;
        const tilt = (((i * 37) % 29) - 14) * (Math.PI / 180);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(tilt);
        ctx.shadowColor = INK.shadow;
        ctx.shadowBlur = 2;
        ctx.shadowOffsetY = 1.5;
        ctx.drawImage(art.pin, -pw / 2, -ph / 2, pw, ph);
        ctx.restore();
      }
    }
    sy += feltH + 12;
  }

  // The rest, two to a line, each a label over a handwritten value.
  const colW = (inner - 14) / 2;
  c.rows.forEach((row, i) => {
    const cx = x0 + (i % 2) * (colW + 14);
    const cy = sy + Math.floor(i / 2) * rowH;
    ctx.fillStyle = INK.inkSoft;
    fillLine(ctx, row.label.toUpperCase(), cx, cy + 12, colW, { face: (px) => `700 ${px}px ${F.sans}`, size: 8.5, min: 7 });
    ctx.fillStyle = INK.pen;
    fillLine(ctx, row.value, cx, cy + 34, colW, { face: (px) => `700 ${px}px ${F.display}`, size: 18, min: 11 });
    ctx.fillStyle = INK.rule;
    ctx.fillRect(cx, cy + 41, colW, 1);
  });

  // The stamp, in the foot row's corner: the bird, the club and the year.
  const sealX = SHEET_X + SHEET_W - 16 - SEAL_R;
  const sealY = top + sheetH - 10 - SEAL_R;
  ctx.save();
  ctx.translate(sealX, sealY);
  ctx.rotate((-12 * Math.PI) / 180);
  const seal = ctx.createRadialGradient(-10, -12, 4, 0, 0, 34);
  seal.addColorStop(0, INK.goldLight);
  seal.addColorStop(0.45, INK.gold);
  seal.addColorStop(1, INK.sealDeep);
  ctx.fillStyle = seal;
  ctx.shadowColor = INK.shadow;
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.arc(0, 0, SEAL_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = INK.goldClear;
  if (art.bird) ctx.drawImage(art.bird, -10, -24, 20, 20);
  ctx.fillStyle = INK.sealInk;
  ctx.textAlign = 'center';
  fillLine(ctx, c.seal[0].toUpperCase(), 0, 8, 54, { face: (px) => `700 ${px}px ${F.sans}`, size: 7, min: 5 });
  ctx.font = `700 7px ${F.sans}`;
  ctx.fillText(c.seal[1], 0, 18);
  ctx.restore();
  ctx.textAlign = 'left';
}

/**
 * One screen's fact as its own story picture (the share button on every
 * screen). Same frame, ground and brand as the score sheet; the words are the
 * screen's own, handed in already translated. Like the sheet it draws only
 * what it is given: a regular's name is never handed to it.
 */
export interface ReplayFactContent {
  /** "BPM Replay", beside the bird. */
  brand: string;
  /** The screen's gold eyebrow: "12 Thursdays with BPM Core". */
  kicker: string;
  /** A white line above the headline: "You played", "Lin, you're a". */
  lead?: string;
  /** A big gold figure and the words beside it: 24 / "hours on court". */
  figure?: { value: string; unit: string };
  /** A big gold phrase where there is no figure: "Net Rusher", "Astrox 88D Pro." */
  headline?: string;
  /** The screen's sentence: "That's Vancouver to New York and back. Twice." */
  line?: string;
  /** A gold closing line: "Solid choice, btw." */
  note?: string;
  /** Up to four label · value rows on a tinted panel. */
  rows?: ReplayShareRow[];
  /** "Lin · BPM Core · 2026", at the foot. */
  foot: string;
}

export interface ReplayFactArt {
  /** The brand bird (SHUTTLE_SRC), beside the words. */
  bird: CanvasImageSource | null;
  /** The Replay's detailed shuttle, the picture's decoration. */
  shuttle: CanvasImageSource | null;
}

/** Words broken onto lines no wider than `max`, at the font already set. */
function breakLines(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    // A language written without spaces breaks between any two characters.
    const words = /\s/.test(para.trim()) ? para.split(/\s+/) : Array.from(para);
    const glue = /\s/.test(para.trim()) ? ' ' : '';
    let line = '';
    for (const w of words) {
      const next = line ? `${line}${glue}${w}` : w;
      if (line && ctx.measureText(next).width > max) {
        out.push(line);
        line = w;
      } else line = next;
    }
    if (line) out.push(line);
  }
  return out;
}

/**
 * Words broken onto lines no wider than `max`. The font steps down from
 * `size` toward `min` until they take at most `maxLines`; at `min` every
 * line is kept, however many. No word is ever dropped for an ellipsis.
 */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number, maxLines: number, face: (px: number) => string, size: number, min: number): string[] {
  let px = size;
  ctx.font = face(px);
  let lines = breakLines(ctx, text, max);
  while (lines.length > maxLines && px > min) {
    px -= 1;
    ctx.font = face(px);
    lines = breakLines(ctx, text, max);
  }
  return lines;
}

/** Draws one screen's fact onto `canvas`, sized 1080 × 1920. */
export function drawReplayFact(canvas: HTMLCanvasElement, c: ReplayFactContent, art: ReplayFactArt): void {
  canvas.width = REPLAY_SHARE_W * SCALE;
  canvas.height = REPLAY_SHARE_H * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const F = readFaces();
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  const X = SHEET_X;
  const W = REPLAY_SHARE_W - X * 2;

  const ground = ctx.createLinearGradient(0, 0, 0, REPLAY_SHARE_H);
  ground.addColorStop(0, INK.top);
  ground.addColorStop(0.6, INK.night);
  ground.addColorStop(1, INK.deep);
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, REPLAY_SHARE_W, REPLAY_SHARE_H);
  const glow = ctx.createRadialGradient(120, 220, 10, 120, 220, 280);
  glow.addColorStop(0, INK.goldWash);
  glow.addColorStop(1, INK.goldClear);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, REPLAY_SHARE_W, REPLAY_SHARE_H);

  // A court seen from behind the baseline, faint, under the shuttle.
  ctx.save();
  ctx.strokeStyle = INK.goldWash;
  ctx.lineWidth = 1.2;
  const cy0 = 500;
  const cy1 = REPLAY_SHARE_H;
  const ln = (x0: number, y0: number, x1: number, y1: number) => {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };
  ln(60, cy0, 0, cy1);
  ln(300, cy0, 360, cy1);
  ln(180, cy0, 180, cy1);
  ln(60, cy0, 300, cy0);
  for (const f of [0.3, 0.62]) ln(60 - 60 * f, cy0 + (cy1 - cy0) * f, 300 + 60 * f, cy0 + (cy1 - cy0) * f);
  ctx.restore();
  if (art.shuttle) {
    ctx.save();
    ctx.globalAlpha = 0.95;
    ctx.translate(262, 488);
    ctx.rotate((-18 * Math.PI) / 180);
    ctx.shadowColor = INK.shadow;
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 8;
    ctx.drawImage(art.shuttle, -58, -58, 116, 116);
    ctx.restore();
  }

  // The brand: the bird alone, and the words beside it.
  let y = SAFE_TOP;
  if (art.bird) ctx.drawImage(art.bird, X, y - 15, 20, 20);
  ctx.fillStyle = INK.gold;
  ctx.font = `700 10px ${F.sans}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(c.brand.toUpperCase().split('').join(String.fromCharCode(8202)), X + 26, y);

  y += 52;
  for (const l of wrap(ctx, c.kicker, W, 2, (px) => `600 ${px}px ${F.sans}`, 15, 12)) {
    ctx.fillText(l, X, y, W);
    y += 20;
  }

  if (c.lead) {
    y += 16;
    ctx.fillStyle = INK.text;
    for (const l of wrap(ctx, c.lead, W, 2, (px) => `700 ${px}px ${F.display}`, 24, 18)) {
      ctx.fillText(l, X, y, W);
      y += 28;
    }
    y -= 6;
  }

  const gold = (top: number, bottom: number) => {
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    g.addColorStop(0, INK.goldLight);
    g.addColorStop(1, INK.gold);
    return g;
  };

  if (c.figure) {
    const value = c.figure.value;
    shrinkTo(ctx, value, W, (px) => `700 ${px}px ${F.display}`, 104, 56);
    const vw = Math.min(ctx.measureText(value).width, W);
    y += 92;
    ctx.fillStyle = gold(y - 86, y);
    ctx.fillText(value, X, y, W);
    ctx.fillStyle = INK.text;
    const room = W - vw - 14;
    const unitLines = wrap(ctx, c.figure.unit, Math.max(room, 90), 2, (px) => `700 ${px}px ${F.display}`, 22, 16);
    if (room >= 90) {
      unitLines.forEach((l, i) => ctx.fillText(l, X + vw + 14, y - (unitLines.length - 1 - i) * 26, room));
    } else {
      y += 6;
      for (const l of unitLines) {
        y += 26;
        ctx.fillText(l, X, y, W);
      }
    }
  }

  if (c.headline) {
    y += 14;
    const lines = wrap(ctx, c.headline, W, 3, (px) => `700 ${px}px ${F.display}`, 40, 28);
    ctx.fillStyle = gold(y, y + lines.length * 44);
    for (const l of lines) {
      y += 42;
      ctx.fillText(l, X, y, W);
    }
  }

  if (c.line) {
    y += 22;
    ctx.fillStyle = INK.text;
    for (const l of wrap(ctx, c.line, W, 3, (px) => `700 ${px}px ${F.display}`, 19, 15)) {
      y += 24;
      ctx.fillText(l, X, y, W);
    }
  }

  if (c.rows && c.rows.length > 0) {
    const rows = c.rows.slice(0, 4);
    y += 22;
    const rowH = 30;
    const h = rows.length * rowH + 12;
    ctx.fillStyle = INK.goldWash;
    roundRect(ctx, X, y, W, h, 10);
    ctx.fill();
    rows.forEach((r, i) => {
      const ry = y + 6 + i * rowH + 20;
      // The value takes the room it needs (at most half); the label has the rest.
      const room = W - 28 - 12;
      ctx.fillStyle = INK.goldLight;
      ctx.textAlign = 'right';
      fillLine(ctx, r.value, X + W - 14, ry, room / 2, { face: (px) => `700 ${px}px ${F.display}`, size: 16, min: 11 });
      const valueW = Math.min(ctx.measureText(r.value).width, room / 2);
      ctx.fillStyle = INK.muted;
      ctx.textAlign = 'left';
      fillLine(ctx, r.label, X + 14, ry, room - valueW, { face: (px) => `600 ${px}px ${F.sans}`, size: 12, min: 9 });
    });
    ctx.textAlign = 'left';
    y += h;
  }

  if (c.note) {
    y += 26;
    ctx.fillStyle = INK.gold;
    for (const l of wrap(ctx, c.note, W, 2, (px) => `700 ${px}px ${F.sans}`, 16, 13)) {
      ctx.fillText(l, X, y, W);
      y += 21;
    }
  }

  ctx.fillStyle = INK.muted;
  fillLine(ctx, c.foot, X, REPLAY_SHARE_H - 64, W - 130, { face: (px) => `600 ${px}px ${F.sans}`, size: 11, min: 9 });
}
