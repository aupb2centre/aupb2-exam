// AUPB2 – all calculations for one exam day (both shifts). Pure functions: easy to test.
import { parseList, seriesTo, boxesText, overlapLen } from "./serials.js?v=20122026";

export const SHIFTS = ["M", "E"];
export const SHIFT_NAME = { M: "Morning", E: "Evening" };
export const SHIFT_TIME = { M: "10:00 am to 1:00 pm", E: "2:00 pm to 5:00 pm" };
const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
const sum = (a) => a.reduce((s, x) => s + (Number(x) || 0), 0);

// enrollment inside a seating range (same length → text comparison works for these IDs)
export function inRange(e, from, to) {
  e = String(e || "").trim().toUpperCase(); from = String(from || "").toUpperCase(); to = String(to || "").toUpperCase();
  if (!e || !from) return false;
  if (e.length === from.length && e.length === to.length) return e >= from && e <= to;
  return e === from || e === to;
}
// programme names differ between the datesheet ("B.Tech Computer Science & Engineering (Artificial Intelligence …)")
// and the seating plan ("B.Tech CSE (AI & ML)"): words and initials in common
const STOP = new Set(["and", "of", "with", "in", "the", "for", "hons", "honours", "h"]);
const words = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((w) => w && !STOP.has(w));
export function progScore(dsProg, seatProg) {
  const w = words(dsProg); const have = new Map(w.map((x) => [x, 1]));
  for (let n = 2; n <= 5; n++) for (let i = 0; i + n <= w.length; i++) { const a = w.slice(i, i + n).map((x) => x[0]).join(""); if (!have.has(a)) have.set(a, n); }  // initials: cse = 3 words
  const sw = words(seatProg); if (!sw.length || !w.length) return 0;
  // 1st: share of the seating name's words found in the student's programme (a word like "Data" that is not there counts against);
  // 2nd: how much of the student's programme the seating name covers – "B.Tech (CSE)" must not tie with "… (Cyber Security)"
  const hit = sw.filter((x) => have.has(x));
  const cover = Math.min(1, hit.reduce((a, x) => a + have.get(x), 0) / w.length);
  return hit.length / sw.length + 0.1 * cover;
}
const isBack = (t) => /back|auto|re-?appear|supp/i.test(String(t || ""));
// the seating-plan row of a student: enrollment inside the row's range, same course as the datesheet,
// Regular / Back as in the datesheet (ExamType "Auto" = back paper), then the closest programme name.
// st = the student's datesheet row (or null). Returns { row, sure } or null.
export function matchSeating(enrollment, allocs, st) {
  // the datesheet's course decides; if none of our rooms seats that course, the student is not in our seating plan
  const cand = st && st.course_code ? allocs.filter((a) => a.course_code === st.course_code) : allocs;
  if (!cand.length) return null;
  const inR = cand.filter((a) => inRange(enrollment, a.enrol_from, a.enrol_to));
  let pool = inR.length ? inR : st ? cand : [];
  if (!pool.length) return null;
  if (st && st.status) { const want = isBack(st.status); const t = pool.filter((a) => isBack(a.exam_type) === want); if (t.length) pool = t; }
  if (pool.length > 1 && st && st.program) {
    const exact = pool.filter((a) => (a.program || "").trim().toLowerCase() === st.program.trim().toLowerCase());
    pool = exact.length ? exact : pool.slice().sort((x, y) => progScore(st.program, y.program) - progScore(st.program, x.program));
  }
  return { row: pool[0], sure: inR.length > 0 && new Set(pool.map((a) => a.room + "|" + a.program)).size === 1 };
}
export function locateStudent(enrollment, course, allocs) {
  const hits = allocs.filter((a) => (!course || a.course_code === course) && inRange(enrollment, a.enrol_from, a.enrol_to));
  return hits.length === 1 ? hits[0] : hits[0] || null;
}

