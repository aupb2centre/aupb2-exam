// AUPB2 – offline mode.
// Wraps the online (Supabase) data layer. While the internet works, every read is also kept on this computer.
// When the internet is down, the software keeps working from that copy: changes are saved on this computer
// in an "outbox" and uploaded, in the same order, as soon as the internet is back.

const LS = "aupb2-offline";            // copy of the data + outbox
const LS_STU = "aupb2-offline-students"; // student list of a few exam days (datesheet)
const NO_COPY = new Set(["audit_log", "profiles", "students"]);
const KEYS = {
  app_settings: ["key"], rooms: ["name"], staff: ["code"], courses: ["date", "shift", "code"], students: ["date", "shift", "enrollment"],
  days: ["date"], allocations: ["id"], invigilations: ["id"], qp_entries: ["date", "shift", "course_code"], boxes: ["box_no"],
  as_issues: ["date", "shift", "room"], absentees: ["id"], receiving: ["date", "shift", "room", "course_code", "program", "exam_type"],
};
const isNetErr = (e) => /Failed to fetch|NetworkError|No connection to the server|Load failed|network|fetch failed|timed? ?out/i.test((e && e.message) || String(e));
const matches = (r, m) => Object.entries(m || {}).every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v));
const key = (t, r) => (KEYS[t] || ["id"]).map((k) => r[k]).join("|");
async function hash(s) {
  try { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
  catch (_) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return "x" + h; }
}

