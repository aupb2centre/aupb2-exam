import { offlineDB } from "./offline.js?v=20122026";
// AUPB2 – data layer. Same API for Supabase (real use) and an in-browser demo store (testing / training).
export const USER_DOMAIN = "aupb2.example.com";
export const TABLES = ["app_settings", "profiles", "rooms", "staff", "courses", "students", "days", "allocations", "invigilations",
  "qp_entries", "boxes", "as_issues", "absentees", "receiving", "audit_log"];
// the database refuses one save that holds the same key twice ("ON CONFLICT DO UPDATE command cannot affect row a second time"):
// rows with the same key are merged first – later non-empty values fill in / replace earlier ones
export function dedupe(table, rows) {
  const k = KEYS[table]; if (!k) return rows;
  const by = new Map(), out = [];
  for (const r of rows) {
    if (k.some((f) => r[f] === undefined || r[f] === null)) { out.push(r); continue; }
    const key = JSON.stringify(k.map((f) => r[f]));
    const prev = by.get(key);
    if (!prev) { const x = { ...r }; by.set(key, x); out.push(x); }
    else for (const [f, v] of Object.entries(r)) if (v !== undefined && v !== null && v !== "") prev[f] = v;
  }
  return out;
}
const KEYS = {
  app_settings: ["key"], profiles: ["id"], rooms: ["name"], staff: ["code"], courses: ["date", "shift", "code"],
  students: ["date", "shift", "enrollment"], days: ["date"], allocations: ["id"], invigilations: ["id"],
  qp_entries: ["date", "shift", "course_code"], boxes: ["box_no"], as_issues: ["date", "shift", "room"],
  absentees: ["id"], receiving: ["date", "shift", "room", "course_code", "program", "exam_type"], audit_log: ["id"],
};

const nice = (e) => {
  const m = (e && (e.message || e.error_description || e.error)) || String(e);
  if (/row-level security|permission denied/i.test(m)) return "You do not have permission for this (or the day is locked).";
  if (/Invalid login credentials/i.test(m)) return "Wrong username or password.";
  if (/Failed to fetch|NetworkError/i.test(m)) return "No connection to the server. Check the internet and try again.";
  return m;
};

// ---------------------------------------------------------------- Supabase
function supabaseDB(cfg) {
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: true } });
  let profile = null;
  const chk = ({ data, error }) => { if (error) throw new Error(nice(error)); return data; };
  // columns added in later versions: if the database has not been updated yet (setup.sql not run again), save without them
  const NEWCOLS = ["exam_type", "missing", "damaged"]; const missing = new Set();
  const strip = (rows) => (missing.size ? [].concat(rows).map((r) => { const x = { ...r }; missing.forEach((c) => delete x[c]); return x; }) : rows);
  const colErr = (error) => error && NEWCOLS.find((c) => String(error.message || "").includes(`'${c}'`) || String(error.message || "").includes(`"${c}"`));
  const run = async (make, rows) => {
    let res = await make(strip(rows)); const c = colErr(res.error);
    if (c) { missing.add(c); console.warn(`Column ${c} is missing – run supabase/update_20-12-2026.sql`); res = await make(strip(rows)); }
    return chk(res);
  };
  const applyMatch = (q, match) => { for (const [k, v] of Object.entries(match || {})) q = Array.isArray(v) ? q.in(k, v) : q.eq(k, v); return q; };
  return {
    mode: "supabase",
    async signIn(username, password) {
      const email = username.includes("@") ? username : `${username.trim().toLowerCase()}@${USER_DOMAIN}`;
      chk(await sb.auth.signInWithPassword({ email, password }));
      return this.loadProfile(username);
    },
    async loadProfile(usernameHint) {
      const { data: { user }, error: uerr } = await sb.auth.getUser();
      if (uerr && /fetch|network|timed? ?out/i.test(uerr.message || "")) throw new Error(nice(uerr));   // no internet (not: not signed in)
      if (!user) return null;
      let p = (await sb.from("profiles").select("*").eq("id", user.id).maybeSingle()).data;
      if (!p) {   // very first sign-in of the centre: becomes admin if no admin exists yet
        const uname = (usernameHint || user.email.split("@")[0]).toLowerCase();
        const r = chk(await sb.rpc("claim_first_admin", { p_username: uname, p_full_name: "Centre Supdt" }));
        if (r === "ok") p = (await sb.from("profiles").select("*").eq("id", user.id).maybeSingle()).data;
      }
      if (!p || !p.active) { await sb.auth.signOut(); throw new Error("This account has no access. Ask the Centre Supdt to create or enable it."); }
      profile = p; return p;
    },
    async restore() { const { data: { session } } = await sb.auth.getSession(); return session ? this.loadProfile() : null; },
    async signOut() { await sb.auth.signOut(); profile = null; },
    async changePassword(pw) { chk(await sb.auth.updateUser({ password: pw })); },
    profile: () => profile,
    async select(table, match = {}, order = null) {
      const out = []; const page = 1000;
      for (let from = 0; ; from += page) {
        let q = applyMatch(sb.from(table).select("*"), match);
        // a fixed, complete order is needed when reading in pages of 1000 – without it the database may return
        // some rows twice and skip others (e.g. students of a day with 2000 candidates)
        const ord = [...new Set([...(order ? [].concat(order) : []), ...(KEYS[table] || [])])];
        for (const o of ord) q = q.order(o);
        const rows = chk(await q.range(from, from + page - 1));
        out.push(...rows); if (rows.length < page) break;
      }
      return out;
    },
    async upsert(table, rows) {
      rows = dedupe(table, [].concat(rows)); if (!rows.length) return [];
      const out = [];
      for (let i = 0; i < rows.length; i += 500)
        out.push(...(await run((rr) => sb.from(table).upsert(rr, { onConflict: KEYS[table].join(",") }).select(), rows.slice(i, i + 500))));
      return out;
    },
    async insert(table, rows) {
      rows = [].concat(rows); if (!rows.length) return [];
      const out = [];
      for (let i = 0; i < rows.length; i += 500) out.push(...(await run((rr) => sb.from(table).insert(rr).select(), rows.slice(i, i + 500))));
      return out;
    },
    async update(table, match, patch) { return run((pp) => applyMatch(sb.from(table).update(pp[0]), match).select(), [patch]); },
    async remove(table, match) { if (!Object.keys(match).length) throw new Error("refusing to delete without a filter"); chk(await applyMatch(sb.from(table).delete(), match)); },
    async rpc(name, args) { return chk(await sb.rpc(name, args)); },
    async users(action, payload = {}) {
      const { data, error } = await sb.functions.invoke("admin-users", { body: { action, ...payload } });
      if (error) {
        let msg = error.message;
        try { const b = await error.context.json(); msg = b.error || msg; } catch (_) { /* keep */ }
        if (/Failed to send|not found|404/i.test(msg)) msg = "The user-management function is not installed yet (see the setup guide, part 'admin-users').";
        throw new Error(msg);
      }
      if (data && data.error) throw new Error(data.error);
      return data;
    },
  };
}

