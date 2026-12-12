// Prueba de estrés: días al azar (fijos, traslados, plazos, siesta, relleno) + mensajes durante el día. Uso: node test-fuzz.mjs [días] [semilla]
// Simulación exhaustiva: cada escenario arranca con Notion vacío y verifica invariantes y totales.
import fs from "fs";
const RealDate = Date; let NOW = 0;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } static parse(x) { return RealDate.parse(x); } };
let DB = [], nid = 1, Q = [], sent = [], MOVS = [];
const page = (p) => { const pr = JSON.parse(JSON.stringify(p.props)); if (pr.Nombre) pr.Nombre.title.forEach((x) => (x.plain_text = x.text.content)); if (pr["Descripción"]) pr["Descripción"].rich_text.forEach((x) => (x.plain_text = x.text.content)); return { id: p.id, properties: pr }; };
globalThis.fetch = async (u, o) => {
  u = String(u); const J = (x) => new Response(JSON.stringify(x)); const body = o && o.body ? JSON.parse(o.body) : null;
  if (u.endsWith("/query")) { const f = body.filter.and, d1 = f[0].date.on_or_after, d2 = f[1].date.on_or_before; return J({ results: DB.filter((p) => !p.archived && p.props["Fecha Inicio"] && (() => { const d = p.props["Fecha Inicio"].date.start.slice(0, 10); return d >= d1 && d <= d2; })()).map(page), has_more: false }); }
  if (u.endsWith("/v1/pages") && o.method === "POST" && body.parent && String(body.parent.database_id).startsWith("429dd23d")) { MOVS.push(body); return J({ id: "m" + MOVS.length }); }
  if (u.endsWith("/v1/pages") && o.method === "POST") { const p = { id: "p" + nid++, props: body.properties }; DB.push(p); return J({ id: p.id }); }
  if (u.includes("/v1/pages/") && o.method === "PATCH") { const p = DB.find((x) => x.id === u.split("/pages/")[1]); if (body.archived) p.archived = true; else Object.assign(p.props, body.properties); return J({}); }
  if (u.includes("generativelanguage")) { const r = Q.shift() || { respuesta: "Bien." }; return J({ candidates: [{ content: { parts: [{ text: JSON.stringify(r) }] } }] }); }
  if (u.includes("sendMessage")) { sent.push(body.text); return J({ ok: true }); }
  return J({ ok: true });
};
fs.writeFileSync("/tmp/fuzz_w.mjs", fs.readFileSync("/home/claude/agenda-repo/bot/worker.js", "utf8"));
const W = (await import("/tmp/fuzz_w.mjs")).default;
const env = { TELEGRAM_TOKEN: "T", NOTION_TOKEN: "N", GEMINI_KEY: "G", WEBHOOK_SECRET: "S", ALLOWED_CHAT_ID: "1" };
const HAB = { "302dd23d-90e3-80ce-ba48-e8c2769cee44": "Estudios", "30edd23d-90e3-8043-b189-dcbda6a3d20f": "Trabajo", "302dd23d-90e3-80e3-99dc-f4ce6e8dbda8": "Lectura", "3cddd23d-90e3-8086-a032-c446ac8ab3fe": "Sueño", "302dd23d-90e3-8002-83b7-cfab600d68fa": "Ejercicio", "302dd23d-90e3-80f5-a84c-c2eb30e389ab": "Finanzas", "302dd23d-90e3-80d0-ae73-edf8d5d8f0a8": "Espiritual", "3b8dd23d-90e3-8044-a8be-d753d9a28e26": "Marca Personal" };
async function msg(dia, hora, gem) { NOW = RealDate.parse(dia + "T" + hora + ":00-03:00"); Q.push(gem); sent = []; await W.fetch(new Request("https://x/telegram", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "S" }, body: JSON.stringify({ message: { chat: { id: 1 }, date: NOW / 1000, text: "x" } }) }), env, { waitUntil() {} }); return sent.join("\n"); }
async function cron(dia, hora, c) { NOW = RealDate.parse(dia + "T" + hora + ":00-03:00"); sent = []; let p; await W.scheduled({ cron: c }, env, { waitUntil(x) { p = x; } }); await p; return sent.join("\n"); }
const rows = () => DB.filter((p) => !p.archived).map((p) => ({ n: p.props.Nombre.title[0].text.content, e: p.props.Estado ? p.props.Estado.status.name : "", m: p.props["Duración (min)"] ? p.props["Duración (min)"].number : 0, i: p.props["Fecha Inicio"] ? p.props["Fecha Inicio"].date.start : "", f: p.props["Fecha Fin"] ? p.props["Fecha Fin"].date.start : "", h: p.props.Habilidad && p.props.Habilidad.relation[0] ? HAB[p.props.Habilidad.relation[0].id] : "", pen: p.props.Penalizado && p.props.Penalizado.checkbox }));
let fallas = 0;
function check(nombre, cond, extra) { if (!cond) { fallas++; console.log("  ❌ " + nombre + (extra ? " → " + extra : "")); } else console.log("  ✅ " + nombre); }
function sinSuperposiciones() {
  const t = rows().filter((r) => r.i.length > 10 && !(/sue/i.test(r.n) && r.m >= 180)).map((r) => ({ ...r, a: RealDate.parse(r.i), b: RealDate.parse(r.f) }));
  const malas = []; for (let x = 0; x < t.length; x++) for (let y = x + 1; y < t.length; y++) if (t[x].a < t[y].b && t[y].a < t[x].b) malas.push(t[x].n + "/" + t[y].n);
  check("sin superposiciones", !malas.length, malas.slice(0, 4).join(", "));
  const cero = rows().filter((r) => r.i.length > 10 && RealDate.parse(r.f) <= RealDate.parse(r.i)); check("sin bloques de duración cero", !cero.length, cero.map((r) => r.n).join(","));
}
const hechoMin = (h, dia) => rows().filter((r) => r.e === "Hecho" && r.h === h && (!dia || (r.i.length > 10 ? (() => { const d = new RealDate(RealDate.parse(r.i) - 3 * 3600e3); const hh = d.getUTCHours(); const f = d.toISOString().slice(0, 10); return hh < 5 ? new RealDate(RealDate.parse(f) - 864e5).toISOString().slice(0, 10) === dia : f === dia; })() : r.i === dia))).reduce((a, r) => a + r.m, 0);
const hora = (s) => s.length > 10 ? new RealDate(RealDate.parse(s) - 3 * 3600e3).toISOString().slice(11, 16) : s;
const buscar = (n, est) => rows().filter((r) => r.n === n && (!est || r.e === est));
const reset = () => { DB = []; nid = 1; Q = []; MOVS = []; };
const tabla = () => rows().filter((r) => r.i.length > 10).sort((a, b) => (a.i < b.i ? -1 : 1)).map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n + " [" + r.e + "] " + r.m).join("\n");
const D = "2026-11-30", D2 = "2026-12-01";


