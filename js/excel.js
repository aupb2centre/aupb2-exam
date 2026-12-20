// AUPB2 – Excel day workbook: export (fill the template's yellow cells) and import (read an offline-filled workbook)
import { parseList } from "./serials.js?v=20122026";
import { SHIFTS, SHIFT_TIME, inRange, locateStudent, matchSeating } from "./calc.js?v=20122026";   // inRange: Regular / Back of each student

const TEMPLATE = "AUPB2_Day_Workbook.xlsx";
const NROOM = 15, NQP = 50;
// row positions in the template (from build_day.py: NSLOT 6 invigilators per room; receiving 80 room × course + 40 extra programme rows per shift)
const NSLOT = 6;
const QP0 = { M: 7, E: 63 }, AS0 = { M: 3, E: 21 }, INV0 = { M: 6, E: 98 };
const RCVP0 = { M: 6, E: 131 }, RCVS0 = { M: 88, E: 213 }, NPAIR = 80, NSPLIT = 40;
const colName = (n) => { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const colNum = (s) => s.split("").reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
const ROOMCOL = (k) => colName(8 + k);   // H..V
const xesc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

// ------------------------------------------------------------ program names: seating plan (PDF) ↔ datesheet
// The seating plan writes e.g. "B.A.,LL.B (H)" while the datesheet says "B.A.,LL.B (Hons)". The Excel workbook works with
// datesheet names, so each seating row is matched to the datesheet through its enrollment range.
export function dsProgramOf(alloc, students) {
  const same = students.filter((s) => s.shift === alloc.shift && s.course_code === alloc.course_code);
  const inR = same.filter((s) => inRange(s.enrollment, alloc.enrol_from, alloc.enrol_to));
  const pool = inR.length ? inR : same;
  const cnt = {}; pool.forEach((s) => { cnt[s.program] = (cnt[s.program] || 0) + 1; });
  const best = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
  return best && (inR.length || Object.keys(cnt).length === 1) ? best[0] : alloc.program || "";
}

// ------------------------------------------------------------ sheet XML editing
function sheetPaths(files) {
  const wb = files["xl/workbook.xml"], rels = files["xl/_rels/workbook.xml.rels"];
  const out = {};
  for (const m of wb.matchAll(/<sheet [^>]*?name="([^"]+)"[^>]*?r:id="(rId\d+)"/g)) {
    const rel = rels.match(new RegExp(`<Relationship[^>]*Id="${m[2]}"[^>]*>`))[0];
    const tgt = rel.match(/Target="([^"]+)"/)[1].replace(/^\/?(xl\/)?/, "");
    out[m[1].replace(/&amp;/g, "&")] = "xl/" + tgt;
  }
  return out;
}
function cellXml(ref, attrs, val) {
  const s = (attrs.match(/\ss="\d+"/) || [""])[0];
  if (val === null || val === undefined || val === "") return `<c r="${ref}"${s}/>`;
  if (typeof val === "number" && isFinite(val)) return `<c r="${ref}"${s} t="n"><v>${val}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xesc(val)}</t></is></c>`;
}
// edits: Map "H7" → value (null clears). Keeps each cell's style.
function editSheet(xml, edits) {
  const byRow = new Map();
  for (const [ref, val] of edits) { const m = ref.match(/^([A-Z]+)(\d+)$/); const r = +m[2]; if (!byRow.has(r)) byRow.set(r, new Map()); byRow.get(r).set(m[1], val); }
  const a = xml.indexOf("<sheetData>") + "<sheetData>".length, b = xml.indexOf("</sheetData>");
  let body = xml.slice(a, b);
  const done = new Set();
  body = body.replace(/<row r="(\d+)"([^>]*?)(\/>|>([\s\S]*?)<\/row>)/g, (all, rn, rattr, _e, inner) => {
    const r = +rn; const ed = byRow.get(r); if (!ed) return all;
    done.add(r);
    const cells = [];
    for (const m of (inner || "").matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) cells.push({ col: m[1], attrs: m[3], xml: m[0] });
    for (const c of cells) if (ed.has(c.col)) { c.xml = cellXml(c.col + r, c.attrs, ed.get(c.col)); ed.delete(c.col); }
    for (const [col, val] of ed) if (val !== null && val !== "" && val !== undefined) cells.push({ col, attrs: "", xml: cellXml(col + r, "", val) });
    cells.sort((x, y) => colNum(x.col) - colNum(y.col));
    return `<row r="${r}"${rattr.replace(/\/$/, "")}>${cells.map((c) => c.xml).join("")}</row>`;
  });
  // rows that do not exist yet
  const extra = [...byRow.keys()].filter((r) => !done.has(r) && [...byRow.get(r).values()].some((v) => v !== null && v !== "" && v !== undefined)).sort((x, y) => x - y);
  if (extra.length) {
    const rows = body.match(/<row r="\d+"[\s\S]*?(?:<\/row>|\/>)/g) || [];
    const map = new Map(rows.map((x) => [+x.match(/r="(\d+)"/)[1], x]));
    for (const r of extra) map.set(r, `<row r="${r}">${[...byRow.get(r)].filter(([, v]) => v !== null && v !== "").sort((x, y) => colNum(x[0]) - colNum(y[0])).map(([c, v]) => cellXml(c + r, "", v)).join("")}</row>`);
    body = [...map.keys()].sort((x, y) => x - y).map((k) => map.get(k)).join("");
  }
  return xml.slice(0, a) + body + xml.slice(b);
}
// replace all data rows (row 2 onwards) of a plain data sheet
function fillDataSheet(xml, cols, rows) {
  const a = xml.indexOf("<sheetData>") + "<sheetData>".length, b = xml.indexOf("</sheetData>");
  const head = (xml.slice(a, b).match(/<row r="1"[\s\S]*?<\/row>/) || [""])[0];
  const body = rows.map((vals, i) => { const r = i + 2; return `<row r="${r}">${vals.map((v, j) => cellXml(colName(j + 1) + r, "", v)).join("")}</row>`; }).join("");
  const last = colName(cols);
  return (xml.slice(0, a) + head + body + xml.slice(b))
    .replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:${last}${rows.length + 1}"/>`)
    .replace(/<autoFilter ref="A1:([A-Z]+)\d+"\/>/, (m, c) => `<autoFilter ref="A1:${c}${rows.length + 1}"/>`);
}
const excelDate = (iso) => { if (!iso) return null; const d = new Date(String(iso).slice(0, 10) + "T00:00:00Z"); return isNaN(d) ? null : Math.round(d / 86400000 + 25569); };