// ---------------------------------------------------------------- Demo (browser only)
function demoDB() {
  const LS = "aupb2-demo-db";
  let S;
  try { S = JSON.parse(localStorage.getItem(LS) || "null"); } catch (_) { S = null; }
  if (!S) {
    S = { seq: 1, users: [
      { id: "u-admin", username: "admin", password: "demo", full_name: "Centre Supdt (demo)", role: "admin", active: true },
      { id: "u-deputy", username: "deputy", password: "demo", full_name: "Deputy Supdt (demo)", role: "deputy", active: true },
      { id: "u-qp", username: "qp", password: "demo", full_name: "QP Coordinator (demo)", role: "qp", active: true },
      { id: "u-as", username: "as", password: "demo", full_name: "Answer Sheet Coordinator (demo)", role: "as", active: true }] };
    TABLES.forEach((t) => (S[t] = []));
  }
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (_) { /* storage full or blocked: keep in memory */ } };
  let profile = null;
  const key = (t, r) => KEYS[t].map((k) => r[k]).join("|");
  const matches = (r, m) => Object.entries(m || {}).every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v));
  const managers = ["admin", "deputy"];
  const can = (t, r) => {
    const role = profile && profile.role;
    if (!role) return false;
    const locked = r && r.date && S.days.some((d) => d.date === r.date && d.locked);
    if (["allocations", "invigilations", "qp_entries", "as_issues", "absentees", "receiving"].includes(t) && locked) return false;
    if (managers.includes(role)) return true;
    if (t === "qp_entries") return role === "qp";
    if (["as_issues", "absentees", "receiving", "boxes"].includes(t)) return role === "as";
    return false;
  };
  const deny = () => { throw new Error("You do not have permission for this (or the day is locked)."); };
  const log = (tbl, action, detail) => { S.audit_log.push({ id: S.seq++, at: new Date().toISOString(), user_id: profile && profile.id, username: profile && profile.username, tbl, action, detail }); };
  return {
    mode: "demo",
    async signIn(username, password) {
      const u = S.users.find((x) => x.username === username.trim().toLowerCase() && x.password === password);
      if (!u) throw new Error("Wrong username or password. (Demo users: admin, deputy, qp, as – password: demo)");
      if (!u.active) throw new Error("This account has no access. Ask the Centre Supdt to create or enable it.");
      profile = { ...u }; delete profile.password; sessionStorage.setItem("aupb2-demo-user", u.id); return profile;
    },
    async restore() { const id = sessionStorage.getItem("aupb2-demo-user"); const u = S.users.find((x) => x.id === id && x.active); if (!u) return null; profile = { ...u }; delete profile.password; return profile; },
    async signOut() { sessionStorage.removeItem("aupb2-demo-user"); profile = null; },
    async changePassword(pw) { S.users.find((x) => x.id === profile.id).password = pw; save(); },
    profile: () => profile,
    async select(t, match = {}, order = null) {
      if (t === "profiles") return S.users.filter((u) => managers.includes(profile.role) || u.id === profile.id).map(({ password, ...u }) => u);
      if (t === "audit_log" && !managers.includes(profile.role)) return [];
      let rows = S[t].filter((r) => matches(r, match)).map((r) => ({ ...r }));
      if (order) { const os = [].concat(order); rows.sort((a, b) => { for (const o of os) { if (a[o] < b[o]) return -1; if (a[o] > b[o]) return 1; } return 0; }); }
      return rows;
    },
    async upsert(t, rows) {
      rows = [].concat(rows); const out = [];
      const idx = new Map(S[t].map((x, i) => [key(t, x), i]));
      for (const r0 of rows) {
        if (!can(t, r0)) deny();
        const r = { ...r0 };
        if (KEYS[t][0] === "id" && r.id == null) r.id = S.seq++;
        const k = key(t, r); const i = idx.get(k);
        if (i !== undefined) S[t][i] = { ...S[t][i], ...r }; else { idx.set(k, S[t].length); S[t].push(r); }
        out.push({ ...r });
      }
      if (rows.length && !["students", "courses"].includes(t)) log(t, "UPSERT", rows.length === 1 ? rows[0] : { rows: rows.length });
      save(); return out;
    },
    async insert(t, rows) { rows = [].concat(rows).map((r) => { const x = { ...r }; delete x.id; return x; }); return this.upsert(t, rows); },
    async update(t, match, patch) {
      const hit = S[t].filter((r) => matches(r, match));
      for (const r of hit) { if (!can(t, r)) deny(); Object.assign(r, patch); }
      if (hit.length) log(t, "UPDATE", { match, patch });
      save(); return hit.map((r) => ({ ...r }));
    },
    async remove(t, match) {
      if (!Object.keys(match).length) throw new Error("refusing to delete without a filter");
      const hit = S[t].filter((r) => matches(r, match));
      for (const r of hit) if (!can(t, r)) deny();
      S[t] = S[t].filter((r) => !matches(r, match));
      if (hit.length && !["students", "courses"].includes(t)) log(t, "DELETE", { match, rows: hit.length });
      save();
    },
    async rpc(name, args) {
      if (name === "wipe_exam_data") {
        if (!managers.includes(profile.role)) deny();
        if (args.confirm_text !== "DELETE ALL EXAM DATA") throw new Error("Confirmation text does not match");
        ["receiving", "absentees", "as_issues", "qp_entries", "invigilations", "allocations", "days", "students", "courses", "boxes", "audit_log"].forEach((t) => (S[t] = []));
        save(); return "All exam data deleted";
      }
      throw new Error("unknown function " + name);
    },
    async users(action, p = {}) {
      if (!managers.includes(profile.role)) throw new Error("Only the Centre Supdt or Deputy can manage users.");
      if (action === "list") return { users: S.users.map(({ password, ...u }) => u) };
      if (action === "create") {
        if (S.users.some((u) => u.username === p.username)) throw new Error("This username already exists.");
        if (String(p.password || "").length < 6) throw new Error("Password must have at least 6 characters.");
        S.users.push({ id: "u-" + S.seq++, username: p.username, password: p.password, full_name: p.full_name, role: p.role, active: true });
      } else if (action === "reset_password") { if (String(p.password || "").length < 6) throw new Error("Password must have at least 6 characters."); S.users.find((u) => u.id === p.id).password = p.password; }
      else if (action === "update") { const u = S.users.find((x) => x.id === p.id); if (p.id === profile.id && p.active === false) throw new Error("You cannot switch off your own account."); Object.assign(u, Object.fromEntries(Object.entries(p).filter(([k]) => ["role", "active", "full_name"].includes(k)))); }
      else if (action === "delete") { if (p.id === profile.id) throw new Error("You cannot delete your own account."); S.users = S.users.filter((u) => u.id !== p.id); }
      log("users", action, { ...p, password: undefined }); save(); return { ok: true };
    },
    resetDemo() { localStorage.removeItem(LS); sessionStorage.removeItem("aupb2-demo-user"); },
  };
}

// test helper: the demo store behaving like a server that can be switched off (window.__net = false)
function mockNet(inner) {
  const down = () => window.__net === false || navigator.onLine === false;
  const wrap = (f) => async (...a) => { if (down()) throw new TypeError("Failed to fetch"); return f(...a); };
  const o = { ...inner };
  for (const k of ["signIn", "restore", "select", "upsert", "insert", "update", "remove", "rpc", "users", "changePassword"]) o[k] = wrap(inner[k].bind(inner));
  o.mode = "supabase";
  return o;
}

export function createDB(cfg) {
  const q = new URLSearchParams(location.search);
  if (q.has("mocknet")) return offlineDB(mockNet(demoDB()));
  const demo = q.has("demo") || !cfg || !cfg.supabaseUrl;
  return demo ? demoDB() : offlineDB(supabaseDB(cfg));
}
export { nice as niceError };
