// Simulación exhaustiva: cada escenario arranca con Notion vacío y verifica invariantes y totales.
import fs from "fs";
const RealDate = Date; let NOW = 0;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } static parse(x) { return RealDate.parse(x); } };
let DB = [], nid = 1, Q = [], sent = [], MOVS = [];
const page = (p) => { const pr = JSON.parse(JSON.stringify(p.props)); if (pr.Nombre) pr.Nombre.title.forEach((x) => (x.plain_text = x.text.content)); if (pr["Descripción"]) pr["Descripción"].rich_text.forEach((x) => (x.plain_text = x.text.content)); return { id: p.id, properties: pr }; };
globalThis.fetch = async (u, o) => {
  u = String(u); const J = (x) => new Response(JSON.stringify(x)); const body = o && o.body ? JSON.parse(o.body) : null;
  if (u.endsWith("/query") && body.filter.property === "Descripción" && body.filter.rich_text.contains) { const c = body.filter.rich_text.contains; const L = DB.filter((p) => !p.archived && p.props["Descripción"] && p.props["Descripción"].rich_text.map((x) => x.text.content).join("").includes(c)).sort((a, b) => String(b.props["Fecha Inicio"] ? b.props["Fecha Inicio"].date.start : "").localeCompare(String(a.props["Fecha Inicio"] ? a.props["Fecha Inicio"].date.start : ""))); return J({ results: L.slice(0, body.page_size || 100).map(page), has_more: false }); }
  if (u.endsWith("/query") && body.filter.property === "Descripción") { const sw = body.filter.rich_text.starts_with; return J({ results: DB.filter((p) => !p.archived && p.props["Descripción"] && p.props["Descripción"].rich_text.map((x) => x.text.content).join("").startsWith(sw)).map(page), has_more: false }); }
  if (u.endsWith("/query")) { const f = body.filter.and, d1 = f[0].date.on_or_after, d2 = f[1].date.on_or_before; return J({ results: DB.filter((p) => !p.archived && p.props["Fecha Inicio"] && (() => { const d = p.props["Fecha Inicio"].date.start.slice(0, 10); return d >= d1 && d <= d2; })()).map(page), has_more: false }); }
  if (u.endsWith("/v1/pages") && o.method === "POST" && body.parent && String(body.parent.database_id).startsWith("429dd23d")) { MOVS.push(body); return J({ id: "m" + MOVS.length }); }
  if (u.endsWith("/v1/pages") && o.method === "POST") { const p = { id: "p" + nid++, props: body.properties }; DB.push(p); return J({ id: p.id }); }
  if (u.includes("/v1/pages/") && o.method === "PATCH") { const p = DB.find((x) => x.id === u.split("/pages/")[1]); if (body.archived) p.archived = true; else Object.assign(p.props, body.properties); return J({}); }
  if (u.includes("generativelanguage")) { const r = Q.shift() || { respuesta: "Bien." }; return J({ candidates: [{ content: { parts: [{ text: JSON.stringify(r) }] } }] }); }
  if (u.includes("sendMessage")) { sent.push(body.text); return J({ ok: true }); }
  return J({ ok: true });
};
fs.writeFileSync("/tmp/suite_w.mjs", fs.readFileSync(new URL("./worker.js", import.meta.url), "utf8"));
const W = (await import("/tmp/suite_w.mjs")).default;
const env = { TELEGRAM_TOKEN: "T", NOTION_TOKEN: "N", GEMINI_KEY: "G", WEBHOOK_SECRET: "S", ALLOWED_CHAT_ID: "1" };
const HAB = { "302dd23d-90e3-80ce-ba48-e8c2769cee44": "Estudios", "30edd23d-90e3-8043-b189-dcbda6a3d20f": "Trabajo", "302dd23d-90e3-80e3-99dc-f4ce6e8dbda8": "Lectura", "3cddd23d-90e3-8086-a032-c446ac8ab3fe": "Sueño", "302dd23d-90e3-8002-83b7-cfab600d68fa": "Ejercicio", "302dd23d-90e3-80f5-a84c-c2eb30e389ab": "Finanzas", "302dd23d-90e3-80d0-ae73-edf8d5d8f0a8": "Espiritual", "3b8dd23d-90e3-8044-a8be-d753d9a28e26": "Marca Personal" };
async function msg(dia, hora, gem, texto) { NOW = RealDate.parse(dia + "T" + hora + ":00-03:00"); Q.push(gem); sent = []; await W.fetch(new Request("https://x/telegram", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "S" }, body: JSON.stringify({ message: { chat: { id: 1 }, date: NOW / 1000, text: texto || "x" } }) }), env, { waitUntil() {} }); return sent.join("\n"); }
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

console.log("\n1) Plan del día + reportes progresivos (arranco/terminé sin minutos/descanso y vuelvo)");
reset();
await msg(D, "07:45", { planificar: { despertar: "07:30", dormir: "01:00", fijos: [{ nombre: "Ejercicio", habilidad: "Ejercicio", desde: "18:00", min: 90 }], bloques: [{ nombre: "Estudio Informática", habilidad: "Estudios", min: 90 }, { nombre: "Contestar WhatsApp", habilidad: "Trabajo", min: 25 }, { nombre: "Estudio Física", habilidad: "Estudios", min: 80 }] } });
sinSuperposiciones();
check("gimnasio 90 min a las 18", buscar("Ejercicio").some((r) => hora(r.i) === "18:00" && r.m === 90));
check("un solo bloque de cada hábito", ["Meditar", "Lectura", "Estudiar Inversiones", "Marca Personal"].every((n) => buscar(n).length <= 1));
check("almuerzo y cena planificados", buscar("Almuerzo").length === 1 && buscar("Cena").length === 1);
check("el día se rellena hasta la noche", rows().some((r) => r.i.length > 10 && hora(r.i) >= "22:00" && r.h === "Estudios"));
await msg(D, "08:20", { hecho: [{ nombre: "Desayuno", min: null }, { nombre: "Meditar", habilidad: "Espiritual", min: 7 }], ahora: { nombre: "Estudio Informática", habilidad: "Estudios", en: 0 } });
await msg(D, "09:55", { hecho: [{ nombre: "Estudio Informática", habilidad: "Estudios", min: null }], ahora: { nombre: "Contestar WhatsApp", habilidad: "Trabajo", en: 5 } });
check("informática 08:20–09:55 = 95 min", hechoMin("Estudios", D) === 95, hechoMin("Estudios", D));
await msg(D, "10:25", { hecho: [{ nombre: "Contestar WhatsApp", habilidad: "Trabajo", min: null }], ahora: { nombre: "Estudio Física", habilidad: "Estudios", min: 75, en: 5 } });
check("whatsapp desde 10:00 hasta 10:25", buscar("Contestar WhatsApp", "Hecho").some((r) => hora(r.i) === "10:00" && hora(r.f) === "10:25"));
sinSuperposiciones();

console.log("\n2) Mismo mensaje mandado dos veces no duplica");
const antes = hechoMin("Trabajo", D);
await msg(D, "10:26", { hecho: [{ nombre: "Contestar WhatsApp", habilidad: "Trabajo", min: null }] });
check("trabajo no cambia al repetir", hechoMin("Trabajo", D) === antes, hechoMin("Trabajo", D) + " vs " + antes);

console.log("\n3) Lista de cosas hechas sin horas: se encadena hacia atrás desde ahora");
await msg(D, "14:00", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 75 }, { nombre: "Almuerzo" }, { nombre: "Estudio Física", habilidad: "Estudios", min: 60 }], ahora: { nombre: "Lectura", habilidad: "Lectura", min: 15, en: 0 }, despues: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 75 }] });
check("última física termina 14:00", buscar("Estudio Física", "Hecho").some((r) => hora(r.f) === "14:00" && r.m === 60));
check("lectura en progreso 14:00–14:15", buscar("Lectura", "En progreso").some((r) => hora(r.i) === "14:00" && hora(r.f) === "14:15"));
sinSuperposiciones();

