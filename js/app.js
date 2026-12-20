// AUPB2 Exam Centre – main application
import { createDB, niceError } from "./db.js?v=20122026";
import { buildDay, pending, SHIFTS, SHIFT_NAME, SHIFT_TIME, locateStudent, matchSeating, inRange, subtractIv, absExamType } from "./calc.js?v=20122026";
import { parseList, seriesTo, boxOf } from "./serials.js?v=20122026";
import { pdfPages, parseSeating, parseInvigilation, filterOurs, roomKey, floorKey } from "./pdfparse.js?v=20122026";
import * as R from "./reports.js?v=20122026";
import { exportDayWorkbook, readDayWorkbook, exportSummaryWorkbook } from "./excel.js?v=20122026";

export const APP_VERSION = "20.12.2026";   // shown at the top – tells which version the browser is running
const db = createDB(window.AUPB2_CONFIG);
const A = { user: null, settings: {}, rooms: [], staff: [], boxes: [], days: [], dsDates: [], date: null, day: null, d: null,
  model: null, view: "dashboard", allIssue: [], pdf: [], students: null, stab: "centre", users: null, busy: false };
const $app = document.getElementById("app");
const ROLE_NAME = { admin: "Centre Supdt (Admin)", deputy: "Deputy Centre Supdt", qp: "Question Paper Coordinator", as: "Answer Sheet Coordinator" };
const DEFAULT_SETTINGS = { centreName: "AUPB2", block: "AUPB2", floorFilter: "Fourth Floor", centreOffice: "LT-412",
  examName: "End Semester Examination", session: "", university: "Amity University Punjab, Mohali", boxSize: 250 };

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isMgr = () => A.user && ["admin", "deputy"].includes(A.user.role);
const canQP = () => isMgr() || (A.user && A.user.role === "qp");
const canAS = () => isMgr() || (A.user && A.user.role === "as");
const locked = () => !!(A.day && A.day.locked);
const dis = (ok) => (ok && !locked() ? "" : "disabled");
const v = (x) => (x === null || x === undefined ? "" : x);
const stCls = (s) => (!s ? "" : s === "OK" ? "ok" : /short|overlap|≠|Check|not|Not|missing|outside/.test(s) ? "bad" : "warn");
const st = (s) => (s ? `<span class="st ${stCls(s)}">${esc(s)}</span>` : "");
const toDateKey = (dmy) => { const [d, m, y] = String(dmy).split("."); return `${y}${m}${d}`; };
const sortDates = (a) => [...new Set(a)].sort((x, y) => toDateKey(x).localeCompare(toDateKey(y)));
function toast(msg, err = false) {
  const t = document.createElement("div"); if (err) t.className = "err"; t.textContent = msg;
  document.getElementById("toast").appendChild(t); setTimeout(() => t.remove(), err ? 7000 : 3000);
}
async function guard(fn) {
  try { A.busy = true; return await fn(); } catch (e) { console.error(e); toast(niceError(e), true); } finally { A.busy = false; }
}

// ---------------------------------------------------------------- loading
async function loadRefs() {
  const s = await db.select("app_settings", { key: "centre" });
  A.settings = { ...DEFAULT_SETTINGS, ...((s[0] && s[0].value) || {}) };
  A.rooms = await db.select("rooms", {}, ["sort", "name"]);
  A.staff = await db.select("staff", {}, "name");
  A.boxes = await db.select("boxes", {}, "box_no");
  A.days = await db.select("days");
  const cs = await db.select("courses", { shift: "M" }).then((m) => db.select("courses", { shift: "E" }).then((e) => m.concat(e)));
  A.coursesAll = cs; A.dsDates = sortDates(cs.map((c) => c.date));
}
async function loadDay() {
  if (!A.date) { A.model = null; return; }
  const m = { date: A.date };
  const [day, courses, allocations, invigilations, qp, as, absentees, receiving, allIssue, allAbs] = await Promise.all([
    db.select("days", m), db.select("courses", m), db.select("allocations", m, "id"), db.select("invigilations", m, ["room", "slot"]),
    db.select("qp_entries", m), db.select("as_issues", m), db.select("absentees", m, "id"), db.select("receiving", m), db.select("as_issues"), db.select("absentees")]);
  A.day = day[0] || null; A.allIssue = allIssue; A.allAbs = allAbs;
  A.d = { date: A.date, day: A.day, masterRooms: A.rooms, courses, allocations, invigilations, qp, as, absentees, receiving, boxes: A.boxes, staff: A.staff };
  // sheets issued on other days – without those that came back blank there (they may be issued again)
  const otherIssued = [];
  for (const r of allIssue.filter((x) => x.date !== A.date)) {
    const blanks = parseList(r.blank).intervals.concat(...allAbs.filter((a) => a.date === r.date && a.shift === r.shift && a.room === r.room && a.type === "Absent").map((a) => parseList(a.omr_serial).intervals));
    const f = Number(r.series_from), t = seriesTo(f, Number(r.series_to));
    const ivs = (f && t >= f ? [{ from: f, to: t }] : []).concat(...["separate", "replacement", "ufm"].map((k) => parseList(r[k]).intervals));
    subtractIv(ivs, blanks).forEach((iv) => otherIssued.push({ date: r.date, shift: r.shift, room: r.room, ...iv }));
  }
  for (const a of allAbs.filter((x) => x.date !== A.date && x.type === "UFM")) parseList(a.new_serial).intervals.forEach((iv) => otherIssued.push({ date: a.date, shift: a.shift, room: a.room, ...iv }));
  A.d.otherIssued = otherIssued;
  A.model = buildDay(A.d);
}
async function refresh() { await loadDay(); render(); }

// ---------------------------------------------------------------- shell
const NAV = [
  ["dashboard", "Dashboard", () => true, "Day"], ["setup", "Day Setup (PDFs)", () => true],
  ["qp", "Question Papers", () => canQP()], ["as", "Answer Sheets", () => canAS()], ["abs", "Absentees & UFM", () => canAS()],
  ["recv", "Answer Sheet Receiving", () => canAS()], ["inv", "Invigilators", () => true],
  ["reports", "Day Reports & Excel", () => true, "Reports"], ["summary", "Summary (all days)", () => true],
  ["boxes", "Answer Sheet Boxes", () => canAS(), "Centre"], ["student", "Find a Student", () => true], ["track", "Track a Serial No.", () => true], ["settings", "Settings & Users", () => isMgr()], ["account", "My Account", () => true],
];
function render() {
  if (!A.user) return renderLogin();
  const views = { dashboard: vDashboard, setup: vSetup, qp: vQP, as: vAS, abs: vAbs, recv: vRecv, inv: vInv, reports: vReports,
    summary: vSummary, boxes: vBoxes, track: vTrack, student: vStudent, settings: vSettings, account: vAccount };
  if (!NAV.find((n) => n[0] === A.view && n[2]())) A.view = "dashboard";
  const dayOpts = sortDates(A.days.map((d) => d.date));
  const y = window.scrollY;
  $app.innerHTML = `
  <div class="top">
    <span class="brand">${esc(A.settings.centreName)} Exam Centre</span>
    ${db.mode === "demo" ? '<span class="pill" style="background:#FFE7BA;color:#7A4B00">DEMO MODE</span>' : ""}
    <select data-act="pickday" title="Exam day">
      <option value="">— choose exam day —</option>
      ${dayOpts.map((d) => `<option ${d === A.date ? "selected" : ""}>${d}</option>`).join("")}
      ${isMgr() ? '<option value="__new">+ New exam day…</option>' : ""}
    </select>
    ${A.day && A.day.locked ? '<span class="pill lock">LOCKED</span>' : ""}
    <select class="mnav" data-act="mnav">${NAV.filter((n) => n[2]()).map((n) => `<option value="${n[0]}" ${A.view === n[0] ? "selected" : ""}>${n[1]}</option>`).join("")}</select>
    <span id="netstat"></span>
    <span class="sp"></span>
    <span class="who">${esc(A.user.full_name || A.user.username)} · ${ROLE_NAME[A.user.role]} · <span title="software version">v${APP_VERSION}</span></span>
    <button class="small" data-act="logout">Sign out</button>
  </div>
  <div class="wrap">
    <nav>${NAV.filter((n) => n[2]()).map((n) => (n[3] ? `<div class="grp">${n[3]}</div>` : "") +
      `<a href="#${n[0]}" class="${A.view === n[0] ? "on" : ""}" data-act="go" data-v="${n[0]}">${n[1]}</a>`).join("")}</nav>
    <main>${views[A.view]()}</main>
  </div>`;
  window.scrollTo(0, y);
  netStat();
}
const needDay = () => (A.date ? "" : `<div class="card">Choose an exam day at the top${isMgr() ? " (or “+ New exam day…”)" : ""}.</div>`);
const lockBanner = () => (locked() ? `<div class="banner lock">This day is <b>locked</b> – nothing can be changed. ${isMgr() ? "Unlock it on Day Setup if a correction is needed." : ""}</div>` : "");

// ---------------------------------------------------------------- login
function renderLogin() {
  $app.innerHTML = `<div class="login">
    <h1>${esc(A.settings.centreName || "AUPB2")} Exam Centre</h1><p>Sign in to continue</p><p class="help" style="margin-top:-6px">Version ${APP_VERSION}</p>
    ${db.mode === "demo" ? '<div class="demo-note"><b>Demo mode</b> – data stays in this browser only. Users: <b>admin</b>, <b>deputy</b>, <b>qp</b>, <b>as</b> – password <b>demo</b>.</div>' : ""}
    <form data-form="login"><label>Username</label><input name="u" autocomplete="username" required autofocus>
    <label>Password</label><input name="p" type="password" autocomplete="current-password" required>
    <button type="submit">Sign in</button></form></div>`;
}

// ---------------------------------------------------------------- dashboard
function vDashboard() {
  if (!A.date) return `<h2>Welcome</h2><p class="sub">${esc(A.settings.examName)}</p>${needDay()}
    ${isMgr() && !A.dsDates.length ? '<div class="banner info">First time? Go to <b>Settings & Users</b> and check the rooms and staff list. Importing the datesheet (exam report) is optional – it adds course and student names.</div>' : ""}`;
  const M = A.model;
  const shiftCard = (sh) => {
    const S = M.shifts[sh];
    const stu = S.totals.atCentre, rooms = Object.keys(S.roomStudents).length, invN = Object.values(S.inv).reduce((a, x) => a + x.length, 0);
    const iss = S.as.reduce((a, r) => a + r.totalIssued, 0), absN = S.abs.filter((x) => x.type === "Absent").length, ufm = S.abs.filter((x) => x.type === "UFM").length;
    return `<h3>${SHIFT_NAME[sh]} – ${SHIFT_TIME[sh]}</h3><div class="grid">
      <div class="stat"><b>${S.codes.length}</b><span>courses</span></div><div class="stat"><b>${stu}</b><span>students at centre</span></div>
      <div class="stat"><b>${rooms}</b><span>rooms in use</span></div><div class="stat"><b>${invN}</b><span>invigilators</span></div>
      <div class="stat"><b>${S.totals.received}</b><span>question papers received</span></div><div class="stat"><b>${iss}</b><span>answer sheets issued</span></div>
      <div class="stat"><b>${absN}</b><span>absent</span></div><div class="stat"><b>${ufm}</b><span>UFM cases</span></div></div>`;
  };
  const mine = pending(A.day, M).filter((p) => isMgr() || p.who === A.user.role || p.who === undefined);
  return `<h2>Dashboard – ${esc(A.date)}</h2><p class="sub">${esc(A.settings.examName)} · Rooms – Morning: ${M.shifts.M.rooms.map(esc).join(", ") || "none"} · Evening: ${M.shifts.E.rooms.map(esc).join(", ") || "none"}</p>
    ${lockBanner()}
    <div class="card"><b>Still to do</b>${mine.length ? `<ul class="pend">${mine.map((p) => `<li>${esc(p.text)}</li>`).join("")}</ul>` : '<p class="muted">Nothing pending for you.</p>'}</div>
    ${SHIFTS.map(shiftCard).join("")}`;
}

