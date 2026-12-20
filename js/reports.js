// AUPB2 – printable reports (HTML, print with the browser; A4, one shift per page)
import { SHIFTS, SHIFT_NAME, SHIFT_TIME } from "./calc.js?v=20122026";
import { fmtIv } from "./serials.js?v=20122026";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const v = (x) => (x === null || x === undefined ? "" : x);
const sum = (a) => a.reduce((s, x) => s + (Number(x) || 0), 0);
const td = (x, cls = "c") => `<td class="${cls}">${esc(v(x))}</td>`;
const th = (h) => `<th>${esc(h)}</th>`;
const sheet = (s, sub) => `<h1>${esc(s.university || "Amity University Punjab")}</h1><h2>${sub}</h2>`;
const pb = (i) => (i ? '<div class="pb"></div>' : "");
const sig = (...names) => `<div class="sig">${names.map((n) => `<span>${esc(n)}: ____________________</span>`).join("")}</div>`;
const ufmTxt = (a) => [a.omr_serial ? "Seized: " + a.omr_serial : "", a.new_serial ? "New: " + a.new_serial : ""].filter(Boolean).join("; ");
// blank sheets returned in a room: all of them, with a note for those given again (UFM / replacement); totals count only the really unused ones
const blankTxt = (r) => (r.lists.blankAll && r.lists.blankAll.count ? `${r.lists.blankAll.count}: ${listTxt(r.lists.blankAll)}${(r.blankNotes || []).length ? " (" + r.blankNotes.join("; ") + ")" : ""}` : "");
const listTxt = (L) => (L && L.count ? L.intervals.map(fmtIv).join(", ") : "");
const shifts = (m, fn) => SHIFTS.filter((sh) => m.shifts[sh].codes.length || m.shifts[sh].abs.length).map((sh, i) => pb(i) + fn(sh, m.shifts[sh])).join("") || "<p>No data for this day yet.</p>";

// ============================================================ DAY REPORTS
export function qpRoomwise(c) {
  return shifts(c.m, (sh, S) => {
    const T = S.totals; const rooms = S.rooms;
    return `${sheet(c.s, `Question Paper and Answer Sheet Details (Centre: ${esc(c.s.centreName)}) (${c.date} ; ${sh})`)}
    <div class="meta">${SHIFT_NAME[sh]} – ${SHIFT_TIME[sh]}</div>
    <table><tr>${["S. No.", "Course Code", "Course Name", "Students at Centre", ...rooms, "Total", "QP received from COE", "QP issued to LT's", "Unused", "Received back", "Sent with Answersheets", "In file for COE", "Submitted to COE"].map(th).join("")}</tr>
    ${S.qp.map((q, i) => `<tr>${td(i + 1)}${td(q.code)}${td(q.name, "")}${td(q.atCentre)}${rooms.map((r) => td(q.rooms[r] || "")).join("")}${td(q.atCentre)}${td(q.received)}${td(q.issued)}${td(q.unused)}${td(q.back)}${td(q.sent)}${td(q.file)}${td(q.submitted)}</tr>`).join("")}
    <tr class="tot"><td colspan="3">${SHIFT_NAME[sh]} Total</td>${td(T.atCentre)}${rooms.map((r) => td(S.roomStudents[r] || "")).join("")}${td(T.atCentre)}${td(T.received)}${td(T.issued)}${td(T.unused)}${td(T.back)}${td(T.sent)}${td(T.file)}${td(T.submitted)}</tr>
    <tr><td colspan="4"><b>Room Capacity</b></td>${rooms.map((r) => td(S.capacity[r] || "")).join("")}${td(sum(rooms.map((r) => S.capacity[r])))}<td colspan="7"></td></tr>
    <tr><td colspan="4"><b>Vacant Seats</b></td>${rooms.map((r) => td((S.capacity[r] || 0) - (S.roomStudents[r] || 0))).join("")}${td(sum(rooms.map((r) => (S.capacity[r] || 0) - (S.roomStudents[r] || 0))))}<td colspan="7"></td></tr>
    </table>${sig("Question Paper Coordinator", "Centre Superintendent")}`;
  });
}

export function handover(c) {
  return shifts(c.m, (sh, S) => {
    const T = S.totals;
    return `${sheet(c.s, `Question Paper (${esc(c.s.centreName)}) – Handover to COE`)}
    <table><tr>${["Date", "Shift", "Course code", "No. of Question Paper received from COE", "No. of Ques. Paper issued to invigilators / LT's", "No. of unused copies",
      "No of ques paper received back from invigilators / LT's", "No of Question paper sent with Answersheets", "No of Question paper provided in file for COE", "Total copies submitted to COE"].map(th).join("")}</tr>
    ${S.qp.map((q, i) => `<tr>${i === 0 ? `<td class="c" rowspan="${S.qp.length}"><b>${c.date}</b></td><td class="c" rowspan="${S.qp.length}"><b>${SHIFT_TIME[sh]}</b></td>` : ""}${td(q.code)}${td(q.received)}${td(q.issued)}${td(q.unused)}${td(q.back)}${td(q.sent)}${td(q.file)}${td(q.submitted)}</tr>`).join("")}
    <tr class="tot"><td colspan="3">Total (${S.qp.length} courses)</td>${td(T.received)}${td(T.issued)}${td(T.unused)}${td(T.back)}${td(T.sent)}${td(T.file)}${td(T.submitted)}</tr></table>
    ${sig("Handed over by", "Received by (COE)", "Date")}`;
  });
}