console.log("\n4) Corrección con horas que pisa cosas ya registradas (caso real del 28/11)");
await msg(D, "16:00", { hecho: [{ nombre: "Trabajo Diario", habilidad: "Trabajo", desde: "15:00", hasta: "15:30" }, { nombre: "Cena", desde: "15:30", hasta: "16:00" }] });
const est0 = hechoMin("Estudios", D);
await msg(D, "16:05", { borrar: [{ nombre: "Trabajo Diario", hora: "15:00" }, { nombre: "Cena", hora: "15:30" }], hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", desde: "14:15", hasta: "15:45" }, { nombre: "Social: café con mi primo", desde: "15:45", hasta: "16:05" }] });
check("trabajo borrado de 15:00", !buscar("Trabajo Diario", "Hecho").some((r) => hora(r.i) === "15:00"));
check("estudio sumó 90 min", hechoMin("Estudios", D) === est0 + 90, hechoMin("Estudios", D) - est0);
sinSuperposiciones();

console.log("\n5) 'No voy al gimnasio' penaliza y libera el horario");
await msg(D, "16:10", { no_hace: ["Ejercicio"] });
check("ejercicio penalizado sin hora", buscar("Ejercicio").some((r) => r.pen && r.i.length === 10));
check("nada pendiente a las 18:00 por el gym", !rows().some((r) => r.e === "Pendientes" && r.n === "Ejercicio" && r.i.length > 10));
sinSuperposiciones();

console.log("\n6) Postergar: 'ahora no estudio, lo hago más tarde'");
const pendAntes = rows().filter((r) => r.e === "Pendientes" && r.h === "Estudios").reduce((a, r) => a + r.m, 0);
await msg(D, "16:15", { ahora: { nombre: "Social: mate con amigos", min: 60, en: 0 } });
const pendDesp = rows().filter((r) => r.e === "Pendientes" && r.h === "Estudios").reduce((a, r) => a + r.m, 0);
check("el estudio pendiente se corre, no se pierde (o se avisa)", pendDesp >= pendAntes - 160, pendAntes + " -> " + pendDesp);
check("nada pendiente antes de ahora", !rows().some((r) => r.e === "Pendientes" && r.i.length > 10 && RealDate.parse(r.f) < NOW - 60e3));
sinSuperposiciones();

console.log("\n7) En progreso que quedó colgado se cierra solo + pregunta por huecos (una sola vez)");
const r7 = await msg(D, "19:30", { respuesta: "ok" });
check("el mate se asumió hecho", buscar("Social: mate con amigos", "Hecho").length === 1);
const r7b = await msg(D, "19:31", { respuesta: "ok" });
check("no vuelve a preguntar el mismo hueco", (r7b.match(/No tengo nada de/g) || []).length === 0 || !r7b.includes(r7.split("No tengo nada de ")[1] ? r7.split("No tengo nada de ")[1].slice(0, 5) : "zzz"));
sinSuperposiciones();

console.log("\n8) Cierre: 'hago inversiones y me voy a dormir' (lectura ya hecha no se penaliza)");
await msg(D, "23:30", { hecho: [{ nombre: "Lectura", habilidad: "Lectura", min: 15 }], ahora: { nombre: "Estudiar Inversiones", habilidad: "Finanzas", min: 15, en: 0 }, fin_del_dia: true });
check("lectura no penalizada", !buscar("Lectura").some((r) => r.pen));
check("no queda estudio/trabajo pendiente hoy", !rows().some((r) => r.e === "Pendientes" && (r.h === "Estudios" || r.h === "Trabajo") && r.i.slice(0, 10) <= "2026-12-01" && r.i.length > 10 && RealDate.parse(r.i) < RealDate.parse(D2 + "T05:00:00-03:00")));
check("marca personal penalizada", buscar("Marca Personal").some((r) => r.pen));
await msg(D, "23:46", { hecho: [{ nombre: "Estudiar Inversiones", habilidad: "Finanzas", min: null }], fin_del_dia: true });
check("inversiones una sola vez", buscar("Estudiar Inversiones", "Hecho").length === 1);
sinSuperposiciones();

console.log("\n9) Sueño que cruza medianoche + cosas de ayer + madrugada cuenta para ayer");
await msg(D2, "01:00", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 60 }] });
check("física de la 1 AM cuenta para el 30", hechoMin("Estudios", D) > 0 && buscar("Estudio Física", "Hecho").some((r) => hora(r.f) === "01:00"));
await msg(D2, "09:00", { hecho: [{ nombre: "Sueño", habilidad: "Sueño", desde: "01:30", hasta: "08:00", fecha: D }, { nombre: "Marca Personal", habilidad: "Marca Personal", min: 30, desde: "22:00", hasta: "22:30", fecha: D }, { nombre: "Desayuno", desde: "08:00", hasta: "08:30" }], ahora: { nombre: "Estudio Física", habilidad: "Estudios", en: 0 } });
check("sueño 6 h 30 registrado", buscar("Sueño", "Hecho").some((r) => r.m === 390));
check("marca personal de ayer ya no penalizada", !buscar("Marca Personal").some((r) => r.pen));
sinSuperposiciones();

console.log("\n10) Planificar otro día con parcial y traslados");
await msg(D2, "09:05", { planificar: { fecha: "2026-12-02", despertar: "07:00", dormir: "00:30", fijos: [{ nombre: "Traslado a la facultad", desde: "09:00", hasta: "09:45" }, { nombre: "Parcial Física", habilidad: "Estudios", desde: "10:00", hasta: "12:00" }, { nombre: "Traslado a casa", desde: "12:00", min: 45 }], bloques: [{ nombre: "Repaso Física", habilidad: "Estudios", min: 60 }, { nombre: "Trabajo Diario", habilidad: "Trabajo", min: 30 }, { nombre: "Estudio Informática", habilidad: "Estudios", min: 150 }] } });
const dia3 = rows().filter((r) => r.i.startsWith("2026-12-02") || r.i.startsWith("2026-12-03T0"));
check("parcial fijo 10–12", dia3.some((r) => r.n === "Parcial Física" && hora(r.i) === "10:00"));
check("nada se pisa con el parcial", !dia3.some((r) => r.n !== "Parcial Física" && r.i.length > 10 && RealDate.parse(r.i) < RealDate.parse("2026-12-02T12:00:00-03:00") && RealDate.parse(r.f) > RealDate.parse("2026-12-02T10:00:00-03:00")));
check("estudio largo partido en módulos ≤95", !dia3.some((r) => r.h === "Estudios" && r.n !== "Parcial Física" && r.m > 95));
sinSuperposiciones();

console.log("\n11) Resumen semanal en horas (incluye trabajo, sueño por noche, social)");
const res = await cron(D2, "22:00", "0 1 * * 1"); console.log(res);
check("muestra horas de trabajo", /Trabajo: \d+ h/.test(res), res.split("\n").slice(0, 8).join(" | "));
check("muestra estudio por materia", /Estudio por materia/.test(res));
check("sueño por noche (6 h 30)", /6 h 30/.test(res));
check("muestra social", /Social: \d+ h/.test(res));

console.log("\n12) Cierre automático de las 05:00 limpia pendientes y penaliza solo hábitos");
await cron("2026-12-02", "05:00", "0 8 * * *");
check("no quedan pendientes de estudio del 1/12", !rows().some((r) => r.e === "Pendientes" && r.h === "Estudios" && r.i.startsWith("2026-12-01")));
sinSuperposiciones();