// rooms of one shift: ticked on Day Setup (days.rooms = {M:[..], E:[..]}; an old plain list counts for both shifts),
// otherwise the rooms that have students in that shift's seating plan. Order = room list order.
// serials written on the Absentees & UFM page:
//   Absent: omr_serial = blank sheet returned
//   UFM:    omr_serial = the student's sheet seized, new_serial = the sheet given against it (an extra sheet issued)
export function absSerials(absentees, sh, room, type) {
  const f = type === "UFM" ? "new_serial" : "omr_serial";
  return absentees.filter((a) => a.shift === sh && a.room === room && a.type === type && String(a[f] || "").trim()).map((a) => String(a[f]).trim()).join(", ");
}
// union of a typed serial list and the serials coming from the Absentees page (a serial typed in both places counts once)
function mergeLists(typedText, autoText) {
  const a = parseList(typedText), b = parseList(autoText);
  const iv = a.intervals.concat(b.intervals).sort((x, y) => x.from - y.from);
  const out = [];
  for (const x of iv) { const l = out[out.length - 1]; if (l && x.from <= l.to + 1) l.to = Math.max(l.to, x.to); else out.push({ ...x }); }
  return { intervals: out, count: out.reduce((n, x) => n + x.to - x.from + 1, 0), bad: a.bad.concat(b.bad), auto: autoText, autoCount: b.count };
}

// interval helpers
function unionIv(list) { const o = []; list.slice().sort((x, y) => x.from - y.from).forEach((x) => { const l = o[o.length - 1]; if (l && x.from <= l.to + 1) l.to = Math.max(l.to, x.to); else o.push({ from: x.from, to: x.to }); }); return o; }
function intersectIv(a, b) { const o = []; for (const x of a) for (const y of b) { const f = Math.max(x.from, y.from), t = Math.min(x.to, y.to); if (f <= t) o.push({ from: f, to: t }); } return unionIv(o); }
export function subtractIv(a, b) {
  let out = a.map((x) => ({ from: x.from, to: x.to }));
  for (const y of b) out = out.flatMap((x) => (y.to < x.from || y.from > x.to ? [x] : [...(y.from > x.from ? [{ from: x.from, to: y.from - 1 }] : []), ...(y.to < x.to ? [{ from: y.to + 1, to: x.to }] : [])]));
  return out;
}
const cnt = (L) => L.reduce((n, x) => n + x.to - x.from + 1, 0);
function withIv(L, iv) { return { ...L, intervals: iv, count: cnt(iv) }; }
// exam type (Regular / Back Paper) of an absentee: from the seating-plan row whose enrollment range holds the student
export function absExamType(a, allocs) {
  if (a.exam_type) return /back/i.test(a.exam_type) ? "Back Paper" : "Regular";   // stored with the entry (datesheet / seating plan / typed)
  const same = allocs.filter((x) => x.shift === a.shift && x.room === a.room && x.course_code === a.course_code && (x.program || "") === (a.program || ""));
  const hit = same.find((x) => inRange(a.enrollment, x.enrol_from, x.enrol_to));
  if (hit) return hit.exam_type || "Regular";
  const types = [...new Set(same.map((x) => x.exam_type || "Regular"))];
  return types.length === 1 ? types[0] : "Regular";
}

// rooms of one shift: automatically every room that has students in that shift's seating plan or invigilators in its duty chart
// (both PDFs are already filtered to our rooms). Order = room list order. No manual ticking, so no mistakes.
export function roomsUsedFor(day, masterRooms, allocations, sh, invigilations = []) {
  const order = masterRooms.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)).map((r) => r.name);
  const set = new Set(allocations.filter((a) => a.shift === sh && (Number(a.students) || 0) > 0).map((a) => a.room)
    .concat(invigilations.filter((i) => i.shift === sh).map((i) => i.room)).filter(Boolean));
  return order.filter((r) => set.has(r)).concat([...set].filter((r) => !order.includes(r)).sort());
}