export function offlineDB(online) {
  let S;
  try { S = JSON.parse(localStorage.getItem(LS) || "null"); } catch (_) { S = null; }
  if (!S) S = { snap: {}, outbox: [], seq: -1, profile: null, login: null, signedIn: false };
  let STU; try { STU = JSON.parse(localStorage.getItem(LS_STU) || "{}"); } catch (_) { STU = {}; }
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { console.warn("offline copy too large", e); } };
  const saveStu = () => { try { localStorage.setItem(LS_STU, JSON.stringify(STU)); } catch (_) { STU = {}; } };
  let offline = S.outbox.length > 0;    // pending changes: keep working from the copy until they are uploaded
  let profile = null;
  const listeners = new Set();
  const notify = () => listeners.forEach((f) => { try { f(api.status()); } catch (_) { /* ignore */ } });
  const goOffline = () => { if (!offline) { offline = true; notify(); } };

  // ---- the local copy
  const table = (t) => (S.snap[t] = S.snap[t] || []);
  const remember = (t, match, rows) => {
    if (t === "students") {
      if (match && match.date && !match.enrollment) { STU[match.date] = rows; const ds = Object.keys(STU); if (ds.length > 3) delete STU[ds[0]]; saveStu(); }
      return;
    }
    if (NO_COPY.has(t)) return;
    S.snap[t] = table(t).filter((r) => !matches(r, match)).concat(rows.map((r) => ({ ...r })));
  };
  const localSelect = (t, match = {}, order = null) => {
    let rows;
    if (t === "students") rows = (match.date ? STU[match.date] || [] : Object.values(STU).flat()).filter((r) => matches(r, match));
    else if (t === "profiles") rows = profile ? [profile] : [];
    else if (t === "audit_log") rows = [];
    else rows = table(t).filter((r) => matches(r, match));
    rows = rows.map((r) => ({ ...r }));
    if (order) { const os = [].concat(order); rows.sort((a, b) => { for (const o of os) { if (a[o] < b[o]) return -1; if (a[o] > b[o]) return 1; } return 0; }); }
    return rows;
  };
  const localUpsert = (t, rows) => {
    const T = table(t); const idx = new Map(T.map((x, i) => [key(t, x), i])); const out = [];
    for (const r0 of rows) {
      const r = { ...r0 }; if ((KEYS[t] || ["id"])[0] === "id" && r.id == null) r.id = S.seq--;   // temporary id (negative) until uploaded
      const k = key(t, r); const i = idx.get(k);
      if (i !== undefined) T[i] = { ...T[i], ...r }; else { idx.set(k, T.length); T.push(r); }
      out.push({ ...r });
    }
    return out;
  };
  const localUpdate = (t, match, patch) => { const hit = table(t).filter((r) => matches(r, match)); hit.forEach((r) => Object.assign(r, patch)); return hit.map((r) => ({ ...r })); };
  const localRemove = (t, match) => { S.snap[t] = table(t).filter((r) => !matches(r, match)); };
  const checkRole = (t, rows) => {
    const role = profile && profile.role; const mgr = ["admin", "deputy"].includes(role);
    const locked = rows.some((r) => r && r.date && table("days").some((d) => d.date === r.date && d.locked));
    if (["allocations", "invigilations", "qp_entries", "as_issues", "absentees", "receiving"].includes(t) && locked) throw new Error("You do not have permission for this (or the day is locked).");
    if (mgr) return;
    if (t === "qp_entries" && role === "qp") return;
    if (["as_issues", "absentees", "receiving", "boxes"].includes(t) && role === "as") return;
    throw new Error("You do not have permission for this (or the day is locked).");
  };

  // ---- one write: online if possible, otherwise on this computer + outbox
  async function write(op, t, a, b) {
    if (!offline) {
      try {
        const res = op === "upsert" ? await online.upsert(t, a) : op === "insert" ? await online.insert(t, a) : op === "update" ? await online.update(t, a, b) : await online.remove(t, a);
        if (op === "upsert" || op === "insert") localUpsert(t, res || []); else if (op === "update") localUpdate(t, a, b); else localRemove(t, a);
        save(); return res;
      } catch (e) { if (!isNetErr(e)) throw e; goOffline(); }
    }
    const rowsForCheck = op === "upsert" || op === "insert" ? [].concat(a) : table(t).filter((r) => matches(r, a));
    checkRole(t, rowsForCheck.length ? rowsForCheck : [a]);
    let res;
    if (op === "insert") { const rows = [].concat(a).map((r) => { const x = { ...r }; delete x.id; return x; }); res = localUpsert(t, rows); S.outbox.push({ op, t, rows: res }); }
    else if (op === "upsert") { res = localUpsert(t, [].concat(a)); S.outbox.push({ op, t, rows: [].concat(a) }); }
    else if (op === "update") { res = localUpdate(t, a, b); S.outbox.push({ op, t, match: a, patch: b }); }
    else { localRemove(t, a); S.outbox.push({ op, t, match: a }); }
    save(); notify(); return res;
  }

  // ---- upload the outbox (in order). Temporary ids are replaced by the real ones.
  let syncing = false;
  async function sync() {
    if (syncing || !S.outbox.length) { if (!S.outbox.length && offline && navigator.onLine !== false) { try { await online.select("days", { date: "__ping__" }); offline = false; notify(); } catch (_) { /* still offline */ } } return { done: 0, failed: [] }; }
    syncing = true; notify();
    // after a reload without internet the online session must be picked up again before uploading
    let who = null;
    try { who = await online.restore(); } catch (e) { if (isNetErr(e)) { syncing = false; notify(); return { done: 0, failed: [] }; } }
    if (!who) { syncing = false; api.needLogin = true; notify(); return { done: 0, failed: [], needLogin: true }; }   // keep the outbox
    api.needLogin = false;
    const idMap = {}; const failed = []; let done = 0;
    const mapId = (v) => (typeof v === "number" && v < 0 && idMap[v] !== undefined ? idMap[v] : v);
    const mapObj = (o) => (o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "id" ? (Array.isArray(v) ? v.map(mapId) : mapId(v)) : v])) : o);
    try {
      while (S.outbox.length) {
        const o = S.outbox[0];
        try {
          if (o.op === "insert") {
            const tmp = o.rows.map((r) => r.id);
            const res = await online.insert(o.t, o.rows.map((r) => { const x = { ...r }; delete x.id; return x; }));
            (res || []).forEach((r, i) => { if (tmp[i] !== undefined) idMap[tmp[i]] = r.id; });
            // the copy gets the real ids
            const T = table(o.t); tmp.forEach((id, i) => { const row = T.find((x) => x.id === id); if (row && res[i]) row.id = res[i].id; });
          } else if (o.op === "upsert") await online.upsert(o.t, o.rows.map(mapObj));
          else if (o.op === "update") await online.update(o.t, mapObj(o.match), o.patch);
          else await online.remove(o.t, mapObj(o.match));
          done++;
        } catch (e) {
          if (isNetErr(e)) throw e;
          failed.push({ ...o, error: e.message });   // e.g. no permission / day locked meanwhile: reported, then skipped
        }
        S.outbox.shift(); save();
      }
      offline = false;
    } catch (e) { /* internet gone again: the rest stays in the outbox */ }
    syncing = false; save(); api.lastFailed = failed; notify();
    return { done, failed };
  }

  const api = {
    mode: online.mode,
    offlineCapable: true,
    status: () => ({ offline, pending: S.outbox.length, syncing, savedAt: S.savedAt || null }),
    onStatus(f) { listeners.add(f); },
    sync,
    async signIn(username, password) {
      const u = username.trim().toLowerCase();
      try {
        const p = await online.signIn(username, password);
        profile = p; S.profile = p; S.login = { u, h: await hash(u + "|" + password) }; S.signedIn = true; offline = S.outbox.length > 0; save(); notify();
        if (S.outbox.length) setTimeout(sync, 500);   // changes saved without internet: upload them now
        return p;
      } catch (e) {
        if (!isNetErr(e)) throw e;
        if (S.login && S.login.u === u && S.profile && S.login.h === await hash(u + "|" + password)) {
          profile = S.profile; S.signedIn = true; save(); goOffline(); return profile;
        }
        throw new Error("No internet. Without internet only the person who signed in last on this computer can sign in.");
      }
    },
    async restore() {
      try {
        const p = await online.restore();
        if (p) { profile = p; S.profile = p; S.signedIn = true; save(); }
        return p;
      } catch (e) {
        if (!isNetErr(e) && navigator.onLine !== false) throw e;
        if (S.signedIn && S.profile) { profile = S.profile; goOffline(); return profile; }
        return null;
      }
    },
    // without internet the online session is kept, so the saved changes can still be uploaded later
    async signOut() { S.signedIn = false; save(); profile = null; if (!offline && !S.outbox.length) { try { await online.signOut(); } catch (_) { /* offline */ } } },
    async changePassword(pw) { if (offline) throw new Error("Changing the password needs the internet."); await online.changePassword(pw); if (S.login) { S.login.h = await hash(S.login.u + "|" + pw); save(); } },
    profile: () => profile,
    async select(t, match = {}, order = null) {
      if (!offline) {
        try { const rows = await online.select(t, match, order); remember(t, match, rows); S.savedAt = new Date().toISOString(); save(); return rows; }
        catch (e) { if (!isNetErr(e)) throw e; goOffline(); }
      }
      return localSelect(t, match, order);
    },
    upsert: (t, rows) => write("upsert", t, rows),
    insert: (t, rows) => write("insert", t, rows),
    update: (t, match, patch) => write("update", t, match, patch),
    remove: (t, match) => { if (!Object.keys(match || {}).length) throw new Error("refusing to delete without a filter"); return write("remove", t, match); },
    async rpc(name, args) { if (offline) throw new Error("This needs the internet."); return online.rpc(name, args); },
    async users(action, payload) { if (offline) throw new Error("Managing users needs the internet."); return online.users(action, payload); },
    // after "Delete all exam data": remove the copy on this computer too
    clearLocal() { S.snap = {}; STU = {}; save(); saveStu(); },
    // keep everything needed for the coming exam days on this computer (called while online)
    async prefetch(dates = []) {
      if (offline) return;
      try {
        for (const t of ["app_settings", "rooms", "staff", "boxes", "days", "allocations", "invigilations", "qp_entries", "as_issues", "absentees", "receiving"]) await api.select(t);
        for (const sh of ["M", "E"]) await api.select("courses", { shift: sh });
        for (const d of dates.filter(Boolean)) if (!STU[d]) await api.select("students", { date: d });
      } catch (_) { /* best effort */ }
    },
  };
  window.addEventListener("online", () => { sync().then(() => notify()); });
  window.addEventListener("offline", () => goOffline());
  setInterval(() => { if (offline && navigator.onLine !== false) sync(); }, 30000);
  return api;
}