export function qpPerforma(c) {
  return shifts(c.m, (sh, S) => `<h1>AMITY UNIVERSITY PUNJAB</h1><h2>EXAMINATION – ${esc(String(c.s.examName).toUpperCase())}</h2>
    <div class="meta">QUESTION PAPER PERFORMA – Centre: ${esc(c.s.centreName)} – ${c.date} – ${SHIFT_NAME[sh]}</div>
    <table><tr><th rowspan="2">DATE/SESSION</th><th rowspan="2">TIME</th><th rowspan="2">SUBJECT CODE</th><th rowspan="2">PAPER ID</th><th colspan="3">DETAIL OF QUESTION PAPERS IN NUMBERS</th><th rowspan="2">REMARKS</th></tr>
    <tr><th>TOTAL</th><th>USED</th><th>BALANCE</th></tr>
    ${S.qp.map((q) => `<tr>${td(`${c.date} / ${SHIFT_NAME[sh]}`)}${td(SHIFT_TIME[sh])}${td(q.code)}${td(q.paperId)}${td(q.received)}${td(q.issued)}${td(q.unused)}${td(q.remarks, "")}</tr>`).join("")}
    <tr class="tot"><td colspan="4">Total</td>${td(S.totals.received)}${td(S.totals.issued)}${td(S.totals.unused)}<td></td></tr></table>
    ${sig("Sign Centre Suptt", "Sign Dy. Suptt.", "Sign Question paper coordinator")}`);
}

export function asRegister(c) {
  return shifts(c.m, (sh, S) => {
    const rows = S.as.filter((r) => r.students || r.totalIssued);
    return `${sheet(c.s, `Answer Sheet Issuing Register (Centre: ${esc(c.s.centreName)}) – ${c.date} – ${SHIFT_NAME[sh]} (${SHIFT_TIME[sh]})`)}
    <table><tr>${["Room No.", "Students", "Serial From – To", "No. (series)", "Box No.", "Separate Serial Nos.", "No.", "Total Issued", "Blank Returned", "Damaged / Cancelled", "Replacement", "UFM / other use", "Net Used"].map(th).join("")}</tr>
    ${rows.map((r) => `<tr>${td(r.room)}${td(r.students)}${td(r.from ? `${r.from} – ${r.to}` : "")}${td(r.seriesCount || "")}${td(r.seriesBoxes)}${td(listTxt(r.lists.separate), "")}${td(r.lists.separate.count || "")}
      ${td(r.totalIssued)}${td(blankTxt(r), "")}${td(r.lists.damaged.count ? r.lists.damaged.count + ": " + listTxt(r.lists.damaged) : "")}
      ${td(r.lists.replacement.count ? r.lists.replacement.count + ": " + listTxt(r.lists.replacement) : "")}${td([r.lists.ufm.count ? r.lists.ufm.count + ": " + listTxt(r.lists.ufm) : "", ...(r.ufmPairs || []).map((u) => `(UFM ${u.enrollment}: seized ${u.seized || "?"} → new ${u.given || "none"})`)].filter(Boolean).join(" "))}${td(r.net)}</tr>`).join("")}
    <tr class="tot"><td>Total</td>${td(sum(rows.map((r) => r.students)))}<td></td>${td(sum(rows.map((r) => r.seriesCount)))}<td></td><td></td>${td(sum(rows.map((r) => r.lists.separate.count)))}${td(sum(rows.map((r) => r.totalIssued)))}
      ${td(sum(rows.map((r) => r.lists.blank.count)) + (sum(rows.map((r) => r.reused ? r.reused.count : 0)) ? " unused" : ""))}${td(sum(rows.map((r) => r.lists.damaged.count)))}${td(sum(rows.map((r) => r.lists.replacement.count)))}${td(sum(rows.map((r) => r.lists.ufm.count)))}${td(sum(rows.map((r) => r.net)))}</tr></table>
    ${sig("Answer Sheet Coordinator", "Centre Superintendent")}`;
  });
}

export function omrRecord(c) {
  return shifts(c.m, (sh, S) => {
    const rows = S.as.filter((r) => r.students || r.totalIssued);
    return `<h1>EXAM Centre-${esc(c.s.centreName)}, ${esc(c.s.examName)} – OMR Sheet Record</h1><div class="meta">DATE: ${c.date} &nbsp;&nbsp; Shift: ${SHIFT_TIME[sh]}</div>
    <table class="tall"><tr>${["S. No.", "Room No.", "Sr. no of OMR Sheets", "No. of Sheets", "Name of Faculty with Emp. Code", "Signature", "No. of Sheets Unused", "Sr. no of OMR Sheets Unused", "Signature", "REMARKS (IF ANY)"].map(th).join("")}</tr>
    ${rows.map((r, i) => {
      const ser = [r.from ? `${r.from}-${r.to}` : "", listTxt(r.lists.separate), r.lists.replacement.count ? "Replacement: " + listTxt(r.lists.replacement) : "", r.lists.ufm.count ? "UFM/other: " + listTxt(r.lists.ufm) : ""].filter(Boolean).join(", ");
      const fac = (S.inv[r.room] || []).map((x) => `${x.staff ? x.staff.name : x.staff_name} (${x.staff_code})`).join(", ");
      const rem = [r.lists.damaged.count ? "Damaged/cancelled: " + listTxt(r.lists.damaged) : "", r.lists.replacement.count ? "Replacement issued: " + listTxt(r.lists.replacement) : "", r.lists.ufm.count ? "UFM/other use: " + listTxt(r.lists.ufm) : "", ...(r.ufmPairs || []).map((u) => `UFM ${u.enrollment}: seized ${u.seized || "?"} → new ${u.given || "none"}`)].filter(Boolean).join("; ");
      return `<tr>${td(i + 1)}${td(r.room)}${td(ser, "")}${td(r.totalIssued + r.lists.replacement.count + r.lists.ufm.count || "")}${td(fac, "")}<td></td>${td(r.lists.blankAll && r.lists.blankAll.count ? r.lists.blankAll.count : "")}${td(r.lists.blankAll && r.lists.blankAll.count ? listTxt(r.lists.blankAll) + ((r.blankNotes || []).length ? " (" + r.blankNotes.join("; ") + ")" : "") : "", "")}<td></td>${td(rem, "")}</tr>`; }).join("")}
    <tr class="tot"><td colspan="3">Total</td>${td(sum(rows.map((r) => r.totalIssued + r.lists.replacement.count + r.lists.ufm.count)))}<td colspan="2"></td>${td(sum(rows.map((r) => r.lists.blank.count)))}<td colspan="3">${sum(rows.map((r) => r.reused ? r.reused.count : 0)) ? "Total = sheets really unused (sheets issued again to UFM / as replacement not counted)" : ""}</td></tr></table>
    ${sig("Centre Superintendent", "Coordinator")}`;
  });
}