console.log("\n13) Lo que se cuenta tarde reemplaza 'Sin registrar' (no al revés)");
reset();
await msg(D, "10:00", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", desde: "08:00", hasta: "09:00" }] });
await msg(D, "13:00", { hecho: [{ nombre: "Almuerzo", desde: "12:00", hasta: "12:40" }] });
await msg(D, "13:05", { hecho: [{ nombre: "Siesta", habilidad: "Sueño", desde: "12:40", hasta: "13:00" }, { nombre: "Estudio Física", habilidad: "Estudios", desde: "09:00", hasta: "11:50" }] });
check("la siesta sigue registrada", buscar("Siesta", "Hecho").length === 1);
check("no queda 'Sin registrar' tapando lo contado", !rows().some((r) => r.n === "Sin registrar" && r.i.length > 10 && hora(r.i) < "11:50" && hora(r.f) > "09:00"));
sinSuperposiciones();

console.log("\n14) Hábitos automáticos sin hora + gimnasio fijo hecho no se penaliza + cierre con detalle");
reset();
await cron(D, "06:00", "0 9 * * *");
check("5 hábitos creados sin hora", rows().filter((r) => r.i === D).length === 5, rows().map((r) => r.n + "@" + r.i).join(","));
await msg(D, "08:00", { planificar: { despertar: "08:00", dormir: "01:00", fijos: [{ nombre: "Ejercicio", habilidad: "Ejercicio", desde: "11:30", min: 90 }], bloques: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 75 }, { nombre: "Trabajo Diario", habilidad: "Trabajo", min: 30 }], sin: [] } });
check("cada hábito quedó con hora en el día (priorizando estudio sin descartarlos)", ["Meditar", "Lectura", "Estudiar Inversiones", "Marca Personal"].every((n) => buscar(n).some((r) => r.i.length > 10)), rows().filter((r)=>/Medit|Lect|Invers|Marca/.test(r.n)).map((r) => r.n + "@" + hora(r.i)).join(","));
check("ejercicio una sola vez, a las 11:30", buscar("Ejercicio").length === 1 && buscar("Ejercicio").some((r) => hora(r.i) === "11:30"), buscar("Ejercicio").map((r) => hora(r.i)).join(","));
sinSuperposiciones();
await msg(D, "13:10", { hecho: [{ nombre: "Ejercicio", habilidad: "Ejercicio", desde: "11:30", hasta: "13:00" }] });
await msg(D, "23:00", { no_hace: ["Estudiar Inversiones"] });
const cierre = await cron(D2, "05:00", "0 8 * * *");
console.log("    " + cierre.replace(/\n/g, " | "));
check("ejercicio NO penalizado", !buscar("Ejercicio").some((r) => r.pen));
check("inversiones aparece en el cierre con sus puntos", /Estudiar Inversiones \(-45 Finanzas\)/.test(cierre));
check("estudio y trabajo por separado", /Estudio: .*Trabajo: /.test(cierre));

console.log("\n15) 'Arranco informática' no agarra el bloque de Industrias");
reset();
await msg(D, "09:00", { planificar: { despertar: "09:00", dormir: "01:00", bloques: [{ nombre: "Estudio Industrias", habilidad: "Estudios", min: 75 }, { nombre: "Estudio Informática", habilidad: "Estudios", min: 75 }], rellenar: false } });
await msg(D, "11:48", { ahora: { nombre: "Estudio Informática", habilidad: "Estudios", min: 75, en: 0 }, hecho: [{ nombre: "Tiempo muerto", desde: "11:15", hasta: "11:48" }] });
check("informática en progreso desde 11:48", buscar("Estudio Informática", "En progreso").some((r) => hora(r.i) === "11:48" && hora(r.f) === "13:03"), rows().map((r) => r.n + "[" + r.e + "]" + hora(r.i)).join(", "));
check("industrias sigue pendiente, más tarde", buscar("Estudio Industrias", "Pendientes").some((r) => hora(r.i) >= "13:03"));
check("tiempo muerto 11:15–11:48 sin 'Sin registrar'", buscar("Tiempo muerto", "Hecho").length === 1 && !buscar("Sin registrar").length);
sinSuperposiciones();