let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const T = "2026-12-09"; let problemas = 0;
const mss = (s) => RealDate.parse(s);
const N = +process.argv[2] || 300; seed = +process.argv[3] || 7;
for (let caso = 0; caso < N; caso++) {
  reset();
  await cron(T, "06:00", "0 9 * * *");
  const h0 = 7 + Math.floor(rnd() * 10), m0 = pick([0, 7, 15, 22, 40, 53]);
  const ahora = String(h0).padStart(2, "0") + ":" + String(m0).padStart(2, "0");
  const fijos = [];
  if (rnd() < 0.6) { const h = h0 + 1 + Math.floor(rnd() * 6); if (h < 23) fijos.push({ nombre: "Llamada con cliente", habilidad: "Trabajo", desde: h + ":30", min: pick([30, 45, 60]) }); }
  if (rnd() < 0.5) { const h = h0 + 2 + Math.floor(rnd() * 6); if (h < 21) { fijos.push({ nombre: "Traslado a pádel", desde: h + ":10", min: 30 }, { nombre: "Pádel", habilidad: "Ejercicio", desde: h + ":40", min: 90 }, { nombre: "Traslado a casa", desde: (h + 2) + ":10", min: 30 }); } }
  const bloques = [];
  if (rnd() < 0.5) bloques.push({ nombre: "Hábitos" });
  if (rnd() < 0.6) bloques.push({ nombre: "Ejercicio", habilidad: "Ejercicio", min: 90, antes: pick([undefined, "12:00", "15:00", "19:00"]), despues_de: pick([undefined, undefined, "14:00"]) });
  if (rnd() < 0.5) bloques.push({ nombre: "Siesta", habilidad: "Sueño", min: pick([20, 30]) });
  if (rnd() < 0.8) bloques.push({ nombre: pick(["Estudio Informática", "Estudio Física"]), habilidad: "Estudios", min: pick([null, 90, 150, 240]), despues_de: pick([undefined, "Pádel", "20:00", "Llamada con cliente"]) });
  if (rnd() < 0.5) bloques.push({ nombre: "Trabajo Diario", habilidad: "Trabajo", min: pick([30, 60, 120]), antes: pick([undefined, "18:00"]) });
  const g = { planificar: { dormir: pick(["23:30", "00:00", "01:00", "02:00"]), fijos, bloques } };
  if (rnd() < 0.6) g.ahora = { nombre: "Trabajo Diario", habilidad: "Trabajo", min: pick([null, null, 45]), en: 0 };
  let out;
  try { out = await msg(T, ahora, g); } catch (e) { problemas++; console.log("CRASH", caso, e.message); continue; }
  if (/No pude procesarlo/.test(out)) { problemas++; console.log("ERROR", caso, out.slice(0, 200)); continue; }
  const chequear = (out, full) => {
  const L = rows().filter((r) => r.i.length > 10 && r.i.slice(0, 10) >= T && !/sue[ñn]o/i.test(r.n)).map((r) => ({ ...r, a: mss(r.i), b: mss(r.f) })).sort((x, y) => x.a - y.a);
  const err = [];
  for (let k = 0; k < L.length; k++) {
    if (L[k].b <= L[k].a) err.push("cero " + L[k].n);
    if (k && L[k].a < L[k - 1].b && !(/Ojo|⚠️/.test(out) && [L[k], L[k - 1]].some((r) => r.e === "En progreso" || r.e === "Hecho")) && !(/Llamada|Pádel|Traslado/.test(L[k].n) && /Llamada|Pádel|Traslado/.test(L[k - 1].n) && true)) err.push("pisa " + L[k - 1].n + "/" + L[k].n + " " + hora(L[k].i));
    if (k && L[k].a === L[k - 1].b && !/traslado/i.test(L[k - 1].n + L[k].n) && L[k - 1].e !== "Hecho" && L[k - 1].e !== "En progreso") err.push("sin pausa " + L[k - 1].n + "→" + L[k].n + " " + hora(L[k].i));
    if (k && L[k].a - L[k - 1].b > 40 * 60e3 && L[k].a < mss(T + "T23:00:00-03:00") && L[k - 1].b > mss(T + "T" + ahora + ":00-03:00")) err.push("hueco " + hora(L[k - 1].f) + "→" + hora(L[k].i));
    if (L[k].m < 15 && /Estudio|Trabajo/.test(L[k].n)) err.push("fragmento " + L[k].n + " " + L[k].m);
  }
  const alm = L.find((r) => r.n === "Almuerzo"), sie = L.find((r) => r.n === "Siesta");
  if (sie && alm && sie.e === "Pendientes" && sie.a < alm.b) err.push("siesta antes del almuerzo");
  if (sie && sie.e === "Pendientes" && hora(sie.i) < "12:00") err.push("siesta a la mañana " + hora(sie.i));
  const pad = L.find((r) => r.n === "Traslado a casa");
  bloques.filter((b) => b.despues_de === "Pádel").forEach((b) => { if (pad) L.filter((r) => r.n === b.nombre).forEach((r) => { if (r.a < pad.b) err.push(b.nombre + " antes del pádel " + hora(r.i)); }); });
  bloques.filter((b) => b.despues_de === "20:00").forEach((b) => L.filter((r) => r.n === b.nombre && r.e !== "En progreso").forEach((r) => { if (hora(r.i) < "20:00" && r.i.slice(0, 10) === T) err.push(b.nombre + " antes de las 20 " + hora(r.i)); }));
  const ej = L.find((r) => r.n === "Ejercicio"), bej = bloques.find((b) => b.nombre === "Ejercicio");
  if (full && bej && bej.antes && ej && hora(ej.f) > bej.antes && !/no llega antes/.test(out)) err.push("gym después de " + bej.antes + " sin aviso " + hora(ej.i));
  if (rows().filter((r) => r.n === "Ejercicio" && r.e !== "Hecho" && !r.pen).length > 1) err.push("dos gimnasios");
  if (full && g.ahora && !(g.ahora.min > 0)) { const t = L.find((r) => r.e === "En progreso"); if (!t || hora(t.i) !== ahora) err.push("lo de ahora no arranca ya"); }
    return err;
  };
  let todo = out; let err = chequear(out, true);
  if (caso === +process.argv[4]) { console.log(out); console.log(rows().filter((r) => r.i.length > 10).sort((x, y) => mss(x.i) - mss(y.i)).map((r) => '    ' + hora(r.i) + '-' + hora(r.f) + ' ' + r.n + ' [' + r.e + ']').join('\n')); }
  /* mensajes siguientes del día: terminé lo que estaba, arranco lo próximo */
  let reloj = mss(T + "T" + ahora + ":00-03:00");
  for (let paso = 0; paso < 4 && rnd() < 0.8; paso++) {
    { const pr = rows().find((r) => r.e === "En progreso" && r.i.length > 10); const nx = rows().filter((r) => r.i.length > 10 && r.e === "Pendientes" && mss(r.i) > reloj).sort((x, y) => mss(x.i) - mss(y.i))[0];
      const base = pr ? mss(pr.f) : nx ? mss(nx.i) : reloj + 3600e3; reloj = Math.max(reloj + 60e3, base + Math.floor(rnd() * 12) * 60e3); }
    const hh = new RealDate(reloj - 3 * 3600e3).toISOString().slice(11, 16);
    if (hh < ahora) break;
    const prox = rows().filter((r) => r.i.length > 10 && r.e === "Pendientes" && Math.abs(mss(r.i) - reloj) <= 20 * 60e3 && !/traslado|llamada|pádel|sue/i.test(r.n)).sort((a, b) => mss(a.i) - mss(b.i))[0];
    const prog = rows().find((r) => r.e === "En progreso");
    const g2 = {};
    if (prog && rnd() < 0.8) g2.hecho = [{ nombre: prog.n, habilidad: prog.h, min: null }];
    if (prox) g2.ahora = { nombre: prox.n, habilidad: prox.h, min: rnd() < 0.5 ? null : prox.m, en: 0 };
    try { const o2 = await msg(T, hh, g2); todo += o2; const e2 = chequear(todo, false).map((x) => "[paso " + hh + " " + JSON.stringify(g2) + "] " + x); err = err.concat(e2); if (e2.length) break; if (/No pude procesarlo/.test(o2)) { problemas++; console.log("ERROR paso", caso, o2.slice(0, 200)); } } catch (e) { problemas++; console.log("CRASH paso", caso, e.stack); }
  }
  if (err.length) { problemas++; console.log("ERR " + err.join(" | ")); if ((globalThis.cnt = (globalThis.cnt || 0) + 1) < 4) { const L = rows().filter((r) => r.i.length > 10 && r.i.slice(0, 10) >= T).sort((x, y) => mss(x.i) - mss(y.i)); console.log("caso " + caso + " ahora " + ahora + " " + JSON.stringify(g)); console.log("  " + err.join(" | ")); console.log(L.map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n + " [" + r.e + "]").join("\n")); } }
}
const tipos = {}; console.log(problemas ? "❌ " + problemas + " casos con problemas" : "✅ " + N + " días aleatorios sin problemas (con 0 a 4 mensajes cada uno)");