// ---------------------------------------------------------------- day setup (PDFs)
function vSetup() {
  if (!A.date) return `<h2>Day Setup</h2>${needDay()}`;
  const mgr = isMgr();
  const pdfCards = A.pdf.map((p, i) => `<div class="card"><b>${esc(p.file)}</b> – ${p.type === "seat" ? "Seating plan" : p.type === "inv" ? "Invigilation duties" : "Not recognised"}
     ${p.type ? ` · ${(p.groups || []).length > 1 ? `<b>${p.groups.length} day-shifts</b>` : `date <b>${esc((p.groups[0] || p).date || "?")}</b> · shift <b>${(p.groups[0] || p).shift ? SHIFT_NAME[(p.groups[0] || p).shift] : "?"}</b>`} · rows in PDF: ${p.total} · <b>for our rooms: ${p.ours.length}</b>${p.type === "seat" ? ` (${p.ours.reduce((a, x) => a + x.students, 0)} students)` : ""}` : ""}
     ${p.warn.map((w) => `<div class="st warn">${esc(w)}</div>`).join("")}
     ${(p.extra || []).length ? `<div class="banner info" style="margin-top:8px">⚠ This PDF also has room(s) on ${esc([...new Set(p.extra.map((x) => x.floor))].join(" / "))} that are <b>not in your room list</b>:
       <div class="row" style="margin-top:6px">${p.extra.map((x) => `<label><input type="checkbox" class="xroom" value="${esc(x.room)}" ${mgr && !locked() ? "" : "disabled"}> <b>${esc(x.room)}</b>${x.students ? ` (${x.students} students)` : ""}</label>`).join("")}</div>
       ${mgr && !locked() ? `<div style="margin-top:6px"><button class="small" data-act="addextra">Add the ticked rooms to the room list…</button> <span class="help">Tick only rooms that belong to our centre.</span></div>` : ""}</div>` : ""}
     ${(p.groups || []).length > 1 || ((p.groups || [])[0] && p.groups[0].date !== A.date) ? `<div class="banner info" style="margin-top:8px">This PDF is saved to its own dates and shifts: ${p.groups.map((g) => `<b>${esc(grpTxt(g))}</b> (${g.rows.length}${p.type === "seat" ? " rows" : " duties"})${(A.days || []).some((x) => x.date === g.date) ? "" : " – new exam day"}`).join(" · ")}</div>` : ""}
     ${p.type && p.ours.length ? `<div class="tw" style="max-height:240px;overflow:auto;margin-top:6px"><table class="t"><tr><th>Date</th><th>Shift</th>${p.type === "seat" ? "<th>Room</th><th>Course</th><th>Program</th><th>Type</th><th>Enrolment from – to</th><th>Students</th>" : "<th>Room</th><th>Staff code</th><th>Name</th><th>Institute</th><th>Mobile</th>"}</tr>
       ${(p.groups || []).flatMap((g) => g.rows.map((r) => ({ ...r, gd: g.date, gs: g.shift }))).map((r) => `<tr><td>${esc(r.gd)}</td><td>${r.gs ? SHIFT_NAME[r.gs] : "?"}</td>` + (p.type === "seat" ? `<td>${esc(r.room)}</td><td>${esc(r.course)}</td><td>${esc(r.program)}</td><td>${esc(r.examType)}</td><td class="mono">${esc(r.enrolFrom)} – ${esc(r.enrolTo)}</td><td class="n">${r.students}</td></tr>`
         : `<td>${esc(r.room)}</td><td>${esc(r.code)}</td><td>${esc(r.name)}</td><td>${esc(r.inst)}</td><td>${esc(r.mobile)}</td></tr>`)).join("")}</table></div>
       <div class="row" style="margin-top:8px"><button data-act="pdfsave" data-i="${i}" ${dis(mgr)}>${p.groups.length > 1 ? `Save all ${p.groups.length} day-shifts` : `Save to ${esc(grpTxt(p.groups[0]))}`}</button>
       <span class="help">Replaces the ${p.type === "seat" ? "seating" : "invigilators"} of ${p.groups.length > 1 ? "each of these shifts" : "that shift"} (other shifts are not touched).</span></div>` : ""}</div>`).join("");
  const allocTable = (sh) => {
    const rows = A.d.allocations.filter((a) => a.shift === sh);
    return `<h3>${SHIFT_NAME[sh]} – seating (${rows.reduce((a, x) => a + (Number(x.students) || 0), 0)} students)</h3>
    <div class="tw"><table class="t"><tr><th>Room</th><th>Course</th><th>Program</th><th>Type</th><th>Enrolment from</th><th>to</th><th>Students</th><th></th></tr>
    ${rows.map((a) => `<tr>
      <td><select data-t="allocations" data-id="${a.id}" data-f="room" ${dis(mgr)}>${A.rooms.map((r) => `<option ${r.name === a.room ? "selected" : ""}>${esc(r.name)}</option>`).join("")}${A.rooms.some((r) => r.name === a.room) ? "" : `<option selected>${esc(a.room)}</option>`}</select></td>
      <td><input data-t="allocations" data-id="${a.id}" data-f="course_code" value="${esc(a.course_code)}" ${dis(mgr)}></td>
      <td><input class="wide" data-t="allocations" data-id="${a.id}" data-f="program" value="${esc(a.program)}" ${dis(mgr)}></td>
      <td><select data-t="allocations" data-id="${a.id}" data-f="exam_type" ${dis(mgr)}>${["Regular", "Back Paper"].map((t) => `<option ${t === a.exam_type ? "selected" : ""}>${t}</option>`).join("")}</select></td>
      <td><input class="ser" data-t="allocations" data-id="${a.id}" data-f="enrol_from" value="${esc(a.enrol_from)}" ${dis(mgr)}></td>
      <td><input class="ser" data-t="allocations" data-id="${a.id}" data-f="enrol_to" value="${esc(a.enrol_to)}" ${dis(mgr)}></td>
      <td><input class="num" type="number" min="0" data-t="allocations" data-id="${a.id}" data-f="students" data-num value="${v(a.students)}" ${dis(mgr)}></td>
      <td><button class="small sec" data-act="delrow" data-t="allocations" data-id="${a.id}" ${dis(mgr)}>✕</button></td></tr>`).join("")}
    </table></div>${mgr && !locked() ? `<button class="small sec" style="margin-top:6px" data-act="addalloc" data-sh="${sh}">+ Add seating row</button>` : ""}`;
  };
  return `<h2>Day Setup – ${esc(A.date)}</h2><p class="sub">Load the seating plan and invigilation duties PDFs. Only rows for the rooms in Settings → Rooms are kept (same room number and same floor); the centre name printed in the PDF is ignored.</p>
   ${lockBanner()}
   ${mgr ? `<div class="card"><div class="row"><b>Day status:</b> ${A.day && A.day.locked ? `<span class="pill lock">Locked by ${esc(A.day.locked_by || "")}</span> <button data-act="lock" data-on="0" class="sec">Unlock day</button>` : '<span class="pill">Open</span> <button data-act="lock" data-on="1">Lock day (no more changes)</button>'}</div></div>` : ""}
   ${mgr && !locked() ? `<div class="card"><div class="drop"><b>Choose PDF files</b> (seating plan and/or invigilation duties, morning or evening – several at once is fine)<br><br>
     <input type="file" accept="application/pdf" multiple data-act="pdfpick"></div></div>${pdfCards}` : ""}
   <div class="card"><b>Rooms used today</b> <span class="help">– set automatically: every room of our list that is in this shift's seating plan or invigilation duty chart. Order = column order on all sheets.</span>
     ${SHIFTS.map((sh) => `<div style="margin-top:6px"><b style="display:inline-block;min-width:80px">${SHIFT_NAME[sh]}:</b> ${A.model.shifts[sh].rooms.map((r) => `<span class="pill">${esc(r)}</span>`).join(" ") || '<span class="muted">none yet</span>'}</div>`).join("")}</div>
   ${SHIFTS.map(allocTable).join("")}`;
}

function noRoomsMsg(all) {
  // explain why nothing matched: same room number but on another floor?
  const keys = new Set(A.rooms.map((r) => roomKey(r.name)));
  const near = [...new Set((all || []).filter((r) => keys.has(r.room)).map((r) => `${r.room} (${r.floor || "no floor"})`))];
  return near.length ? `No rows for our rooms. The PDF has ${near.join(", ")} – check the floor written for these rooms in Settings → Rooms.`
    : "No rows for our rooms in this PDF (none of the room numbers in Settings → Rooms appear in it).";
}
// filter a read PDF to our rooms, and list rooms on our floor(s) that are not in the room list yet
function refilter(p) {
  if (!p.type) return p;
  p.ours = filterOurs(p.all, A.rooms, A.settings.floorFilter);
  const floors = new Set(A.rooms.map((r) => floorKey(r.floor)).filter(Boolean).concat(A.settings.floorFilter ? [floorKey(A.settings.floorFilter)] : []));
  const known = new Set(A.rooms.map((r) => roomKey(r.name)));
  const ex = {};
  for (const r of p.all) if (r.room && !known.has(r.room) && r.floor && floors.has(floorKey(r.floor))) {
    ex[r.room] = ex[r.room] || { room: r.room, floor: r.floor, students: 0 }; ex[r.room].students += Number(r.students) || 0;
  }
  p.extra = Object.values(ex).sort((x, y) => x.room.localeCompare(y.room));
  p.warn = p.baseWarn.slice();
  if (!p.ours.length) p.warn.push(noRoomsMsg(p.all));
  // one PDF can hold several dates and shifts (e.g. invigilation duties for a whole week): each goes to its own date + shift
  const G = {};
  for (const r of p.ours) { const d = r.date || p.date || A.date, sh = r.shift || p.shift || ""; const k = d + "|" + sh; (G[k] = G[k] || { date: d, shift: sh, rows: [] }).rows.push(r); }
  p.groups = Object.values(G).sort((x, y) => dateKey(x.date).localeCompare(dateKey(y.date)) || SHIFTS.indexOf(x.shift) - SHIFTS.indexOf(y.shift));
  if (p.groups.some((g) => !g.shift)) p.warn.push("The time (shift) could not be read for some rows – those rows cannot be saved.");
  const lockedD = p.groups.filter((g) => isLockedDate(g.date)).map((g) => g.date);
  if (lockedD.length) p.warn.push(`Locked day(s) ${[...new Set(lockedD)].join(", ")} will be skipped.`);
  return p;
}
const dateKey = (d) => { const m = String(d).match(/(\d{2})\.(\d{2})\.(\d{4})/); return m ? m[3] + m[2] + m[1] : String(d); };
const isLockedDate = (d) => { const x = (A.days || []).find((y) => y.date === d); return !!(x && x.locked); };
const grpTxt = (g) => `${g.date} ${g.shift ? SHIFT_NAME[g.shift] : "?"}`;
async function readPDF(file) {
  const pdfjs = await import("./vendor/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.mjs", import.meta.url).href;
  const pages = await pdfPages(pdfjs, new Uint8Array(await file.arrayBuffer()));
  const text = pages.flat().map((i) => i.str).join(" ");
  let s, type;
  if (/Seating Plan/i.test(text) || /Course Code/i.test(text)) { s = parseSeating(pages); type = "seat"; }
  else if (/Invigilator/i.test(text)) { s = parseInvigilation(pages); type = "inv"; }
  else return { file: file.name, type: "", total: 0, ours: [], extra: [], warn: ["This PDF is not a seating plan or an invigilation duty list."] };
  const all = type === "seat" ? s.lines : s.rows;
  const baseWarn = [...s.warnings];
  return refilter({ file: file.name, type, date: s.date, shift: s.shift, total: all.length, all, baseWarn });
}
async function savePDF(p) {
  const groups = (p.groups || []).filter((g) => g.shift && g.rows.length);
  if (!groups.length) throw new Error("Shift not found in the PDF.");
  const done = [], skipped = [];
  for (const g of groups) {
    if (isLockedDate(g.date)) { skipped.push(grpTxt(g)); continue; }
    // a date that is not yet an exam day in the software is added (rooms automatic)
    if (!(A.days || []).some((x) => x.date === g.date)) { await db.upsert("days", [{ date: g.date, rooms: [] }]); A.days = await db.select("days"); }
    const sh = g.shift;
    if (p.type === "seat") {
      await db.remove("allocations", { date: g.date, shift: sh });
      await db.insert("allocations", g.rows.map((r) => ({ date: g.date, shift: sh, room: r.room, course_code: r.course, program: r.program,
        exam_type: r.examType, enrol_from: r.enrolFrom, enrol_to: r.enrolTo, students: r.students, source: "pdf" })));
      if (g.date === A.date) await ensureDayRooms(sh, g.rows.map((r) => r.room));
    } else {
      await db.remove("invigilations", { date: g.date, shift: sh });
      const slot = {};
      await db.insert("invigilations", g.rows.map((r) => ({ date: g.date, shift: sh, room: r.room, slot: (slot[r.room] = (slot[r.room] || 0) + 1),
        staff_code: r.code, staff_name: r.name })));
    }
    done.push(grpTxt(g));
  }
  if (p.type === "inv") {
    const known = new Set(A.staff.map((s) => s.code));
    const add = p.ours.filter((r) => r.code && !known.has(r.code) && (known.add(r.code), true)).map((r) => ({ code: r.code, name: r.name, department: r.inst, mobile: r.mobile, email: r.email, source: "pdf" }));
    if (add.length) { await db.upsert("staff", add); A.staff = await db.select("staff", {}, "name"); toast(`${add.length} new invigilator(s) added to the staff list.`); }
  }
  toast(`Saved: ${done.join(", ")}${skipped.length ? ` – skipped (locked): ${skipped.join(", ")}` : ""}.`);
}
// rooms per shift are stored only when someone ticked/unticked them; otherwise they come from the seating plan
function dayRoomsObj() { const R0 = A.day && A.day.rooms; return R0 && !Array.isArray(R0) ? { ...R0 } : Array.isArray(R0) && R0.length ? { M: R0.slice(), E: R0.slice() } : {}; }
async function ensureDayRooms(sh, extra) {
  const R0 = dayRoomsObj();
  if (!R0[sh] || !R0[sh].length) return;               // automatic – nothing to store
  R0[sh] = [...new Set(R0[sh].concat(extra))];
  await db.upsert("days", [{ date: A.date, rooms: R0 }]);
}

// ---------------------------------------------------------------- question papers
function vQP() {
  if (!A.date) return `<h2>Question Papers</h2>${needDay()}`;
  const ok = canQP();
  const tbl = (sh) => {
    const S = A.model.shifts[sh];
    if (!S.codes.length) return `<h3>${SHIFT_NAME[sh]}</h3><p class="muted">No seating plan loaded for this shift.</p>`;
    const T = S.totals;
    return `<h3>${SHIFT_NAME[sh]} – ${SHIFT_TIME[sh]}</h3><div class="tw"><table class="t"><tr><th>Course</th><th>Course name</th><th>Students in rooms</th><th>Rooms</th>
      <th>QP received from COE</th><th>QP received back</th><th>Paper ID</th><th>Remarks</th><th>Unused</th><th>Sent with ans. sheets (max 5)</th><th>In file for COE (max 4)</th><th>Submitted to COE</th><th>Status</th></tr>
      ${S.qp.map((q) => { const k = esc(JSON.stringify({ date: A.date, shift: sh, course_code: q.code }));
        return `<tr><td><b>${esc(q.code)}</b></td><td>${esc(q.name)}</td><td class="n">${q.atCentre}</td><td class="help">${Object.entries(q.rooms).map(([r, n]) => `${esc(r)}: ${n}`).join(", ")}</td>
        <td><input class="num" type="number" min="0" data-t="qp_entries" data-k="${k}" data-f="received" data-num value="${v(q.received)}" ${dis(ok)}></td>
        <td><input class="num" type="number" min="0" data-t="qp_entries" data-k="${k}" data-f="received_back" data-num value="${v(q.back)}" ${dis(ok)}></td>
        <td><input data-t="qp_entries" data-k="${k}" data-f="paper_id" value="${esc(q.paperId)}" ${dis(ok)}></td>
        <td><input data-t="qp_entries" data-k="${k}" data-f="remarks" value="${esc(q.remarks)}" ${dis(ok)}></td>
        <td class="n">${v(q.unused)}</td><td class="n">${v(q.sent)}</td><td class="n">${v(q.file)}</td><td class="n">${v(q.submitted)}</td><td>${st(q.status)}</td></tr>`; }).join("")}
      <tr class="tot"><td colspan="2">Total</td><td class="n">${T.atCentre}</td><td></td><td class="n">${T.received}</td><td class="n">${T.back}</td><td></td><td></td>
      <td class="n">${T.unused}</td><td class="n">${T.sent}</td><td class="n">${T.file}</td><td class="n">${T.submitted}</td><td></td></tr></table></div>`;
  };
  return `<h2>Question Papers – ${esc(A.date)}</h2><p class="sub">Type the yellow cells. Sent with answer sheets (max 5) and in file for COE (max 4) are calculated and reduced automatically when fewer copies are left.</p>${lockBanner()}${SHIFTS.map(tbl).join("")}`;
}