export function buildDay(d) {
  const roomsBy = Object.fromEntries(SHIFTS.map((sh) => [sh, roomsUsedFor(d.day, d.masterRooms, d.allocations, sh, d.invigilations || [])]));
  const order = d.masterRooms.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)).map((r) => r.name);
  const all = new Set([...roomsBy.M, ...roomsBy.E]);
  const roomsUsed = order.filter((r) => all.has(r)).concat([...all].filter((r) => !order.includes(r)));   // both shifts together
  const capacity = Object.fromEntries(d.masterRooms.map((r) => [r.name, Number(r.capacity) || 0]));
  const res = { date: d.date, roomsUsed, shifts: {}, problems: [] };
  const issuedAll = [];   // for overlap checks: {date, shift, room, kind, from, to}

  for (const sh of SHIFTS) {
    const rooms = roomsBy[sh];
    const allocs = d.allocations.filter((a) => a.shift === sh);
    const codes = [...new Set(allocs.map((a) => a.course_code))].sort();
    const courseInfo = Object.fromEntries(d.courses.filter((c) => c.shift === sh).map((c) => [c.code, c]));
    const matrix = {}; const roomStudents = {};
    for (const a of allocs) {
      matrix[a.course_code] = matrix[a.course_code] || {};
      matrix[a.course_code][a.room] = (matrix[a.course_code][a.room] || 0) + (Number(a.students) || 0);
      roomStudents[a.room] = (roomStudents[a.room] || 0) + (Number(a.students) || 0);
    }
    // ---------- question papers
    const qp = codes.map((code) => {
      const e = d.qp.find((q) => q.shift === sh && q.course_code === code) || {};
      const atCentre = sum(Object.values(matrix[code] || {}));
      const received = num(e.received), back = num(e.received_back);
      const r = { code, name: (courseInfo[code] || {}).name || "", strength: (courseInfo[code] || {}).total ?? null, atCentre,
        rooms: matrix[code] || {}, received, back, paperId: e.paper_id || "", remarks: e.remarks || "", issued: atCentre,
        unused: null, sent: null, file: null, submitted: null, status: "" };
      if (received !== null) {
        r.unused = received - atCentre;
        const avail = Math.max(0, r.unused + (back || 0));
        r.sent = Math.min(5, avail); r.file = Math.min(4, Math.max(0, avail - r.sent));   // up to 4 copies are kept in the file for COE
        r.submitted = avail - r.sent - r.file;
      }
      r.status = received === null ? "Enter QP received" : received < atCentre ? `QP short: ${atCentre - received}` : !r.paperId ? "Enter Paper ID" : "OK";
      if (!courseInfo[code] && Object.keys(courseInfo).length) r.status = "Not in datesheet – check code";   // only when a datesheet was imported
      return r;
    });
    // ---------- answer sheets
    const as = rooms.map((room) => {
      const e = d.as.find((x) => x.shift === sh && x.room === room) || {};
      const from = num(e.series_from), to = seriesTo(from, num(e.series_to));
      const r = { room, students: roomStudents[room] || 0, capacity: capacity[room] || 0, from, to, raw: e,
        seriesCount: 0, seriesBad: false, lists: {}, status: "", issued: [] };
      // sheets found missing or damaged when a box was opened (Answer Sheet Boxes → Missing / Damaged serial nos.) are skipped: not counted, not issued
      const missAll = unionIv((d.boxes || []).flatMap((b) => parseList(b.missing).intervals.concat(parseList(b.damaged).intervals)));
      r.missingInSeries = { intervals: [], count: 0 };
      if (from && to) { if (to >= from) { const mi = intersectIv([{ from, to }], missAll); r.missingInSeries = { intervals: mi, count: cnt(mi) };
        r.seriesCount = to - from + 1 - cnt(mi); subtractIv([{ from, to }], mi).forEach((iv) => r.issued.push({ ...iv, kind: "series" })); } else r.seriesBad = true; }
      for (const k of ["separate", "damaged", "replacement"]) r.lists[k] = parseList(e[k]);
      r.lists.blank = mergeLists(e.blank, absSerials(d.absentees, sh, room, "Absent"));
      r.lists.ufm = mergeLists(e.ufm, absSerials(d.absentees, sh, room, "UFM"));
      r.ufmPairs = d.absentees.filter((a) => a.shift === sh && a.room === room && a.type === "UFM")
        .map((a) => ({ enrollment: a.enrollment, seized: String(a.omr_serial || "").trim(), given: String(a.new_serial || "").trim() }));
      // a blank sheet returned in this room and then given again (to a UFM student or as a replacement) is not unused any more,
      // and it is not an extra sheet either (it was already issued to this room)
      const reU = intersectIv(r.lists.blank.intervals, r.lists.ufm.intervals), reR = intersectIv(subtractIv(r.lists.blank.intervals, reU), r.lists.replacement.intervals);
      r.reused = { intervals: unionIv(reU.concat(reR)), count: cnt(reU) + cnt(reR) }; r.reusedRepl = cnt(reR);
      r.reuseList = [];   // where each re-issued blank sheet went: {iv, to, sh, kind}
      if (reU.length) r.reuseList.push({ iv: reU, to: room, sh, kind: "ufm" });
      if (reR.length) r.reuseList.push({ iv: reR, to: room, sh, kind: "replacement" });
      r.lists.blankAll = r.lists.blank;
      // every sheet handed out in this room as replacement / new sheet to a UFM student (also returned blanks given again) – for the invigilator record
      r.lists.replacementGiven = r.lists.replacement; r.lists.ufmGiven = r.lists.ufm;
      r.lists.blank = withIv(r.lists.blank, subtractIv(r.lists.blank.intervals, r.reused.intervals));
      r.lists.ufm = withIv(r.lists.ufm, subtractIv(r.lists.ufm.intervals, reU));
      r.lists.replacement = withIv(r.lists.replacement, subtractIv(r.lists.replacement.intervals, reR));
      r.lists.separate.intervals.forEach((iv) => r.issued.push({ ...iv, kind: "separate" }));
      r.totalIssued = r.seriesCount + r.lists.separate.count;
      r.seriesBoxes = r.seriesCount ? boxesText([{ from, to }], d.boxes) + (r.missingInSeries.count ? ` · missing / damaged in box (skipped): ${r.missingInSeries.intervals.map((iv) => (iv.from === iv.to ? iv.from : iv.from + "-" + iv.to)).join(", ")}` : "") : "";
      r.separateBoxes = r.lists.separate.count ? boxesText(r.lists.separate.intervals, d.boxes) : "";
      r.reusedTo = []; r.reusedFrom = [];
      return r;   // finished after both shifts are known (re-issued blank sheets can move between rooms)
    });
    // ---------- invigilators
    const inv = Object.fromEntries([...new Set(rooms.concat(d.invigilations.filter((i) => i.shift === sh).map((i) => i.room)))].map((room) => [room, d.invigilations.filter((i) => i.shift === sh && i.room === room)
      .sort((a, b) => (a.slot || 0) - (b.slot || 0)).map((i) => ({ ...i, staff: d.staff.find((s) => s.code === i.staff_code) || null }))]));
    // ---------- absentees
    const abs = d.absentees.filter((a) => a.shift === sh);
    // ---------- receiving (room × course × program, from the seating plan)
    const groups = {};
    for (const a of allocs) {
      const type = a.exam_type || "Regular";
      const k = [a.room, a.course_code, a.program || "", type].join("|");
      groups[k] = groups[k] || { room: a.room, course: a.course_code, program: a.program || "", type, total: 0 };
      groups[k].total += Number(a.students) || 0;
    }
    const absT = abs.map((x) => ({ ...x, examType: absExamType(x, allocs) }));
    const roomOrder = (rm) => { const i = rooms.indexOf(rm); return i < 0 ? 999 : i; };
    const recv = Object.values(groups).sort((a, b) => roomOrder(a.room) - roomOrder(b.room) || a.course.localeCompare(b.course) || a.program.localeCompare(b.program) || a.type.localeCompare(b.type) * -1)
      .map((g, i, all) => {
        const same = (x) => x.room === g.room && x.course_code === g.course && (x.program || "") === g.program && x.examType === g.type;
        const absList = absT.filter((x) => x.type === "Absent" && same(x));
        const absent = absList.length;
        const umc = absT.filter((x) => x.type === "UFM" && same(x)).length;
        const onlyType = all.filter((y) => y.room === g.room && y.course === g.course && y.program === g.program).length === 1;
        const e = d.receiving.find((x) => x.shift === sh && x.room === g.room && x.course_code === g.course && (x.program || "") === g.program && (x.exam_type || "") === g.type)
          || (onlyType ? d.receiving.find((x) => x.shift === sh && x.room === g.room && x.course_code === g.course && (x.program || "") === g.program && !x.exam_type) : null) || {};
        const typed = num(e.received), present = g.total - absent;
        // extra sheets given to this row's UFM students (new sheet against the seized one)
        const extra = sum(absT.filter((x) => x.type === "UFM" && same(x)).map((x) => parseList(x.new_serial).count));
        // blank sheets returned: the absentees of this row; serials not tied to an absentee go on the room's first row
        const own = parseList(absList.map((x) => x.omr_serial).filter(Boolean).join(", "));
        const firstOfRoom = !all.slice(0, i).some((y) => y.room === g.room);
        const tied = parseList(absT.filter((x) => x.type === "Absent" && x.room === g.room).map((x) => x.omr_serial).filter(Boolean).join(", ")).intervals;
        // received: filled automatically as present + UFM extra; a number typed by the coordinator replaces it
        const received = typed === null ? present + extra : typed;
        return { ...g, absent, umc, present, received, typed, auto: typed === null, extra, returned: own, absRolls: absList.map((x) => x.enrollment), firstOfRoom, tied,
          expected: present + extra,
          status: received !== present + extra ? (extra ? `Received ≠ present + UFM extra (${present} + ${extra})` : "Received ≠ present") : "OK" };
      });
    // absentees that fit no seating row (room × course × programme) would be lost from the receiving counts
    const absUnmatched = absT.filter((x) => !recv.some((g) => x.room === g.room && x.course_code === g.course && (x.program || "") === g.program && x.examType === g.type));
    // the same student entered twice
    const seen = {}; const absDup = absT.filter((x) => (seen[x.enrollment] = (seen[x.enrollment] || 0) + 1) > 1);
    res.shifts[sh] = { rooms, codes, qp, as, inv, abs, recv, roomStudents, capacity, absUnmatched, absDup, expected: d.courses.length ? d.courses.some((c) => c.shift === sh) : null,
      totals: { atCentre: sum(qp.map((q) => q.atCentre)), received: sum(qp.map((q) => q.received)), issued: sum(qp.map((q) => q.issued)),
        unused: sum(qp.map((q) => q.unused)), back: sum(qp.map((q) => q.back)), sent: sum(qp.map((q) => q.sent)),
        file: sum(qp.map((q) => q.file)), submitted: sum(qp.map((q) => q.submitted)) } };
  }

  // ---------- blank sheets returned in one room and given again in another room (same day)
  const fmt = (L) => L.map((x) => (x.from === x.to ? String(x.from) : `${x.from}-${x.to}`)).join(", ");
  const allAS = SHIFTS.flatMap((sh) => res.shifts[sh].as.map((r) => ({ sh, r })));
  for (const { sh, r } of allAS) for (const k of ["ufm", "replacement"]) for (const { sh: sh2, r: x } of allAS) {
    if (x === r || !r.lists[k].count || !x.lists.blank.count) continue;
    const ov = intersectIv(r.lists[k].intervals, x.lists.blank.intervals); if (!ov.length) continue;
    x.lists.blank = withIv(x.lists.blank, subtractIv(x.lists.blank.intervals, ov));
    x.reused = { intervals: unionIv(x.reused.intervals.concat(ov)), count: x.reused.count + cnt(ov) };
    x.reusedTo.push(`${fmt(ov)} → ${SHIFT_NAME[sh]} ${r.room}`);
    x.reuseList.push({ iv: ov, to: r.room, sh, kind: k });
    r.lists[k] = withIv(r.lists[k], subtractIv(r.lists[k].intervals, ov)); if (k === "replacement") r.reusedRepl += cnt(ov);
    r.reusedFrom.push(`${fmt(ov)} ← blank from ${SHIFT_NAME[sh2]} ${x.room}`);
  }
  for (const { sh, r } of allAS) {
    for (const k of ["replacement", "ufm"]) r.lists[k].intervals.forEach((iv) => r.issued.push({ ...iv, kind: k }));
    r.net = r.totalIssued + r.lists.replacement.count + r.lists.ufm.count - r.lists.blank.count - r.lists.damaged.count;
    r.replacementBoxes = r.lists.replacement.count ? boxesText(r.lists.replacement.intervals, d.boxes) : "";
    const inIssued = (L) => sum(L.intervals.map((iv) => sum(r.issued.map((x) => overlapLen(iv, x)))));
    r.returnedOutside = inIssued(r.lists.blank) < r.lists.blank.count || inIssued(r.lists.damaged) < r.lists.damaged.count;
    // the seized UFM sheet must be one that was issued to this room
    r.seizedOutside = r.ufmPairs.some((u) => u.seized && sum(parseList(u.seized).intervals.map((iv) => sum(r.issued.filter((x) => x.kind !== "ufm").map((x) => overlapLen(iv, x))))) < parseList(u.seized).count);
    r.issued.forEach((iv) => issuedAll.push({ date: d.date, shift: sh, room: r.room, ...iv }));
  }
  // where returned blank sheets were given again: "1005 → UFM in LT-409"
  const notes = (L, list, sh0) => (list || []).flatMap((u) => { const ov = intersectIv(L.intervals, u.iv); return ov.length ? [`${fmt(ov)} issued to ${u.kind === "ufm" ? "UFM" : "replacement"} in ${u.to}${u.sh !== sh0 ? " (" + SHIFT_NAME[u.sh] + ")" : ""}`] : []; });
  for (const { sh, r } of allAS) r.blankNotes = notes(r.lists.blankAll, r.reuseList, sh);
  // receiving: each row shows its own absentees' sheets; sheets of a room not tied to an absentee are listed separately
  for (const sh of SHIFTS) {
    const S = res.shifts[sh]; S.recvUnlinked = [];
    for (const g of S.recv) { const ar = S.as.find((x) => x.room === g.room); g.reissue = ar ? notes(g.returned, ar.reuseList, sh) : []; }
    for (const ar of S.as) {
      const tied = (S.recv.find((g) => g.room === ar.room) || {}).tied || [];
      const iv = subtractIv(ar.lists.blankAll.intervals, tied);
      if (iv.length) { const L = { intervals: iv, count: cnt(iv) }; S.recvUnlinked.push({ room: ar.room, L, reissue: notes(L, ar.reuseList, sh) }); }
    }
  }

  // ---------- overlaps (same day and other days)
  const others = (d.otherIssued || []).filter((x) => x.date !== d.date);
  // a sheet returned blank in one room may be issued again elsewhere – that is not an overlap
  const blankOf = {}; for (const sh of SHIFTS) for (const r of res.shifts[sh].as) blankOf[sh + "|" + r.room] = (r.lists.blankAll || r.lists.blank).intervals;
  const ovFree = (iv, sh, room, x) => { const a = subtractIv([iv], blankOf[sh + "|" + room] || []), b = subtractIv([x], x.date === d.date ? blankOf[x.shift + "|" + x.room] || [] : []);
    return a.some((p) => b.some((q) => overlapLen(p, q) > 0)); };
  for (const sh of SHIFTS) for (const r of res.shifts[sh].as) {
    const clashes = [];
    for (const iv of r.issued) {
      for (const x of issuedAll) if (!(x.shift === sh && x.room === r.room && x.from === iv.from && x.to === iv.to && x.kind === iv.kind) && overlapLen(iv, x) > 0
        && (x.shift === sh && x.room === r.room || ovFree(iv, sh, r.room, x)))
        clashes.push(`${x.date === d.date ? "" : x.date + " "}${x.shift === "M" ? "Morning" : "Evening"} ${x.room}`);
      for (const x of others) if (overlapLen(iv, x) > 0 && ovFree(iv, sh, r.room, { ...x, date: x.date })) clashes.push(`${x.date} ${x.shift === "M" ? "Morning" : "Evening"} ${x.room}`);
    }
    r.clashes = [...new Set(clashes)];
    const L = r.lists; const any = r.from || r.to || Object.values(r.raw).some((v) => v) || L.blank.count || L.ufm.count;
    r.status = !r.students && !any ? ""
      : r.clashes.length ? "Serial overlap with " + r.clashes.join(", ")
      : r.seriesBad ? "Check From/To"
      : L.separate.bad.length ? "Check separate serial list" : L.replacement.bad.length ? "Check replacement serial list"
      : L.ufm.bad.length ? "Check UFM serial list" : L.blank.bad.length ? "Check blank serial list" : L.damaged.bad.length ? "Check damaged serial list"
      : r.returnedOutside ? "Returned/damaged serial not issued to this room"
      : r.seizedOutside ? "UFM seized sheet not issued to this room"
      : r.students && !r.totalIssued ? "Not issued"
      : r.totalIssued !== r.students ? `Issued (${r.totalIssued}) ≠ students (${r.students})`
      : L.damaged.count !== L.replacement.count + (r.reusedRepl || 0) ? "Replacement ≠ damaged" : "OK";
  }
  res.issuedAll = issuedAll;
  return res;
}