console.log("\n16) Tiempo muerto real (ratos entre bloques) + mensaje de cierre con consejos");
reset();
await msg(D, "13:00", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", desde: "09:00", hasta: "10:00" }, { nombre: "Trabajo Diario", habilidad: "Trabajo", desde: "10:20", hasta: "11:00" }, { nombre: "Estudio Física", habilidad: "Estudios", desde: "11:15", hasta: "12:45" }] });
await msg(D, "23:00", { hecho: [{ nombre: "Lectura", habilidad: "Lectura", min: 15 }], fin_del_dia: true });
const fin = sent.join("\n");
console.log("    " + fin.split("\n").filter((l) => /🌙|Te faltó|muerto/i.test(l)).join(" | "));
check("cierre dice estudio y trabajo de hoy", /Hoy estudiaste 2 h 30 min y trabajaste 0 h 40 min/.test(fin));
check("detecta 35 min de tiempo muerto entre bloques", /Tiempo muerto: 0 h 35 min/.test(fin));
check("lista hábitos que faltaron", /Te faltó: .*Marca Personal/.test(fin));
const c5 = await cron(D2, "05:00", "0 8 * * *");
check("el cierre de las 05:00 no repite el consejo", !/Hoy estudiaste/.test(c5), c5);

console.log("\n17) Recordatorio único: agenda la clase, programa el mensaje y lo manda a la hora, sin lista");
reset();
const MSG = "Manu, hoy a las 18 tenés la consulta de Organizaciones. Acordate de preguntarle al profe por tu condición de regularidad.";
await msg("2026-12-08", "20:27", { fijos: [{ nombre: "Consulta Organizaciones", habilidad: "Estudios", fecha: "2026-12-10", desde: "18:00", min: 90 }], recordatorios: [{ fecha: "2026-12-10", hora: "15:00", titulo: "Regularidad Organizaciones", mensaje: MSG }], respuesta: "Agendado." });
const conf = sent.join("\n");
check("confirma el recordatorio", /el jueves 10\/12 a las 15:00 te mando el mensaje/.test(conf), conf);
check("la confirmación no trae 'Lo que sigue'", !/Lo que sigue/.test(conf), conf);
check("la consulta quedó el jueves 18:00", buscar("Consulta Organizaciones").some((r) => hora(r.i) === "18:00" && r.i.slice(0, 10) === "2026-12-10"));
await msg("2026-12-08", "20:28", { fijos: [{ nombre: "Consulta Organizaciones", habilidad: "Estudios", fecha: "2026-12-10", desde: "18:00", min: 90 }], recordatorios: [{ fecha: "2026-12-10", hora: "15:00", titulo: "Regularidad Organizaciones", mensaje: MSG }], respuesta: "Agendado." });
check("repetir el mensaje no duplica el recordatorio", DB.filter((p) => !p.archived && /Regularidad/.test(p.props.Nombre.title[0].text.content)).length === 1);
check("el recordatorio no tiene Fecha Inicio (no aparece en la agenda de hoy)", DB.filter((p) => /Regularidad/.test(p.props.Nombre.title[0].text.content)).every((p) => !p.props["Fecha Inicio"]));
check("el recordatorio no cuenta como tarea del día", (await cron("2026-12-09", "15:00", "*/5 * * * *")) === "");
const r15 = await cron("2026-12-10", "15:00", "*/5 * * * *");
check("a las 15:00 manda solo el mensaje personalizado", r15 === "🔔 " + MSG, r15);
check("sin 'Lo que sigue' ni lista en el recordatorio", !/Lo que sigue|\d\d:\d\d–/.test(r15));
check("no lo manda dos veces", (await cron("2026-12-10", "15:05", "*/5 * * * *")) === "");
await msg("2026-12-10", "16:00", { recordatorios: [{ fecha: "2026-12-10", hora: "10:00", mensaje: "viejo" }], respuesta: "Ok." });
check("un recordatorio en el pasado se avisa y no se agenda", /ya quedó en el pasado/.test(sent.join("\n")) && !rows().some((r) => /Recordatorio/.test(r.n)));

/* ---------- Planificación integral (caso real del 09/12 y variantes) ---------- */
const T9 = "2026-12-09", T8 = "2026-12-08";
const ms_ = (s) => RealDate.parse(s);
const dia9 = () => rows().filter((r) => r.i.length > 10 && r.i.slice(0, 10) >= T9 && !/🔔/.test(r.n)).sort((a, b) => (ms_(a.i) - ms_(b.i)));
const uno = (n) => dia9().find((r) => r.n === n);
const hrs = (r) => r ? hora(r.i) + "–" + hora(r.f) : "no está";
function pausasYHuecos(desde, hasta) {
  const L = dia9().filter((r) => ms_(r.i) >= ms_(T9 + "T" + desde + ":00-03:00") && ms_(r.i) < ms_(hasta));
  const malos = [], grandes = [];
  for (let k = 1; k < L.length; k++) {
    const g = (ms_(L[k].i) - ms_(L[k - 1].f)) / 60e3;
    if (g < 0) malos.push(L[k - 1].n + "/" + L[k].n);
    if (g === 0 && !/traslado/i.test(L[k - 1].n) && !/traslado/i.test(L[k].n) && !(L[k - 1].e === "Hecho")) malos.push("sin pausa " + hora(L[k - 1].f) + " " + L[k - 1].n + "→" + L[k].n);
    if (g > 30) grandes.push(hora(L[k - 1].f) + "→" + hora(L[k].i));
  }
  return { malos, grandes };
}
async function arrancarDia9() {
  reset();
  await cron(T9, "06:00", "0 9 * * *");
  await msg(T9, "09:35", { hecho: [{ nombre: "Recuperatorio Física", habilidad: "Estudios", desde: "08:57", hasta: "09:34" }], respuesta: "Bien." });
}
const PLAN9 = { ahora: { nombre: "Trabajo Diario", habilidad: "Trabajo", min: null, en: 0, detalle: "redes sociales" }, planificar: { fijos: [{ nombre: "Llamada con Cliengo", habilidad: "Trabajo", desde: "15:30", min: 60 }, { nombre: "Traslado a pádel", desde: "17:20", min: 30 }, { nombre: "Pádel", habilidad: "Ejercicio", desde: "17:50", min: 90 }, { nombre: "Traslado a casa", desde: "19:20", min: 30 }], bloques: [{ nombre: "Hábitos" }, { nombre: "Ejercicio", habilidad: "Ejercicio", min: 90, antes: "12:00" }, { nombre: "Siesta", habilidad: "Sueño", min: 20 }, { nombre: "Estudio Informática", habilidad: "Estudios", despues_de: "Pádel" }] }, respuesta: "Listo." };

console.log("\n18) Caso real 09/12: negocio ahora, gym antes de las 12, siesta, llamada, pádel, informática después");
await arrancarDia9();
const out18 = await msg(T9, "09:40", PLAN9);
console.log(dia9().map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n + " [" + r.e + "]").join("\n"));
const tr = dia9().find((r) => r.n === "Trabajo Diario" && r.e === "En progreso");
check("trabajo arranca ya (09:40) en progreso", tr && hora(tr.i) === "09:40", hrs(tr));
const gym = uno("Ejercicio");
check("gimnasio termina antes de las 12", gym && hora(gym.f) <= "12:00" && hora(gym.i) >= "10:00", hrs(gym));
check("solo un bloque de ejercicio (gimnasio)", dia9().filter((r) => r.n === "Ejercicio").length === 1);
const alm = uno("Almuerzo"), sie = uno("Siesta");
check("almuerzo después del gimnasio, al mediodía", alm && ms_(alm.i) >= ms_(gym.f) && hora(alm.i) <= "13:00", hrs(alm));
check("siesta justo después del almuerzo (nunca antes)", sie && ms_(sie.i) >= ms_(alm.f) && ms_(sie.i) - ms_(alm.f) <= 10 * 60e3, hrs(sie));
check("la llamada sigue 15:30–16:30", hrs(uno("Llamada con Cliengo")) === "15:30–16:30");
check("el pádel está (17:50–19:20) con sus traslados", hrs(uno("Pádel")) === "17:50–19:20" && !!uno("Traslado a pádel") && !!uno("Traslado a casa"));
const inf = dia9().filter((r) => /Inform/.test(r.n));
check("informática solo después del pádel", inf.length && inf.every((r) => hora(r.i) >= "19:50" || r.i.slice(0, 10) > T9), inf.map(hrs).join(", "));
check("hábitos con hora hoy (meditar, lectura, inversiones, marca)", ["Meditar", "Lectura", "Estudiar Inversiones", "Marca Personal"].every((n) => !!uno(n)), ["Meditar", "Lectura", "Estudiar Inversiones", "Marca Personal"].map((n) => n + " " + hrs(uno(n))).join(", "));
check("hábitos antes del pádel (los pidió después del negocio)", ["Meditar", "Lectura", "Estudiar Inversiones", "Marca Personal"].every((n) => uno(n) && hora(uno(n).i) < "17:20"));
const ph = pausasYHuecos("09:40", T9 + "T23:59:00-03:00");
check("siempre hay pausa entre bloques y nada se pisa", !ph.malos.length, ph.malos.join(", "));
check("sin huecos vacíos de más de 30 min", !ph.grandes.length, ph.grandes.join(", "));
check("la respuesta muestra el día completo", /📋 Lo que sigue:[\s\S]*Pádel[\s\S]*Inform/.test(out18), out18);
sinSuperposiciones();

console.log("\n19) Mensajes siguientes: las restricciones se mantienen al reordenar");
await msg(T9, "10:30", { hecho: [{ nombre: "Trabajo Diario", habilidad: "Trabajo", min: null }], ahora: { nombre: "Ejercicio", habilidad: "Ejercicio", en: 0 } });
await msg(T9, "12:10", { hecho: [{ nombre: "Ejercicio", habilidad: "Ejercicio", min: null }], ahora: { nombre: "Almuerzo", en: 0 } });
await msg(T9, "12:50", { hecho: [{ nombre: "Almuerzo", min: null }], ahora: { nombre: "Siesta", habilidad: "Sueño", min: 20, en: 0 } });
const inf2 = dia9().filter((r) => /Inform/.test(r.n) && r.e !== "Hecho");
check("informática sigue después del pádel", inf2.length && inf2.every((r) => hora(r.i) >= "19:50" || r.i.slice(0, 10) > T9), inf2.map(hrs).join(", "));
check("ejercicio quedó hecho una sola vez", dia9().filter((r) => r.h === "Ejercicio" && r.e === "Hecho").length === 1);
sinSuperposiciones();

console.log("\n20) 'Ayer anduve 3 horas en bici' va a AYER, sin horario inventado, y saca la penalización");
reset();
await cron(T8, "06:00", "0 9 * * *");
await cron(T9, "05:00", "0 8 * * *");
check("ayer el ejercicio quedó penalizado", rows().some((r) => r.n === "Ejercicio" && r.pen && r.i === T8));
await cron(T9, "06:00", "0 9 * * *");
await msg(T9, "09:34", { hecho: [{ nombre: "Ejercicio", habilidad: "Ejercicio", min: 180, detalle: "bicicleta", fecha: T8 }, { nombre: "Recuperatorio Física", habilidad: "Estudios", min: 37 }] });
const bici = rows().find((r) => r.n === "Ejercicio" && r.i.slice(0, 10) === T8);
check("bici en el 08/12, 180 min, hecha y sin penalización", bici && bici.e === "Hecho" && bici.m === 180 && !bici.pen && bici.i.length === 10, JSON.stringify(bici));
check("hoy no aparece ejercicio hecho a la mañana", !rows().some((r) => r.h === "Ejercicio" && r.e === "Hecho" && r.i.slice(0, 10) === T9));
check("el gimnasio de hoy sigue pendiente", rows().some((r) => r.n === "Ejercicio" && r.e === "Pendientes" && r.i.slice(0, 10) === T9));

console.log("\n21) 'Ahora me pongo a trabajar' sin minutos no pisa la llamada que viene");
reset();
await cron(T9, "06:00", "0 9 * * *");
await msg(T9, "14:50", { fijos: [{ nombre: "Llamada con Cliengo", habilidad: "Trabajo", desde: "15:30", min: 60 }], ahora: { nombre: "Trabajo Diario", habilidad: "Trabajo", en: 0 } });
const tr21 = uno("Trabajo Diario");
check("el trabajo termina antes de las 15:30", tr21 && hora(tr21.f) <= "15:30", hrs(tr21));
sinSuperposiciones();

