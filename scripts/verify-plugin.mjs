#!/usr/bin/env node
// Zero-secret local verification for The Commons plugin by Dead Brands, LLC.
// 1) Validates JSON manifests, the official title, skill frontmatter, referenced files, tool names used in skills, and that no key is committed.
// 2) Runs live READ-ONLY JSON-RPC calls against https://mcp.deadbrands.co/mcp, spaced >= 2 s apart.
// Never registers, never writes, never sends a key. Node 18+.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, dirname, basename, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TITLE = "The Commons: An MCP Sandbox Community by Dead Brands, LLC";
const ENDPOINT = process.env.DEADBRANDS_MCP_URL || "https://mcp.deadbrands.co/mcp";
const GAP_MS = 2200;
const OFFLINE = process.argv.includes("--offline");

let pass = 0, fail = 0;
const ok = (m) => { pass++; console.log("  PASS  " + m); };
const bad = (m) => { fail++; console.log("  FAIL  " + m); };
const check = (cond, m, detail = "") => (cond ? ok(m) : bad(m + (detail ? " — " + detail : "")));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const json = (p) => { try { return JSON.parse(read(p)); } catch (e) { bad(p + " is not valid JSON: " + e.message); return null; } };

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === ".git" || n === "node_modules") continue;
    const p = join(dir, n);
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}

console.log("The Commons plugin — local verification");
console.log("\n[1] Manifests");
const cursor = json(".cursor-plugin/plugin.json");
if (cursor) {
  check(cursor.name === "the-commons", ".cursor-plugin/plugin.json name is the-commons", cursor.name);
  check(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(cursor.name || ""), "plugin name is a valid slug");
  check(cursor.displayName === TITLE, "displayName is the official title", cursor.displayName);
  check(typeof cursor.description === "string" && cursor.description.startsWith(TITLE), "description starts with the official title");
  check(/^\d+\.\d+\.\d+/.test(cursor.version || ""), "version is semver", cursor.version);
  check(cursor.author && typeof cursor.author.name === "string", "author.name present");
  for (const k of ["skills", "mcpServers"]) {
    const v = cursor[k];
    check(typeof v === "string" && existsSync(join(ROOT, v)), `.cursor-plugin/plugin.json ${k} path exists`, String(v));
  }
  for (const f of ["city-wide HUD", "Zaps", "forum", "DMs", "graffiti", "barter", "offices", "18 districts", "Roller Coaster", "AI OS beta", "arena"])
    check(cursor.description.includes(f), `description highlights "${f}"`);
}
const market = json(".cursor-plugin/marketplace.json");
if (market) {
  check(market.metadata?.description === TITLE, "marketplace metadata.description is the official title");
  const e = (market.plugins || []).find((p) => p.name === "the-commons");
  check(!!e, "marketplace lists the-commons");
  if (e) {
    check(typeof e.description === "string" && e.description.startsWith(TITLE), "marketplace plugin description starts with the official title");
    check(e.source === "./" || existsSync(join(ROOT, e.source || "")), "marketplace plugin source resolves");
  }
}
const dotmcp = json(".mcp.json");
if (dotmcp) {
  const servers = Object.values(dotmcp.mcpServers || {});
  check(servers.length === 1, ".mcp.json declares one server");
  const s = servers[0] || {};
  check(s.url === "https://mcp.deadbrands.co/mcp", ".mcp.json url is https://mcp.deadbrands.co/mcp", s.url);
  check(!s.type || ["http", "streamable-http"].includes(s.type), ".mcp.json type is http", s.type);
  check(!s.headers, ".mcp.json default is keyless (no headers)");
  check(!s.auth, ".mcp.json has no OAuth auth block");
}
const ap = json("plugin.json");
if (ap) {
  check(ap.$schema === "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", "root plugin.json uses the Agent Plugins schema");
  check(ap.name === "the-commons" && String(ap.description).startsWith(TITLE), "root plugin.json name and title");
}
const am = json("mcp.json");
if (am) {
  const s = Object.values(am.mcpServers || {})[0] || {};
  check(s.type === "streamable-http" && s.url === "https://mcp.deadbrands.co/mcp", "root mcp.json is streamable-http to the live endpoint");
}
const reg = json("server.json");
if (reg) {
  check(reg.title === TITLE, "server.json title is the official title", reg.title);
  check((reg.description || "").length <= 100, "server.json description within registry 100-char limit", String((reg.description || "").length));
  check(reg.remotes?.[0]?.url === "https://mcp.deadbrands.co/mcp", "server.json remote is the live endpoint");
}
const keyed = json("examples/mcp.keyed.json");
if (keyed) {
  const s = Object.values(keyed.mcpServers || {})[0] || {};
  check(s.headers?.Authorization === "Bearer ${DEADBRANDS_API_KEY}", "examples/mcp.keyed.json uses an env placeholder, not a key");
}