// ---------------------------------------------------------------- answer sheets
function nextFreeSerial() {
  const ivs = [];
  for (const r of A.allIssue.filter((x) => x.date !== A.date).concat(A.d.as)) {
    const f = Number(r.series_from), t = seriesTo(f, Number(r.series_to)); if (f && t >= f) ivs.push(t);
    for (const k of ["separate", "replacement", "ufm"]) parseList(r[k]).intervals.forEach((iv) => ivs.push(iv.to));
  }
  for (const a of (A.allAbs || []).filter((x) => x.type === "UFM")) parseList(a.new_serial).intervals.forEach((iv) => ivs.push(iv.to));
  const boxes = A.boxes.filter((b) => b.serial_from && b.serial_to).sort((a, b) => a.serial_from - b.serial_from);
  if (!boxes.length) return null;
  const last = ivs.length ? Math.max(...ivs) : 0;
  const miss = missingIv();
  for (const b of boxes) {
    let n = last < b.serial_from ? Number(b.serial_from) : last < b.serial_to ? last + 1 : null; if (n === null) continue;
    for (const iv of miss) if (n >= iv.from && n <= iv.to) n = iv.to + 1;
    if (n <= b.serial_to) return n;
  }
  return null;
}
// sheets found missing or damaged when the boxes were opened (Answer Sheet Boxes → Missing / Damaged serial nos.) – never issued
function missingIv() { return A.boxes.flatMap((b) => parseList(b.missing).intervals.concat(parseList(b.damaged).intervals)).sort((x, y) => x.from - y.from); }
// "To" for n sheets from "from", skipping missing serials
function seriesEnd(from, n) { let to = from + n - 1; const miss = missingIv();
  for (let g = 0; g < 1000; g++) { const m = miss.reduce((a, iv) => a + Math.max(0, Math.min(iv.to, to) - Math.max(iv.from, from) + 1), 0); if (to - from + 1 - m >= n) break; to++; }
  return to; }
function vAS() {
  if (!A.date) return `<h2>Answer Sheets</h2>${needDay()}`;
  const ok = canAS();
  const HINT = "commas, hyphen ranges; short forms ok";
  const tbl = (sh) => {
    const S = A.model.shifts[sh];
    const rows = S.as.filter((r) => r.students || Object.values(r.raw).some((x) => x));
    if (!rows.length) return `<h3>${SHIFT_NAME[sh]}</h3><p class="muted">No rooms with students in this shift.</p>`;
    return `<h3>${SHIFT_NAME[sh]} – ${SHIFT_TIME[sh]}</h3><div class="tw"><table class="t"><tr><th>Room</th><th>Students</th><th>Serial from</th><th>Serial to</th><th></th><th>Series</th><th>Box</th>
      <th>Separate serials</th><th>Total issued</th><th>Blank returned (serials)<div class="help">absentees' serials added automatically</div></th><th>Damaged (serials)</th><th>Replacement (serials)</th><th>UFM / other use – extra sheets (serials)<div class="help">UFM cases (seized → new) come from Absentees & UFM</div></th><th>Net used</th><th>Status</th></tr>
      ${rows.map((r) => { const k = esc(JSON.stringify({ date: A.date, shift: sh, room: r.room })); const e = r.raw;
        const L = (f) => `<input class="ser" title="${HINT}" data-t="as_issues" data-k="${k}" data-f="${f}" value="${esc(e[f])}" ${dis(ok)}>`;
        return `<tr><td><b>${esc(r.room)}</b></td><td class="n">${r.students}</td>
        <td><input class="ser" type="number" data-t="as_issues" data-k="${k}" data-f="series_from" data-num value="${v(e.series_from)}" ${dis(ok)}></td>
        <td><input class="ser" type="number" data-t="as_issues" data-k="${k}" data-f="series_to" data-num value="${v(e.series_to)}" ${dis(ok)}></td>
        <td>${ok && !locked() && !e.series_from && r.students ? `<button class="small sec" data-act="suggest" data-sh="${sh}" data-room="${esc(r.room)}" data-n="${r.students}" title="Continue from the next unused serial">Suggest</button>` : ""}</td>
        <td class="n">${r.seriesCount || ""}</td><td class="help">${esc(r.seriesBoxes)}</td>
        <td>${L("separate")}<div class="help">${r.lists.separate.count ? r.lists.separate.count + " · " + esc(r.separateBoxes) : ""}</div></td>
        <td class="n"><b>${r.totalIssued || ""}</b></td>
        <td>${L("blank")}<div class="help">${r.lists.blank.autoCount ? `+ from Absentees: ${esc(r.lists.blank.auto)} · ` : ""}${(r.blankNotes || []).length ? `returned ${r.lists.blankAll.count} (${esc(r.blankNotes.join("; "))}) · ` : ""}${r.lists.blankAll.count ? "really unused " + r.lists.blank.count : ""}</div></td><td>${L("damaged")}<div class="help">${r.lists.damaged.count || ""}</div></td>
        <td>${L("replacement")}<div class="help">${r.lists.replacement.count ? r.lists.replacement.count + " · " + esc(r.replacementBoxes) : ""}</div></td>
        <td>${L("ufm")}<div class="help">${r.ufmPairs.map((u) => `UFM ${esc(u.enrollment)}: seized ${esc(u.seized || "?")} → new ${esc(u.given || "none")}`).join("<br>")}${r.ufmPairs.length && r.lists.ufm.count ? "<br>" : ""}${r.lists.ufm.count ? "extra sheets total " + r.lists.ufm.count : ""}</div></td><td class="n">${r.net || ""}</td><td>${st(r.status)}</td></tr>`; }).join("")}
      </table></div>`;
  };
  const nf = nextFreeSerial();
  return `<h2>Answer Sheets – ${esc(A.date)}</h2><p class="sub">Serial lists: separate numbers with commas, use a hyphen for a run, short forms are expanded (47260001253-1254 · 47260000160, 280).
    ${nf ? `Next unused serial: <b>${nf}</b> (Box ${boxOf(nf, A.boxes)}).` : A.boxes.length ? "" : "<b>No boxes entered yet</b> – add them under Answer Sheet Boxes."}</p>${lockBanner()}${SHIFTS.map(tbl).join("")}`;
}