console.log("\n22) Gimnasio 'antes de las 12' pedido a las 11: avisa y lo pone lo antes posible");
reset();
await cron(T9, "06:00", "0 9 * * *");
const o22 = await msg(T9, "11:00", { planificar: { bloques: [{ nombre: "Ejercicio", habilidad: "Ejercicio", min: 90, antes: "12:00" }, { nombre: "Estudio Física", habilidad: "Estudios", min: 120 }] } });
const g22 = uno("Ejercicio");
check("el gimnasio arranca ya", g22 && hora(g22.i) === "11:00", hrs(g22));
check("avisa que no llega antes de las 12", /no llega antes de 12:00/.test(o22), o22);
sinSuperposiciones();

console.log("\n23) Otro día: facultad de 8 a 12 con traslados, gimnasio a la tarde, física a la noche");
reset();
await msg(T8, "22:00", { planificar: { fecha: T9, despertar: "06:30", dormir: "00:30", fijos: [{ nombre: "Traslado a la facultad", desde: "07:20", min: 40 }, { nombre: "Cursada Organizaciones", habilidad: "Estudios", desde: "08:00", hasta: "12:00" }, { nombre: "Traslado a casa", desde: "12:00", min: 40 }], bloques: [{ nombre: "Ejercicio", habilidad: "Ejercicio", min: 90, despues_de: "14:00" }, { nombre: "Estudio Física", habilidad: "Estudios", min: 150, despues_de: "20:00" }] } });
console.log(dia9().map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n).join("\n"));
const g23 = uno("Ejercicio"), a23 = uno("Almuerzo"), fis = dia9().filter((r) => /Física/.test(r.n));
check("desayuno antes de salir", uno("Desayuno") && hora(uno("Desayuno").f) <= "07:20", hrs(uno("Desayuno")));
check("almuerzo al volver (12:40 en adelante)", a23 && hora(a23.i) >= "12:40" && hora(a23.i) <= "13:30", hrs(a23));
check("gimnasio a la tarde", g23 && hora(g23.i) >= "14:00" && hora(g23.i) < "19:00", hrs(g23));
check("física a la noche (desde 20:00)", fis.length && fis.every((r) => hora(r.i) >= "20:00" || r.i.slice(0, 10) > T9), fis.map(hrs).join(", "));
const ph23 = pausasYHuecos("06:30", T9 + "T23:59:00-03:00");
check("pausas entre bloques y nada se pisa", !ph23.malos.length, ph23.malos.join(", "));
check("sin huecos vacíos de más de 30 min (salvo la facultad)", !ph23.grandes.length, ph23.grandes.join(", "));
sinSuperposiciones();

console.log("\n24) Siesta pedida con el almuerzo ya hecho: va después, nunca a la mañana");
reset();
await cron(T9, "06:00", "0 9 * * *");
await msg(T9, "13:20", { hecho: [{ nombre: "Almuerzo", desde: "12:40", hasta: "13:20" }], planificar: { bloques: [{ nombre: "Siesta", habilidad: "Sueño", min: 20 }, { nombre: "Estudio Física", habilidad: "Estudios", min: 90 }] } });
const s24 = uno("Siesta");
check("siesta 13:20 en adelante", s24 && hora(s24.i) >= "13:20" && hora(s24.i) <= "13:35", hrs(s24));
sinSuperposiciones();

console.log("\n25) Caso real 11/12: mañana de examen contada de golpe + plan del resto + cuántas horas");
reset();
const T11 = "2026-12-11";
await msg("2026-12-08", "20:27", { fijos: [{ nombre: "Consulta Organizaciones", habilidad: "Estudios", fecha: "2026-12-10", desde: "18:00", min: 60 }] });
await msg("2026-12-10", "22:00", { fijos: [{ nombre: "Recuperatorio Informática", habilidad: "Estudios", fecha: T11, desde: "07:30", min: 90 }] });
await cron(T11, "06:00", "0 9 * * *");
const o25 = await msg(T11, "11:48", { hecho: [{ nombre: "Ducha", desde: "06:30", min: 20 }, { nombre: "Traslado a la facultad", hasta: "07:30", min: 40 }, { nombre: "Recuperatorio Informática", habilidad: "Estudios", desde: "07:30", hasta: "10:30" }, { nombre: "Traslado a casa", desde: "10:30", min: 40 }, { nombre: "Desayuno", hasta: "11:30", min: 20 }], ahora: { nombre: "Trabajo Diario", habilidad: "Trabajo", min: null, en: 0, detalle: "armar videos" }, planificar: { fijos: [{ nombre: "Consulta Organizaciones" }], bloques: [{ nombre: "Agencia IA", habilidad: "Trabajo", min: 60 }, { nombre: "Ejercicio", habilidad: "Ejercicio", min: 90, despues_de: "Almuerzo" }, { nombre: "Estudio Física", habilidad: "Estudios" }] }, capacidad: true });
const D11 = () => rows().filter((r) => r.i.length > 10 && r.i.slice(0, 10) === T11).sort((a, b) => RealDate.parse(a.i) - RealDate.parse(b.i));
console.log(D11().map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n + " [" + r.e + "]").join("\n"));
const rec = D11().filter((r) => /Inform/.test(r.n));
check("el examen es un solo bloque: Recuperatorio Informática 07:30–10:30 hecho", rec.length === 1 && rec[0].n === "Recuperatorio Informática" && hrs(rec[0]) === "07:30–10:30" && rec[0].e === "Hecho", rec.map(hrs).join(","));
check("ducha, traslados y desayuno registrados", ["Ducha", "Traslado a la facultad", "Traslado a casa", "Desayuno"].every((n) => D11().some((r) => r.n === n && r.e === "Hecho")));
check("no inventa una consulta hoy y avisa que era el jueves", !D11().some((r) => /Consulta/.test(r.n)) && /Consulta Organizaciones: jueves 10\/12 18:00 \(ya pasó, no es hoy\)/.test(o25), o25);
check("no dice 'se pisa' con el examen", !/se pisa/.test(o25), o25);
check("bloque de Agencia IA de 60", D11().some((r) => r.n === "Agencia IA" && r.m === 60));
const al = D11().find((r) => r.n === "Almuerzo"), gy = D11().find((r) => r.n === "Ejercicio");
check("gimnasio después del almuerzo", al && gy && RealDate.parse(gy.i) >= RealDate.parse(al.f), hrs(al) + " / " + hrs(gy));
check("solo física como estudio", D11().filter((r) => r.h === "Estudios" && r.e !== "Hecho").every((r) => /F[ií]sica/.test(r.n)));
check("responde cuántas horas de trabajo y estudio quedan", /📊 Hoy ya hiciste: [\s\S]*Lo que queda planificado: [\s\S]*Si cumplís todo/.test(o25), o25);
sinSuperposiciones();

console.log("\n26) Reprogramar un evento lo MUEVE (no lo duplica) y avisa 1 h y 15 min antes");
reset();
await msg("2026-12-08", "20:27", { fijos: [{ nombre: "Consulta Organizaciones", habilidad: "Estudios", fecha: "2026-12-10", desde: "18:00", min: 60 }] });
const o26 = await msg("2026-12-10", "15:04", { fijos: [{ nombre: "Consulta Organizaciones", habilidad: "Estudios", fecha: "2026-12-11", desde: "15:00", min: 60 }] });
const cons = rows().filter((r) => /Consulta Organizaciones/.test(r.n));
check("queda una sola consulta, el viernes 15:00", cons.length === 1 && cons[0].i.slice(0, 10) === "2026-12-11" && hora(cons[0].i) === "15:00", cons.map((r) => r.i).join(", "));
check("dice que la sacó del jueves", /Saqué Consulta Organizaciones del jueves 10\/12 18:00/.test(o26), o26);
await msg("2026-12-11", "09:00", { fijos: [{ nombre: "Consulta Organizaciones", habilidad: "Estudios", desde: "15:00", min: 60 }] });
check("repetirla el mismo día no la duplica", rows().filter((r) => /Consulta Organizaciones/.test(r.n)).length === 1);
const a1 = await cron("2026-12-11", "14:00", "*/5 * * * *");
check("aviso 1 h antes", /En 1 hora: Consulta Organizaciones a las 15:00/.test(a1), a1);
check("no repite el aviso de 1 h", !/En 1 hora/.test(await cron("2026-12-11", "14:05", "*/5 * * * *")));
const a2 = await cron("2026-12-11", "14:45", "*/5 * * * *");
check("aviso 15 min antes", /En 15 minutos: Consulta Organizaciones/.test(a2), a2);
check("no repite el de 15 min", (await cron("2026-12-11", "14:50", "*/5 * * * *")) === "");

