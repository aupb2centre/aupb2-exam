// AUPB2 – readers for Amizone "Details of Seating Plan" and "Invigilation Duties" PDFs.
// Works in the browser (pdf.js) and in Node (tests). Input: pages = [[{x,y,w,str}], ...] (pdf.js coordinates, y grows upward).

export const roomKey = (s) => {
  // "LT- 501", "LT 506", "LT\n536", "lt-401" -> "LT-501"
  const t = String(s || "").toUpperCase().replace(/\s+/g, " ").trim();
  const m = t.match(/([A-Z]+)?\s*[- ]?\s*(\d{2,4}[A-Z]?)/);
  if (!m) return t.replace(/\s/g, "");
  return (m[1] ? m[1] : "LT") + "-" + m[2];
};

const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
const isInt = (s) => /^\d{1,4}$/.test(s.trim());
const ENROL = /^[A-Z]?\d{8,}$/i;

export async function pdfPages(pdfjs, data) {
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const tc = await p.getTextContent();
    pages.push(tc.items.filter((it) => it.str && it.str.trim())
      .map((it) => ({ x: it.transform[4], y: it.transform[5], w: it.width, str: it.str })));
  }
  return pages;
}

function findHeader(items, label) {
  const l = label.toLowerCase();
  return items.find((it) => norm(it.str).toLowerCase().startsWith(l));
}

// Split a page into table rows using the S.No column as row anchors.
function rowsOf(items, snoX, headerY, tolAbove = 10) {
  const body = items.filter((it) => it.y < headerY - 4 && it.y > 30);     // below header, above footer
  const anchors = body.filter((it) => Math.abs(it.x - snoX) < 8 && isInt(it.str)).sort((a, b) => b.y - a.y);
  const rows = [];
  anchors.forEach((a, i) => {
    const top = a.y + tolAbove;
    const bottom = i + 1 < anchors.length ? anchors[i + 1].y + tolAbove : 30;
    const cells = body.filter((it) => it !== a && it.y <= top && it.y > bottom);
    rows.push({ sno: parseInt(a.str, 10), y: a.y, items: cells });
  });
  return rows;
}

const textIn = (items, x0, x1) => items.filter((it) => it.x >= x0 - 2 && it.x < x1 - 2)
  .sort((a, b) => (Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x)).map((it) => norm(it.str)).join(" ").replace(/\s+/g, " ").trim();