export function invigilatorRecord(c) {
  return shifts(c.m, (sh, S) => {
    let n = 0;
    const body = Object.keys(S.inv).sort((a, b) => (S.rooms.indexOf(a) + 1 || 999) - (S.rooms.indexOf(b) + 1 || 999)).filter((r) => S.roomStudents[r] || (S.inv[r] || []).length).map((room) => {
      const list = S.inv[room].length ? S.inv[room] : [{ staff_code: "", staff_name: "" }];
      const a = S.as.find((x) => x.room === room) || {};
      const iss = (a.totalIssued || 0) + ((a.lists && a.lists.replacement.count) || 0) + ((a.lists && a.lists.ufm.count) || 0);
      // the series, and every sheet issued outside it: loose (separate) sheets, replacements and new sheets given to UFM students
      const L = a.lists || {};
      const ser = [a.from ? `${a.from} – ${a.to}` : "", a.missingInSeries && a.missingInSeries.count ? `Missing / damaged in box (not given): ${listTxt(a.missingInSeries)}` : "", L.separate && L.separate.count ? `Loose: ${listTxt(L.separate)}` : "",
        (L.replacementGiven || L.replacement || {}).count ? `Replacement: ${listTxt(L.replacementGiven || L.replacement)}` : "",
        (L.ufmGiven || L.ufm || {}).count ? `UFM new sheet: ${listTxt(L.ufmGiven || L.ufm)}` : ""].filter(Boolean).join("<br>");
      const floor = (c.rooms.find((r) => r.name === room) || {}).floor || "";
      return list.map((x, i) => `<tr>${td(++n)}${i === 0 ? `<td class="c" rowspan="${list.length}">${c.date}</td><td class="c" rowspan="${list.length}">${SHIFT_TIME[sh]}</td><td class="c" rowspan="${list.length}">${esc(c.s.block)}</td><td class="c" rowspan="${list.length}">${esc(floor)}</td><td class="c" rowspan="${list.length}"><b>${esc(room)}</b></td>` : ""}
        ${td(x.staff_code)}${td(x.staff ? x.staff.name : x.staff_name, "")}${td(x.staff ? x.staff.department : "", "")}${i === 0 ? `<td class="c" rowspan="${list.length}">${iss || ""}</td><td class="c ser" rowspan="${list.length}">${ser}</td><td rowspan="${list.length}"></td>` : ""}<td></td></tr>`).join("");
    }).join("");
    return `${sheet(c.s, `Exam Centre: ${esc(c.s.centreName)} &nbsp; Invigilator Record &nbsp; Date: ${c.date}`)}<div class="meta">Examination:- ${esc(c.s.examName)} – ${SHIFT_NAME[sh]}</div>
    <table class="tall"><tr>${["S.No", "Date.", "Time.", "Block", "Floor", "Room No.", "Staff Code.", "Invigilator Name.", "Department", "No. of Answersheets Issued", "OMR sheet serial numbers (1st and last; loose sheets)", "Seating plan", "Signatures"].map(th).join("")}</tr>${body}</table>
    ${sig("Centre Superintendent")}`;
  });
}

// number of printed rows of each room (for the merged Room no. cell)
const roomSpans = (S, extraRow) => { const n = {}; S.recv.forEach((r, i) => { n[r.room] = (n[r.room] || 0) + 1; const last = !S.recv[i + 1] || S.recv[i + 1].room !== r.room; if (last && extraRow && extraRow(r.room)) n[r.room]++; }); return n; };
const roomCell = (r, first, spans) => (first ? `<td class="c" rowspan="${spans[r.room]}"><b>${esc(r.room)}</b></td>` : "");