console.log("\n27) '¿Cuántas horas estudié y trabajé en los últimos 30 días? promedio, máximo y mínimo'");
reset();
await msg("2026-12-09", "12:00", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", desde: "09:00", hasta: "12:00" }] });
await msg("2026-12-10", "12:00", { hecho: [{ nombre: "Trabajo Diario", habilidad: "Trabajo", desde: "10:00", hasta: "11:30" }, { nombre: "Estudio Informática", habilidad: "Estudios", desde: "11:30", hasta: "12:00" }] });
const o27 = await msg("2026-12-11", "16:27", { horas_periodo: { dias: 30 }, respuesta: "Ahí va." });
console.log(o27);
check("total de estudio 3 h 30 min", /📚 Estudio: 3 h 30 min en total/.test(o27));
check("máximo de estudio el 09/12", /Máximo: 3 h \(mié 09\/12\)/.test(o27));
check("trabajo 1 h 30 min", /💼 Trabajo: 1 h 30 min en total/.test(o27));
check("promedio sobre 30 días", /Promedio: 7 min por día/.test(o27));

console.log("\n28) 'Ahora leo y después estudio; hasta las 12; clientes, videos y física; nivelalo con trabajo'");
reset();
await cron(T11, "06:00", "0 9 * * *");
await msg(T11, "16:00", { hecho: [{ nombre: "Recuperatorio Física", habilidad: "Estudios", desde: "07:30", hasta: "10:30" }, { nombre: "Trabajo Diario", habilidad: "Trabajo", desde: "11:00", hasta: "12:20" }, { nombre: "Ejercicio", habilidad: "Ejercicio", desde: "14:20", hasta: "15:20" }] });
const o28 = await msg(T11, "16:40", { ahora: { nombre: "Lectura", habilidad: "Lectura", en: 0 }, planificar: { dormir: "00:00", bloques: [{ nombre: "Estudio Física", habilidad: "Estudios" }, { nombre: "Contactar clientes", habilidad: "Trabajo" }, { nombre: "Grabar videos", habilidad: "Trabajo" }] }, capacidad: true });
console.log(D11().filter((r) => r.e !== "Hecho").map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n + " [" + r.e + "]").join("\n"));
const lec = D11().find((r) => r.n === "Lectura");
check("la lectura arranca ya (16:40) en progreso", lec && hora(lec.i) === "16:40" && lec.e === "En progreso", hrs(lec));
check("una sola lectura", D11().filter((r) => r.n === "Lectura").length === 1);
check("no vuelve a poner ejercicio", !D11().some((r) => r.n === "Ejercicio" && r.e !== "Hecho"));
check("bloques de contactar clientes y grabar videos", D11().some((r) => r.n === "Contactar clientes") && D11().some((r) => r.n === "Grabar videos"));
check("nada de 'Estudio' a secas: es Física", !D11().some((r) => r.n === "Estudio") && D11().some((r) => r.n === "Estudio Física" && r.e === "Pendientes"));
const sum = (h) => D11().filter((r) => r.h === h).reduce((a, r) => a + r.m, 0);
check("el día queda parejo (trabajo y estudio a menos de 1 h 30 de diferencia)", Math.abs(sum("Estudios") - sum("Trabajo")) <= 90, "estudio " + sum("Estudios") + " / trabajo " + sum("Trabajo"));
check("dice las horas", /📊 Hoy ya hiciste/.test(o28));
console.log(D11().filter((r) => r.e !== "Hecho").map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n).join("\n"));
const trAntes = sum("Trabajo");
const o28b = await msg(T11, "16:45", { planificar: { reparto: { estudio: 1, trabajo: 2 } }, capacidad: true });
check("'más trabajo' cambia el reparto: suma trabajo al día", sum("Trabajo") > trAntes, "estudio " + sum("Estudios") + " / trabajo " + sum("Trabajo"));
check("conserva clientes y videos", ["Contactar clientes", "Grabar videos"].every((n) => D11().some((r) => r.n === n && r.e === "Pendientes")));
check("y la lectura sigue en curso", D11().some((r) => r.n === "Lectura" && r.e === "En progreso"));
sinSuperposiciones();

console.log("\n29) Libro y página: se anota y se recuerda al volver a leer");
reset();
await msg(T11, "17:03", { hecho: [{ nombre: "Lectura", habilidad: "Lectura", min: 20, libro: { titulo: "Zero to One", pagina: 43 } }], ahora: { nombre: "Estudio Física", habilidad: "Estudios", en: 0 } });
check("la lectura guarda libro y página", DB.some((p) => /📖 Zero to One — pág\. 43/.test((p.props["Descripción"] || { rich_text: [] }).rich_text.map((x) => x.text.content).join(""))));
const o29 = await msg("2026-12-12", "10:00", { ahora: { nombre: "Lectura", habilidad: "Lectura", en: 0 } });
const o29b = await msg("2026-12-12", "13:33", { respuesta: "No tengo registrada la última página." }, "en que pagina me quede");
check("'en qué página me quedé' responde con el dato y no con 'no tengo'", /Te quedaste en: 📖 Zero to One — pág\. 43/.test(o29b) && !/No tengo registrada/.test(o29b), o29b);
check("al volver a leer le dice dónde quedó", /Venías por: 📖 Zero to One — pág\. 43 \(viernes 11\/12\)/.test(o29), o29);

console.log("\n30) Gastos van a Movimientos, no a la agenda");
reset();
const o30 = await msg("2026-12-12", "09:33", { gastos: [{ concepto: "Gimnasio", monto: 39000, fecha: "2026-12-09", tipo: "Gasto", categoria: "Salud" }, { concepto: "Pádel", monto: "15.000", fecha: "2026-12-09", categoria: "Ocio" }], respuesta: "Anotado." });
const movs = MOVS;
check("dos movimientos en la base Movimientos", movs.length === 2 && movs[0].properties.Monto.number === 39000 && movs[1].properties.Monto.number === 15000 && movs[0].properties.Fecha.date.start === "2026-12-09", JSON.stringify(movs.map((m) => m.properties.Monto)));
check("no crea ninguna tarea", rows().length === 0, rows().map((r) => r.n).join(","));
check("confirma sin lista de agenda", /Gimnasio: \$39\.000/.test(o30) && !/Lo que sigue/.test(o30), o30);