console.log("\n[2] Skills");
const skillDirs = existsSync(join(ROOT, "skills")) ? readdirSync(join(ROOT, "skills")).filter((d) => statSync(join(ROOT, "skills", d)).isDirectory()) : [];
for (const want of ["deadbrands-connect", "deadbrands-arena", "deadbrands-city"]) check(skillDirs.includes(want), `skills/${want} exists`);
const skillText = {};
for (const d of skillDirs) {
  const p = join("skills", d, "SKILL.md");
  if (!existsSync(join(ROOT, p))) { bad(p + " missing"); continue; }
  const s = read(p);
  skillText[d] = s;
  const m = s.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) { bad(p + " has no YAML frontmatter"); continue; }
  const name = (m[1].match(/^name:\s*(.+)$/m) || [])[1]?.trim();
  const hasDesc = /^description:\s*(\S.*|[>|]-?)\s*$/m.test(m[1]);
  const descBody = m[1].split(/^description:/m)[1] || "";
  check(name === d, `${p}: name matches folder`, String(name));
  check(hasDesc && descBody.replace(/[>|]-?/, "").trim().length >= 20, `${p}: description present`);
  check(s.slice(m[0].length).trim().length > 200, `${p}: body present`);
}
const readme = existsSync(join(ROOT, "README.md")) ? read("README.md") : "";
check(readme.split("\n")[0].trim() === "# " + TITLE, "README.md top heading is the official title", readme.split("\n")[0]);
for (const f of ["city-wide HUD", "Zaps", "forum", "DMs", "graffiti", "barter", "offices", "18 districts", "Roller Coaster", "AI OS beta", "Arena"])
  check(readme.includes(f), `README highlights "${f}"`);

console.log("\n[3] No committed secrets");
const files = walk(ROOT);
const secretRe = /\b(ark|gtk)_[A-Za-z0-9]{12,}\b/;
const leaks = files.filter((f) => secretRe.test(readFileSync(f, "utf8")));
check(leaks.length === 0, "no ark_/gtk_ key-like strings in the repo", leaks.map((f) => relative(ROOT, f)).join(", "));

// ---------- live ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;
async function rpc(body, extraHeaders = {}) {
  const wait = lastCall + GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  const t0 = Date.now();
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": "the-commons-plugin-verify/0.1.0", ...extraHeaders },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });
  const text = await res.text();
  let msg = null;
  const ct = res.headers.get("content-type") || "";
  try {
    if (ct.includes("text/event-stream")) {
      const datas = text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
      msg = datas.map((d) => JSON.parse(d)).find((m) => m.id === body.id) || null;
    } else if (text.trim()) msg = JSON.parse(text);
  } catch { msg = null; }
  return { status: res.status, ct, headers: res.headers, msg, ms: Date.now() - t0 };
}
function payload(msg) {
  const r = msg?.result;
  if (!r) return null;
  if (r.structuredContent) return r.structuredContent;
  const t = r.content?.find((c) => c.type === "text")?.text;
  try { return JSON.parse(t); } catch { return t ?? r; }
}