// ------------------------------------------------------------ EXPORT
export async function buildDayWorkbook(c, students, coursesAll, templateBuf) {
  const pgSeat = {};
  const JSZip = window.JSZip;
  const zip = await JSZip.loadAsync(templateBuf);
  const files = {};
  for (const n of ["xl/workbook.xml", "xl/_rels/workbook.xml.rels"]) files[n] = await zip.file(n).async("string");
  const P = sheetPaths(files);
  const sheets = {};
  const get = async (name) => (sheets[name] = sheets[name] || (await zip.file(P[name]).async("string")));
  const E = {}; const ed = (name) => (E[name] = E[name] || new Map());
  const warn = [];
  const SN = { M: "Morning", E: "Evening" };
  const m = c.m, S = m.shifts;
  // each shift has its own rooms: QP row 3 = Morning, row 4 = Evening
  const RROW = { M: 3, E: 4 };
  const roomsOf = Object.fromEntries(SHIFTS.map((sh) => [sh, S[sh].rooms.slice(0, NROOM)]));
  for (const sh of SHIFTS) if (S[sh].rooms.length > NROOM) warn.push(`${SN[sh]}: only the first ${NROOM} rooms fit in the workbook.`);

  // ---- clear all yellow input cells first
  const clr = (name, cols, r1, r2) => { for (let r = r1; r <= r2; r++) for (const col of cols) ed(name).set(col + r, null); };
  for (let k = 0; k < NROOM; k++) { ed("QP").set(ROOMCOL(k) + 3, null); ed("QP").set(ROOMCOL(k) + 4, null); }
  const qpCols = ["D", "G", ...Array.from({ length: NROOM }, (_, k) => ROOMCOL(k)), "Z", "AC", "AG", "AH"];
  for (const sh of SHIFTS) {
    clr("QP", qpCols, QP0[sh], QP0[sh] + NQP - 1);
    clr("AS", ["G", "H", "K", "R", "U", "X", "AB"], AS0[sh], AS0[sh] + NROOM - 1);
    clr("INV", ["H"], INV0[sh], INV0[sh] + NROOM * NSLOT - 1);
    clr("RCV", ["D", "I", "P"], RCVP0[sh], RCVP0[sh] + NPAIR - 1);
    clr("RCV", ["A", "B", "D", "E", "I", "P"], RCVS0[sh], RCVS0[sh] + NSPLIT - 1);
  }
  clr("ABS", ["B", "C", "D", "I", "K", "M", "N"], 5, 204);
  clr("Rooms", ["B", "C", "D", "E", "F", "G"], 5, 34);
  clr("Staff", ["A", "B", "C", "D", "E"], 5, 365);
  clr("Boxes", ["B", "C", "D", "E", "H", "I", "J"], 5, 104);

  // ---- master sheets
  ed("Rooms").set("C2", c.s.centreName); ed("Rooms").set("C3", c.s.block);
  c.rooms.slice(0, 30).forEach((r, i) => { const row = 5 + i; const R = ed("Rooms");
    R.set("B" + row, r.floor || null); R.set("C" + row, r.name); R.set("D" + row, r.rows_n ?? null); R.set("E" + row, r.cols_n ?? null); R.set("F" + row, r.capacity ?? null); R.set("G" + row, r.remarks || null); });
  if (c.rooms.length > 30) warn.push("Only 30 rooms fit on the Rooms sheet.");
  const staff = c.staff.slice();
  for (const sh of SHIFTS) for (const list of Object.values(S[sh].inv)) for (const x of list)
    if (!x.staff && x.staff_name && !staff.some((s) => s.name === x.staff_name)) staff.push({ code: x.staff_code || "", name: x.staff_name, department: "" });
  const nameCount = {}; staff.forEach((s) => { nameCount[s.name] = (nameCount[s.name] || 0) + 1; });
  staff.slice(0, 361).forEach((s, i) => { const row = 5 + i; const R = ed("Staff");
    const code = /^\d+$/.test(String(s.code)) ? Number(s.code) : s.code;
    R.set("A" + row, code || null); R.set("B" + row, s.name); R.set("C" + row, s.department || null); R.set("D" + row, s.designation || null); });
  if (staff.length > 361) warn.push(`Staff list has ${staff.length} names; only 361 fit in the workbook.`);
  c.d.boxes.slice(0, 100).forEach((b, i) => { const row = 5 + i; const R = ed("Boxes");
    R.set("B" + row, Number(b.box_no)); R.set("C" + row, excelDate(b.received_on)); R.set("D" + row, b.serial_from ? Number(b.serial_from) : null);
    R.set("E" + row, b.serial_to ? Number(b.serial_to) : null); R.set("H" + row, b.remarks || null); });
  // missing sheets (not found when a box was opened): one serial per row in column I of the Boxes sheet
  const missN = []; for (const b of c.d.boxes) for (const iv of parseList(b.missing).intervals) for (let n = iv.from; n <= iv.to && missN.length < 100; n++) missN.push(n);
  missN.forEach((n, i) => ed("Boxes").set("I" + (5 + i), n));
  // damaged when a box was opened: one serial per row in column J
  const dmgN = []; for (const b of c.d.boxes) for (const iv of parseList(b.damaged).intervals) for (let n = iv.from; n <= iv.to && dmgN.length < 100; n++) dmgN.push(n);
  dmgN.forEach((n, i) => ed("Boxes").set("J" + (5 + i), n));

  // ---- QP
  ed("QP").set("C3", c.date);
  for (const sh of SHIFTS) roomsOf[sh].forEach((r, k) => ed("QP").set(ROOMCOL(k) + RROW[sh], r));
  for (const sh of SHIFTS) {
    if (S[sh].qp.length > NQP) warn.push(`${SN[sh]}: only ${NQP} courses fit on the QP sheet.`);
    S[sh].qp.slice(0, NQP).forEach((q, i) => { const r = QP0[sh] + i; const Q = ed("QP");
      Q.set("D" + r, q.code); Q.set("G" + r, q.atCentre);
      roomsOf[sh].forEach((rm, k) => Q.set(ROOMCOL(k) + r, q.rooms[rm] ? q.rooms[rm] : null));
      Q.set("Z" + r, q.received); Q.set("AC" + r, q.back); Q.set("AG" + r, q.paperId || null); Q.set("AH" + r, q.remarks || null); });
  }
  // ---- AS: only what was typed on the Answer Sheets page – the workbook adds the serials of the ABS sheet itself
  for (const sh of SHIFTS) roomsOf[sh].forEach((rm, k) => {
    const e = (S[sh].as.find((x) => x.room === rm) || {}).raw || {}; const r = AS0[sh] + k; const A = ed("AS");
    A.set("G" + r, e.series_from ? Number(e.series_from) : null); A.set("H" + r, e.series_to ? Number(e.series_to) : null);
    A.set("K" + r, e.separate || null); A.set("R" + r, e.blank || null); A.set("U" + r, e.damaged || null);
    A.set("X" + r, e.replacement || null); A.set("AB" + r, e.ufm || null);
  });
  // ---- INV
  for (const sh of SHIFTS) roomsOf[sh].forEach((rm, k) => {
    const list = S[sh].inv[rm] || [];
    if (list.length > NSLOT) warn.push(`${SN[sh]} ${rm}: ${list.length} invigilators – only ${NSLOT} fit per room in the workbook; ${list.slice(NSLOT).map((x) => x.staff ? x.staff.name : x.staff_name).join(", ")} not written (the software keeps all).`);
    list.slice(0, NSLOT).forEach((x, s) => ed("INV").set("H" + (INV0[sh] + NSLOT * k + s), x.staff ? x.staff.name : x.staff_name || null));
  });
  // ---- program names → datesheet names
  const progMap = {};
  for (const a of c.d.allocations) progMap[[a.shift, a.room, a.course_code, a.program || ""].join("|")] = dsProgramOf(a, students);
  const dsProg = (sh, room, course, prog) => progMap[[sh, room, course, prog || ""].join("|")] || prog || "";
  // ---- ABS: M = OMR serial (absent: blank returned, UFM: seized), N = new sheet for UFM
  const absRows = c.d.absentees.slice().sort((a, b) => a.shift.localeCompare(b.shift) || a.id - b.id);
  if (absRows.length > 200) warn.push("Only 200 absentee/UFM rows fit in the workbook.");
  absRows.slice(0, 200).forEach((a, i) => { const r = 5 + i; const A = ed("ABS");
    A.set("B" + r, a.shift); A.set("C" + r, a.type); A.set("D" + r, a.enrollment); A.set("I" + r, a.room);
    A.set("K" + r, a.remarks || null); A.set("M" + r, a.omr_serial || null); A.set("N" + r, a.type === "UFM" ? a.new_serial || null : null); });
  // ---- RCV (pair rows follow the QP sheet: room by room, courses in QP order); one row per programme and Regular / Back
  for (const sh of SHIFTS) {
    let p = 0, s = 0;
    roomsOf[sh].forEach((rm) => S[sh].qp.slice(0, NQP).forEach((q) => {
      if (!q.rooms[rm]) return;
      const groups = S[sh].recv.filter((g) => g.room === rm && g.course === q.code);
      if (!groups.length) return;
      const r = RCVP0[sh] + p++; if (p > NPAIR) return;
      const typ = (g) => (g.type && g.type !== "Regular" ? g.type : null);
      ed("RCV").set("D" + r, dsProg(sh, rm, q.code, groups[0].program)); ed("RCV").set("I" + r, groups[0].typed); ed("RCV").set("P" + r, typ(groups[0]));
      groups.slice(1).forEach((g) => { const rr = RCVS0[sh] + s++; if (s > NSPLIT) return; const R = ed("RCV");
        R.set("A" + rr, rm); R.set("B" + rr, q.code); R.set("D" + rr, dsProg(sh, rm, q.code, g.program)); R.set("E" + rr, g.total);
        R.set("I" + rr, g.typed); R.set("P" + rr, typ(g)); });
    }));
    if (p > NPAIR) warn.push(`${SN[sh]}: answer-sheet receiving needs ${p} room × course rows – the workbook holds ${NPAIR}; the rest are not written (the software keeps all).`);
    if (s > NSPLIT) warn.push(`${SN[sh]}: answer-sheet receiving needs ${s} extra programme rows – the workbook holds ${NSPLIT}; the rest are not written (the software keeps all).`);
  }

  // ---- apply edits
  for (const [name, map] of Object.entries(E)) zip.file(P[name], editSheet(await get(name), map));

  // ---- datesheet sheets (CourseList all dates; ProgList and Students for this day)
  // without a datesheet: course list from the seating plan of this day (names unknown)
  if (!coursesAll.some((x) => x.date === c.date)) {
    const add = {};
    for (const a of c.d.allocations) { const k = `${a.shift}|${a.course_code}`;
      add[k] = add[k] || { date: c.date, shift: a.shift, code: a.course_code, name: "-", total: 0, programs: new Set() };
      add[k].total += Number(a.students) || 0; if (a.program) add[k].programs.add(a.program); }
    coursesAll = coursesAll.concat(Object.values(add).map((x) => ({ ...x, programs: [...x.programs].join("; ") })));
  }
  const cl = coursesAll.slice().sort((a, b) => `${a.date}|${a.shift}|${a.code}`.localeCompare(`${b.date}|${b.shift}|${b.code}`))
    .sort((a, b) => (a.date + "|" + a.shift).localeCompare(b.date + "|" + b.shift));
  zip.file(P.CourseList, fillDataSheet(await get("CourseList"), 11, cl.map((x) => [`${x.date}|${x.shift}|${x.code}`, `${x.date}|${x.shift}`, x.code, x.date, x.name || "", x.total ?? null, 0, 0, SHIFT_TIME[x.shift], "", x.programs || ""])));
  const day = students.filter((x) => x.date === c.date);
  // absentees not in the datesheet (or no datesheet at all): add them so the ABS sheet finds them
  for (const a of c.d.absentees) if (!day.some((x) => x.shift === a.shift && x.enrollment === a.enrollment))
    day.push({ date: c.date, shift: a.shift, enrollment: a.enrollment, name: a.student_name || "-", program: dsProg(a.shift, a.room, a.course_code, a.program), course_code: a.course_code, institute: "", status: "" });
  // ProgList: without a datesheet, use the seating-plan programs
  if (!students.some((x) => x.date === c.date)) for (const a of c.d.allocations) {
    const k = `${c.date}|${a.shift}|${a.course_code}`; pgSeat[k] = pgSeat[k] || {}; pgSeat[k][a.program || ""] = (pgSeat[k][a.program || ""] || 0) + (Number(a.students) || 0); }
  const pg = pgSeat; students.filter((x) => x.date === c.date).forEach((x) => { const k = `${x.date}|${x.shift}|${x.course_code}`; pg[k] = pg[k] || {}; pg[k][x.program] = (pg[k][x.program] || 0) + 1; });
  const pl = []; Object.keys(pg).sort().forEach((k) => { const [d, , code] = k.split("|"); Object.keys(pg[k]).sort().forEach((p) => pl.push([k, d, code, p, pg[k][p]])); });
  zip.file(P.ProgList, fillDataSheet(await get("ProgList"), 5, pl));
  const cname = Object.fromEntries(coursesAll.map((x) => [`${x.date}|${x.shift}|${x.code}`, x.name]));
  // Regular / Back of each student: from the seating-plan row whose enrollment range holds the student
  const typeOf = (x) => { const a = c.d.allocations.find((y) => y.shift === x.shift && y.course_code === x.course_code && inRange(x.enrollment, y.enrol_from, y.enrol_to));
    return a ? a.exam_type || "Regular" : "Regular"; };
  zip.file(P.Students, fillDataSheet(await get("Students"), 14, day.map((x) => [x.date, x.shift, x.course_code, cname[`${x.date}|${x.shift}|${x.course_code}`] || "", x.enrollment, x.name || "", x.program || "", x.institute || "", "", "", x.status || "", "", `${x.date}|${x.shift}|${x.enrollment}`, typeOf(x)])));

  // ---- date dropdown on QP!C3 (Excel allows at most 255 characters in a list)
  const dates = [...new Set(coursesAll.map((x) => x.date))].sort((a, b) => a.split(".").reverse().join("").localeCompare(b.split(".").reverse().join("")));
  let list = dates.includes(c.date) ? dates : [c.date].concat(dates);
  while (list.join(",").length > 250) list = list.slice(0, -1);
  zip.file(P.QP, (await zip.file(P.QP).async("string")).replace(/(<dataValidation [^>]*sqref="C3"[^>]*><formula1>)[^<]*(<\/formula1>)/, `$1"${list.join(",")}"$2`));
  // ---- recalculate everything when opened
  let wbx = files["xl/workbook.xml"];
  wbx = /<calcPr[^>]*fullCalcOnLoad/.test(wbx) ? wbx : wbx.replace(/<calcPr([^>]*)\/>/, '<calcPr$1 fullCalcOnLoad="1"/>');
  zip.file("xl/workbook.xml", wbx);
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  return { blob, warn };
}