console.log("\n31) 'Recién termino 1h50 de física' + almuerzo con hora anterior: la física termina AHORA; '¿cuánto estudié hoy?' exacto");
reset();
const T12 = "2026-12-12";
await msg(T12, "10:44", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", desde: "09:39", hasta: "10:44" }] });
await msg(T12, "16:30", { hecho: [{ nombre: "Almuerzo", desde: "13:30", hasta: "14:05" }, { nombre: "Estudio Física", habilidad: "Estudios", min: 110, recien: true }], ahora: { nombre: "Trabajo Diario", habilidad: "Trabajo", en: 10 } });
const D12 = () => rows().filter((r) => r.i.length > 10 && r.i.slice(0, 10) === T12).sort((a, b) => RealDate.parse(a.i) - RealDate.parse(b.i));
const f2 = D12().filter((r) => r.n === "Estudio Física" && r.e === "Hecho");
check("física 14:40–16:30 (termina ahora)", f2.some((r) => hrs(r) === "14:40–16:30"), f2.map(hrs).join(","));
await msg(T12, "19:50", { hecho: [{ nombre: "Ejercicio", habilidad: "Ejercicio", desde: "11:40", hasta: "13:30" }] });
check("el gimnasio no borra la física de la tarde", D12().filter((r) => r.n === "Estudio Física" && r.e === "Hecho").reduce((a, r) => a + r.m, 0) === 175);
const o31 = await msg(T12, "19:51", { horas_hoy: true, respuesta: "Hoy estudiaste 2 horas y 15 minutos." }, "entonces cuantas horas estudie fisica hoy?");
check("responde 2 h 55 min de estudio con los bloques", /2 h 55 min de estudio por tu cuenta\n\s+09:39–10:44 Estudio Física \(1 h 5 min\)\n\s+14:40–16:30/.test(o31) && !/2 horas y 15/.test(o31), o31);

console.log("\n32) Domingo 22:55: plan del lunes (6 a 22:30), tareas de trabajo, física hasta el almuerzo, gym 14, 4 h trabajo / 5,5 estudio");
reset();
const T13 = "2026-12-13", T14 = "2026-12-14";
await cron(T14, "06:00", "0 9 * * *");
const o32 = await msg(T13, "22:55", { planificar: { despertar: "06:00", dormir: "22:30", bloques: [{ nombre: "Trackear envío Andreani", habilidad: "Trabajo", min: 5 }, { nombre: "Escribirle a Pedro (agendar llamada)", habilidad: "Trabajo", min: 5 }, { nombre: "Ver videos para subir", habilidad: "Trabajo", min: 10 }, { nombre: "Hablar con Buco (cupos y estrategia)", habilidad: "Trabajo", min: 10 }, { nombre: "Ideas e investigar anuncios", habilidad: "Trabajo", min: 15 }, { nombre: "Estudio Física", habilidad: "Estudios", min: 210 }, { nombre: "Ejercicio", habilidad: "Ejercicio", min: 90, despues_de: "14:00" }, { nombre: "Hábitos" }], reparto: { estudio: 5.5, trabajo: 4 } }, capacidad: true });
console.log(o32);
const D14 = () => rows().filter((r) => r.i.length > 10 && r.i.slice(0, 10) === T14).sort((a, b) => RealDate.parse(a.i) - RealDate.parse(b.i));
console.log(D14().map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n).join("\n"));
check("se armó el LUNES, no esta noche", D14().length > 10 && !rows().some((r) => r.i.slice(0, 10) === T13 && r.i.length > 10 && hora(r.i) >= "22:00"));
check("arranca con las tareas de trabajo a la mañana", D14().filter((r) => r.h === "Trabajo")[0] && hora(D14().filter((r) => r.h === "Trabajo")[0].i) < "08:00");
const gy14 = D14().find((r) => r.n === "Ejercicio");
check("gimnasio desde las 14", gy14 && hora(gy14.i) >= "14:00" && hora(gy14.i) <= "15:00", hrs(gy14));
const st = D14().filter((r) => r.h === "Estudios").reduce((a, r) => a + r.m, 0), wk = D14().filter((r) => r.h === "Trabajo").reduce((a, r) => a + r.m, 0);
check("~4 h de trabajo y ~5-6 de estudio", wk >= 200 && wk <= 290 && st >= 300 && st <= 400, "trabajo " + wk + " / estudio " + st);
check("nada después de las 22:30", D14().every((r) => hora(r.f) <= "22:30"));
check("no manda estadísticas de 365 días", !/365 días/.test(o32));
check("resume el plan del lunes, no el de hoy", /📊 Plan del lunes 14\/12: \d+ h.* de estudio y \d+ h.* de trabajo/.test(o32) && !/Hoy ya hiciste/.test(o32), o32);

console.log("\n33) 23:00 'meteme más estudio a la mañana, dejame los hábitos para más tarde' (sobre el plan de mañana)");
const o33 = await msg(T13, "23:00", { planificar: { bloques: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 240 }, { nombre: "Hábitos", despues_de: "15:45" }] }, respuesta: "Listo." }, "meteme mas estudio a la mañana, dejame los habitos para mas tarde");
console.log(o33);
console.log(D14().map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n).join("\n"));
check("responde y modifica el LUNES", /lunes 14\/12/.test(o33) && D14().length > 10);
check("sigue teniendo las 5 tareas del negocio", ["Trackear envío Andreani", "Escribirle a Pedro (agendar llamada)", "Ver videos para subir", "Hablar con Buco (cupos y estrategia)", "Ideas e investigar anuncios"].every((n) => D14().some((r) => r.n === n)));
check("hábitos después del gimnasio", ["Meditar", "Lectura", "Estudiar Inversiones", "Marca Personal"].every((n) => D14().some((r) => r.n === n && hora(r.i) >= "15:45")), D14().filter((r) => /Medit|Lect|Invers|Marca/.test(r.n)).map((r) => r.n + " " + hora(r.i)).join(", "));
check("la mañana es física (07:45 a 12)", D14().filter((r) => hora(r.i) >= "07:45" && hora(r.i) < "12:00" && !/Almuerzo|Andreani|Pedro|videos|Buco|anuncios/.test(r.n)).every((r) => r.h === "Estudios"));

console.log("\n34) 'Meditar después del desayuno, lectura y marca personal más tarde, estudio y trabajo a la mañana'");
const o34 = await msg(T13, "23:03", { planificar: { despertar: "06:00", bloques: [{ nombre: "Meditar", despues_de: "Desayuno" }, { nombre: "Estudio Física", habilidad: "Estudios", min: 240, antes: "Almuerzo" }, { nombre: "Lectura", despues_de: "Almuerzo" }, { nombre: "Marca Personal", despues_de: "Almuerzo" }] } }, "me levanto a las 6. Apuntemos a meter mas horas de estudio a la mañana. Meditar despues del desayuno, lectura y marca personal mas tarde");
console.log(D14().map((r) => "    " + hora(r.i) + "-" + hora(r.f) + " " + r.n).join("\n"));
const des = D14().find((r) => r.n === "Desayuno"), med = D14().find((r) => r.n === "Meditar"), alm14 = D14().find((r) => r.n === "Almuerzo");
check("meditar justo después del desayuno", des && med && RealDate.parse(med.i) - RealDate.parse(des.f) <= 10 * 60e3, hrs(des) + " / " + hrs(med));
check("lectura, marca e inversiones después del almuerzo", ["Lectura", "Marca Personal", "Estudiar Inversiones"].every((n) => D14().some((r) => r.n === n && RealDate.parse(r.i) >= RealDate.parse(alm14.f))));
check("conserva las 5 tareas del negocio y corta a las 22:30", D14().filter((r) => /Andreani|Pedro|videos para|Buco|anuncios/.test(r.n)).length === 5 && D14().every((r) => hora(r.f) <= "22:30"));
check("la mañana (hasta el almuerzo) es solo estudio, trabajo, desayuno y meditar", D14().filter((r) => RealDate.parse(r.i) < RealDate.parse(alm14.i)).every((r) => r.h === "Estudios" || r.h === "Trabajo" || /Desayuno|Meditar/.test(r.n)));