const parseDate = (s) => { const m = String(s).match(/(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/); return m ? `${m[1].padStart(2, "0")}.${m[2].padStart(2, "0")}.${m[3]}` : ""; };
// 10:00 / 10:00 AM → Morning;  14:00 / 2:00 PM / 2:00 → Evening (exams never start between 1 and 7 in the morning)
const shiftOf = (t) => { const m = String(t).match(/(\d{1,2}):(\d{2})\s*([AaPp]\.?[Mm])?/); if (!m) return ""; let h = parseInt(m[1], 10);
  if (m[3] && /p/i.test(m[3]) && h < 12) h += 12; if (h >= 1 && h < 8) h += 12; return h < 12 ? "M" : "E"; };

// ---------------- Seating plan ----------------
export function parseSeating(pages) {
  const out = { date: "", time: "", shift: "", centre: "", rows: [], warnings: [] };
  const cur = { date: "", time: "", shift: "" };
  for (const items of pages) {
    // header block (usually page 1)
    const d = items.find((it) => /^Date\s*:?$/i.test(norm(it.str)));
    if (d) {
      // a PDF can hold several days / shifts: each header block starts a new date and shift for the rows below it
      const right = items.filter((it) => Math.abs(it.y - d.y) < 3 && it.x > d.x + 20).sort((a, b) => a.x - b.x);
      const dt = parseDate(right.map((r) => r.str).join(" "));
      const t = right.find((r) => /\d{1,2}:\d{2}/.test(r.str));
      if (dt) cur.date = dt;
      if (t) { cur.time = norm(t.str); cur.shift = shiftOf(t.str); }
      if (!out.date) { out.date = cur.date; out.time = cur.time; out.shift = cur.shift; }
    }
    const c = items.find((it) => /^Examination Center/i.test(norm(it.str)));
    if (c) {
      const right = items.filter((it) => Math.abs(it.y - c.y) < 3 && it.x > c.x + 40).sort((a, b) => a.x - b.x);
      if (right.length) out.centre = norm(right.map((r) => r.str).join(" "));
    }
    const hS = findHeader(items, "S.No");
    if (!hS) continue;
    const H = {
      inst: findHeader(items, "Inst"), prog: findHeader(items, "Prog"), type: findHeader(items, "Sem Type") || findHeader(items, "Type"),
      course: findHeader(items, "Course Code"), block: findHeader(items, "Block"), floor: findHeader(items, "Floor"), room: findHeader(items, "Room"),
    };
    if (!H.course || !H.room || !H.prog) { out.warnings.push("A page has an unexpected table header – skipped."); continue; }
    const headerY = Math.min(...items.filter((it) => /^(From|To)$/.test(norm(it.str))).map((it) => it.y).concat([hS.y]));
    for (const r of rowsOf(items, hS.x, headerY)) {
      const it = r.items;
      const mid = textIn(it, H.type.x, H.course.x - 2);
      const enr = it.filter((x) => x.x >= H.type.x - 2 && x.x < H.course.x - 4 && ENROL.test(norm(x.str))).sort((a, b) => a.x - b.x);
      const type = mid.split(" ").filter((w) => !ENROL.test(w)).join(" ");
      const courseTxt = textIn(it, H.course.x - 3, H.block ? H.block.x : H.room.x);
      const pairs = [...courseTxt.matchAll(/([A-Z]{1,6}\s?\d{2,4}[A-Z0-9]*)\s+(\d{1,4})/gi)].map((m) => ({ code: m[1].replace(/\s/g, "").toUpperCase(), n: parseInt(m[2], 10) }));
      const room = textIn(it, H.room.x, 9999);
      const row = {
        sno: r.sno, inst: textIn(it, H.inst.x, H.prog.x), program: textIn(it, H.prog.x, H.type.x),
        examType: /back/i.test(type) ? "Back Paper" : (type || "Regular"),
        enrolFrom: enr[0] ? norm(enr[0].str) : "", enrolTo: enr[1] ? norm(enr[1].str) : (enr[0] ? norm(enr[0].str) : ""),
        block: H.block ? textIn(it, H.block.x, H.floor ? H.floor.x : H.room.x).replace(/\s*-\s*/g, "-") : "",
        floor: H.floor ? textIn(it, H.floor.x, H.room.x) : "", roomRaw: room, room: roomKey(room), courses: pairs,
        date: cur.date, shift: cur.shift,
      };
      if (!pairs.length) out.warnings.push(`Row ${r.sno}: course/students not readable ("${courseTxt}")`);
      out.rows.push(row);
    }
  }
  // flatten to one line per course in a row
  out.lines = [];
  for (const r of out.rows) for (const c of r.courses)
    out.lines.push({ sno: r.sno, program: r.program, inst: r.inst, examType: r.examType, enrolFrom: r.enrolFrom, enrolTo: r.enrolTo,
      block: r.block, floor: r.floor, room: r.room, course: c.code, students: c.n, date: r.date, shift: r.shift });
  return out;
}

// ---------------- Invigilation duties ----------------
export function parseInvigilation(pages) {
  const out = { date: "", shift: "", rows: [], warnings: [] };
  const last = { date: "", shift: "" };
  for (const items of pages) {
    const hS = findHeader(items, "S.No");
    if (!hS) continue;
    const H = { date: findHeader(items, "Date"), time: findHeader(items, "Time"), block: findHeader(items, "Block"), floor: findHeader(items, "Floor"),
      room: findHeader(items, "Room"), name: findHeader(items, "Invigilator"), code: findHeader(items, "Staff"), mobile: findHeader(items, "Mobile"),
      email: findHeader(items, "Email"), att: findHeader(items, "Student") };
    if (!H.room || !H.name || !H.code) { out.warnings.push("A page has an unexpected table header – skipped."); continue; }
    const headerY = Math.min(hS.y, H.room.y, H.name.y, H.code.y);
    for (const r of rowsOf(items, hS.x, headerY)) {
      const it = r.items;
      const nameRaw = textIn(it, H.name.x, H.code.x);
      const m = nameRaw.match(/^(.*?)\s*\(\s*([^)]*)\)?\s*$/);
      const row = {
        sno: r.sno, date: parseDate(textIn(it, H.date.x, H.time.x)), time: textIn(it, H.time.x, H.block.x),
        block: textIn(it, H.block.x, H.floor.x).replace(/\s*-\s*/g, "-"), floor: textIn(it, H.floor.x, H.room.x),
        roomRaw: textIn(it, H.room.x, H.name.x), name: m ? norm(m[1]) : nameRaw, inst: m ? norm(m[2]).replace(/\)$/, "") : "",
        code: textIn(it, H.code.x, H.mobile ? H.mobile.x : H.email.x).replace(/\s/g, ""),
        mobile: H.mobile ? textIn(it, H.mobile.x, H.email.x).replace(/\s/g, "") : "",
        email: H.email ? textIn(it, H.email.x, H.att ? H.att.x : 9999).replace(/\s/g, "") : "",
      };
      row.room = roomKey(row.roomRaw); row.shift = shiftOf(row.time);
      // every row has its own date and time (one PDF can cover several days, morning and evening)
      if (!row.date) row.date = last.date; if (!row.shift) row.shift = last.shift;
      last.date = row.date; last.shift = row.shift;
      if (!out.date && row.date) { out.date = row.date; out.shift = row.shift; }
      if (!row.code) out.warnings.push(`Row ${r.sno}: staff code not readable`);
      out.rows.push(row);
    }
  }
  return out;
}

// "Fifth Floor", "5th floor", "FLOOR 5" -> "5";  "Ground Floor" -> "0"
const WORDS = { ground: 0, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, basement: -1, lower: -1 };
export function floorKey(s) {
  const t = String(s || "").toLowerCase();
  const d = t.match(/(-?\d+)/); if (d) return String(Number(d[1]));
  for (const [w, n] of Object.entries(WORDS)) if (new RegExp("\\b" + w + "\\b").test(t)) return String(n);
  return t.replace(/floor|\s+/g, "");
}
// keep only the rows of our rooms: room number must be in the room list, and – if that room has a floor
// written in the room list – the floor printed in the PDF must be the same floor. The centre name in the PDF is ignored.
// rooms: [{name, floor}] (or plain names); defaultFloor is used for rooms without a floor of their own.
export function filterOurs(rows, rooms, defaultFloor) {
  const want = new Map(rooms.map((r) => (typeof r === "string" ? [roomKey(r), ""] : [roomKey(r.name), r.floor || ""])));
  return rows.filter((r) => {
    if (!want.has(r.room)) return false;
    const fl = want.get(r.room) || defaultFloor || "";
    return !fl || !r.floor || floorKey(r.floor) === floorKey(fl);
  });
}