export async function exportDayWorkbook(c, students, coursesAll) {
  const res = await fetch(TEMPLATE, { cache: "no-cache" });
  if (!res.ok) throw new Error("The Excel template (AUPB2_Day_Workbook.xlsx) is missing from the website folder.");
  const { blob, warn } = await buildDayWorkbook(c, students, coursesAll, await res.arrayBuffer());
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = `${c.s.centreName || "AUPB2"} Day ${c.date}.xlsx`; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return warn;
}

// ------------------------------------------------------------ IMPORT
// remarks may carry "New sheet: 4726…" (UFM sheet given against the seized one)
function splitNew(k) {
  const m = k.match(/New sheet:\s*([0-9 ,\-]+)/i);
  const rest = k.replace(/New sheet:\s*[0-9 ,\-]+;?\s*/i, "").trim();
  return { new_serial: m ? m[1].trim().replace(/[,\s]+$/, "") : null, remarks: rest || null };
}
export async function readDayWorkbook(file, c, students) {
  const XLSX = window.XLSX;
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const need = ["QP", "AS", "INV", "ABS", "RCV", "Staff"];
  for (const n of need) if (!wb.Sheets[n]) throw new Error(`This is not an ${c.s.centreName || "AUPB2"} day workbook (sheet ${n} is missing).`);
  const val = (sh, ref) => { const x = wb.Sheets[sh][ref]; if (!x || x.v === undefined || x.v === null) return null; return typeof x.v === "string" ? x.v.trim() || null : x.v; };
  const numv = (x) => (x === null || x === "" ? null : isFinite(Number(x)) ? Number(x) : null);
  const str = (x) => (x === null ? "" : String(x).trim());
  const warn = [];
  let date = val("QP", "AN3") || val("QP", "C3");
  if (typeof date === "number") { const d = new Date(Math.round((date - 25569) * 86400000)); date = `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`; }
  date = str(date);
  const roomsOf = { M: Array.from({ length: NROOM }, (_, k) => str(val("QP", ROOMCOL(k) + 3))), E: Array.from({ length: NROOM }, (_, k) => str(val("QP", ROOMCOL(k) + 4))) };
  // workbooks downloaded before 16.12.2026 have the older layout (4 invigilators per room, 50 + 20 receiving rows per shift):
  // find the blocks by their headings, so every version reads correctly
  const findRow = (sh, re, from, to) => { for (let r = from; r <= to; r++) { const x = val(sh, "A" + r); if (typeof x === "string" && re.test(x)) return r; } return null; };
  const invEve = findRow("INV", /2:00|evening/i, 40, 140);
  const L_NSLOT = invEve ? Math.round((invEve - INV0.M) / NROOM) : NSLOT;
  const L_INV0 = { M: INV0.M, E: invEve ? invEve + 2 : INV0.E };
  const rcvX1 = findRow("RCV", /^extra program/i, 20, 120), rcvEve = findRow("RCV", /^evening/i, 40, 200), rcvX2 = rcvEve ? findRow("RCV", /^extra program/i, rcvEve, rcvEve + 150) : null;
  const L_RCVP0 = { M: RCVP0.M, E: rcvEve ? rcvEve + 2 : RCVP0.E }, L_RCVS0 = { M: rcvX1 ? rcvX1 + 2 : RCVS0.M, E: rcvX2 ? rcvX2 + 2 : RCVS0.E };
  const L_NPAIR = rcvX1 ? rcvX1 - RCVP0.M : NPAIR, L_NSPLIT = rcvX1 && rcvEve ? rcvEve - (rcvX1 + 2) - 1 : NSPLIT;
  if (L_NSLOT !== NSLOT || L_NPAIR !== NPAIR) warn.push(`Older workbook layout recognised (${L_NSLOT} invigilators per room, ${L_NPAIR} receiving rows per shift) – read accordingly.`);
  const staffWB = {}; for (let r = 5; r <= 365; r++) { const n = str(val("Staff", "B" + r)); if (n) staffWB[n] = str(val("Staff", "A" + r)); }
  const out = { date, qp: [], as: [], inv: [], abs: [], recv: [], alloc: [], boxes: [], warn };
  // the workbook's own student list (written when it was downloaded): course, name, programme and Regular / Back of every student
  const wbStu = {};
  if (wb.Sheets.Students) for (let r = 2; r <= 40000; r++) {
    const enr = str(val("Students", "E" + r)).toUpperCase(); if (!enr) { if (!val("Students", "A" + r) && !val("Students", "A" + (r + 1))) break; continue; }
    const sh = str(val("Students", "B" + r)).toUpperCase().startsWith("E") ? "E" : "M";
    wbStu[sh + "|" + enr] = { course_code: str(val("Students", "C" + r)), name: str(val("Students", "F" + r)), program: str(val("Students", "G" + r)),
      status: str(val("Students", "K" + r)), type: str(val("Students", "N" + r)) };
  }
  const allocsBy = {};
  const dsStu = {}; for (const s of students || []) dsStu[s.shift + "|" + String(s.enrollment).toUpperCase()] = s;
  // box register (the boxes are needed for the box numbers and balances)
  if (wb.Sheets.Boxes) for (let r = 5; r <= 104; r++) {
    const no = numv(val("Boxes", "B" + r)); const from = numv(val("Boxes", "D" + r)); if (!no || !from) continue;
    let rec = val("Boxes", "C" + r); if (typeof rec === "number") rec = new Date(Math.round((rec - 25569) * 86400000)).toISOString().slice(0, 10); else if (rec) { const m = String(rec).match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/); rec = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; }
    out.boxes.push({ box_no: no, received_on: rec || null, serial_from: from, serial_to: numv(val("Boxes", "E" + r)) || from + 249, remarks: str(val("Boxes", "H" + r)) || null });
  }
  if (wb.Sheets.Boxes) for (let r = 5; r <= 104; r++) {   // missing sheets (column I) → the box they belong to
    const n = numv(val("Boxes", "I" + r)); if (!n) continue; const b = out.boxes.find((x) => n >= x.serial_from && n <= x.serial_to);
    if (b) b.missing = b.missing ? b.missing + ", " + n : String(n); else warn.push(`Boxes sheet: missing serial ${n} is not inside any box.`);
  }
  if (wb.Sheets.Boxes) for (let r = 5; r <= 104; r++) {   // damaged on opening (column J) → the box they belong to
    const n = numv(val("Boxes", "J" + r)); if (!n) continue; const b = out.boxes.find((x) => n >= x.serial_from && n <= x.serial_to);
    if (b) b.damaged = b.damaged ? b.damaged + ", " + n : String(n); else warn.push(`Boxes sheet: damaged serial ${n} is not inside any box.`);
  }
  for (const sh of SHIFTS) {
    const rooms = roomsOf[sh];
    const qpCount = {};
    for (let i = 0; i < NQP; i++) {
      const r = QP0[sh] + i; const code = str(val("QP", "D" + r)); if (!code) continue;
      out.qp.push({ shift: sh, course_code: code, received: numv(val("QP", "Z" + r)), received_back: numv(val("QP", "AC" + r)), paper_id: str(val("QP", "AG" + r)) || null, remarks: str(val("QP", "AH" + r)) || null });
      rooms.forEach((rm, k) => { const n = numv(val("QP", ROOMCOL(k) + r)); if (rm && n) qpCount[rm + "|" + code] = n; });
    }
    rooms.forEach((rm, k) => {
      if (!rm) return; const r = AS0[sh] + k;
      const e = { shift: sh, room: rm, series_from: numv(val("AS", "G" + r)), series_to: numv(val("AS", "H" + r)), separate: str(val("AS", "K" + r)) || null,
        blank: str(val("AS", "R" + r)) || null, damaged: str(val("AS", "U" + r)) || null, replacement: str(val("AS", "X" + r)) || null, ufm: str(val("AS", "AB" + r)) || null };
      if (Object.entries(e).some(([key, x]) => !["shift", "room"].includes(key) && x !== null)) out.as.push(e);
      for (let s = 0; s < L_NSLOT; s++) {
        const name = str(val("INV", "H" + (L_INV0[sh] + L_NSLOT * k + s))); if (!name) continue;
        const st = c.staff.find((x) => x.name === name);
        out.inv.push({ shift: sh, room: rm, slot: s + 1, staff_code: st ? st.code : staffWB[name] || "", staff_name: name });
      }
    });
    const typeOfRow = (r) => (/back/i.test(str(val("RCV", "P" + r))) ? "Back Paper" : "Regular");
    const progOf = (r) => { const p = str(val("RCV", "D" + r)) || str(val("RCV", "C" + r)); return /^Select/i.test(p) ? "" : p; };
    // room and course of each pair row: as the workbook orders them (room by room in QP order, courses in QP order, only where the
    // QP sheet has students) – needed when the file was not opened and saved in Excel (no calculated values)
    const pairs = [];
    rooms.forEach((rm, k) => { if (!rm) return; for (let i = 0; i < NQP; i++) { const q = QP0[sh] + i; const code = str(val("QP", "D" + q)); if (code && numv(val("QP", ROOMCOL(k) + q))) pairs.push([rm, code]); } });
    const pairAt = (i) => { const r = L_RCVP0[sh] + i; return [str(val("RCV", "A" + r)) || (pairs[i] || [])[0] || "", str(val("RCV", "B" + r)) || (pairs[i] || [])[1] || ""]; };
    // the seating plan as the workbook had it (RCV: room × course × programme × Regular / Back with student numbers) – used when
    // the software has no seating plan for this shift any more (e.g. after deleting data)
    const progsOfCourse = (code) => [...new Set(Object.entries(wbStu).filter(([k, v]) => k.startsWith(sh + "|") && v.course_code === code).map(([, v]) => v.program))];
    const seatRows = [], splitSum = {};
    for (let i = 0; i < L_NSPLIT; i++) { const r = L_RCVS0[sh] + i; const room = str(val("RCV", "A" + r)), course = str(val("RCV", "B" + r)), n = numv(val("RCV", "E" + r));
      if (!room || !course || !n) continue;
      seatRows.push({ shift: sh, room, course_code: course, program: progOf(r), exam_type: typeOfRow(r), students: n, source: "excel" }); splitSum[room + "|" + course] = (splitSum[room + "|" + course] || 0) + n; }
    for (let i = 0; i < L_NPAIR; i++) { const r = L_RCVP0[sh] + i; const [room, course] = pairAt(i); if (!room || !course) continue;
      let prog = progOf(r); if (!prog) { const ps = progsOfCourse(course); if (ps.length === 1) prog = ps[0]; }
      const n = (qpCount[room + "|" + course] || numv(val("RCV", "E" + r)) || 0) - (splitSum[room + "|" + course] || 0);
      if (n > 0) seatRows.unshift({ shift: sh, room, course_code: course, program: prog, exam_type: typeOfRow(r), students: n, source: "excel" }); }
    seatRows.sort((a, b) => rooms.indexOf(a.room) - rooms.indexOf(b.room));
    if (!seatRows.length) Object.entries(qpCount).forEach(([k, n]) => { const [room, course] = k.split("|"); seatRows.push({ shift: sh, room, course_code: course, program: "", exam_type: "Regular", students: n, source: "excel" }); });
    // a seating plan from the PDF is kept; one that only came from an earlier Excel import is rebuilt from this workbook
    const have = c.d.allocations.filter((a) => a.shift === sh && a.source !== "excel");
    const allocs = have.length ? have : seatRows;
    allocsBy[sh] = allocs;
    // receiving: translate datesheet program names back to the seating-plan names
    const groupsOf = (room, course, type) => [...new Set(allocs.filter((a) => a.room === room && a.course_code === course && (a.exam_type || "Regular") === type).map((a) => a.program || ""))];
    const back = (room, course, dsName, type) => {
      const g = groupsOf(room, course, type); if (g.length <= 1) return g[0] ?? dsName;
      if (g.includes(dsName)) return dsName;
      const hit = allocs.find((a) => a.room === room && a.course_code === course && (a.exam_type || "Regular") === type && dsProgramOf(a, students) === dsName);
      return hit ? hit.program || "" : dsName;
    };
    const addRecv = (room, course, prog, rec, type) => {
      if (!room || !course || rec === null) return;
      out.recv.push({ shift: sh, room, course_code: course, program: back(room, course, prog, type), exam_type: type, received: rec });
    };
    for (let i = 0; i < L_NPAIR; i++) { const r = L_RCVP0[sh] + i; const [room, course] = pairAt(i);
      const rec = numv(val("RCV", "I" + r));
      if (rec !== null && !room) warn.push(`RCV row ${r}: received count without room.`);
      addRecv(room, course, progOf(r), rec, typeOfRow(r)); }
    for (let i = 0; i < L_NSPLIT; i++) { const r = L_RCVS0[sh] + i; addRecv(str(val("RCV", "A" + r)), str(val("RCV", "B" + r)), progOf(r), numv(val("RCV", "I" + r)), typeOfRow(r)); }
    out.alloc.push(...seatRows);
  }
  // absentees / UFM: course, name, programme and Regular / Back from the workbook's student list or the datesheet (the ABS sheet's
  // own lookups have no values when the file was not saved in Excel), then the matching seating row gives room and programme
  for (let r = 5; r <= 204; r++) {
    const enr = str(val("ABS", "D" + r)).toUpperCase(); if (!enr) continue;
    const sh = str(val("ABS", "B" + r)).toUpperCase().startsWith("E") ? "E" : "M";
    const ws = wbStu[sh + "|" + enr] || null, ds = dsStu[sh + "|" + enr] || null;
    const room0 = str(val("ABS", "I" + r));
    const course = str(val("ABS", "G" + r)) || (ws && ws.course_code) || (ds && ds.course_code) || "";
    const typeHint = ws && ws.type ? ws.type : ds && ds.status ? ds.status : str(val("ABS", "O" + r));
    const info = { course_code: course, program: (ws && ws.program) || (ds && ds.program) || str(val("ABS", "F" + r)), status: typeHint };
    const allocs = allocsBy[sh] || [];
    const inRoom = room0 ? allocs.filter((a) => a.room === room0) : allocs;
    const m = course ? matchSeating(enr, inRoom.length ? inRoom : allocs, info) || matchSeating(enr, allocs, info) : null;
    const row = m ? m.row : locateStudent(enr, null, allocs);
    const back = /auto|back|re-?appear|supp/i.test(typeHint || "");
    out.abs.push({ shift: sh, type: /ufm/i.test(str(val("ABS", "C" + r))) ? "UFM" : "Absent", enrollment: enr,
      student_name: str(val("ABS", "E" + r)) || (ws && ws.name) || (ds && ds.name) || "",
      course_code: course || (row ? row.course_code : ""), room: room0 || (row ? row.room : ""),
      program: row && (!room0 || row.room === room0) ? row.program || "" : info.program || "",
      // Regular / Back: as in the workbook – unless the seating plan has no row of that kind for this room and course (then the row's own)
      exam_type: row && !(allocs.some((a) => a.room === row.room && a.course_code === row.course_code && /back/i.test(a.exam_type || "") === back))
        ? row.exam_type || "Regular" : typeHint ? (back ? "Back Paper" : "Regular") : row ? row.exam_type || "Regular" : "Regular",
      omr_serial: str(val("ABS", "M" + r)) || null, new_serial: str(val("ABS", "N" + r)) || null, remarks: str(val("ABS", "K" + r)) || null });
  }
  return out;
}

