// AUPB2 – all calculations for one exam day (both shifts). Pure functions: easy to test.
import { parseList, seriesTo, boxesText, overlapLen } from "./serials.js";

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
export function locateStudent(enrollment, course, allocs) {
  const hits = allocs.filter((a) => (!course || a.course_code === course) && inRange(enrollment, a.enrol_from, a.enrol_to));
  return hits.length === 1 ? hits[0] : hits[0] || null;
}

export function roomsUsedFor(day, masterRooms, allocations) {
  if (day && Array.isArray(day.rooms) && day.rooms.length) return day.rooms;
  const used = new Set(allocations.map((a) => a.room));
  const order = masterRooms.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)).map((r) => r.name);
  const extra = [...used].filter((r) => !order.includes(r)).sort();
  return order.filter((r) => used.has(r)).concat(extra);
}

export function buildDay(d) {
  const roomsUsed = roomsUsedFor(d.day, d.masterRooms, d.allocations);
  const capacity = Object.fromEntries(d.masterRooms.map((r) => [r.name, Number(r.capacity) || 0]));
  const res = { date: d.date, roomsUsed, shifts: {}, problems: [] };
  const issuedAll = [];   // for overlap checks: {date, shift, room, kind, from, to}

  for (const sh of SHIFTS) {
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
        r.sent = Math.min(5, avail); r.file = Math.min(2, Math.max(0, avail - r.sent)); r.submitted = avail - r.sent - r.file;
      }
      r.status = received === null ? "Enter QP received" : received < atCentre ? `QP short: ${atCentre - received}` : !r.paperId ? "Enter Paper ID" : "OK";
      if (!courseInfo[code] && Object.keys(courseInfo).length) r.status = "Not in datesheet – check code";   // only when a datesheet was imported
      return r;
    });
    // ---------- answer sheets
    const as = roomsUsed.map((room) => {
      const e = d.as.find((x) => x.shift === sh && x.room === room) || {};
      const from = num(e.series_from), to = seriesTo(from, num(e.series_to));
      const r = { room, students: roomStudents[room] || 0, capacity: capacity[room] || 0, from, to, raw: e,
        seriesCount: 0, seriesBad: false, lists: {}, status: "", issued: [] };
      if (from && to) { if (to >= from) { r.seriesCount = to - from + 1; r.issued.push({ from, to, kind: "series" }); } else r.seriesBad = true; }
      for (const k of ["separate", "blank", "damaged", "replacement", "ufm"]) r.lists[k] = parseList(e[k]);
      for (const k of ["separate", "replacement", "ufm"]) r.lists[k].intervals.forEach((iv) => r.issued.push({ ...iv, kind: k }));
      r.totalIssued = r.seriesCount + r.lists.separate.count;
      r.net = r.totalIssued + r.lists.replacement.count + r.lists.ufm.count - r.lists.blank.count - r.lists.damaged.count;
      r.seriesBoxes = r.seriesCount ? boxesText([{ from, to }], d.boxes) : "";
      r.separateBoxes = r.lists.separate.count ? boxesText(r.lists.separate.intervals, d.boxes) : "";
      r.replacementBoxes = r.lists.replacement.count ? boxesText(r.lists.replacement.intervals, d.boxes) : "";
      const inIssued = (k) => sum(r.lists[k].intervals.map((iv) => sum(r.issued.map((x) => overlapLen(iv, x)))));
      r.returnedOutside = inIssued("blank") < r.lists.blank.count || inIssued("damaged") < r.lists.damaged.count;
      r.issued.forEach((iv) => issuedAll.push({ date: d.date, shift: sh, room, ...iv }));
      return r;
    });
    // ---------- invigilators
    const inv = Object.fromEntries(roomsUsed.map((room) => [room, d.invigilations.filter((i) => i.shift === sh && i.room === room)
      .sort((a, b) => (a.slot || 0) - (b.slot || 0)).map((i) => ({ ...i, staff: d.staff.find((s) => s.code === i.staff_code) || null }))]));
    // ---------- absentees
    const abs = d.absentees.filter((a) => a.shift === sh);
    // ---------- receiving (room × course × program, from the seating plan)
    const groups = {};
    for (const a of allocs) {
      const k = [a.room, a.course_code, a.program || ""].join("|");
      groups[k] = groups[k] || { room: a.room, course: a.course_code, program: a.program || "", total: 0 };
      groups[k].total += Number(a.students) || 0;
    }
    const roomOrder = (rm) => { const i = roomsUsed.indexOf(rm); return i < 0 ? 999 : i; };
    const recv = Object.values(groups).sort((a, b) => roomOrder(a.room) - roomOrder(b.room) || a.course.localeCompare(b.course) || a.program.localeCompare(b.program))
      .map((g) => {
        const same = (x) => x.room === g.room && x.course_code === g.course && (x.program || "") === g.program;
        const absent = abs.filter((x) => x.type === "Absent" && same(x)).length;
        const umc = abs.filter((x) => x.type === "UFM" && same(x)).length;
        const e = d.receiving.find((x) => x.shift === sh && x.room === g.room && x.course_code === g.course && (x.program || "") === g.program) || {};
        const received = num(e.received), present = g.total - absent;
        return { ...g, absent, umc, present, received, status: received === null ? "Enter received" : received !== present ? "Received ≠ present" : "OK" };
      });
    res.shifts[sh] = { codes, qp, as, inv, abs, recv, roomStudents, capacity,
      totals: { atCentre: sum(qp.map((q) => q.atCentre)), received: sum(qp.map((q) => q.received)), issued: sum(qp.map((q) => q.issued)),
        unused: sum(qp.map((q) => q.unused)), back: sum(qp.map((q) => q.back)), sent: sum(qp.map((q) => q.sent)),
        file: sum(qp.map((q) => q.file)), submitted: sum(qp.map((q) => q.submitted)) } };
  }

  // ---------- overlaps (same day and other days)
  const others = (d.otherIssued || []).filter((x) => x.date !== d.date);
  for (const sh of SHIFTS) for (const r of res.shifts[sh].as) {
    const clashes = [];
    for (const iv of r.issued) {
      for (const x of issuedAll) if (!(x.shift === sh && x.room === r.room && x.from === iv.from && x.to === iv.to && x.kind === iv.kind) && overlapLen(iv, x) > 0)
        clashes.push(`${x.date === d.date ? "" : x.date + " "}${x.shift === "M" ? "Morning" : "Evening"} ${x.room}`);
      for (const x of others) if (overlapLen(iv, x) > 0) clashes.push(`${x.date} ${x.shift === "M" ? "Morning" : "Evening"} ${x.room}`);
    }
    r.clashes = [...new Set(clashes)];
    const L = r.lists; const any = r.from || r.to || Object.values(r.raw).some((v) => v);
    r.status = !r.students && !any ? ""
      : r.clashes.length ? "Serial overlap with " + r.clashes.join(", ")
      : r.seriesBad ? "Check From/To"
      : L.separate.bad.length ? "Check separate serial list" : L.replacement.bad.length ? "Check replacement serial list"
      : L.ufm.bad.length ? "Check UFM serial list" : L.blank.bad.length ? "Check blank serial list" : L.damaged.bad.length ? "Check damaged serial list"
      : r.returnedOutside ? "Returned/damaged serial not issued to this room"
      : r.students && !r.totalIssued ? "Not issued"
      : r.totalIssued !== r.students ? `Issued (${r.totalIssued}) ≠ students (${r.students})`
      : L.damaged.count !== L.replacement.count ? "Replacement ≠ damaged" : "OK";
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
    if (!S.codes.length) { out.push({ who: "mgr", sh, text: `${n}: no seating plan loaded` }); continue; }
    const qpMissing = S.qp.filter((q) => q.received === null).length;
    if (qpMissing) out.push({ who: "qp", sh, text: `${n}: QP received not entered for ${qpMissing} course(s)` });
    const pid = S.qp.filter((q) => !q.paperId).length;
    if (pid) out.push({ who: "qp", sh, text: `${n}: Paper ID missing for ${pid} course(s)` });
    const short = S.qp.filter((q) => /short/.test(q.status)).length;
    if (short) out.push({ who: "qp", sh, text: `${n}: ${short} course(s) with fewer question papers than students` });
    const noInv = model.roomsUsed.filter((rm) => S.roomStudents[rm] && !S.inv[rm].length).length;
    if (noInv) out.push({ who: "mgr", sh, text: `${n}: ${noInv} room(s) without invigilators` });
    const asBad = S.as.filter((r) => r.status && r.status !== "OK");
    if (asBad.length) out.push({ who: "as", sh, text: `${n}: answer sheets – ${asBad.map((r) => r.room + " (" + r.status + ")").join("; ")}` });
    const rcv = S.recv.filter((r) => r.status !== "OK").length;
    if (rcv) out.push({ who: "as", sh, text: `${n}: receiving not complete / not matching for ${rcv} row(s)` });
  }
  if (day && !day.locked && !out.length) out.push({ who: "mgr", text: "Everything is complete – the day can be locked." });
  return out;
}
