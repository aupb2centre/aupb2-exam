// AUPB2 – answer-sheet serial numbers: lists with commas, hyphen ranges and short forms; boxes; overlaps.

const clean = (s) => String(s == null ? "" : s).replace(/[;\/\n\r&]/g, ",").replace(/[–—]/g, "-");

// expand a short number using a full one: ("47260000160","280") -> 47260000280
function expand(full, short) {
  const f = String(full), s = String(short);
  if (!full || s.length >= f.length) return Number(s);
  return Number(f.slice(0, f.length - s.length) + s);
}

// "47260000101, 150-155, 47260000300" -> intervals
export function parseList(text) {
  const out = { intervals: [], count: 0, bad: [] };
  let base = 0;
  for (const raw of clean(text).split(",")) {
    const tok = raw.trim();
    if (!tok) continue;
    const parts = tok.split("-").map((x) => x.trim());
    if (parts.length > 2 || parts.some((p) => !/^\d+$/.test(p))) { out.bad.push(tok); continue; }
    const a = expand(base, parts[0]);
    const b = parts.length === 2 ? expand(a, parts[1]) : a;
    if (!(a > 0) || b < a) { out.bad.push(tok); continue; }
    out.intervals.push({ from: a, to: b });
    out.count += b - a + 1;
    base = a;
  }
  return out;
}

// series "To" may be short: from 47260000001, to 64 -> 47260000064
export function seriesTo(from, to) {
  if (!from || !to) return to || 0;
  return Number(to) < Number(from) && String(to).length < String(from).length ? expand(from, to) : Number(to);
}

export function boxOf(n, boxes) {
  const b = boxes.find((x) => x.serial_from != null && x.serial_to != null && n >= Number(x.serial_from) && n <= Number(x.serial_to));
  return b ? b.box_no : null;
}

// "Box 1, Box 3" (each box once); flags numbers not in any box
export function boxesText(intervals, boxes) {
  const seen = []; let missing = false;
  for (const iv of intervals) {
    for (const n of [iv.from, iv.to]) {
      const b = boxOf(n, boxes);
      if (b == null) missing = true; else if (!seen.includes(b)) seen.push(b);
    }
    // a run that spans more than two boxes: include the boxes in between
    for (const bx of boxes) if (Number(bx.serial_from) > iv.from && Number(bx.serial_to) < iv.to && !seen.includes(bx.box_no)) seen.push(bx.box_no);
  }
  const t = seen.sort((a, b) => a - b).map((b) => "Box " + b).join(", ");
  return missing ? (t ? t + ", " : "") + "Serial not in box register" : t;
}

export const overlapLen = (a, b) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from) + 1);
export const fmtIv = (iv) => (iv.from === iv.to ? String(iv.from) : `${iv.from}-${iv.to}`);
