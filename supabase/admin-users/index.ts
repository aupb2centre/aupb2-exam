// AUPB2 – user management (Supabase Edge Function "admin-users").
// Only the Centre Supdt (admin) and Deputy Centre Supdt (deputy) can call it.
// The secret key is read from Supabase's own environment – it is never in the web app.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const DOMAIN = "aupb2.example.com"; // usernames are stored as username@aupb2.example.com (no e-mail is ever sent)
const ROLES = ["admin", "deputy", "qp", "as"];

function secretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS") || "";
  try { const o = JSON.parse(raw); return (o.default || Object.values(o)[0]) as string; } catch { return raw; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, secretKey(), { auth: { persistSession: false } });
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await admin.auth.getUser(token);
    if (!user) return json({ error: "Please sign in again." }, 401);
    const { data: me } = await admin.from("profiles").select("role, active, username").eq("id", user.id).single();
    if (!me || !me.active || !["admin", "deputy"].includes(me.role))
      return json({ error: "Only the Centre Supdt or Deputy can manage users." }, 403);

    const b = await req.json();
    const log = (action: string, detail: unknown) =>
      admin.from("audit_log").insert({ user_id: user.id, username: me.username, tbl: "users", action, detail });

    if (b.action === "list") {
      const { data, error } = await admin.from("profiles").select("id, username, full_name, role, active, created_at").order("created_at");
      if (error) throw error;
      return json({ users: data });
    }
    if (b.action === "create") {
      const username = String(b.username || "").trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,30}$/.test(username)) return json({ error: "Username: 3–30 letters/digits (no spaces)." }, 400);
      if (!ROLES.includes(b.role)) return json({ error: "Unknown role." }, 400);
      if (String(b.password || "").length < 6) return json({ error: "Password must have at least 6 characters." }, 400);
      const { data, error } = await admin.auth.admin.createUser({ email: `${username}@${DOMAIN}`, password: b.password, email_confirm: true });
      if (error) return json({ error: error.message.includes("registered") ? "This username already exists." : error.message }, 400);
      const { error: e2 } = await admin.from("profiles").insert({ id: data.user.id, username, full_name: b.full_name || username, role: b.role });
      if (e2) { await admin.auth.admin.deleteUser(data.user.id); throw e2; }
      await log("create", { username, role: b.role });
      return json({ ok: true });
    }
    if (b.action === "reset_password") {
      if (String(b.password || "").length < 6) return json({ error: "Password must have at least 6 characters." }, 400);
      const { error } = await admin.auth.admin.updateUserById(b.id, { password: b.password });
      if (error) throw error;
      await log("reset_password", { id: b.id });
      return json({ ok: true });
    }
    if (b.action === "update") {
      if (b.id === user.id && b.role && b.role !== me.role) return json({ error: "You cannot change your own role." }, 400);
      const patch: Record<string, unknown> = {};
      if (b.role) { if (!ROLES.includes(b.role)) return json({ error: "Unknown role." }, 400); patch.role = b.role; }
      if (typeof b.active === "boolean") {
        if (b.id === user.id && !b.active) return json({ error: "You cannot switch off your own account." }, 400);
        patch.active = b.active;
        await admin.auth.admin.updateUserById(b.id, { ban_duration: b.active ? "none" : "876000h" });
      }
      if (b.full_name !== undefined) patch.full_name = b.full_name;
      const { error } = await admin.from("profiles").update(patch).eq("id", b.id);
      if (error) throw error;
      await log("update", { id: b.id, ...patch });
      return json({ ok: true });
    }
    if (b.action === "delete") {
      if (b.id === user.id) return json({ error: "You cannot delete your own account." }, 400);
      const { error } = await admin.auth.admin.deleteUser(b.id);
      if (error) throw error;
      await log("delete", { id: b.id });
      return json({ ok: true });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || String(e) }, 500);
  }
});