export function receivingPerforma(c) {
  return shifts(c.m, (sh, S) => {
    let prev = "";
    const unl = Object.fromEntries((S.recvUnlinked || []).map((u) => [u.room, u]));
    const spans = roomSpans(S, (room) => unl[room]);
    const retTxt = (L, notes) => (L.count ? `${L.count}: ${listTxt(L)}${notes.length ? "; re-issued: " + notes.join("; ") : ""}` : "Nil");
    const recTxt = (r) => (r.extra ? `${v(r.received)} (incl. ${r.extra} UFM)` : r.received);
    const rows = S.recv.map((r, i) => {
      const first = r.room !== prev; prev = r.room;
      const last = !S.recv[i + 1] || S.recv[i + 1].room !== r.room;
      // each row shows the blank sheets of its own absentees (programme / Regular-Back); Nil if none
      let html = `<tr>${roomCell(r, first, spans)}${td(r.course)}${td(r.program, "")}${td(r.type)}${td(r.total)}${td(r.absent)}${td(r.present)}${td(r.umc)}${td(retTxt(r.returned, r.reissue || []), "")}${td(recTxt(r))}<td></td><td></td></tr>`;
      if (last && unl[r.room]) html += `<tr><td colspan="7" class="c"><i>Blank sheets of ${esc(r.room)} not linked to an absent student</i></td>${td(retTxt(unl[r.room].L, unl[r.room].reissue), "")}<td></td><td></td><td></td></tr>`;
      return html; }).join("");
    const ex = sum(S.recv.map((r) => r.extra || 0));
    return `<h1>Amity University, Mohali ${esc(c.s.session)}</h1><div class="meta">Date: ${c.date}, Shift: ${SHIFT_TIME[sh]} &nbsp; (Answer sheet Receiving Performa) &nbsp; Centre: ${esc(c.s.centreName)}</div>
    <table class="tall"><tr>${["Room no.", "Course Code", "Program", "Regular / Back", "TOTAL STUDENTS", "Absent students", "Present students", "UMC", "Count of OMR sheet returned with Serial no of sheet", "Total No. of Answer sheet Received", "Copy of seating plan with OMR sheet no and absent marked", "Signatures of Invigilators"].map(th).join("")}</tr>
    ${rows}<tr class="tot"><td colspan="4">Total</td>${td(sum(S.recv.map((r) => r.total)))}${td(sum(S.recv.map((r) => r.absent)))}${td(sum(S.recv.map((r) => r.present)))}${td(sum(S.recv.map((r) => r.umc)))}<td></td>${td(sum(S.recv.map((r) => r.received)) + (ex ? ` (incl. ${ex} UFM)` : ""))}<td colspan="2"></td></tr></table>
    ${ex ? `<p class="note">“incl. n UFM” = the received count includes n extra answer sheet(s) given to UFM students against the seized sheets.</p>` : ""}
    ${sig("Centre Superintendent", "Coordinator")}`;
  });
}

// the same performa for the coordinator's round of the rooms during the exam:
// total students, absent students and their roll numbers are printed; the rest is filled by hand in the room
export function roomVisitPerforma(c) {
  return shifts(c.m, (sh, S) => {
    let prev = "";
    const spans = roomSpans(S);
    const rows = S.recv.map((r) => {
      const first = r.room !== prev; prev = r.room;
      const rolls = (r.absRolls || []).join(", ");
      return `<tr>${roomCell(r, first, spans)}${td(r.course)}${td(r.program, "")}${td(r.type)}${td(r.total)}${td(r.absent)}<td class="rolls">${esc(rolls)}</td><td></td><td></td><td></td><td></td><td></td></tr>`; }).join("");
    return `<h1>Amity University, Mohali ${esc(c.s.session)}</h1><div class="meta">Date: ${c.date}, Shift: ${SHIFT_TIME[sh]} &nbsp; (Answer sheet Receiving Performa – Room Visit) &nbsp; Centre: ${esc(c.s.centreName)}</div>
    <table class="tall"><tr>${["Room no.", "Course Code", "Program", "Regular / Back", "TOTAL STUDENTS", "Absent students", "Roll No. of absent students (entered)", "Present students", "UMC", "Count of OMR sheets returned", "Serial No. of OMR sheets returned", "Signatures of Invigilators"].map(th).join("")}</tr>
    ${rows}<tr class="tot"><td colspan="4">Total</td>${td(sum(S.recv.map((r) => r.total)))}${td(sum(S.recv.map((r) => r.absent)))}<td colspan="6"></td></tr></table>
    <p class="note">Absent students and roll numbers as entered in the software when this sheet was printed. Check them in the room and correct by hand if needed.</p>
    ${sig("Answer Sheet Coordinator", "Centre Superintendent")}`;
  });
}

export function absenteeList(c) {
  return shifts(c.m, (sh, S) => `${sheet(c.s, `Absentee and UFM Record – Exam Centre: ${esc(c.s.centreName)} – Date: ${c.date} – ${SHIFT_NAME[sh]}`)}
    <table><tr>${["S. No.", "Type", "Enrollment No.", "Student Name", "Programme", "Course Code", "Room No.", "UFM: Sheet Seized / New Sheet", "Remarks"].map(th).join("")}</tr>
    ${S.abs.map((a, i) => `<tr>${td(i + 1)}${td(a.type)}${td(a.enrollment)}${td(a.student_name, "")}${td(a.program, "")}${td(a.course_code)}${td(a.room)}${td(a.type === "UFM" ? ufmTxt(a) : "")}${td(a.remarks, "")}</tr>`).join("") || '<tr><td colspan="9" class="c">Nil</td></tr>'}
    </table><p class="note">Absent: ${S.abs.filter((a) => a.type === "Absent").length} &nbsp; UFM: ${S.abs.filter((a) => a.type === "UFM").length}</p>${sig("Answer Sheet Coordinator", "Centre Superintendent")}`);
}

// ============================================================ SUMMARY (ALL DAYS)
// Every summary report is printed shift by shift: the Morning section, then the Evening section on a new page,
// each with its own heading and totals (they are submitted shift-wise). A.only = the shift of the section.
const SH = (A) => (A.only ? [A.only] : SHIFTS);
const shTag = (A) => (A.only ? ` – ${SHIFT_NAME[A.only]} shift (${SHIFT_TIME[A.only]})` : "");
const hasShift = (A, sh) => A.models.some((m) => m.shifts[sh] && (m.shifts[sh].codes.length || m.shifts[sh].abs.length || Object.keys(m.shifts[sh].inv || {}).length));
// used for the Day Reports versions (one day): Morning and Evening on separate pages, each with its own totals
export const perShift = (fn) => (A) => { const list = SHIFTS.filter((sh) => hasShift(A, sh)); if (!list.length) return fn(A);
  return list.map((sh, i) => (i ? '<div class="pb"></div>' : "") + fn({ ...A, only: sh })).join(""); };
const qpAll = (A) => A.models.flatMap((m) => SH(A).flatMap((sh) => m.shifts[sh].qp.map((q) => ({ date: m.date, sh, ...q }))));