// ------------------------------------------------------------ SUMMARY WORKBOOK (all days) – filled straight from the software
// The Summary workbook keeps one block of SBLOCK rows per day on its 'All Data' sheet (like pasting each day's DATA sheet),
// and the box register on 'Box Balance' (B–E). Every summary sheet is built by formulas from these.
const SBLOCK = 900, SNDAYS = 25, SR0 = 3, SNBOX = 100;
const SDH = ["Record Type", "Date", "Shift", "Room", "Course Code", "Name / Course Name", "Program / Department", "Emp Code / Enrollment No.",
  "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9", "N10", "N11", "T1", "T2", "T3", "T4", "T5"];
const ivTxt = (L) => (L && L.intervals ? L.intervals : L || []).map((x) => (x.from === x.to ? String(x.from) : `${x.from}-${x.to}`)).join(", ");
const ovl = (iv, a, b) => Math.max(0, Math.min(iv.to, b) - Math.max(iv.from, a) + 1);
// the rows of one day, exactly as the day workbook's DATA sheet gives them (columns A … X)
export function summaryDayRows(m, boxes, staff = [], adj = null) {
  const rows = [], n = (v) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? 0 : Number(v));
  const row = (type, o) => { const r = new Array(24).fill(""); r[0] = type; r[1] = m.date; for (const [k, v] of Object.entries(o)) r[k - 1] = v === null || v === undefined ? "" : v; rows.push(r); };
  for (const sh of SHIFTS) for (const q of m.shifts[sh].qp)      // question papers
    row("QP", { 3: sh, 5: q.code, 6: q.name || "", 9: n(q.atCentre), 10: n(q.received), 11: n(q.issued), 12: n(q.unused), 13: n(q.back), 14: n(q.sent), 15: n(q.file), 16: n(q.submitted), 17: n(q.strength ?? q.atCentre), 20: q.paperId || "", 21: q.remarks || "" });
  for (const sh of SHIFTS) for (const r of m.shifts[sh].as) {    // answer sheets, room-wise
    const L = r.lists; if (!(r.totalIssued + L.replacement.count + L.ufm.count + r.students > 0)) continue;
    row("AS", { 3: sh, 4: r.room, 9: n(r.students), 10: n(r.from), 11: n(r.to), 12: n(r.seriesCount), 13: L.separate.count, 14: r.totalIssued, 15: L.blank.count, 16: L.damaged.count,
      17: L.replacement.count, 18: L.ufm.count, 19: n(r.net), 20: ivTxt(L.separate), 21: ivTxt(L.blankAll || L.blank), 22: ivTxt(L.damaged), 23: ivTxt(L.replacementGiven || L.replacement), 24: ivTxt(L.ufmGiven || L.ufm) });
  }
  for (const sh of SHIFTS) for (const [room, list] of Object.entries(m.shifts[sh].inv)) for (const x of list) {   // invigilators
    const st = x.staff || staff.find((s) => s.code === x.staff_code) || {}; const name = st.name || x.staff_name || ""; if (!name && !x.staff_code) continue;
    row("INV", { 3: sh, 4: room, 6: name, 7: st.department || "", 8: x.staff_code ? String(x.staff_code) : name });
  }
  for (const sh of SHIFTS) for (const g of m.shifts[sh].recv)    // receiving: room × course × programme × Regular / Back
    row("RCV", { 3: sh, 4: g.room, 5: g.course, 6: g.type || "Regular", 7: g.program || "", 9: g.total, 10: g.absent, 11: g.present, 12: g.umc, 13: n(g.received), 14: n(g.extra) });
  for (const sh of SHIFTS) for (const a of m.shifts[sh].abs) {   // absentees and UFM
    const cn = (m.shifts[sh].qp.find((q) => q.code === a.course_code) || {}).name || "";
    row("ABS", { 3: a.shift, 4: a.room || "", 5: a.course_code || "", 6: a.student_name || "", 7: a.program || "", 8: String(a.enrollment || ""), 20: a.type || "", 21: cn, 22: a.omr_serial || "", 23: a.remarks || "", 24: a.new_serial || "" });
  }
  for (const sh of SHIFTS) {                                       // session totals (daily consumption)
    const S = m.shifts[sh], as = S.as, g = (f) => as.reduce((s, r) => s + (Number(f(r)) || 0), 0);
    const issued = g((r) => r.totalIssued + r.lists.replacement.count + r.lists.ufm.count);
    if (!(S.totals.atCentre + issued > 0)) continue;
    row("SESSION", { 3: sh, 9: S.totals.atCentre, 10: issued, 11: g((r) => r.net), 12: g((r) => r.lists.blank.count), 13: g((r) => r.lists.damaged.count), 14: g((r) => r.lists.ufm.count),
      15: g((r) => r.lists.replacement.count), 16: S.abs.filter((a) => a.type === "Absent").length, 17: S.abs.filter((a) => a.type === "UFM").length });
  }
  // boxes: sheets issued from each box today, blank sheets of the box returned today, missing / damaged on opening
  const { iss, blk } = adj || dayIssBlk(m);
  for (const b of boxes) {
    const f = Number(b.serial_from), t = Number(b.serial_to); if (!b.box_no || !f || !t) continue;
    const i = iss.reduce((s, iv) => s + ovl(iv, f, t), 0), k = blk.reduce((s, iv) => s + ovl(iv, f, t), 0);
    const mis = parseList(b.missing).intervals.reduce((s, iv) => s + ovl(iv, f, t), 0), dmg = parseList(b.damaged).intervals.reduce((s, iv) => s + ovl(iv, f, t), 0);
    if (i + k + mis + dmg > 0) row("BOX", { 9: Number(b.box_no), 10: i, 11: k, 12: f, 13: t, 14: mis, 15: dmg });
  }
  return rows;
}
// sheets issued / returned blank on one day (all rooms, both shifts)
function dayIssBlk(m) {
  const iss = [], blk = [];
  for (const sh of SHIFTS) for (const r of m.shifts[sh].as) { r.issued.forEach((iv) => iss.push({ from: iv.from, to: iv.to })); r.lists.blank.intervals.forEach((iv) => blk.push({ from: iv.from, to: iv.to })); }
  return { iss, blk };
}
// a blank sheet returned on one day and issued again on a later day is counted once (as in the software's Box Balance):
// it is not "returned" on the first day and not "issued" again on the later day
const cutIv = (list, cut) => list.flatMap((iv) => { let parts = [iv]; for (const c of cut) parts = parts.flatMap((p) => (c.to < p.from || c.from > p.to ? [p] : [p.from < c.from ? { from: p.from, to: c.from - 1 } : null, p.to > c.to ? { from: c.to + 1, to: p.to } : null].filter(Boolean))); return parts; });
const andIv = (a, b) => a.flatMap((x) => b.map((y) => ({ from: Math.max(x.from, y.from), to: Math.min(x.to, y.to) })).filter((z) => z.from <= z.to));
function crossDayAdj(models) {
  const raw = models.map(dayIssBlk);
  return raw.map((d, k) => {
    const earlierBlk = raw.slice(0, k).flatMap((x) => x.blk), laterIss = raw.slice(k + 1).flatMap((x) => x.iss);
    return { iss: cutIv(d.iss, andIv(d.iss, earlierBlk)), blk: cutIv(d.blk, andIv(d.blk, laterIss)) };
  });
}
export async function buildSummaryWorkbook(all, templateBuf, staff = []) {
  const JSZip = window.JSZip; const zip = await JSZip.loadAsync(templateBuf);
  const files = {}; for (const nm of ["xl/workbook.xml", "xl/_rels/workbook.xml.rels"]) files[nm] = await zip.file(nm).async("string");
  const P = sheetPaths(files); const warn = [];
  if (!P["All Data"] || !P["Box Balance"]) throw new Error("This is not the Summary workbook template (sheet 'All Data' or 'Box Balance' is missing).");
  const adj = crossDayAdj(all.models);
  const days = all.models.map((m, k) => ({ m, rows: summaryDayRows(m, all.boxes || [], staff, adj[k]) })).filter((d) => d.rows.some((r) => r[0] !== "BOX"));
  if (days.length > SNDAYS) warn.push(`Only the first ${SNDAYS} exam days fit in the Summary workbook – ${days.length - SNDAYS} later day(s) are left out.`);
  const E = new Map();
  days.slice(0, SNDAYS).forEach((d, i) => {
    const st = SR0 + i * SBLOCK;                       // the block of this day: title, headings, then the data rows
    E.set("A" + st, `DATA SHEET – ${d.m.date} (from the software)`);
    SDH.forEach((h, j) => E.set(colName(j + 1) + (st + 1), h));
    if (d.rows.length > SBLOCK - 2) warn.push(`${d.m.date}: ${d.rows.length} records – only ${SBLOCK - 2} fit in the day's block.`);
    d.rows.slice(0, SBLOCK - 2).forEach((r, k) => r.forEach((v, j) => { if (v !== "" && v !== null) E.set(colName(j + 1) + (st + 2 + k), v); }));
  });
  zip.file(P["All Data"], editSheet(await zip.file(P["All Data"]).async("string"), E));
  // box register (yellow cells B–E of Box Balance)
  const B = (all.boxes || []).filter((b) => b.box_no).slice().sort((a, b) => a.box_no - b.box_no);
  if (B.length > SNBOX) warn.push(`Only ${SNBOX} boxes fit on the Box Balance sheet.`);
  const EB = new Map(); B.slice(0, SNBOX).forEach((b, i) => { const r = 6 + i;
    EB.set("B" + r, Number(b.box_no)); EB.set("C" + r, excelDate(b.received_on)); EB.set("D" + r, Number(b.serial_from) || null); EB.set("E" + r, Number(b.serial_to) || null); });
  zip.file(P["Box Balance"], editSheet(await zip.file(P["Box Balance"]).async("string"), EB));
  // centre and examination names in the titles
  const centre = (all.s && all.s.centreName) || "", exam = (all.s && all.s.examName) || "";
  const swap = (x) => { let y = x; for (const [a, b] of [["{{CENTRE}}", centre], ["{{EXAM}}", exam]]) if (b) y = y.split(xesc(a)).join(xesc(b)).split(a).join(xesc(b)); return y; };
  for (const nm of Object.keys(zip.files)) if (/^xl\/(sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(nm) && nm !== P["All Data"]) zip.file(nm, swap(await zip.file(nm).async("string")));
  let wbx = files["xl/workbook.xml"];
  wbx = /<calcPr[^>]*fullCalcOnLoad/.test(wbx) ? wbx : /<calcPr/.test(wbx) ? wbx.replace(/<calcPr([^>]*?)\/?>/, '<calcPr$1 fullCalcOnLoad="1"/>') : wbx.replace("</workbook>", '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>');
  zip.file("xl/workbook.xml", wbx);
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  return { blob, warn, days: Math.min(days.length, SNDAYS) };
}
export async function exportSummaryWorkbook(all, staff, template, fileName) {
  const res = await fetch(template, { cache: "no-cache" });
  if (!res.ok) throw new Error(`The Summary template (${template}) is missing from the website folder.`);
  const out = await buildSummaryWorkbook(all, await res.arrayBuffer(), staff);
  const a = document.createElement("a"); a.href = URL.createObjectURL(out.blob); a.download = fileName; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return out;
}