// ---------------------------------------------------------------- invigilators
function vInv() {
  if (!A.date) return `<h2>Invigilators</h2>${needDay()}`;
  const mgr = isMgr();
  const tbl = (sh) => {
    const SR = A.model.shifts[sh].rooms;
    const rows = A.d.invigilations.filter((i) => i.shift === sh).sort((a, b) => SR.indexOf(a.room) - SR.indexOf(b.room) || a.slot - b.slot);
    const codes = rows.map((r) => r.staff_code);
    return `<h3>${SHIFT_NAME[sh]} – ${rows.length} invigilator(s)</h3><div class="tw"><table class="t"><tr><th>Room</th><th>Staff code</th><th>Name</th><th>Department</th><th>Check</th><th></th></tr>
      ${rows.map((i) => { const s = A.staff.find((x) => x.code === i.staff_code); const dup = codes.filter((c) => c && c === i.staff_code).length > 1;
        return `<tr><td><select data-t="invigilations" data-id="${i.id}" data-f="room" ${dis(mgr)}>${SR.concat(SR.includes(i.room) ? [] : [i.room]).map((r) => `<option ${r === i.room ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></td>
        <td><input list="staffcodes" data-t="invigilations" data-id="${i.id}" data-f="staff_code" value="${esc(i.staff_code)}" ${dis(mgr)}></td>
        <td>${esc(s ? s.name : i.staff_name)}</td><td>${esc(s ? s.department : "")}</td>
        <td>${dup ? st("Same staff twice in this shift") : s ? st("OK") : st("Not in staff list")}</td>
        <td><button class="small sec" data-act="delrow" data-t="invigilations" data-id="${i.id}" ${dis(mgr)}>✕</button></td></tr>`; }).join("")}
      </table></div>${mgr && !locked() ? `<button class="small sec" style="margin-top:6px" data-act="addinv" data-sh="${sh}">+ Add invigilator</button>` : ""}`;
  };
  return `<h2>Invigilators – ${esc(A.date)}</h2><p class="sub">Filled from the invigilation duties PDF (Day Setup). Type a staff code to change a person; the name and department come from the staff list.</p>
    ${lockBanner()}<datalist id="staffcodes">${A.staff.map((s) => `<option value="${esc(s.code)}">${esc(s.name)}</option>`).join("")}</datalist>${SHIFTS.map(tbl).join("")}`;
}

// ---------------------------------------------------------------- absentees
function vAbs() {
  if (!A.date) return `<h2>Absentees & UFM</h2>${needDay()}`;
  const ok = canAS() && !locked();
  const rows = A.d.absentees.slice().sort((a, b) => a.shift.localeCompare(b.shift) || a.id - b.id);
  const f = A.absForm || { shift: "M", type: "Absent" };
  // suggestions (every field can still be typed freely): seating-plan programmes of the course, courses of the shift, all rooms
  const seatOf = (sh) => A.d.allocations.filter((a) => a.shift === sh);
  const progList = (sh, course) => [...new Set(seatOf(sh).filter((a) => !course || a.course_code === course).map((a) => a.program).filter(Boolean))];
  const roomList = (sh, cur) => [...new Set(A.model.shifts[sh].rooms.concat(A.rooms.map((r) => r.name), cur ? [cur] : []))];
  const dl = (id, list) => `<datalist id="${id}">${list.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>`;
  return `<h2>Absentees & UFM – ${esc(A.date)}</h2><p class="sub">Type the enrollment number – the student is looked up first in the datesheet (name, course, programme, Regular / Back – ExamType “Auto” = back paper), then the matching seating-plan row gives room and programme (as written in the seating plan). Every box can be changed, also later in the list. Absent and UMC counts go to Answer Sheet Receiving, and the serials go to <b>Answer Sheets</b> automatically – Absent: blank sheet returned; UFM: the seized sheet and the new sheet given against it – no need to type them twice.</p>${lockBanner()}
    ${ok ? `<div class="card"><form data-form="abs"><div class="row">
      <button type="submit" style="display:none"></button><label>Shift <select name="shift" data-act="absf">${SHIFTS.map((s) => `<option value="${s}" ${f.shift === s ? "selected" : ""}>${SHIFT_NAME[s]}</option>`).join("")}</select></label>
      <label>Type <select name="type">${["Absent", "UFM"].map((t) => `<option ${f.type === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Enrollment no. <input name="enrollment" value="${esc(f.enrollment || "")}" data-act="absenrol" style="min-width:170px" required ${f.looked ? "" : "autofocus"}></label>
      <button type="button" class="sec" data-act="abslookup">Look up</button></div>
      ${f.looked ? `<div class="row" style="margin-top:8px">
        <span>${f.student ? `<span class="st ok">Datesheet:</span> <b>${esc(f.student.name)}</b> · ${esc(f.student.course_code)} · ${esc(f.student.program)}${/auto|back/i.test(f.student.status || "") ? " · <b>Back paper</b>" : ""}` : A.dsDates.length ? '<span class="st warn">Not in the datesheet for this shift</span>' : '<span class="help">(no datesheet imported – type the name if you want it on the reports)</span>'}
          ${f.room0 ? ` &nbsp;→&nbsp; <span class="st ${f.sure ? "ok" : "warn"}">Seating plan: ${esc(f.room0)} · ${esc(f.program)} · ${esc(f.seatType)}</span>${f.sure ? "" : ' <span class="help">– several rows could fit or the number is outside the printed ranges: check room and programme</span>'}`
          : ' &nbsp;<span class="st warn">Not found in the seating plan for this shift – fill course, room and programme yourself.</span>'}
          <span class="help" style="display:block">All boxes below can be changed. Room and programme must be as in the seating plan (pick from the list) to be counted in Answer Sheet Receiving.</span></span></div>
        <div class="row" style="margin-top:8px">
        <label>Student name <input name="student_name" value="${esc(f.student ? f.student.name : f.student_name || "")}"></label>
        <label>Course <input name="course" list="abs-courses" value="${esc(f.course || "")}" required></label>
        <label>Room <select name="room">${roomList(f.shift, f.room).map((r) => `<option ${r === f.room ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
        <label>Program <input name="program" list="abs-progs" value="${esc(f.program || "")}" style="min-width:240px" title="Pick the programme as written in the seating plan (list), or type it"></label>
        <label>Regular / Back <select name="exam_type">${["Regular", "Back Paper"].map((t) => `<option ${(f.exam_type || "Regular") === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        ${dl("abs-courses", [...new Set(seatOf(f.shift).map((a) => a.course_code))])}${dl("abs-progs", progList(f.shift, f.course).concat(f.student && f.student.program ? [f.student.program] : []))}
        <label title="Absent: serial of the blank answer sheet returned. UFM: serial of the student's answer sheet that was seized.">OMR serial <span class="help">(Absent: blank sheet returned · UFM: sheet seized)</span> <input name="omr_serial" value="${esc(f.omr_serial || "")}" placeholder="optional"></label>
        <label title="UFM only: serial of the new answer sheet given to the student against the seized one. It is added to the room's issued sheets on the Answer Sheets page.">New sheet given <span class="help">(UFM only)</span> <input name="new_serial" value="${esc(f.new_serial || "")}" placeholder="UFM only"></label>
        <label>Remarks <input name="remarks" value="${esc(f.remarks || "")}"></label>
        <button type="submit">Add</button></div>` : ""}</form></div>` : ""}
    <div class="tw"><table class="t"><tr><th>Shift</th><th>Type</th><th>Enrollment</th><th>Name</th><th>Course</th><th>Program</th><th>Regular / Back</th><th>Room</th><th>OMR serial <span class="help">(blank returned / UFM seized)</span></th><th>New sheet given <span class="help">(UFM)</span></th><th>Remarks</th><th></th></tr>
    ${SHIFTS.map((sh) => dl("abs-progs-" + sh, progList(sh)) + dl("abs-courses-" + sh, [...new Set(seatOf(sh).map((x) => x.course_code))])).join("")}
    ${rows.map((a) => { const E = (fld, w, extra = "") => `<input data-t="absentees" data-id="${a.id}" data-f="${fld}" value="${esc(a[fld] || "")}" style="width:${w}" ${extra} ${dis(ok)}>`;
      const bad = A.model.shifts[a.shift].absUnmatched.some((x) => x.id === a.id);
      return `<tr${bad ? ' style="background:#FFF4E5"' : ""}><td><select style="min-width:96px" data-t="absentees" data-id="${a.id}" data-f="shift" ${dis(ok)}>${SHIFTS.map((s) => `<option value="${s}" ${a.shift === s ? "selected" : ""}>${SHIFT_NAME[s]}</option>`).join("")}</select></td>
      <td><select style="min-width:84px" data-t="absentees" data-id="${a.id}" data-f="type" ${dis(ok)}>${["Absent", "UFM"].map((t) => `<option ${a.type === t ? "selected" : ""}>${t}</option>`).join("")}</select></td>
      <td>${E("enrollment", "125px", 'class="mono"')}</td><td>${E("student_name", "150px")}</td><td>${E("course_code", "80px", `list="abs-courses-${a.shift}"`)}</td>
      <td>${E("program", "200px", `list="abs-progs-${a.shift}"`)}</td>
      <td><select style="min-width:100px" data-t="absentees" data-id="${a.id}" data-f="exam_type" ${dis(ok)}>${["Regular", "Back Paper"].map((t) => `<option ${absExamType(a, A.d.allocations) === t ? "selected" : ""}>${t}</option>`).join("")}</select></td>
      <td><select style="min-width:88px" data-t="absentees" data-id="${a.id}" data-f="room" ${dis(ok)}>${roomList(a.shift, a.room).map((r) => `<option ${r === a.room ? "selected" : ""}>${esc(r)}</option>`).join("")}</select>${bad ? ' <span class="st bad" title="room / course / programme do not match any seating-plan row – not counted in receiving">no seating row</span>' : ""}</td>
      <td>${E("omr_serial", "110px")}</td><td>${E("new_serial", "110px")}</td><td>${E("remarks", "120px")}</td>
      <td><button class="small sec" data-act="delrow" data-t="absentees" data-id="${a.id}" ${dis(ok)}>✕</button></td></tr>`; }).join("")}
    </table></div><p class="help">Absent: ${rows.filter((r) => r.type === "Absent").length} · UFM: ${rows.filter((r) => r.type === "UFM").length} · Every box in the list can be corrected – it is saved when you leave the box. Rows marked “no seating row” (orange) are not counted in Answer Sheet Receiving until room / course / programme match the seating plan.</p>`;
}
async function absLookup(form) {
  const fd = Object.fromEntries(new FormData(form));
  await dayStudents();
  const e = String(fd.enrollment || "").trim().toUpperCase();
  // 1st the datesheet (name, course, programme, Regular / Back), then the seating plan (room and the programme as written there)
  const s = A.students.rows.find((x) => x.shift === fd.shift && String(x.enrollment).toUpperCase() === e);
  const allocs = A.d.allocations.filter((a) => a.shift === fd.shift);
  const m = matchSeating(e, allocs, s || null);
  const loc = m && m.row;
  A.absForm = { ...fd, enrollment: e, looked: true, student: s || null, sure: !!(m && m.sure), course: s ? s.course_code : loc ? loc.course_code : "",
    room: loc ? loc.room : A.model.shifts[fd.shift].rooms[0], room0: loc ? loc.room : "", program: loc ? loc.program : s ? s.program : "", seatType: loc ? loc.exam_type || "Regular" : "",
    exam_type: loc ? loc.exam_type || "Regular" : s && /auto|back|re-?appear|supp/i.test(s.status || "") ? "Back Paper" : "Regular" };
  render();
}

// ---------------------------------------------------------------- receiving
function vRecv() {
  if (!A.date) return `<h2>Answer Sheet Receiving</h2>${needDay()}`;
  const ok = canAS();
  const tbl = (sh) => {
    const S = A.model.shifts[sh];
    if (!S.recv.length) return `<h3>${SHIFT_NAME[sh]}</h3><p class="muted">No seating plan loaded for this shift.</p>`;
    return `<h3>${SHIFT_NAME[sh]} – ${SHIFT_TIME[sh]}</h3><div class="tw"><table class="t"><tr><th>Room</th><th>Course</th><th>Program</th><th>Regular / Back</th><th>Total students</th><th>Absent</th><th>Present</th><th>UMC</th><th>Extra sheets to UFM <span class="help">(auto)</span></th><th>Answer sheets received <span class="help">(filled automatically = present + UFM extra; type a number only if different, delete it to go back to automatic)</span></th><th>Status</th></tr>
      ${S.recv.map((r) => { const k = esc(JSON.stringify({ date: A.date, shift: sh, room: r.room, course_code: r.course, program: r.program, exam_type: r.type }));
        return `<tr><td>${esc(r.room)}</td><td>${esc(r.course)}</td><td>${esc(r.program)}</td><td>${esc(r.type)}</td><td class="n">${r.total}</td><td class="n">${r.absent}</td><td class="n">${r.present}</td><td class="n">${r.umc}</td>
        <td class="n">${r.extra ? "+ " + r.extra : ""}</td><td><input class="num${r.auto ? " auto" : ""}" type="number" min="0" placeholder="${r.expected}" data-t="receiving" data-k="${k}" data-f="received" data-num value="${v(r.typed)}" ${dis(ok)}>${r.auto ? ` <span class="help">auto ${r.expected}</span>` : ` <span class="help">typed</span>`}</td><td>${st(r.status)}</td></tr>`; }).join("")}
      <tr class="tot"><td colspan="4">Total</td><td class="n">${S.recv.reduce((a, r) => a + r.total, 0)}</td><td class="n">${S.recv.reduce((a, r) => a + r.absent, 0)}</td>
      <td class="n">${S.recv.reduce((a, r) => a + r.present, 0)}</td><td class="n">${S.recv.reduce((a, r) => a + r.umc, 0)}</td><td class="n">${S.recv.reduce((a, r) => a + (r.extra || 0), 0) ? "+ " + S.recv.reduce((a, r) => a + (r.extra || 0), 0) : ""}</td><td class="n">${S.recv.reduce((a, r) => a + (r.received || 0), 0)}</td><td></td></tr></table></div>`;
  };
  return `<h2>Answer Sheet Receiving – ${esc(A.date)}</h2><p class="sub">Rows come from the seating plan (room × course × program × Regular/Back). Absent and UMC are counted from Absentees & UFM.</p>${lockBanner()}${SHIFTS.map(tbl).join("")}`;
}

// ---------------------------------------------------------------- boxes
function boxUsage() {
  // every issue and every blank return, with the place (day, shift, room) where it happened
  const issues = [], blanks = [];
  const add = (L, rec, arr, kind) => L.forEach((iv) => arr.push({ ...iv, key: `${rec.date}|${rec.shift}|${rec.room}`, kind }));
  for (const r of A.allIssue) {
    const f = Number(r.series_from), t = seriesTo(f, Number(r.series_to)); if (f && t >= f) add([{ from: f, to: t }], r, issues, "series");
    for (const k of ["separate", "replacement", "ufm"]) add(parseList(r[k]).intervals, r, issues, k);
    add(parseList(r.blank).intervals, r, blanks);
  }
  for (const a of A.allAbs || []) { if (a.type === "UFM") add(parseList(a.new_serial).intervals, a, issues, "ufm"); else add(parseList(a.omr_serial).intervals, a, blanks); }
  const uni = (L) => { const o = []; L.slice().sort((x, y) => x.from - y.from).forEach((x) => { const l = o[o.length - 1]; if (l && x.from <= l.to + 1) l.to = Math.max(l.to, x.to); else o.push({ from: x.from, to: x.to }); }); return o; };
  // a blank sheet is back in stock unless it was issued again: in another room / shift / day, or to a UFM student / as replacement
  const back = uni(blanks.flatMap((b) => subtractIv([b], issues.filter((x) => x.key !== b.key || x.kind === "ufm" || x.kind === "replacement"))));
  const miss = missingIv();
  const iss = uni(subtractIv(uni(issues), miss));   // a sheet issued twice counts once; a missing sheet is never issued
  const ov = (b, list) => list.reduce((a, iv) => a + Math.max(0, Math.min(iv.to, b.serial_to) - Math.max(iv.from, b.serial_from) + 1), 0);
  return A.boxes.map((b) => { const range = b.serial_from && b.serial_to ? b.serial_to - b.serial_from + 1 : 0; const i = ov(b, iss), bl = ov(b, back);
    const mis = b.serial_from && b.serial_to ? ov(b, uni(parseList(b.missing).intervals)) : 0; const n = range - mis;
    // damaged when the box was opened: in the box but not usable (deposited with the damaged sheets)
    const dmg = b.serial_from && b.serial_to ? ov(b, subtractIv(uni(parseList(b.damaged).intervals), uni(parseList(b.missing).intervals))) : 0;
    return { ...b, range, missingCount: mis, damagedCount: dmg, sheets: n, issued: i, blank: bl, net: i - bl, balance: n - dmg - i + bl }; });
}
function vBoxes() {
  const ok = canAS();
  const U = boxUsage();
  return `<h2>Answer Sheet Boxes</h2><p class="sub">One row per box received. Used on all days for box numbers and the next unused serial. If a sheet is not found when a box is opened, type its serial number under <b>Missing serial nos.</b>; if a sheet is found <b>damaged</b> before it is given to an invigilator, type it under <b>Damaged serial nos.</b> Either way the sheet is never issued: Suggest skips it and a room series that includes it counts one sheet less (give the room one sheet more). A missing sheet reduces the box's sheets; a damaged one stays in the damaged stock for COE.</p>
   <div class="tw"><table class="t"><tr><th>Box no.</th><th>Date received</th><th>Serial from</th><th>Serial to</th><th>Missing serial nos.<div class="help" style="font-weight:normal">sheets not found in the box</div></th><th>Damaged serial nos.<div class="help" style="font-weight:normal">found damaged on opening</div></th><th>Sheets</th><th>Issued (all days)</th><th>Blank returned</th><th>Balance</th><th>Remarks</th><th></th></tr>
   ${U.map((b) => { const k = esc(JSON.stringify({ box_no: b.box_no }));
     return `<tr><td><b>Box ${b.box_no}</b></td><td><input type="date" data-t="boxes" data-k="${k}" data-f="received_on" value="${v(b.received_on)}" ${ok ? "" : "disabled"}></td>
     <td><input class="ser" type="number" data-t="boxes" data-k="${k}" data-f="serial_from" data-num value="${v(b.serial_from)}" ${ok ? "" : "disabled"}></td>
     <td><input class="ser" type="number" data-t="boxes" data-k="${k}" data-f="serial_to" data-num value="${v(b.serial_to)}" ${ok ? "" : "disabled"}></td>
     <td><input class="ser" title="Serial numbers not found in this box, e.g. 47260034723 or 47260034723, 47260034730-731" data-t="boxes" data-k="${k}" data-f="missing" value="${esc(b.missing)}" ${ok ? "" : "disabled"}>${b.missingCount ? `<div class="help">${b.missingCount} missing</div>` : ""}</td>
     <td><input class="ser" title="Serial numbers found damaged when the box was opened (before issue), e.g. 47260034725" data-t="boxes" data-k="${k}" data-f="damaged" value="${esc(b.damaged)}" ${ok ? "" : "disabled"}>${b.damagedCount ? `<div class="help">${b.damagedCount} damaged</div>` : ""}</td>
     <td class="n">${b.sheets}${b.range && b.range !== Number(A.settings.boxSize) ? ` <span class="st warn">range not ${A.settings.boxSize}</span>` : b.missingCount ? ` <span class="help">(${b.range} − ${b.missingCount} missing)</span>` : ""}</td>
     <td class="n">${b.issued}</td><td class="n">${b.blank}</td><td class="n">${b.balance < 0 ? `<span class="st bad">${b.balance} over-issued</span>` : b.balance}${b.damagedCount ? ` <span class="help">(+ ${b.damagedCount} damaged)</span>` : ""}</td>
     <td><input data-t="boxes" data-k="${k}" data-f="remarks" value="${esc(b.remarks)}" ${ok ? "" : "disabled"}></td>
     <td><button class="small sec" data-act="delbox" data-box="${b.box_no}" ${ok ? "" : "disabled"}>✕</button></td></tr>`; }).join("")}
   <tr class="tot"><td colspan="6">Total (${U.length} boxes)</td><td class="n">${U.reduce((a, b) => a + b.sheets, 0)}</td><td class="n">${U.reduce((a, b) => a + b.issued, 0)}</td>
   <td class="n">${U.reduce((a, b) => a + b.blank, 0)}</td><td class="n">${U.reduce((a, b) => a + b.balance, 0)}</td><td colspan="2"></td></tr></table></div>
   ${ok ? `<div class="card" style="margin-top:12px"><form data-form="box" class="row"><b>Add box:</b>
     <label>Box no. <input name="box_no" type="number" min="1" required style="width:80px"></label>
     <label>Serial from <input name="serial_from" type="number" required></label><label>Serial to <input name="serial_to" type="number"></label>
     <label>Date <input name="received_on" type="date"></label><button type="submit">Add</button>
     <span class="help">“Serial to” empty = from + ${A.settings.boxSize - 1}</span></form></div>` : ""}`;
}

// ---------------------------------------------------------------- reports
function vReports() {
  if (!A.date) return `<h2>Day Reports</h2>${needDay()}`;
  const b = (id, name, show = true) => (show ? `<button class="sec" data-act="report" data-r="${id}">${name}</button>` : "");
  return `<h2>Day Reports – ${esc(A.date)}</h2><p class="sub">Each report opens as a print preview in your formats. Press <b>Print</b> (or save as PDF). Morning and Evening are on separate pages.</p>
   <div class="card"><b>Question papers</b><div class="row" style="margin-top:8px">${b("qproom", "Room-wise Question Paper", canQP())}${b("ho", "Question Paper Handover to COE", canQP())}${b("qpp", "Question Paper Performa", canQP())}</div></div>
   <div class="card"><b>Answer sheets</b><div class="row" style="margin-top:8px">${b("asreg", "Answer Sheet Issuing Register", canAS())}${b("omr", "OMR Sheet Record", canAS())}${b("rcvp", "Answer Sheet Receiving Performa", canAS())}${b("rcvv", "Receiving Performa – Room Visit (blank)", canAS())}${b("absl", "Absentee & UFM Record", canAS())}</div>
     <div class="row" style="margin-top:8px">${b("cwise", "Course-wise Answer Sheets Received", canAS())}${canAS() ? `<button class="sec" data-act="dayrep" data-r="s_fwd">Forwarding Memo (course & program-wise)</button><button class="sec" data-act="dayrep" data-r="s_cons">Daily Consumption of Answer-Books</button><button class="sec" data-act="dayrep" data-r="s_issue">OMR Issue Register (with cross-day check)</button>` : ""}</div></div>
   <div class="card"><b>Invigilators</b><div class="row" style="margin-top:8px">${b("invr", "Invigilator Record")}</div></div>
   ${isMgr() ? `<div class="card"><b>Excel day workbook</b> <span class="help">– the same workbook as before, filled with today's data. Keep it as the offline back-up; if the internet fails, continue in it and import it later.</span>
     <div class="row" style="margin-top:8px"><button data-act="xlsout">Download Excel day workbook</button>
     <label class="btn sec" style="background:#fff;color:var(--navy);border:1px solid var(--line)">Import an Excel day workbook… <input type="file" accept=".xlsx" data-act="xlsin" style="display:none"></label></div></div>` : ""}`;
}
function ctxDay() { return { s: A.settings, date: A.date, day: A.day, m: A.model, d: A.d, staff: A.staff, rooms: A.rooms }; }
function openReport(html, landscape = true) {
  let ps = document.getElementById("pagestyle");
  if (!ps) { ps = document.createElement("style"); ps.id = "pagestyle"; document.head.appendChild(ps); }
  ps.textContent = `@page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 9mm; }`;
  const m = document.createElement("div"); m.className = "modal";
  m.innerHTML = `<div class="box"><div class="row noprint" style="margin-bottom:10px"><button data-act="doprint">Print</button><button class="sec" data-act="closerep">Close</button>
    <span class="help">Tip: choose “Save as PDF” as printer to keep a PDF copy.</span></div>
    <div class="preview"><div class="page rep" style="width:${landscape ? "277mm" : "190mm"}">${html}</div></div></div>`;
  repeatTitles(m.querySelector(".rep"));
  document.body.appendChild(m);
}
// long reports: the column headings – and the title lines right above the table (university, sheet name, date, shift) –
// go into the table header, which the browser prints again at the top of every page
function repeatTitles(root) {
  root.querySelectorAll("table").forEach((t) => {
    if (t.tHead) return;
    const head = [];
    for (const r of t.rows) { if (r.cells.length && [...r.cells].every((c) => c.tagName === "TH")) head.push(r); else break; }
    if (!head.length) return;
    const titles = []; let p = t.previousElementSibling;
    while (p && (/^H[1-4]$/.test(p.tagName) || p.classList.contains("meta"))) { titles.unshift(p); p = p.previousElementSibling; }
    const cols = [...head[0].cells].reduce((a, c) => a + (c.colSpan || 1), 0);
    const th = t.createTHead();
    if (titles.length) { const tr = th.insertRow(); tr.className = "ttl"; const cell = document.createElement("th"); cell.colSpan = cols; titles.forEach((x) => cell.appendChild(x)); tr.appendChild(cell); }
    head.forEach((r) => th.appendChild(r));
  });
}

// ---------------------------------------------------------------- summary (all days)
async function loadAll() {
  const [days, allocations, qp, as, absentees, receiving, invigilations] = await Promise.all(["days", "allocations", "qp_entries", "as_issues", "absentees", "receiving", "invigilations"].map((t) => db.select(t)));
  const dates = sortDates(days.map((d) => d.date).concat(allocations.map((a) => a.date)));
  const models = dates.map((date) => buildDay({ date, day: days.find((d) => d.date === date), masterRooms: A.rooms,
    courses: A.coursesAll.filter((c) => c.date === date), allocations: allocations.filter((x) => x.date === date), invigilations: invigilations.filter((x) => x.date === date),
    qp: qp.filter((x) => x.date === date), as: as.filter((x) => x.date === date), absentees: absentees.filter((x) => x.date === date),
    receiving: receiving.filter((x) => x.date === date), boxes: A.boxes, staff: A.staff,
    otherIssued: [] }));
  // cross-day overlaps
  // (a sheet returned blank and issued again on another day is not a repeat)
  const blankOf = {}; for (const m of models) for (const sh of SHIFTS) for (const r of m.shifts[sh].as) blankOf[`${m.date}|${sh}|${r.room}`] = (r.lists.blankAll || r.lists.blank).intervals;
  const all = models.flatMap((m) => m.issuedAll).flatMap((x) => subtractIv([x], blankOf[`${x.date}|${x.shift}|${x.room}`] || []).map((iv) => ({ ...x, ...iv })));
  for (const m of models) for (const sh of SHIFTS) for (const r of m.shifts[sh].as) {
    const mine = subtractIv(r.issued, blankOf[`${m.date}|${sh}|${r.room}`] || []);
    r.crossDay = [...new Set(all.filter((x) => x.date !== m.date && mine.some((iv) => Math.min(iv.to, x.to) >= Math.max(iv.from, x.from))).map((x) => `${x.date} ${SHIFT_NAME[x.shift]} ${x.room}`))];
  }
  return { s: A.settings, models, boxes: boxUsage(), staff: A.staff };
}
function vSummary() {
  const b = (id, name, show = true) => (show ? `<button class="sec" data-act="sumrep" data-r="${id}">${name}</button>` : "");
  return `<h2>Summary – all exam days</h2><p class="sub">Final reports built from every day entered so far.</p>
   <div class="card"><b>Question papers</b><div class="row" style="margin-top:8px">${b("s_ho", "Question Paper Handover Report (for COE)", canQP())}${b("s_qpreg", "QP Handover Register (all days)", canQP())}${b("s_qpp", "QP Performa (all days)", canQP())}</div></div>
   <div class="card"><b>Answer sheets</b><div class="row" style="margin-top:8px">${b("s_cons", "Daily Consumption of Answer-Books", canAS())}${b("s_issue", "OMR Issue Register (with cross-day check)", canAS())}${b("s_box", "Box Balance", canAS())}${b("s_fwd", "Forwarding Memo (course & program-wise)", canAS())}${b("s_abs", "Absentees & UFM (all days)", canAS())}</div></div>
   <div class="card"><b>Invigilators</b><div class="row" style="margin-top:8px">${b("s_duty", "Invigilator Duty Summary")}</div></div>
   ${canQP() && canAS() ? `<div class="card"><b>Summary Excel workbook</b><p class="help">The complete Summary workbook (Handover Report, QP Register &amp; Performa, OMR Consumption, Issue Register, Box Balance, Invigilator Duties, Absentees &amp; UFM, Receiving Register, Forwarding Memo) filled with <b>every exam day entered so far</b> and the box register – nothing to paste. Download it again whenever a day is added or corrected; on the last day it has all the data.</p>
     <div class="row" style="margin-top:8px"><button data-act="sumxls">Download Summary Excel (all days)</button></div></div>` : ""}`;
}

// ---------------------------------------------------------------- track a serial number
const KIND = { series: "Issued to the room (series)", separate: "Issued to the room (separate serial)", replacement: "Issued as replacement sheet",
  ufm: "Issued for UFM / other use", blank: "Returned unused (blank)", damaged: "Damaged / cancelled", seized: "Seized in a UFM case" };
function vTrack() {
  const T = A.track || {};
  const res = T.result;
  let body = "";
  if (res) {
    body = res.serials.map((x) => `<div class="card"><h3 style="margin:0 0 6px">Serial ${x.n}</h3>
      <p><b>${esc(x.verdict)}</b></p>
      <p class="help">Box: ${x.box != null ? "<b>Box " + x.box + "</b>" + (x.boxDate ? " (received " + esc(x.boxDate) + ")" : "") : '<span class="st warn">not in any box in the box register</span>'}</p>
      ${x.hits.length ? `<div class="tw"><table class="t"><tr><th>Date</th><th>Shift</th><th>Room</th><th>What happened</th><th>Entry in the register</th><th>Invigilators</th></tr>
        ${x.hits.map((h) => `<tr><td>${esc(h.date)}</td><td>${SHIFT_NAME[h.shift]}</td><td><b>${esc(h.room)}</b></td><td>${esc(KIND[h.kind])}</td><td class="mono">${esc(h.entry)}</td><td>${esc(h.inv)}</td></tr>`).join("")}</table></div>` : ""}
      ${x.ufm.length ? `<p>UFM case(s) with this OMR serial: ${x.ufm.map((u) => `${esc(u.enrollment)} ${esc(u.student_name || "")} – ${esc(u.course_code)}, ${esc(u.date)} ${SHIFT_NAME[u.shift]}, ${esc(u.room)}`).join("; ")}</p>` : ""}</div>`).join("");
    if (res.more) body += `<p class="help">Showing the first 50 serial numbers only – narrow the range to see the rest.</p>`;
    if (res.ranges.length) body = `<div class="card"><b>Summary for ${esc(T.q)}</b><div class="tw" style="margin-top:6px"><table class="t"><tr><th>Serials</th><th>Date</th><th>Shift</th><th>Room</th><th>What happened</th><th>No.</th></tr>
      ${res.ranges.map((r) => `<tr><td class="mono">${esc(r.iv)}</td><td>${esc(r.date)}</td><td>${SHIFT_NAME[r.shift]}</td><td>${esc(r.room)}</td><td>${esc(KIND[r.kind])}</td><td class="n">${r.n}</td></tr>`).join("")}</table></div></div>` + body;
  }
  return `<h2>Track a Serial No.</h2><p class="sub">Find on which day, in which shift and room an answer sheet was used, and from which box. All exam days are searched.</p>
    <div class="card"><form data-form="track" class="row"><label>Answer sheet serial no. <input name="q" value="${esc(T.q || "")}" style="min-width:300px" placeholder="47260000123  or  47260000100-150" autofocus required></label>
    <button type="submit">Search</button><span class="help">One number, a range (47260000100-150) or several numbers with commas.</span></form></div>${body}`;
}
async function doTrack(q) {
  const L = parseList(q);
  if (!L.intervals.length) throw new Error("Type a serial number, e.g. 47260000123");
  const [issues, abs, invs, boxes] = await Promise.all([db.select("as_issues"), db.select("absentees", { type: "UFM" }), db.select("invigilations"), db.select("boxes")]);
  const recs = [];
  for (const r of issues) {
    const f = Number(r.series_from), t = seriesTo(f, Number(r.series_to));
    if (f && t >= f) recs.push({ r, kind: "series", ivs: [{ from: f, to: t }], entry: `${f} – ${t}` });
    for (const k of ["separate", "replacement", "ufm", "blank", "damaged"]) { const pl = parseList(r[k]); if (pl.count) recs.push({ r, kind: k, ivs: pl.intervals, entry: r[k] }); }
  }
  for (const a of await db.select("absentees")) {
    const pl = parseList(a.omr_serial), nw = parseList(a.new_serial);
    if (pl.count) recs.push({ r: a, kind: a.type === "UFM" ? "seized" : "blank", ivs: pl.intervals, entry: `Absentees & UFM: ${a.type} ${a.enrollment}` + (a.type === "UFM" && a.new_serial ? ` (new sheet ${a.new_serial})` : "") });
    if (a.type === "UFM" && nw.count) recs.push({ r: a, kind: "ufm", ivs: nw.intervals, entry: `Absentees & UFM: given to ${a.enrollment} against seized ${a.omr_serial || "?"}` });
  }
  const invOf = (r) => invs.filter((i) => i.date === r.date && i.shift === r.shift && i.room === r.room).sort((a, b) => (a.slot || 0) - (b.slot || 0))
    .map((i) => { const s = A.staff.find((x) => x.code === i.staff_code); return (s ? s.name : i.staff_name) || i.staff_code; }).join(", ");
  const dk = (d) => d.split(".").reverse().join(""); const SR = { M: 0, E: 1 };
  const order = { series: 0, separate: 0, replacement: 0, ufm: 0, blank: 1, damaged: 1, seized: 1 };
  // range summary
  const ranges = [];
  for (const q0 of L.intervals) for (const x of recs) for (const iv of x.ivs) {
    const a = Math.max(q0.from, iv.from), b = Math.min(q0.to, iv.to);
    if (a <= b) ranges.push({ iv: a === b ? String(a) : `${a} – ${b}`, a, date: x.r.date, shift: x.r.shift, room: x.r.room, kind: x.kind, n: b - a + 1 });
  }
  ranges.sort((p, q2) => p.a - q2.a || dk(p.date).localeCompare(dk(q2.date)) || SR[p.shift] - SR[q2.shift] || order[p.kind] - order[q2.kind]);
  // per serial details (first 50)
  const nums = []; for (const iv of L.intervals) for (let n = iv.from; n <= iv.to && nums.length <= 50; n++) nums.push(n);
  const serials = nums.slice(0, 50).map((n) => {
    const box = boxOf(n, boxes); const bx = boxes.find((b) => b.box_no === box);
    const isMissing0 = bx && parseList(bx.missing).intervals.some((iv) => n >= iv.from && n <= iv.to);
    const isBoxDmg = !isMissing0 && bx && parseList(bx.damaged).intervals.some((iv) => n >= iv.from && n <= iv.to);
    const isMissing = isMissing0 || isBoxDmg, what = isBoxDmg ? "DAMAGED in" : "MISSING from";
    // a missing (or damaged-in-box) sheet inside a room's From–To series is skipped there (not given, not counted)
    const skippedIn = isMissing ? recs.filter((x) => x.kind === "series" && x.ivs.some((iv) => n >= iv.from && n <= iv.to)).map((x) => `${x.r.date} ${SHIFT_NAME[x.r.shift]}, room ${x.r.room}`) : [];
    const hits = recs.filter((x) => x.ivs.some((iv) => n >= iv.from && n <= iv.to) && !(isMissing && x.kind === "series"))
      .map((x) => ({ date: x.r.date, shift: x.r.shift, room: x.r.room, kind: x.kind, entry: x.entry, inv: invOf(x.r) }))
      .sort((p, q2) => dk(p.date).localeCompare(dk(q2.date)) || SR[p.shift] - SR[q2.shift] || order[p.kind] - order[q2.kind]);
    const ufm = abs.filter((u) => parseList(u.omr_serial).intervals.concat(parseList(u.new_serial).intervals).some((iv) => n >= iv.from && n <= iv.to));
    const iss = hits.filter((h) => order[h.kind] === 0), back = hits.filter((h) => order[h.kind] === 1);
    const where = (h) => `${h.date} ${SHIFT_NAME[h.shift]}, room ${h.room}`;
    // the story of the sheet, place by place in time order: issued → used / returned blank / damaged / seized
    const places = []; for (const h of hits) { const w = where(h); let pl = places.find((x) => x.w === w); if (!pl) places.push(pl = { w, date: h.date, shift: h.shift, hits: [] }); pl.hits.push(h); }
    places.sort((p1, p2) => dk(p1.date).localeCompare(dk(p2.date)) || SR[p1.shift] - SR[p2.shift]);
    let verdict;
    if (!hits.length) verdict = isMissing ? `${isBoxDmg ? `Damaged – found damaged in Box ${box} when it was opened, never issued (deposit with the damaged sheets to COE)` : `Missing – not found in Box ${box} when it was opened`} (recorded under Answer Sheet Boxes${bx.remarks ? ": " + bx.remarks : ""}).${skippedIn.length ? ` It lies inside the series of ${skippedIn.join(" and ")} and is skipped there (not counted as issued).` : ""}` : box != null ? `Not issued yet – still in Box ${box}.` : "Not found anywhere – not issued and not in the box register.";
    else {
      const parts = []; let warnUsedTwice = false, prevFree = true;
      places.forEach((pl, i) => {
        const has = (k) => pl.hits.find((h) => h.kind === k);
        const issued = pl.hits.filter((h) => order[h.kind] === 0);
        const how = issued.some((h) => h.kind === "series" || h.kind === "separate") ? "issued" : has("ufm") ? (/given to/.test(has("ufm").entry) ? "given to a UFM student (" + has("ufm").entry.replace(/^Absentees & UFM: given to /, "") + ")" : "issued for UFM / other use") : has("replacement") ? "issued as replacement sheet" : "";
        const end = has("seized") ? "seized in a UFM case (" + has("seized").entry.replace(/^Absentees & UFM: /, "") + ")" : has("damaged") ? "damaged / cancelled" : has("blank") ? "returned unused (blank)" : issued.length ? "used by a student" : "";
        if (issued.length && !prevFree) warnUsedTwice = true;
        parts.push(`${pl.w}: ${[how, end].filter(Boolean).join(", ")}`);
        prevFree = !!has("blank");
        // a sheet given again to a UFM student in the same room after being returned blank
        if (has("blank") && has("ufm") && (has("series") || has("separate"))) { parts[parts.length - 1] = `${pl.w}: issued, returned blank, then given again to a UFM student${/given to/.test(has("ufm").entry) ? " (" + has("ufm").entry.replace(/^Absentees & UFM: given to /, "") + ")" : ""} – used`; prevFree = false; }
      });
      if (!places.some((pl) => pl.hits.some((h) => order[h.kind] === 0))) verdict = `Shown as ${hits.map((h) => KIND[h.kind].toLowerCase()).join(" / ")} on ${places[0].w}, but not entered as issued.`;
      else verdict = parts.join("  →  ") + (warnUsedTwice ? "   ⚠ Issued again although it was not returned blank – please check the registers." : prevFree ? "  (now unused – can be issued again)" : "");
    }
    if (isMissing && hits.length) verdict = `Recorded as ${what} Box ${box}, but it is also entered here: ` + verdict + `  ⚠ Check: such a sheet cannot be issued, returned or used – correct the entry or remove it from ${isBoxDmg ? "Damaged" : "Missing"} serial nos.`;
    return { n, hits, box, boxDate: bx && bx.received_on ? bx.received_on : "", ufm, verdict };
  });
  A.track = { q, result: { serials, ranges: L.intervals.length === 1 && L.intervals[0].from === L.intervals[0].to ? [] : ranges, more: nums.length > 50 } };
  render();
}

// ---------------------------------------------------------------- find a student (by enrollment / roll number)
function vStudent() {
  const F = A.findStu || {}; const res = F.res;
  let body = "";
  if (res) {
    const p = res.person;
    body = `<div class="card"><h3 style="margin:0 0 8px">${esc(F.q)}${p.name ? " – " + esc(p.name) : ""}</h3>
      <div class="grid">${[["Name", p.name], ["Programme", p.program], ["Institute", p.institute], ["Status", p.status]].filter((x) => x[1])
        .map(([k, val]) => `<div class="stat" style="text-align:left"><span>${k}</span><b style="font-size:15px">${esc(val)}</b></div>`).join("") ||
        `<p class="help">${A.dsDates.length ? "This roll number is not in the imported datesheet." : "No datesheet imported – name and programme come only from the seating plan below."}</p>`}</div></div>
      ${res.rows.length ? `<div class="tw"><table class="t"><tr><th>Date</th><th>Shift</th><th>Time</th><th>Course</th><th>Course name</th><th>Programme</th><th>Type</th><th>Block</th><th>Floor</th><th>Room</th><th>Status</th></tr>
        ${res.rows.map((r) => `<tr style="${r.date === A.date ? "background:#EAF3FB" : ""}"><td><b>${esc(r.date)}</b></td><td>${SHIFT_NAME[r.shift]}</td><td>${SHIFT_TIME[r.shift]}</td><td>${esc(r.course)}</td><td>${esc(r.courseName)}</td>
        <td>${esc(r.program)}</td><td>${esc(r.examType)}</td><td>${esc(r.block)}</td><td>${esc(r.floor)}</td><td><b>${esc(r.room)}</b></td><td>${r.abs ? st(r.abs) : r.room ? st("Seated here") : r.loaded ? st("Not seated at our centre") : '<span class="help">Seating plan not loaded yet</span>'}</td></tr>`).join("")}</table></div>`
        : `<div class="card"><span class="st warn">Not found in any seating plan${A.dsDates.length ? " or datesheet" : ""} of this centre.</span> Check the roll number. Seating is known only for days whose seating-plan PDF has been loaded.</div>`}`;
  }
  return `<h2>Find a Student</h2><p class="sub">Type a roll (enrollment) number to see the student's details and, for every exam day loaded so far, the course, room and floor where the student sits. The chosen exam day is highlighted.</p>
    <div class="card"><form data-form="student" class="row"><label>Roll / enrollment no. <input name="q" value="${esc(F.q || "")}" style="min-width:240px;text-transform:uppercase" placeholder="e.g. A26701826013" autofocus required></label>
    <button type="submit">Search</button></form></div>${body}`;
}
async function doStudent(q) {
  if (q.length < 4) throw new Error("Type the full roll number.");
  const [allocs, studs, abs] = await Promise.all([db.select("allocations"), db.select("students", { enrollment: q }), db.select("absentees", { enrollment: q })]);
  const dk = (d) => d.split(".").reverse().join(""); const SR = { M: 0, E: 1 };
  const cname = (date, sh, code) => (A.coursesAll.find((c) => c.date === date && c.shift === sh && c.code === code) || {}).name || "";
  const floorOf = (room) => (A.rooms.find((r) => r.name === room) || {}).floor || "";
  const rows = [];
  // seated: every seating-plan row whose enrollment range contains the roll number (same course as the datesheet when known)
  for (const a of allocs) {
    if (!inRange(q, a.enrol_from, a.enrol_to)) continue;
    const ds = studs.find((x) => x.date === a.date && x.shift === a.shift);
    if (ds && ds.course_code && ds.course_code !== a.course_code) continue;
    const ab = abs.find((x) => x.date === a.date && x.shift === a.shift);
    rows.push({ date: a.date, shift: a.shift, course: a.course_code, courseName: cname(a.date, a.shift, a.course_code), program: a.program, examType: a.exam_type || "",
      block: A.settings.block || "", floor: floorOf(a.room), room: a.room, abs: ab ? (ab.type === "UFM" ? "UFM case" : "Absent") : "" });
  }
  // exams in the datesheet without a seat at our centre
  for (const x of studs) if (!rows.some((r) => r.date === x.date && r.shift === x.shift))
    rows.push({ date: x.date, shift: x.shift, course: x.course_code, courseName: cname(x.date, x.shift, x.course_code), program: x.program, examType: "", block: "", floor: "", room: "", abs: "",
      loaded: allocs.some((a) => a.date === x.date && a.shift === x.shift) });
  rows.sort((a, b) => dk(a.date).localeCompare(dk(b.date)) || SR[a.shift] - SR[b.shift]);
  const s0 = studs[0] || {}; const ab0 = abs.find((x) => x.student_name) || {};
  const person = { name: s0.name || ab0.student_name || "", program: s0.program || (rows.find((r) => r.program) || {}).program || "", institute: s0.institute || "", status: s0.status || "" };
  A.findStu = { q, res: { person, rows } }; render();
}

// ---------------------------------------------------------------- settings
function vSettings() {
  const tabs = [["centre", "Centre"], ["rooms", "Rooms"], ["staff", "Staff list"], ["datesheet", "Datesheet"], ["users", "Users"], ["log", "Activity log"], ["data", "Delete data"]];
  const T = A.stab;
  let body = "";
  if (T === "centre") {
    const S = A.settings;
    const f = (k, label, help = "") => `<label style="display:block;margin:8px 0"><b>${label}</b><br><input name="${k}" value="${esc(S[k])}" style="width:100%;max-width:520px;padding:6px">${help ? `<div class="help">${help}</div>` : ""}</label>`;
    body = `<form data-form="settings" class="card">${f("centreName", "Exam centre name")}${f("block", "Block")}${f("floorFilter", "Default floor", "Used only for rooms that have no floor written in Settings → Rooms. Each room's own floor is what counts.")}
      ${f("centreOffice", "Centre office room")}${f("university", "University")}${f("examName", "Examination name")}${f("session", "Session (e.g. ESE (2026-2027 Odd Semester))")}${f("boxSize", "Answer sheets per box")}
      <button type="submit">Save</button></form>`;
  } else if (T === "rooms") {
    body = `<div class="tw"><table class="t"><tr><th>Order</th><th>Room</th><th>Floor</th><th>Rows</th><th>Columns</th><th>Capacity</th><th>Remarks</th><th></th></tr>
      ${A.rooms.map((r) => { const k = esc(JSON.stringify({ name: r.name }));
        return `<tr><td><input class="num" type="number" data-t="rooms" data-k="${k}" data-f="sort" data-num value="${v(r.sort)}"></td><td><b>${esc(r.name)}</b></td>
        <td><input data-t="rooms" data-k="${k}" data-f="floor" value="${esc(r.floor)}"></td><td><input class="num" type="number" data-t="rooms" data-k="${k}" data-f="rows_n" data-num value="${v(r.rows_n)}"></td>
        <td><input class="num" type="number" data-t="rooms" data-k="${k}" data-f="cols_n" data-num value="${v(r.cols_n)}"></td><td><input class="num" type="number" data-t="rooms" data-k="${k}" data-f="capacity" data-num value="${v(r.capacity)}"></td>
        <td><input data-t="rooms" data-k="${k}" data-f="remarks" value="${esc(r.remarks)}"></td><td><button class="small sec" data-act="delroom" data-room="${esc(r.name)}">✕</button></td></tr>`; }).join("")}</table></div>
      <form data-form="room" class="card row" style="margin-top:12px"><b>Add room:</b><label>Room <input name="name" required placeholder="LT-416"></label><label>Floor <input name="floor" value="${esc(A.settings.floorFilter)}"></label>
      <label>Capacity <input name="capacity" type="number" min="0" style="width:90px"></label><button type="submit">Add</button></form>`;
  } else if (T === "staff") {
    const q = (A.staffQ || "").toLowerCase();
    const list = A.staff.filter((s) => !q || (s.name + " " + s.code + " " + (s.department || "")).toLowerCase().includes(q));
    body = `<div class="card row"><input placeholder="Search name / code" value="${esc(A.staffQ || "")}" data-act="staffq" style="min-width:260px;padding:6px">
      <label class="btn sec" style="background:#fff;color:var(--navy);border:1px solid var(--line)">Import staff list (CSV / Excel)… <input type="file" accept=".csv,.xlsx,.xls" data-act="staffimp" style="display:none"></label>
      <span class="help">Columns: Employee Code, Teacher Name, Department (Designation, Mobile, Email optional). Invigilators from the PDFs are added automatically.</span></div>
      <form data-form="staff" class="card row"><b>Add:</b><label>Code <input name="code" required style="width:110px"></label><label>Name <input name="name" required></label><label>Department <input name="department"></label><button type="submit">Add</button></form>
      <p class="help">${list.length} of ${A.staff.length} staff</p><div class="tw"><table class="t"><tr><th>Code</th><th>Name</th><th>Department</th><th>Designation</th><th>Mobile</th><th>Email</th><th>Source</th><th></th></tr>
      ${list.slice(0, 400).map((s) => { const k = esc(JSON.stringify({ code: s.code }));
        return `<tr><td>${esc(s.code)}</td><td><input class="wide" data-t="staff" data-k="${k}" data-f="name" value="${esc(s.name)}"></td><td><input data-t="staff" data-k="${k}" data-f="department" value="${esc(s.department)}"></td>
        <td>${esc(s.designation)}</td><td>${esc(s.mobile)}</td><td>${esc(s.email)}</td><td>${esc(s.source)}</td><td><button class="small sec" data-act="delstaff" data-code="${esc(s.code)}">✕</button></td></tr>`; }).join("")}</table></div>`;
  } else if (T === "datesheet") {
    body = `<div class="card"><p><b>Optional.</b> If the university sends the exam report (the .xls/.xlsx with Date, Time From, CourseCode, CourseName, sEnrollmentNo, sFirstName, Program …), import it here.
      It adds course names, total strengths and student names. <b>Without it everything still works</b>: courses, rooms, programs and enrollment ranges come from the seating-plan PDFs,
      absentees are found by their enrollment number in the seating plan, and only the course and student names stay empty (you can type a student's name on the Absentees page). Importing again replaces the previous datesheet.</p>
      <p><b>Now loaded:</b> ${A.dsDates.length} exam dates (${A.dsDates[0] || "–"} to ${A.dsDates[A.dsDates.length - 1] || "–"}), ${A.coursesAll.length} course-shift entries.</p>
      <label class="btn">Choose datesheet file… <input type="file" accept=".xls,.xlsx,.csv" data-act="dsimp" style="display:none"></label>
      <div id="dsprog" class="help" style="margin-top:8px">${esc(A.dsMsg || "")}</div></div>`;
  } else if (T === "users") {
    const U = A.users;
    body = !U ? `<div class="card"><button data-act="loadusers">Show users</button></div>` : `<div class="tw"><table class="t"><tr><th>Username</th><th>Name</th><th>Role</th><th>Active</th><th>New password</th><th></th></tr>
      ${U.map((u) => `<tr><td><b>${esc(u.username)}</b></td><td><input data-act="ufield" data-id="${u.id}" data-f="full_name" value="${esc(u.full_name)}"></td>
        <td><select data-act="ufield" data-id="${u.id}" data-f="role" ${u.id === A.user.id ? "disabled" : ""}>${Object.entries(ROLE_NAME).map(([k, n]) => `<option value="${k}" ${u.role === k ? "selected" : ""}>${n}</option>`).join("")}</select></td>
        <td><select data-act="ufield" data-id="${u.id}" data-f="active" ${u.id === A.user.id ? "disabled" : ""}><option value="1" ${u.active ? "selected" : ""}>Yes</option><option value="0" ${u.active ? "" : "selected"}>No</option></select></td>
        <td><input type="password" placeholder="min. 6 characters" id="pw-${u.id}"> <button class="small" data-act="upw" data-id="${u.id}">Set</button></td>
        <td>${u.id === A.user.id ? "(you)" : `<button class="small danger" data-act="udel" data-id="${u.id}" data-name="${esc(u.username)}">Delete</button>`}</td></tr>`).join("")}</table></div>
      <form data-form="user" class="card row" style="margin-top:12px"><b>New user:</b><label>Username <input name="username" required pattern="[a-zA-Z0-9._\\-]{3,30}" placeholder="e.g. deputy" title="3–30 characters: letters, digits, dot, dash or underscore – no spaces or @"></label>
      <label>Name <input name="full_name"></label><label>Role <select name="role">${Object.entries(ROLE_NAME).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label>
      <label>Password <input name="password" type="password" minlength="6" required></label><button type="submit">Create</button></form>`;
  } else if (T === "log") {
    body = A.log ? `<div class="tw"><table class="t"><tr><th>When</th><th>User</th><th>Area</th><th>Action</th><th>Details</th></tr>${A.log.map((l) => `<tr><td>${esc(new Date(l.at).toLocaleString())}</td><td>${esc(l.username)}</td><td>${esc(l.tbl)}</td><td>${esc(l.action)}</td><td class="mono" style="max-width:520px;overflow:hidden">${esc(JSON.stringify(l.detail)).slice(0, 220)}</td></tr>`).join("")}</table></div>`
      : `<div class="card"><button data-act="loadlog">Show the last 300 changes</button></div>`;
  } else if (T === "data") {
    body = `<div class="card"><h3 style="margin-top:0">Delete all exam data</h3><p>After the examinations, this removes all exam days, seating, invigilation, question papers, answer sheets, absentees, receiving, boxes, the datesheet/student list and the activity log.
      Users, rooms, staff list and settings are kept (for next year). <b>Download the Excel workbooks and print the summary reports first.</b></p>
      <form data-form="wipe" class="row"><label>Type <b>DELETE ALL EXAM DATA</b> <input name="c" style="min-width:240px"></label><button class="danger" type="submit">Delete</button></form></div>
      ${db.mode === "demo" ? '<div class="card"><button class="sec" data-act="resetdemo">Reset demo data</button></div>' : ""}`;
  }
  return `<h2>Settings & Users</h2><div class="row" style="margin-bottom:12px">${tabs.map(([k, n]) => `<button class="${T === k ? "" : "sec"}" data-act="stab" data-tab="${k}">${n}</button>`).join("")}</div>${body}`;
}

function vAccount() {
  return `<h2>My Account</h2><div class="card"><p><b>${esc(A.user.full_name || "")}</b> · ${esc(A.user.username)} · ${ROLE_NAME[A.user.role]}</p>
    <form data-form="mypw" class="row"><label>New password <input type="password" name="p1" minlength="6" required></label><label>Repeat <input type="password" name="p2" minlength="6" required></label><button type="submit">Change password</button></form></div>`;
}

// ---------------------------------------------------------------- imports
function readSheet(file) {
  return file.arrayBuffer().then((buf) => {
    const wb = window.XLSX.read(buf, { type: "array", cellDates: true });
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: true });
    return rows.map((r) => { const o = {}; for (const [k, v] of Object.entries(r)) o[k] = v instanceof Date ? v : String(v); return o; });
  });
}
const pick = (row, ...names) => { const ks = Object.keys(row); for (const n of names) { const k = ks.find((x) => x.replace(/\s|_/g, "").toLowerCase() === n.toLowerCase()); if (k) return row[k]; } for (const n of names) { const k = ks.find((x) => x.replace(/\s|_/g, "").toLowerCase().includes(n.toLowerCase())); if (k) return row[k]; } return ""; };
function toDMY(x) {
  if (x instanceof Date) return isNaN(x) ? "" : `${String(x.getDate()).padStart(2, "0")}.${String(x.getMonth() + 1).padStart(2, "0")}.${x.getFullYear()}`;
  const s = String(x).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[3].padStart(2, "0")}.${m[2].padStart(2, "0")}.${m[1]}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/); if (m) return `${m[1].padStart(2, "0")}.${m[2].padStart(2, "0")}.${m[3].length === 2 ? "20" + m[3] : m[3]}`;
  const d = new Date(s); return isNaN(d) ? "" : `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}
async function importDatesheet(file) {
  const prog = (t) => { A.dsMsg = t; const el = document.getElementById("dsprog"); if (el) el.textContent = t; };
  prog("Reading the file…");
  const rows = await readSheet(file);
  const fix = (t) => { try { return /â/.test(t) ? decodeURIComponent(escape(t)) : t; } catch (_) { return t; } };
  const students = new Map(), courses = new Map();
  for (const r of rows) {
    const date = toDMY(pick(r, "Date")); const tf = pick(r, "TimeFrom", "Time From");
    const h = tf instanceof Date ? tf.getHours() : parseInt((String(tf).match(/(\d{1,2})[:.]/) || [])[1] || "10", 10);
    const shift = h >= 1 && h < 12 && !/pm/i.test(String(tf)) ? "M" : "E";
    const code = String(pick(r, "CourseCode")).trim(); const enr = String(pick(r, "sEnrollmentNo", "EnrollmentNo", "Enrollment")).trim();
    if (!date || !code) continue;
    const prg = String(pick(r, "Program")).replace(/\s+/g, " ").trim(); const name = fix(String(pick(r, "CourseName")).trim());
    const ck = `${date}|${shift}|${code}`;
    const c = courses.get(ck) || { date, shift, code, name, total: 0, programs: new Set() };
    c.total += 1; c.programs.add(prg); if (!c.name) c.name = name; courses.set(ck, c);
    if (enr) students.set(`${date}|${shift}|${enr}`, { date, shift, enrollment: enr, name: String(pick(r, "sFirstName", "StudentName", "Name")).trim(), program: prg, course_code: code,
      institute: String(pick(r, "Institute")).trim(), status: String(pick(r, "ExamType") || pick(r, "StudentStatus")).trim() });   // ExamType "Auto" = back paper
  }
  if (!courses.size) throw new Error("No exam rows found – is this the exam report with Date / CourseCode / sEnrollmentNo columns?");
  if (!confirm(`Found ${courses.size} course-shift entries and ${students.size} student entries on ${new Set([...courses.values()].map((c) => c.date)).size} dates.\nReplace the current datesheet?`)) { prog(""); return; }
  prog("Removing the old datesheet…");
  await db.remove("courses", { shift: ["M", "E"] }); await db.remove("students", { shift: ["M", "E"] });
  const cl = [...courses.values()].map((c) => ({ ...c, programs: [...c.programs].join("; ") }));
  await db.insert("courses", cl);
  const sl = [...students.values()];
  for (let i = 0; i < sl.length; i += 2000) { prog(`Saving students ${i + 1}–${Math.min(i + 2000, sl.length)} of ${sl.length}…`); await db.insert("students", sl.slice(i, i + 2000)); }
  prog(`Done: ${cl.length} course-shift entries, ${sl.length} students.`); await loadRefs(); toast("Datesheet imported.");
}
async function importStaff(file) {
  const rows = await readSheet(file);
  const list = rows.map((r) => ({ code: String(pick(r, "EmployeeCode", "StaffCode", "Code")).trim(), name: String(pick(r, "TeacherName", "Name")).replace(/\s+/g, " ").trim(),
    department: String(pick(r, "Department")).trim(), designation: String(pick(r, "Designation")).trim(), mobile: String(pick(r, "Mobile")).trim(), email: String(pick(r, "Email")).trim(), source: "list" }))
    .filter((r) => r.code && r.name);
  if (!list.length) throw new Error("No staff rows found – the file needs 'Employee Code' and 'Teacher Name' columns.");
  await db.upsert("staff", list); A.staff = await db.select("staff", {}, "name"); toast(`${list.length} staff imported.`);
}

// ---------------------------------------------------------------- Excel day workbook
async function dayStudents() {
  if (!A.students || A.students.date !== A.date) A.students = { date: A.date, rows: await db.select("students", { date: A.date }) };
  return A.students.rows;
}
async function doExport() {
  toast("Preparing the Excel workbook…");
  const warn = await exportDayWorkbook(ctxDay(), await dayStudents(), A.coursesAll);
  warn.forEach((w) => toast(w, true));
}
async function doImport(file) {
  const r = await readDayWorkbook(file, ctxDay(), await dayStudents());
  r.warn.forEach((w) => toast(w, true));
  const rebuilt = new Set();
  for (const sh of SHIFTS) {
    const rows = r.alloc.filter((x) => x.shift === sh);
    const cur = A.d.allocations.filter((a) => a.shift === sh);
    const fromExcel = cur.length && cur.every((a) => a.source === "excel");   // made by an earlier Excel import → replaced
    if (rows.length && (!cur.length || fromExcel) && confirm((fromExcel ? `The ${SHIFT_NAME[sh]} seating plan in the software came from an earlier Excel import (without programmes).` : `There is no seating plan for the ${SHIFT_NAME[sh]} shift in the software.`)
      + `\n\nRebuild it from this Excel workbook (room × course × programme × Regular / Back with student numbers – ${rows.length} rows)?\n\n(If you still have the seating-plan PDF of that day, you can load it in Day Setup instead – it also gives the enrolment ranges.)`)) {
      if (fromExcel) { await db.remove("allocations", { date: A.date, shift: sh }); await db.remove("receiving", { date: A.date, shift: sh }); }
      await db.insert("allocations", rows.map((x) => ({ ...x, date: A.date })));
      await ensureDayRooms(sh, rows.map((x) => x.room)); rebuilt.add(sh);
    }
  }
  const haveBox = new Set(A.boxes.map((b) => Number(b.box_no)));
  const newBoxes = (r.boxes || []).filter((b) => !haveBox.has(Number(b.box_no)));
  const msg = `Excel file for ${r.date}:\n• ${r.qp.length} question-paper rows\n• ${r.as.length} answer-sheet rooms\n• ${r.abs.length} absentees/UFM\n• ${r.recv.length} receiving rows\n• ${r.inv.length} invigilators${newBoxes.length ? `\n• ${newBoxes.length} answer-sheet boxes missing in the software (box register)` : ""}\n\nSave these into ${A.date}? (existing entries of this day are updated)`;
  if (r.date !== A.date && !confirm(`The workbook is for ${r.date} but the chosen day is ${A.date}. Continue anyway?`)) return;
  if (!confirm(msg)) return;
  // missing sheets typed in the Excel Boxes sheet (column I) for boxes that are already in the software
  // (also damaged sheets, column J) – only filled where the software has nothing yet
  const missFix = (r.boxes || []).filter((b) => haveBox.has(Number(b.box_no))).map((b) => { const o = A.boxes.find((x) => Number(x.box_no) === Number(b.box_no)) || {}; const p = { box_no: Number(b.box_no) };
      if (b.missing && !o.missing) p.missing = b.missing; if (b.damaged && !o.damaged) p.damaged = b.damaged; return p; }).filter((p) => p.missing || p.damaged);
  if (missFix.length) await db.upsert("boxes", missFix);
  if (newBoxes.length || missFix.length) { if (newBoxes.length) await db.upsert("boxes", newBoxes); A.boxes = await db.select("boxes", {}, "box_no"); }
  if (r.qp.length) await db.upsert("qp_entries", r.qp.map((x) => ({ ...x, date: A.date })));
  if (r.as.length) await db.upsert("as_issues", r.as.map((x) => ({ ...x, date: A.date })));
  if (r.abs.length) {
    // new entries are added; entries already in the software are corrected to the workbook (the workbook is the record)
    const have = new Map(A.d.absentees.map((a) => [a.shift + "|" + String(a.enrollment).toUpperCase(), a]));
    const add = r.abs.filter((a) => !have.has(a.shift + "|" + a.enrollment)).map((x) => ({ ...x, date: A.date }));
    if (add.length) await db.insert("absentees", add);
    for (const x of r.abs) { const old = have.get(x.shift + "|" + x.enrollment); if (!old) continue;
      const patch = Object.fromEntries(Object.entries(x).filter(([k, v]) => !["shift", "enrollment"].includes(k) && v !== null && v !== "" && v !== old[k]));
      if (Object.keys(patch).length) await db.update("absentees", { id: old.id }, patch); }
  }
  if (r.recv.length) await db.upsert("receiving", r.recv.map((x) => ({ ...x, date: A.date })));
  if (r.inv.length) for (const sh of SHIFTS) {
    const rows = r.inv.filter((x) => x.shift === sh); if (!rows.length) continue;
    await db.remove("invigilations", { date: A.date, shift: sh }); await db.insert("invigilations", rows.map((x) => ({ ...x, date: A.date })));
  }
  toast("Imported from Excel."); await refresh();
}

// ---------------------------------------------------------------- events
async function saveField(el) {
  const t = el.dataset.t, f = el.dataset.f;
  let val = el.type === "checkbox" ? el.checked : el.value;
  if (el.dataset.num !== undefined) val = val === "" ? null : Number(val);
  else if (typeof val === "string") val = val.trim();
  if (el.dataset.id) await db.update(t, { id: Number(el.dataset.id) || el.dataset.id }, { [f]: val });
  else await db.upsert(t, [{ ...JSON.parse(el.dataset.k), [f]: val }]);
  if (t === "rooms") A.rooms = await db.select("rooms", {}, ["sort", "name"]);
  if (t === "staff") A.staff = await db.select("staff", {}, "name");
  if (t === "boxes") { A.boxes = await db.select("boxes", {}, "box_no");
    const k0 = JSON.parse(el.dataset.k || "{}"), b0 = A.boxes.find((b) => b.box_no === k0.box_no);
    if ((f === "missing" || f === "damaged") && val && b0 && !b0[f]) toast(`The ${f} serial was NOT saved: the database needs a one-time update – Supabase → SQL Editor → run supabase/update_20-12-2026.sql, then type it again.`, true); }
  await refresh();
}
const acts = {
  async go(el, ev) { ev.preventDefault(); A.view = el.dataset.v; location.hash = A.view; render(); },
  async mnav(el) { A.view = el.value; render(); },
  async logout() { await db.signOut(); A.user = null; render(); },
  async pickday(el) {
    if (el.value === "__new") {
      const sug = A.dsDates.filter((d) => !A.days.some((x) => x.date === d));
      const d = prompt(`New exam day (dd.mm.yyyy)\nDatesheet dates not yet created: ${sug.slice(0, 8).join(", ")}${sug.length > 8 ? " …" : ""}`, sug[0] || "");
      if (!d) return render();
      const dd = toDMY(d); if (!dd) { toast("Please type the date as dd.mm.yyyy", true); return render(); }
      await db.upsert("days", [{ date: dd, rooms: [] }]); A.days = await db.select("days"); A.date = dd; A.view = "setup";
    } else A.date = el.value || null;
    localStorage.setItem("aupb2-date", A.date || ""); A.pdf = []; A.absForm = null; await refresh();
  },
  async pdfpick(el) {
    const files = [...el.files]; if (!files.length) return;
    toast(`Reading ${files.length} PDF(s)…`); A.pdf = [];
    for (const f of files) { try { A.pdf.push(await readPDF(f)); } catch (e) { A.pdf.push({ file: f.name, type: "", ours: [], total: 0, warn: ["Could not read this PDF: " + niceError(e)] }); } }
    render();
  },
  async addextra() {
    // rooms from all read PDFs; capacity = students in the seating plan (if a seating plan has the room)
    const ex = {};
    for (const p of A.pdf) for (const x of p.extra || []) { ex[x.room] = ex[x.room] || { ...x, students: 0 }; if (p.type === "seat") ex[x.room].students = Math.max(ex[x.room].students, x.students); }
    const ticked = new Set([...document.querySelectorAll("input.xroom:checked")].map((x) => x.value));
    const list = Object.values(ex).filter((x) => ticked.has(x.room));
    if (!list.length) return toast("Tick the room(s) to add first.", true);
    if (!confirm(`Add these room(s) to the room list?\n\n${list.map((x) => `${x.room} – ${x.floor} – capacity ${x.students || "(not known – fill in later)"}`).join("\n")}\n\nCapacity is taken from the students in the seating plan; you can change it in Settings & Users → Rooms.`)) return;
    let sort = Math.max(0, ...A.rooms.map((r) => r.sort || 0));
    await db.upsert("rooms", list.map((x) => ({ name: x.room, floor: x.floor, capacity: x.students || null, sort: ++sort, remarks: "added from PDF " + A.date })));
    A.rooms = await db.select("rooms", {}, ["sort", "name"]);
    A.pdf.forEach(refilter); toast(`${list.length} room(s) added. The PDFs below are now read again – check and save them.`); await refresh();
  },
  async pdfsave(el) { const p = A.pdf[Number(el.dataset.i)]; await savePDF(p); A.pdf.splice(Number(el.dataset.i), 1); A.days = await db.select("days"); await refresh(); },
  async roomtoggle(el) {
    const sh = el.dataset.sh, r = el.dataset.room;
    const cur = A.model.shifts[sh].rooms.slice();
    const R0 = dayRoomsObj();
    R0[sh] = el.checked ? cur.concat([r]) : cur.filter((x) => x !== r);
    if (!R0[sh].length) delete R0[sh];
    await db.upsert("days", [{ date: A.date, rooms: R0 }]); await refresh();
  },
  async roomsauto(el) { const R0 = dayRoomsObj(); delete R0[el.dataset.sh]; await db.upsert("days", [{ date: A.date, rooms: R0 }]); await refresh(); },
  async lock(el) {
    const on = el.dataset.on === "1";
    if (on && !confirm("Lock this day? Nobody can change it afterwards (the Centre Supdt / Deputy can unlock).")) return;
    await db.upsert("days", [{ date: A.date, locked: on, locked_by: on ? A.user.username : null, locked_at: on ? new Date().toISOString() : null }]);
    A.days = await db.select("days"); await refresh();
  },
  async addalloc(el) { await db.insert("allocations", [{ date: A.date, shift: el.dataset.sh, room: A.model.shifts[el.dataset.sh].rooms[0] || (A.rooms[0] || {}).name, course_code: "", program: "", exam_type: "Regular", students: 0, source: "manual" }]); await refresh(); },
  async addinv(el) { await db.insert("invigilations", [{ date: A.date, shift: el.dataset.sh, room: A.model.shifts[el.dataset.sh].rooms[0] || "", slot: 9, staff_code: "", staff_name: "" }]); await refresh(); },
  async delrow(el) { if (!confirm("Delete this row?")) return; await db.remove(el.dataset.t, { id: Number(el.dataset.id) || el.dataset.id }); await refresh(); },
  async suggest(el) {
    const nf = nextFreeSerial(); if (!nf) return toast("No unused serial found in the boxes – add boxes first.", true);
    await db.upsert("as_issues", [{ date: A.date, shift: el.dataset.sh, room: el.dataset.room, series_from: nf, series_to: seriesEnd(nf, Number(el.dataset.n)) }]); await refresh();
  },
  async absf(el) { A.absForm = { ...(A.absForm || {}), shift: el.value, looked: false }; render(); },
  async abslookup(el) { await absLookup(el.closest("form")); },
  async delbox(el) { if (!confirm(`Delete Box ${el.dataset.box}?`)) return; await db.remove("boxes", { box_no: Number(el.dataset.box) }); A.boxes = await db.select("boxes", {}, "box_no"); render(); },
  async report(el) {
    const c = ctxDay(); const r = el.dataset.r;
    const map = { qproom: [R.qpRoomwise, true], ho: [R.handover, true], qpp: [R.qpPerforma, false], asreg: [R.asRegister, true], omr: [R.omrRecord, true],
      rcvp: [R.receivingPerforma, true], rcvv: [R.roomVisitPerforma, true], absl: [R.absenteeList, false], cwise: [R.courseWise, false], invr: [R.invigilatorRecord, true] };
    openReport(map[r][0](c), map[r][1]);
  },
  async dayrep(el) {
    // the summary report, for the chosen day only (cross-day checks still look at all days)
    toast("Preparing…"); const all = await loadAll(); const r = el.dataset.r;
    const map = { s_cons: R.sumConsumption, s_issue: R.sumIssueRegister, s_fwd: R.sumForwarding };
    openReport(R.perShift(map[r])({ ...all, models: all.models.filter((m) => m.date === A.date), label: A.date }), true);   // shift-wise
  },
  async sumrep(el) {
    toast("Collecting all days…"); const all = await loadAll(); const r = el.dataset.r;
    const map = { s_ho: [R.sumHandover, false], s_qpreg: [R.sumQPRegister, true], s_qpp: [R.sumQPPerforma, false], s_cons: [R.sumConsumption, true],
      s_issue: [R.sumIssueRegister, true], s_box: [R.sumBoxes, false], s_fwd: [R.sumForwarding, true], s_abs: [R.sumAbsentees, true], s_duty: [R.sumDuties, true] };
    openReport(map[r][0](all), map[r][1]);
  },
  async syncnow() {
    const r = await db.sync();
    if (r.failed && r.failed.length) toast(`${r.failed.length} change(s) could not be uploaded: ${[...new Set(r.failed.map((f) => f.error))].join("; ")}`, true);
    if (db.status().offline) toast("Still no connection to the server – your changes stay saved on this computer.", true);
    else { await loadRefs(); await refresh(); }
  },
  async doprint() { window.print(); },
  async closerep(el) { el.closest(".modal").remove(); },
  async xlsout() { await doExport(); },
  async sumxls() {
    toast("Preparing the Summary workbook (all days)… this takes a few seconds.");
    const all = await loadAll();
    const today = new Date().toLocaleDateString("en-GB").replace(/\//g, ".");
    const out = await exportSummaryWorkbook(all, A.staff, "AUPB2_Summary.xlsx", `${(A.settings.centreName || "Exam Centre").replace(/[^A-Za-z0-9 ._-]/g, "")} Summary ${today}.xlsx`);
    out.warn.forEach((w) => toast(w, true));
    toast(`Summary workbook downloaded – ${out.days} exam day(s). Open it in Excel (it calculates when opened).`);
  },
  async xlsin(el) { if (el.files[0]) await doImport(el.files[0]); el.value = ""; },
  async stab(el) { A.stab = el.dataset.tab; render(); },
  async staffq(el) { A.staffQ = el.value; render(); const i = document.querySelector('[data-act="staffq"]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } },
  async staffimp(el) { if (el.files[0]) await importStaff(el.files[0]); el.value = ""; render(); },
  async dsimp(el) { if (el.files[0]) await importDatesheet(el.files[0]); el.value = ""; render(); },
  async delroom(el) { if (!confirm(`Remove room ${el.dataset.room} from the master list?`)) return; await db.remove("rooms", { name: el.dataset.room }); A.rooms = await db.select("rooms", {}, ["sort", "name"]); await refresh(); },
  async delstaff(el) { if (!confirm("Delete this staff member?")) return; await db.remove("staff", { code: el.dataset.code }); A.staff = await db.select("staff", {}, "name"); render(); },
  async loadusers() { A.users = (await db.users("list")).users; render(); },
  async ufield(el) {
    const val = el.dataset.f === "active" ? el.value === "1" : el.value;
    await db.users("update", { id: el.dataset.id, [el.dataset.f]: val }); toast("Saved."); A.users = (await db.users("list")).users; render();
  },
  async upw(el) { const pw = document.getElementById("pw-" + el.dataset.id).value; await db.users("reset_password", { id: el.dataset.id, password: pw }); toast("Password changed."); render(); },
  async udel(el) { if (!confirm(`Delete user ${el.dataset.name}? This cannot be undone.`)) return; await db.users("delete", { id: el.dataset.id }); A.users = (await db.users("list")).users; render(); },
  async loadlog() { A.log = (await db.select("audit_log")).sort((a, b) => b.id - a.id).slice(0, 300); render(); },
  async resetdemo() { if (confirm("Reset all demo data?")) { db.resetDemo(); location.reload(); } },
};
const forms = {
  async login(f) { const fd = new FormData(f); A.user = await db.signIn(fd.get("u"), fd.get("p")); await start(); },
  async abs(f) {
    const fd = Object.fromEntries(new FormData(f));
    const cur = A.absForm || {};
    if (!cur.looked || String(fd.enrollment).trim().toUpperCase() !== cur.enrollment) return absLookup(f);   // Enter after typing = look up
    const st0 = cur.student;
    const enr0 = String(fd.enrollment).trim().toUpperCase();
    if (A.d.absentees.some((a) => a.shift === fd.shift && String(a.enrollment).toUpperCase() === enr0)) throw new Error(`${enr0} is already entered for the ${SHIFT_NAME[fd.shift]} shift.`);
    await db.insert("absentees", [{ date: A.date, shift: fd.shift, type: fd.type, enrollment: String(fd.enrollment).trim().toUpperCase(), course_code: fd.course,
      room: fd.room, program: fd.program || "", exam_type: fd.exam_type || "Regular", student_name: String(fd.student_name || (st0 ? st0.name : "")).trim(), omr_serial: fd.omr_serial, new_serial: fd.type === "UFM" ? String(fd.new_serial || "").trim() || null : null, remarks: fd.remarks }]);
    A.absForm = { shift: fd.shift, type: fd.type }; toast("Added."); await refresh();
    const i = document.querySelector('input[name="enrollment"]'); if (i) i.focus();
  },
  async box(f) {
    const fd = Object.fromEntries(new FormData(f)); const from = Number(fd.serial_from); const to = fd.serial_to ? seriesTo(from, Number(fd.serial_to)) : from + Number(A.settings.boxSize) - 1;
    await db.upsert("boxes", [{ box_no: Number(fd.box_no), serial_from: from, serial_to: to, received_on: fd.received_on || null }]); A.boxes = await db.select("boxes", {}, "box_no"); await refresh();
  },
  async settings(f) { const fd = Object.fromEntries(new FormData(f)); fd.boxSize = Number(fd.boxSize) || 250; await db.upsert("app_settings", [{ key: "centre", value: fd }]); await loadRefs(); toast("Saved."); render(); },
  async room(f) { const fd = Object.fromEntries(new FormData(f)); await db.upsert("rooms", [{ name: roomKey(fd.name), floor: fd.floor, capacity: Number(fd.capacity) || null, sort: A.rooms.length + 1 }]); A.rooms = await db.select("rooms", {}, ["sort", "name"]); render(); },
  async staff(f) { const fd = Object.fromEntries(new FormData(f)); await db.upsert("staff", [{ ...fd, source: "manual" }]); A.staff = await db.select("staff", {}, "name"); render(); },
  async user(f) { const fd = Object.fromEntries(new FormData(f)); await db.users("create", fd); toast("User created."); A.users = (await db.users("list")).users; render(); },
  async wipe(f) { const c = new FormData(f).get("c"); if (!confirm("Really delete ALL exam data? This cannot be undone.")) return; toast(await db.rpc("wipe_exam_data", { confirm_text: c })); if (db.clearLocal) db.clearLocal(); await loadRefs(); A.date = null; render(); },
  async student(f) { await doStudent(String(new FormData(f).get("q") || "").trim().toUpperCase()); },
  async track(f) { await doTrack(String(new FormData(f).get("q") || "").trim()); },
  async mypw(f) { const fd = new FormData(f); if (fd.get("p1") !== fd.get("p2")) throw new Error("The two passwords are different."); await db.changePassword(fd.get("p1")); toast("Password changed."); f.reset(); },
};
document.addEventListener("click", (ev) => {
  const el = ev.target.closest("[data-act]"); if (!el || el.tagName === "SELECT" || el.tagName === "INPUT") return;
  const fn = acts[el.dataset.act]; if (fn) guard(() => fn(el, ev));
});
document.addEventListener("change", (ev) => {
  const el = ev.target;
  if (el.dataset.t && el.dataset.f) return guard(() => saveField(el));
  const fn = acts[el.dataset.act]; if (fn && (el.tagName === "SELECT" || el.type === "file" || el.type === "checkbox" || el.dataset.act === "ufield")) guard(() => fn(el, ev));
});
document.addEventListener("input", (ev) => { const el = ev.target; if (el.dataset.act === "staffq") { clearTimeout(A._q); A._q = setTimeout(() => guard(() => acts.staffq(el)), 300); } });
document.addEventListener("submit", (ev) => { const f = ev.target; const fn = forms[f.dataset.form]; if (fn) { ev.preventDefault(); guard(() => fn(f)); } });

// ---------------------------------------------------------------- start
// ---------------------------------------------------------------- offline status (top bar)
function netStat() {
  const el = document.getElementById("netstat"); if (!el || !db.status) return;
  const st = db.status();
  el.innerHTML = st.syncing ? '<span class="pill" style="background:#FFF2CC;color:#7A5B00">Uploading changes…</span>'
    : st.offline ? `<span class="pill" style="background:#FDE2E1;color:#9B1C1C" title="No internet: you can keep working. Changes are saved on this computer and uploaded automatically when the internet is back.">OFFLINE${st.pending ? ` – ${st.pending} change${st.pending > 1 ? "s" : ""} waiting` : ""}</span>
       <button class="small" data-act="syncnow">Try to upload now</button>`
    : st.pending ? `<span class="pill">${st.pending} change(s) waiting</span>` : "";
}
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };
function prefetchSoon() {
  if (!db.prefetch) return;
  // the next two exam days (and the chosen one), so the software also works tomorrow without internet
  const next = sortDates(A.days.map((d) => d.date)).filter((d) => toDateKey(d) >= todayKey()).slice(0, 2);
  setTimeout(() => db.prefetch([A.date, ...next]), 1500);
}
if (db.onStatus) db.onStatus((st) => {
  netStat();
  if (db.needLogin && !A._askedLogin) { A._askedLogin = true; toast("Internet is back, but the saved changes can only be uploaded after you sign in again (Sign out → sign in).", true); }
  if (!st.syncing && !st.offline && A._wasOffline && A.user) { A._wasOffline = false; A._askedLogin = false; guard(async () => { await loadRefs(); await refresh(); toast(st.pending ? `Back online – ${st.pending} change(s) still waiting.` : "Back online – the changes made without internet are uploaded."); }); }
  if (st.offline) A._wasOffline = true;
  if (db.lastFailed && db.lastFailed.length) { const f = db.lastFailed; db.lastFailed = []; toast(`${f.length} offline change(s) could not be uploaded: ${[...new Set(f.map((x) => x.error))].join("; ")}`, true); }
});
async function start() {
  await loadRefs();
  const saved = localStorage.getItem("aupb2-date");
  const dayList = A.days.map((d) => d.date);
  A.date = saved && dayList.includes(saved) ? saved : sortDates(dayList).slice(-1)[0] || null;
  A.view = (location.hash || "#dashboard").slice(1);
  await loadDay(); render(); netStat(); prefetchSoon();
}
(async () => {
  try {
    A.user = await db.restore();
    if (A.user) await start(); else render();
  } catch (e) { console.error(e); A.user = null; render(); toast(niceError(e), true); }
})();
window.addEventListener("hashchange", () => { const v = location.hash.slice(1); if (v && v !== A.view && A.user) { A.view = v; render(); } });

// keep the website itself on this computer, so it also opens without internet
if ("serviceWorker" in navigator && window.isSecureContext && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch((e) => console.warn("offline copy of the website not available:", e && e.message));