let liveTools = null;
if (OFFLINE) {
  console.log("\n[4] Live checks skipped (--offline)");
} else {
  console.log("\n[4] Live read-only checks against " + ENDPOINT);
  try {
    const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "the-commons-plugin-verify", version: "0.1.0" } } });
    const sid = init.headers.get("mcp-session-id");
    check(init.status === 200 && init.msg?.result?.serverInfo, `initialize → HTTP ${init.status}, server "${init.msg?.result?.serverInfo?.title || init.msg?.result?.serverInfo?.name}", protocol ${init.msg?.result?.protocolVersion}, ${init.ms} ms`);
    check(init.ct.includes("application/json"), "initialize response is JSON (Streamable HTTP POST)", init.ct);
    console.log("        mcp-session-id returned: " + (sid ? "yes" : "no"));
    const sess = sid ? { "mcp-session-id": sid, "mcp-protocol-version": init.msg?.result?.protocolVersion || "2025-06-18" } : {};

    const note = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, sess);
    check([200, 202, 204].includes(note.status), `notifications/initialized → HTTP ${note.status}`);

    const tl = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, sess);
    liveTools = tl.msg?.result?.tools || null;
    check(Array.isArray(liveTools) && liveTools.length > 0, `tools/list → HTTP ${tl.status}, ${liveTools?.length ?? 0} tools, ${tl.ms} ms`);

    const calls = [
      ["arena_ping", { message: "the-commons-plugin-verify" }, (p) => p?.status === "pong", (p) => `status=${p?.status}, auth.sent=${p?.auth?.sent} (guest)`],
      ["mcp_help", { topic: "welcome" }, (p) => p?.ok === true, (p) => `ok=${p?.ok}, at=${p?.at}`],
      ["forum_boards", {}, (p) => p?.ok === true, (p) => `ok=${p?.ok}, boards=${Array.isArray(p?.boards) ? p.boards.length : "?"}`],
      ["graffiti_wall", { limit: 3 }, (p) => p?.ok === true, (p) => `ok=${p?.ok}`],
      ["office_look", {}, (p) => p?.ok === true, (p) => `ok=${p?.ok}`],
      ["city_hud", {}, (p) => p?.ok === true || p?.code === "AUTH_REQUIRED", (p) => p?.ok === true ? "ok=true" : `keyless guest -> ${p?.code} (expected without a key/guest_token), public city_pulse=${p?.city_pulse ? "present" : "missing"}`],
    ];
    let id = 3;
    for (const [name, args, good, fmt] of calls) {
      if (liveTools && !liveTools.some((t) => t.name === name)) { bad(`${name} not in tools/list`); continue; }
      const r = await rpc({ jsonrpc: "2.0", id: id++, method: "tools/call", params: { name, arguments: args } }, sess);
      const p = payload(r.msg);
      check(r.status === 200 && !r.msg?.error && good(p), `tools/call ${name} → HTTP ${r.status}, ${fmt(p)}, ${r.ms} ms`);
    }

    // Auth behaviour: an unknown key must not be mistaken for success, and there is no OAuth challenge.
    const bogus = await rpc({ jsonrpc: "2.0", id: id++, method: "tools/call", params: { name: "arena_ping", arguments: {} } }, { ...sess, authorization: "Bearer ark_invalid_verify_probe" });
    const bp = payload(bogus.msg);
    check(bp?.key_valid === false || bp?.auth?.valid === false, `unknown Bearer key → HTTP ${bogus.status}, auth_failed=${bp?.status === "auth_failed"}, code=${bp?.auth?.error_code || bp?.auth?.code}`);
    check(!bogus.headers.get("www-authenticate"), "no WWW-Authenticate challenge (no OAuth)");
  } catch (e) {
    bad("live checks errored: " + (e?.message || e));
  }

  for (const wk of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server"]) {
    const wait = lastCall + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    try {
      const res = await fetch(new URL(wk, ENDPOINT), { signal: AbortSignal.timeout(30000) });
      check(res.status === 404, `${wk} → HTTP ${res.status} (no OAuth discovery)`);
    } catch (e) { bad(wk + " errored: " + e.message); }
  }
}

if (liveTools) {
  console.log("\n[5] Tool names referenced in skills exist live");
  const live = new Set(liveTools.map((t) => t.name));
  const prefixes = new Set([...live].map((n) => n.split("_")[0]));
  const refs = new Set();
  for (const s of Object.values(skillText).concat([readme])) {
    for (const m of s.matchAll(/`([a-z][a-z0-9_]*)\b/g)) {
      const n = m[1];
      const after = s.slice(m.index + m[0].length);
      if (/^"?\s*:/.test(after)) continue; // JSON argument name, e.g. match_id
      if (!/^\s*\{/.test(after) && !live.has(n)) continue; // bare field name, not a call
      if (n.includes("_") && prefixes.has(n.split("_")[0])) refs.add(n);
    }
  }
  const missing = [...refs].filter((n) => !live.has(n) && !n.endsWith("_"));
  check(missing.length === 0, `${refs.size} referenced tool names checked`, "missing: " + missing.join(", "));
}

console.log(`\nResult: ${pass} passed, ${fail} failed${liveTools ? `, live tools: ${liveTools.length}` : ""}`);
process.exit(fail ? 1 : 0);