function _sumHandover(A) {
  const Q = qpAll(A); const dates = A.models.filter((m) => SH(A).some((sh) => m.shifts[sh].qp.length)).map((m) => m.date);
  const tot = (k) => sum(Q.map((q) => q[k]));
  const low = Q.filter((q) => q.file !== null && q.file < 4);   // fewer than the 4 copies required in the file
  return `<h1>AMITY UNIVERSITY PUNJAB, MOHALI</h1><h2>QUESTION PAPER HANDOVER REPORT</h2><div class="meta">(${esc(A.s.centreName)} Examination Centre)${shTag(A)}</div>
  <p class="c" style="text-align:center">Submission of Question Paper Handover Report from ${esc(A.s.centreName)} to COE, AUP Mohali for examinations held from ${dates[0] || "–"} to ${dates[dates.length - 1] || "–"}</p>
  <h3>1. Consolidated Handover Summary</h3><table>
  ${[["Examination dates / course-paper entries", `${dates.length} dates / ${Q.length} entries`], ["Question paper copies received from COE", tot("received")], ["Copies issued to invigilators / LT's", tot("issued")],
    ["Unused copies", tot("unused")], ["Copies received back from invigilators / LT's", tot("back")], ["Copies sent with answer sheets", tot("sent")],
    ["Copies shown as provided in file for COE", tot("file")], ["Total question paper copies submitted to COE", tot("submitted")]].map(([a, b]) => `<tr><td>${esc(a)}</td>${td(b)}</tr>`).join("")}</table>
  <h3>2. Reconciliation / Verification</h3><p>• Received from COE: ${tot("issued")} issued + ${tot("unused")} unused = ${tot("issued") + tot("unused")} copies${tot("issued") + tot("unused") === tot("received") ? " (matches)." : " – does NOT match, please check."}<br>• Submitted to COE as per row-wise total: ${tot("submitted")} copies.</p>
  <h3>3. Date-wise Summary of Question Paper Handover</h3>
  <table><tr>${["Date", "Course Entries", "Received from COE", "Issued", "Unused", "Received Back", "Sent with Answer Sheets", "Provided in File", "Submitted to COE"].map(th).join("")}</tr>
  ${dates.map((d) => { const x = Q.filter((q) => q.date === d); return `<tr>${td(d)}${td(x.length)}${["received", "issued", "unused", "back", "sent", "file", "submitted"].map((k) => td(sum(x.map((q) => q[k])))).join("")}</tr>`; }).join("")}
  <tr class="tot">${td("Grand Total")}${td(Q.length)}${["received", "issued", "unused", "back", "sent", "file", "submitted"].map((k) => td(tot(k))).join("")}</tr></table>
  <h3>4. Certification</h3><p>It is certified that the above quantities are recorded and reconciled with the maintained handover sheets of ${esc(A.s.centreName)}. The entries where “No. of Question Paper provided in file for COE” is less than 4 (0–3) are listed in the Annexure.</p>
  <div class="sig"><span>Submitted by: ____________________</span><span>Received by (COE): ____________________</span></div>
  <div class="pb"></div><h3>Annexure – Course Codes with less than 4 (0–3) in “No. of Question Paper provided in file for COE” (${low.length})</h3>
  <table><tr>${["S. No.", "Date", "Shift", "Course Code", "Provided in file for COE", "Total submitted to COE"].map(th).join("")}</tr>
  ${low.map((q, i) => `<tr>${td(i + 1)}${td(q.date)}${td(SHIFT_TIME[q.sh])}${td(q.code)}${td(q.file)}${td(q.submitted)}</tr>`).join("") || '<tr><td colspan="6" class="c">Nil</td></tr>'}</table>`;
}
export const sumHandover = _sumHandover;   // Summary (all days): both shifts together

function _sumQPRegister(A) {
  const Q = qpAll(A);
  return `${sheet(A.s, `Question Paper Handover to COE (${esc(A.s.centreName)}) – all days${shTag(A)}`)}
  <table><tr>${["S. No.", "Date", "Shift", "Course code", "Course Name", "Received from COE", "Issued", "Unused", "Received back", "Sent with Answersheets", "In file for COE", "Submitted to COE"].map(th).join("")}</tr>
  ${Q.map((q, i) => `<tr>${td(i + 1)}${td(q.date)}${td(SHIFT_TIME[q.sh])}${td(q.code)}${td(q.name, "")}${td(q.received)}${td(q.issued)}${td(q.unused)}${td(q.back)}${td(q.sent)}${td(q.file)}${td(q.submitted)}</tr>`).join("")}
  <tr class="tot"><td colspan="5">Total</td>${["received", "issued", "unused", "back", "sent", "file", "submitted"].map((k) => td(sum(Q.map((q) => q[k])))).join("")}</tr></table>`;
}
export const sumQPRegister = _sumQPRegister;   // Summary (all days): both shifts together

function _sumQPPerforma(A) {
  const Q = qpAll(A);
  return `<h1>AMITY UNIVERSITY PUNJAB</h1><h2>EXAMINATION – ${esc(String(A.s.examName).toUpperCase())}</h2><div class="meta">QUESTION PAPER PERFORMA – ${esc(A.s.centreName)} – all days${shTag(A)}</div>
  <table><tr><th rowspan="2">DATE/SESSION</th><th rowspan="2">TIME</th><th rowspan="2">SUBJECT CODE</th><th rowspan="2">PAPER ID</th><th colspan="3">DETAIL OF QUESTION PAPERS IN NUMBERS</th><th rowspan="2">REMARKS</th></tr><tr><th>TOTAL</th><th>USED</th><th>BALANCE</th></tr>
  ${Q.map((q) => `<tr>${td(`${q.date} / ${SHIFT_NAME[q.sh]}`)}${td(SHIFT_TIME[q.sh])}${td(q.code)}${td(q.paperId)}${td(q.received)}${td(q.issued)}${td(q.unused)}${td(q.remarks, "")}</tr>`).join("")}</table>
  ${sig("Sign Centre Suptt", "Sign Dy. Suptt.", "Sign Question paper coordinator")}`;
}
export const sumQPPerforma = _sumQPPerforma;   // Summary (all days): both shifts together