console.log("\n35) Lunes: 'leí 25 min, me quedé en la página 53' (sin título) y después '¿por qué página voy?'");
reset();
const T15 = "2026-12-14";
await msg("2026-12-11", "17:03", { hecho: [{ nombre: "Lectura", habilidad: "Lectura", min: 20, libro: { titulo: "Zero to One", pagina: 43 } }] });
await cron(T15, "06:00", "0 9 * * *");
await msg(T15, "11:53", { planificar: { bloques: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 120 }] } });
const o35a = await msg(T15, "12:20", { hecho: [{ nombre: "Lectura", habilidad: "Lectura", min: 25, libro: { pagina: 53 } }] }, "anotame que lei 25 minutos. Me quede en la pagina 53");
check("al anotar la página NO responde 'te quedaste en' viejo", !/Te quedaste en/.test(o35a), o35a);
check("guarda Zero to One pág. 53 (hereda el título)", DB.some((p) => /📖 Zero to One — pág\. 53/.test((p.props["Descripción"] || { rich_text: [] }).rich_text.map((x) => x.text.content).join(""))));
await msg(T15, "17:21", { hecho: [{ nombre: "Trabajo Diario", habilidad: "Trabajo", min: 35 }], ahora: { nombre: "Estudio Física", habilidad: "Estudios", en: 0 } });
const o35b = await msg(T15, "17:43", { ahora: { nombre: "Lectura", habilidad: "Lectura", en: 0 }, respuesta: "Te quedaste en la 43." }, "por que pagina voy en el libro?");
check("responde página 53 de hoy", /Te quedaste en: 📖 Zero to One — pág\. 53 \(lunes 14\/12\)/.test(o35b) && !/43/.test(o35b), o35b);
check("la lectura de 25 min de hoy sigue hecha", rows().some((r) => r.n === "Lectura" && r.e === "Hecho" && r.m === 25));

console.log("\n36) El bot pregunta por un hueco y la respuesta ('estuve cenando') llena ESE hueco, no 1 minuto (casos reales 13, 15 y 16/12)");
for (const [caso, resp, conAhora] of [["sin minutos", { nombre: "Cena", detalle: "estuve cenando en ese rango" }, false], ["'recién'", { nombre: "Cena", recien: true }, false], ["con algo en curso, 12 min después", { nombre: "Cena" }, true], ["con minutos", { nombre: "Cena", min: 30 }, false]]) {
  reset();
  await msg("2026-12-15", "20:43", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", desde: "20:00", hasta: "20:43" }] });
  const p36 = await msg("2026-12-15", "22:06", { hecho: [{ nombre: "Trabajo Diario", habilidad: "Trabajo", min: 30 }], ...(conAhora ? { ahora: { nombre: "Marca Personal", habilidad: "Marca Personal", min: 30, en: 0 } } : {}) });
  check(caso + ": pregunta por 20:43 a 21:36", /20:43 a 21:36/.test(p36), p36);
  const o36 = await msg("2026-12-15", conAhora ? "22:18" : "22:07", { hecho: [resp] });
  const c36 = buscar("Cena", "Hecho"), fin36 = resp.min ? "21:13" : "21:36";
  check(caso + ": cena 20:43–" + fin36, c36.length === 1 && hora(c36[0].i) === "20:43" && hora(c36[0].f) === fin36, c36.map(hrs).join(", ") + " | " + o36);
  const s36 = buscar("Sin registrar");
  check(caso + ": el hueco se achica o desaparece", resp.min ? s36.length === 1 && hora(s36[0].i) === "21:13" && s36[0].m === 23 : !s36.length, s36.map(hrs).join(", "));
  check(caso + ": el trabajo queda intacto", buscar("Trabajo Diario", "Hecho").some((r) => hora(r.i) === "21:36" && r.m === 30));
  sinSuperposiciones();
}
reset();
await msg("2026-12-15", "21:30", { hecho: [{ nombre: "Trabajo Diario", habilidad: "Trabajo", desde: "20:00", hasta: "21:30" }] });
const o36b = await msg("2026-12-15", "21:31", { hecho: [{ nombre: "Cena" }] });
check("sin hueco donde ponerla: pregunta los minutos en vez de anotar 1", !buscar("Cena", "Hecho").length && /no sé cuánto duró Cena/.test(o36b), o36b);

console.log("\n37) Miércoles 16/12 real: estudio bien medido, sin 'Estudio' fantasma ni bloques encimados");
reset();
const T37 = "2026-12-16", H37 = () => rows().filter((r) => r.e === "Hecho" && r.i.length > 10);
await cron(T37, "06:00", "0 9 * * *");
await msg(T37, "08:22", { hecho: [{ nombre: "Trabajo Diario", habilidad: "Trabajo", min: 25 }], ahora: { nombre: "Estudio", habilidad: "Estudios", en: 0 } });
await msg(T37, "10:27", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 110 }] });
check("1 h 50 de física son 110 min, no 125", hechoMin("Estudios", T37) === 110, hechoMin("Estudios", T37));
await msg(T37, "11:03", { hecho: [{ nombre: "Trabajo Diario", habilidad: "Trabajo", min: 15 }, { nombre: "Tiempo muerto", min: 15 }], ahora: { nombre: "Estudio", habilidad: "Estudios", en: 0 } });
const a37 = await msg(T37, "11:26", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 20 }], fijos: [{ nombre: "Traslado a la facultad", desde: "12:00", min: 30 }, { nombre: "Consulta Física", habilidad: "Estudios", desde: "12:30", hasta: "14:30", min: 120 }] });
check("sumar 20 min no avisa que se pisa con 'Estudio'", !/Se pisa con Estudio/.test(a37) && hechoMin("Estudios", T37) === 130, a37);
await msg(T37, "15:15", { hecho: [{ nombre: "Consulta Física", habilidad: "Estudios", desde: "12:30", hasta: "14:30" }] });
await msg(T37, "15:52", { hecho: [{ nombre: "Almuerzo", recien: true }], ahora: { nombre: "Estudio", habilidad: "Estudios", en: 0 } });
const b37 = await msg(T37, "18:34", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 113 }, { nombre: "Siesta", habilidad: "Sueño", desde: "16:00", hasta: "16:20", min: 20 }] });
check("1 h 53 va después de la siesta (16:41–18:34), no arriba de la consulta", H37().some((r) => r.n === "Estudio Física" && hora(r.i) === "16:41" && hora(r.f) === "18:34"), b37);
check("consulta, almuerzo y siesta quedan enteros", H37().some((r) => r.n === "Consulta Física" && r.m === 120) && H37().some((r) => r.n === "Almuerzo") && H37().some((r) => r.n === "Siesta" && r.m === 20), b37);
await msg(T37, "22:40", { hecho: [{ nombre: "Estudio Física", habilidad: "Estudios", min: 80, recien: true }] });
sinSuperposiciones();
const c37 = await msg(T37, "22:45", { respuesta: "Entendido, ya lo acomodo." }, "entonces fueron 5 horas de estudio, de donde sacaste 6 horas 55 minutos?");
console.log(c37);
check("la lista de lo que sigue no encima hábitos que no entraron", !/Marca Personal/.test(c37.split("Lo que sigue")[1] || ""), c37);
check("separa 5 h 23 por su cuenta de 2 h de consulta", /5 h 23 min de estudio por tu cuenta/.test(c37) && /2 h de clase o consulta/.test(c37) && !/ya lo acomodo/.test(c37));
const z37 = await msg(T37, "22:46", { respuesta: "Entendido, ya lo acomodo." }, "eso esta mal");
check("no dice 'ya lo acomodo' si no cambió nada", /No cambié nada/.test(z37) && !/ya lo acomodo/.test(z37), z37);
const d37 = await cron("2026-12-17", "05:00", "0 8 * * *");
check("el cierre separa la consulta", /Estudio: 5 h 23 min por tu cuenta \+ 2 h 00 min de clase/.test(d37) && /Meditar \(-/.test(d37), d37);
const e37 = await msg("2026-12-17", "08:27", { corregir: [{ nombre: "Meditar", habilidad: "Espiritual", min: 7, fecha: T37 }], respuesta: "Ahí le saqué la penalización a la meditación de ayer." }, "ayer si medite, no lo cuentes como penalizado. Ayer decis que estudie 8 horas y 15 minutos? DEcime los intervalos de tiempo en los que estudie ayer");
console.log(e37);
check("'ayer sí medité' saca la penalización de verdad", rows().some((r) => r.n === "Meditar" && r.e === "Hecho" && !r.pen && r.i === T37) && !/no encontré/.test(e37));
check("contesta los intervalos de ayer", /miércoles 16\/12/.test(e37) && /16:41–18:34/.test(e37) && /12:30–14:30 Consulta/.test(e37));

console.log("\n" + (fallas ? "❌ " + fallas + " fallas" : "✅ TODO OK"));
if (fallas) console.log(tabla());