// what still needs doing (dashboard)
export function pending(day, model) {
  const out = [];
  if (!model) return out;
  for (const sh of SHIFTS) {
    const S = model.shifts[sh]; const n = SHIFT_NAME[sh];
    if (!S.codes.length) {
      // with a datesheet we know whether this shift has exams; without one, say it only as a question
      if (S.expected === true) out.push({ who: "mgr", sh, text: `${n}: no seating plan loaded` });
      else if (S.expected === null) out.push({ who: "mgr", sh, text: `${n}: no seating plan loaded (ignore if there is no ${n.toLowerCase()} exam)` });
      continue;
    }
    if (S.absUnmatched.length) out.push({ who: "as", sh, text: `${n}: ${S.absUnmatched.length} absentee/UFM entr${S.absUnmatched.length > 1 ? "ies do" : "y does"} not match the seating plan (room / course / programme) – not counted in receiving: ${S.absUnmatched.map((x) => x.enrollment).join(", ")}` });
    if (S.absDup.length) out.push({ who: "as", sh, text: `${n}: entered twice on Absentees & UFM: ${S.absDup.map((x) => x.enrollment).join(", ")}` });
    const qpMissing = S.qp.filter((q) => q.received === null).length;
    if (qpMissing) out.push({ who: "qp", sh, text: `${n}: QP received not entered for ${qpMissing} course(s)` });
    const pid = S.qp.filter((q) => !q.paperId).length;
    if (pid) out.push({ who: "qp", sh, text: `${n}: Paper ID missing for ${pid} course(s)` });
    const short = S.qp.filter((q) => /short/.test(q.status)).length;
    if (short) out.push({ who: "qp", sh, text: `${n}: ${short} course(s) with fewer question papers than students` });
    const noInv = S.rooms.filter((rm) => S.roomStudents[rm] && !(S.inv[rm] || []).length).length;
    if (noInv) out.push({ who: "mgr", sh, text: `${n}: ${noInv} room(s) without invigilators` });
    const asBad = S.as.filter((r) => r.status && r.status !== "OK");
    if (asBad.length) out.push({ who: "as", sh, text: `${n}: answer sheets – ${asBad.map((r) => r.room + " (" + r.status + ")").join("; ")}` });
    const rcv = S.recv.filter((r) => r.status !== "OK").length;
    if (rcv) out.push({ who: "as", sh, text: `${n}: receiving not complete / not matching for ${rcv} row(s)` });
  }
  if (day && !day.locked && !out.length) out.push({ who: "mgr", text: "Everything is complete – the day can be locked." });
  return out;
}