function _sumConsumption(A) {
  const B = A.boxes.filter((b) => b.sheets);
  const rec = sum(B.map((b) => b.sheets));
  const minF = B.length ? Math.min(...B.map((b) => b.serial_from)) : "", maxT = B.length ? Math.max(...B.map((b) => b.serial_to)) : "";
  const mk = (shifts) => A.models.flatMap((m) => shifts.filter((sh) => m.shifts[sh].codes.length).map((sh) => {
    const S = m.shifts[sh]; const as = S.as.filter((r) => r.totalIssued || r.students);
    const froms = as.map((r) => r.from).filter(Boolean), tos = as.map((r) => r.to).filter(Boolean);
    const g = (f) => sum(as.map(f));
    return { date: m.date, sh, cand: S.totals.atCentre, issued: g((r) => r.totalIssued + r.lists.replacement.count + r.lists.ufm.count), used: g((r) => r.net),
      from: froms.length ? Math.min(...froms) : "", to: tos.length ? Math.max(...tos) : "", blank: g((r) => r.lists.blank.count), dmg: g((r) => r.lists.damaged.count),
      repl: g((r) => r.lists.replacement.count), ufm: g((r) => r.lists.ufm.count), sep: g((r) => r.lists.separate.count), miss: g((r) => (r.missingInSeries ? r.missingInSeries.count : 0)),
      absent: S.abs.filter((a) => a.type === "Absent").length, ufmCases: S.abs.filter((a) => a.type === "UFM").length };
  }));
  const rows = mk(SH(A)), all = mk(SHIFTS);
  const used = sum(rows.map((r) => r.used)), dmg = sum(rows.map((r) => r.dmg));
  // the stock left is always after ALL sessions (both shifts), also in a shift section
  const boxDmg = sum(A.boxes.map((b) => b.damagedCount || 0));   // found damaged when the boxes were opened (never issued)
  const usedAll = sum(all.map((r) => r.used)), dmgAll = sum(all.map((r) => r.dmg)) + boxDmg;
  const rem = (r) => [r.blank && `Unused (blank): ${r.blank}`, r.dmg && `Damaged/cancelled: ${r.dmg}`, r.repl && `Replacement issued: ${r.repl}`, r.ufm && `UFM/other use sheets: ${r.ufm}`,
    r.absent && `Absent: ${r.absent}`, r.ufmCases && `UFM cases: ${r.ufmCases}`, r.sep && `Separate (non-series) sheets: ${r.sep}`, r.miss && `Missing / damaged in box (skipped in series): ${r.miss}`].filter(Boolean).join("; ");
  return `<h1>Amity University Punjab, Mohali</h1><h2>Performa For Daily Consumption of Answer-Books (36 Pages)</h2><div class="meta">Exam Centre: ${esc(A.s.centreName)} &nbsp; Examination:- ${esc(A.s.examName)}${shTag(A)}</div>
  <table><tr><th rowspan="2">Date</th><th rowspan="2">Session</th><th colspan="3">Answer-Books Received</th><th rowspan="2">No of candidates in the session</th><th rowspan="2">No. of Sheets Issued</th><th colspan="3">Answer-Books Consumed</th>
    <th rowspan="2">Balance / Damage / Missing if any</th><th rowspan="2">Signature of the Coordinator</th><th rowspan="2">Signature of the Centre Superintendent</th><th rowspan="2">Remarks</th></tr>
    <tr><th>No.</th><th>Serial From</th><th>To</th><th>No.</th><th>Serial From</th><th>To</th></tr>
  <tr>${td("Received")}${td("Lot")}${td(rec)}${td(minF)}${td(maxT)}<td colspan="9" class="c">NA</td></tr>
  ${rows.map((r) => `<tr>${td(r.date)}${td(r.sh)}<td></td><td></td><td></td>${td(r.cand)}${td(r.issued)}${td(r.used)}${td(r.from)}${td(r.to)}${td(r.blank + r.dmg)}<td></td><td></td>${td(rem(r), "")}</tr>`).join("")}
  <tr class="tot"><td colspan="5">Total</td>${td(sum(rows.map((r) => r.cand)))}${td(sum(rows.map((r) => r.issued)))}${td(used)}<td></td><td></td>${td(sum(rows.map((r) => r.blank + r.dmg)))}<td colspan="3">${A.only ? `${SHIFT_NAME[A.only]} consumption = ${used}; remaining sheets after all sessions (both shifts) = ${rec - usedAll - dmgAll} + ${dmgAll} damaged` : `Total consumption = ${used}; remaining sheets = ${rec - used - dmg - boxDmg} + ${dmg + boxDmg} damaged${boxDmg ? ` (incl. ${boxDmg} found damaged in boxes)` : ""}`}</td></tr></table>
  <p class="note">Note- One copy of this performa duly filled in should be sent to the Controller of Examination at the end of examination. Balance and damaged sheets to be deposited to the Controller of Examination at the end of examination.</p>`;
}
export const sumConsumption = _sumConsumption;   // Summary (all days): both shifts together

function _sumIssueRegister(A) {
  const rows = A.models.flatMap((m) => SH(A).flatMap((sh) => m.shifts[sh].as.filter((r) => r.totalIssued || r.students).map((r) => ({ date: m.date, sh, ...r }))));
  const bad = rows.filter((r) => r.crossDay && r.crossDay.length).length;
  return `${sheet(A.s, `OMR / Answer Sheet Issue Register – room-wise, ${esc(A.label || "all days")}${shTag(A)} (${esc(A.s.centreName)})`)}
  <p class="note"><b>${bad ? `⚠ ${bad} room entries share serial numbers with another day – see the last column.` : "✔ No serial number is repeated on different days."}</b></p>
  <table><tr>${["S. No.", "Date", "Shift", "Room", "Students", "Series From – To", "Separate", "Total Issued", "Blank Returned", "Damaged", "Replacement", "UFM / other", "Net Used", "Repeated on another day"].map(th).join("")}</tr>
  ${rows.map((r, i) => `<tr>${td(i + 1)}${td(r.date)}${td(r.sh)}${td(r.room)}${td(r.students)}${td(r.from ? `${r.from} – ${r.to}` : "")}${td(listTxt(r.lists.separate), "")}${td(r.totalIssued)}
    ${td(blankTxt(r), "")}${td(listTxt(r.lists.damaged), "")}${td(listTxt(r.lists.replacement), "")}${td(listTxt(r.lists.ufm), "")}${td(r.net)}${td((r.crossDay || []).join(", "), "")}</tr>`).join("")}</table>`;
}
export const sumIssueRegister = _sumIssueRegister;   // Summary (all days): both shifts together

export function sumBoxes(A) {
  const B = A.boxes;
  return `${sheet(A.s, `Answer Sheet (OMR) Box Balance – ${esc(A.s.centreName)}`)}
  <table><tr>${["Box No.", "Date Received", "Serial From", "Serial To", "Missing in box", "Sheets", "Damaged in box", "Issued (all days)", "Blank Returned", "Net Consumed", "Balance (usable)", "Check"].map(th).join("")}</tr>
  ${B.map((b) => `<tr>${td("Box " + b.box_no)}${td(b.received_on)}${td(b.serial_from)}${td(b.serial_to)}${td(b.missing || "", "")}${td(b.sheets)}${td(b.damaged ? `${b.damagedCount} (${b.damaged})` : "", "")}${td(b.issued)}${td(b.blank)}${td(b.net)}${td(b.balance)}${td(b.balance < 0 ? "Over-issued – check serials" : b.balance === 0 ? "Fully used" : "OK")}</tr>`).join("")}
  <tr class="tot"><td colspan="5">Total (${B.length} boxes)</td>${["sheets", "damagedCount", "issued", "blank", "net", "balance"].map((k) => td(sum(B.map((b) => b[k] || 0)))).join("")}<td></td></tr></table>
  ${sum(B.map((b) => b.damagedCount || 0)) ? `<p class="note">Damaged in box = sheets found damaged when the box was opened. They were never issued and are deposited with the damaged sheets to the Controller of Examination.</p>` : ""}`;
}

function _sumForwarding(A) {
  const rows = [];
  for (const m of A.models) for (const sh of SH(A)) {
    const S = m.shifts[sh]; const g = {};
    for (const r of S.recv) { const k = r.course + "|" + r.program + "|" + r.type; g[k] = g[k] || { course: r.course, program: r.program, type: r.type, total: 0, absent: 0, present: 0, umc: 0, received: 0 };
      for (const f of ["total", "absent", "present", "umc"]) g[k][f] += r[f]; g[k].received += r.received || 0; g[k].extra = (g[k].extra || 0) + (r.extra || 0); }
    Object.values(g).sort((a, b) => a.course.localeCompare(b.course)).forEach((x) => rows.push({ date: m.date, sh, name: (S.qp.find((q) => q.code === x.course) || {}).name || "", ...x }));
  }
  return `${sheet(A.s, `Answer Sheet Forwarding Memo – course-code-wise and program-wise${A.label ? " – " + esc(A.label) : ""}${shTag(A)} (${esc(A.s.centreName)})`)}
  <table><tr>${["S. No.", "Date", "Shift", "Course Code", "Course Name", "Program", "Regular / Back", "Total Students", "Absent", "Present", "UMC", "Answer Sheets Forwarded"].map(th).join("")}</tr>
  ${rows.map((r, i) => `<tr>${td(i + 1)}${td(r.date)}${td(SHIFT_TIME[r.sh])}${td(r.course)}${td(r.name, "")}${td(r.program, "")}${td(r.type)}${td(r.total)}${td(r.absent)}${td(r.present)}${td(r.umc)}${td(r.extra ? `${r.received} (incl. ${r.extra} UFM)` : r.received)}</tr>`).join("")}
  <tr class="tot"><td colspan="7">Total</td>${["total", "absent", "present", "umc", "received"].map((k) => td(sum(rows.map((r) => r[k])))).join("")}</tr></table>
  ${sig("Forwarded by (Centre Superintendent)", "Received by", "Date")}`;
}
export const sumForwarding = _sumForwarding;   // Summary (all days): both shifts together

function _sumAbsentees(A) {
  const rows = A.models.flatMap((m) => SH(A).flatMap((sh) => m.shifts[sh].abs.map((a) => ({ date: m.date, ...a }))));
  return `${sheet(A.s, `Absentee and UFM Record – ${esc(A.s.centreName)} – all days${shTag(A)}`)}<p class="note">Absent: ${rows.filter((r) => r.type === "Absent").length} &nbsp; UFM: ${rows.filter((r) => r.type === "UFM").length}</p>
  <table><tr>${["S. No.", "Date", "Shift", "Type", "Enrollment No.", "Student Name", "Programme", "Course Code", "Room", "OMR Serial (UFM)", "Remarks"].map(th).join("")}</tr>
  ${rows.map((a, i) => `<tr>${td(i + 1)}${td(a.date)}${td(a.shift)}${td(a.type)}${td(a.enrollment)}${td(a.student_name, "")}${td(a.program, "")}${td(a.course_code)}${td(a.room)}${td(a.type === "UFM" ? ufmTxt(a) : "")}${td(a.remarks, "")}</tr>`).join("")}</table>`;
}
export const sumAbsentees = _sumAbsentees;   // Summary (all days): both shifts together

function _sumDuties(A) {
  const map = {};
  for (const m of A.models) for (const sh of SH(A)) for (const [room, list] of Object.entries(m.shifts[sh].inv)) for (const x of list) {
    const k = x.staff_code || x.staff_name; if (!k) continue;
    const e = map[k] = map[k] || { code: x.staff_code, name: x.staff ? x.staff.name : x.staff_name, dept: x.staff ? x.staff.department : "", M: 0, E: 0, dates: [] };
    e[sh] += 1; if (!e.dates.includes(m.date)) e.dates.push(m.date);
  }
  const rows = Object.values(map).sort((a, b) => a.name.localeCompare(b.name));
  return `${sheet(A.s, `Invigilator Duty Summary – ${esc(A.s.centreName)} – ${esc(A.s.examName)}${shTag(A)}`)}<p class="note">Total duties: ${sum(rows.map((r) => r.M + r.E))} · different invigilators: ${rows.length}</p>
  <table><tr>${["S. No.", "Emp Code", "Invigilator Name", "Department", "Morning duties", "Evening duties", "Total duties", "Dates"].map(th).join("")}</tr>
  ${rows.map((r, i) => `<tr>${td(i + 1)}${td(r.code)}${td(r.name, "")}${td(r.dept, "")}${td(r.M)}${td(r.E)}${td(r.M + r.E)}${td(r.dates.join(", "), "")}</tr>`).join("")}</table>`;
}
export const sumDuties = _sumDuties;   // Summary (all days): both shifts together

// course code → programme → Regular / Back: answer sheets received, all rooms added together
export function courseWise(c) {
  // course → programme → Regular / Back → room (one line per room; programme and Regular / Back merged over their rooms)
  return shifts(c.m, (sh, S) => {
    const by = {};
    for (const r of S.recv) {
      const C = by[r.course] = by[r.course] || { course: r.course, name: (S.qp.find((q) => q.code === r.course) || {}).name || "", groups: {} };
      const k = r.program + "|" + r.type;
      (C.groups[k] = C.groups[k] || { program: r.program, type: r.type, rooms: [] }).rooms.push(r);
    }
    const F = ["total", "absent", "present", "umc", "received", "extra"];
    const tot = (rows) => Object.fromEntries(F.map((f) => [f, sum(rows.map((x) => x[f] || 0))]));
    const rec = (x) => `${x.received}${x.extra ? ` (incl. ${x.extra} UFM)` : ""}`;
    const nums = (x) => `${td(x.total)}${td(x.absent)}${td(x.present)}${td(x.umc)}${td(rec(x))}`;
    const order = S.rooms;
    let n = 0, body = "";
    for (const C of Object.values(by).sort((a, b) => a.course.localeCompare(b.course))) {
      const groups = Object.values(C.groups).sort((a, b) => a.program.localeCompare(b.program) || b.type.localeCompare(a.type));
      groups.forEach((g) => g.rooms.sort((a, b) => (order.indexOf(a.room) + 1 || 999) - (order.indexOf(b.room) + 1 || 999) || a.room.localeCompare(b.room)));
      const gLines = (g) => g.rooms.length + (g.rooms.length > 1 ? 1 : 0);          // rooms + subtotal line
      const progs = {}; groups.forEach((g) => (progs[g.program] = (progs[g.program] || 0) + gLines(g)));
      const cLines = groups.reduce((a, g) => a + gLines(g), 0) + 1;                   // + course total
      let firstC = true, lastProg = null;
      for (const g of groups) {
        g.rooms.forEach((r, i) => {
          body += `<tr>${firstC ? `<td class="c" rowspan="${cLines}">${++n}</td><td class="c" rowspan="${cLines}"><b>${esc(C.course)}</b></td><td rowspan="${cLines}">${esc(C.name)}</td>` : ""}`
            + `${g.program !== lastProg ? `<td rowspan="${progs[g.program]}">${esc(g.program)}</td>` : ""}${i === 0 ? `<td class="c" rowspan="${gLines(g)}">${esc(g.type)}</td>` : ""}`
            + `<td class="c">${esc(r.room)}</td>${nums(r)}</tr>`;
          firstC = false; lastProg = g.program;
        });
        if (g.rooms.length > 1) body += `<tr class="sub"><td class="c"><i>Subtotal</i></td>${nums(tot(g.rooms))}</tr>`;
      }
      body += `<tr class="tot"><td colspan="3">Total ${esc(C.course)}</td>${nums(tot(groups.flatMap((g) => g.rooms)))}</tr>`;
    }
    const all = S.recv; const T = tot(all);
    return `${sheet(c.s, `Course-wise Answer Sheets Received – Centre: ${esc(c.s.centreName)} – ${c.date} – ${SHIFT_NAME[sh]} (${SHIFT_TIME[sh]})`)}
    <table><tr>${["S. No.", "Course Code", "Course Name", "Programme", "Regular / Back", "Room", "Total Students", "Absent", "Present", "UMC", "Answer Sheets Received"].map(th).join("")}</tr>${body}
    <tr class="tot"><td colspan="6">Grand Total</td>${nums(T)}</tr></table>
    ${T.extra ? `<p class="note">“incl. n UFM” = the count includes extra sheets given to UFM students against the seized sheets.</p>` : ""}
    ${sig("Answer Sheet Coordinator", "Centre Superintendent")}`;
  });
}
