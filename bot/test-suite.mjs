// Simulación exhaustiva: cada escenario arranca con Notion vacío y verifica invariantes y totales.
import fs from "fs";
const RealDate = Date; let NOW = 0;
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } static parse(x) { return RealDate.parse(x); } };
let DB = [], nid = 1, Q = [], sent = [];
const page = (p) => { const pr = JSON.parse(JSON.stringify(p.props)); if (pr.Nombre) pr.Nombre.title.forEach((x) => (x.plain_text = x.text.content)); if (pr["Descripción"]) pr["Descripción"].rich_text.forEach((x) => (x.plain_text = x.text.content)); return { id: p.id, properties: pr }; };
globalThis.fetch = async (u, o) => {
  u = String(u); const J = (x) => new Response(JSON.stringify(x)); const body = o && o.body ? JSON.parse(o.body) : null;
  if (u.endsWith("/query")) { const f = body.filter.and, d1 = f[0].date.on_or_after, d2 = f[1].date.on_or_before; return J({ results: DB.filter((p) => !p.archived && p.props["Fecha Inicio"] && (() => { const d = p.props["Fecha Inicio"].date.start.slice(0, 10); return d >= d1 && d <= d2; })()).map(page), has_more: false }); }
  if (u.endsWith("/v1/pages") && o.method === "POST") { const p = { id: "p" + nid++, props: body.properties }; DB.push(p); return J({ id: p.id }); }
  if (u.includes("/v1/pages/") && o.method === "PATCH") { const p = DB.find((x) => x.id === u.split("/pages/")[1]); if (body.archived) p.archived = true; else Object.assign(p.props, body.properties); return J({}); }
  if (u.includes("generativelanguage")) { const r = Q.shift() || { respuesta: "Bien." }; return J({ candidates: [{ content: { parts: [{ text: JSON.stringify(r) }] } }] }); }
  if (u.includes("sendMessage")) { sent.push(body.text); return J({ ok: true }); }
  return J({ ok: true });
};
fs.writeFileSync("/tmp/suite_w.mjs", fs.readFileSync("/home/claude/agenda-repo/bot/worker.js", "utf8"));
const W = (await import("/tmp/suite_w.mjs")).default;
const env = { TELEGRAM_TOKEN: "T", NOTION_TOKEN: "N", GEMINI_KEY: "G", WEBHOOK_SECRET: "S", ALLOWED_CHAT_ID: "1" };
const HAB = { "302dd23d-90e3-80ce-ba48-e8c2769cee44": "Estudios", "30edd23d-90e3-8043-b189-dcbda6a3d20f": "Trabajo", "302dd23d-90e3-80e3-99dc-f4ce6e8dbda8": "Lectura", "3cddd23d-90e3-8086-a032-c446ac8ab3fe": "Sueño", "302dd23d-90e3-8002-83b7-cfab600d68fa": "Ejercicio", "302dd23d-90e3-80f5-a84c-c2eb30e389ab": "Finanzas", "302dd23d-90e3-80d0-ae73-edf8d5d8f0a8": "Espiritual", "3b8dd23d-90e3-8044-a8be-d753d9a28e26": "Marca Personal" };
async function msg(dia, hora, gem) { NOW = RealDate.parse(dia + "T" + hora + ":00-03:00"); Q.push(gem); sent = []; await W.fetch(new Request("https://x/telegram", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "S" }, body: JSON.stringify({ message: { chat: { id: 1 }, date: NOW / 1000, text: "x" } }) }), env, { waitUntil() {} }); return sent.join("\n"); }
async function cron(dia, hora, c) { NOW = RealDate.parse(dia + "T" + hora + ":00-03:00"); sent = []; let p; await W.scheduled({ cron: c }, env, { waitUntil(x) { p = x; } }); await p; return sent.join("\n"); }
const rows = () => DB.filter((p) => !p.archived).map((p) => ({ n: p.props.Nombre.title[0].text.content, e: p.props.Estado ? p.props.Estado.status.name : "", m: p.props["Duración (min)"] ? p.props["Duración (min)"].number : 0, i: p.props["Fecha Inicio"].date.start, f: p.props["Fecha Fin"] ? p.props["Fecha Fin"].date.start : "", h: p.props.Habilidad && p.props.Habilidad.relation[0] ? HAB[p.props.Habilidad.relation[0].id] : "", pen: p.props.Penalizado && p.props.Penalizado.checkbox }));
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
const reset = () => { DB = []; nid = 1; Q = []; };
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
check("repetir el mensaje no duplica el recordatorio", rows().filter((r) => /Regularidad/.test(r.n)).length === 1);
check("el recordatorio no cuenta como tarea del día", (await cron("2026-12-09", "15:00", "*/5 * * * *")) === "");
const r15 = await cron("2026-12-10", "15:00", "*/5 * * * *");
check("a las 15:00 manda solo el mensaje personalizado", r15 === "🔔 " + MSG, r15);
check("sin 'Lo que sigue' ni lista en el recordatorio", !/Lo que sigue|\d\d:\d\d–/.test(r15));
check("no lo manda dos veces", (await cron("2026-12-10", "15:05", "*/5 * * * *")) === "");
await msg("2026-12-10", "16:00", { recordatorios: [{ fecha: "2026-12-10", hora: "10:00", mensaje: "viejo" }], respuesta: "Ok." });
check("un recordatorio en el pasado se avisa y no se agenda", /ya quedó en el pasado/.test(sent.join("\n")) && !rows().some((r) => /Recordatorio/.test(r.n)));

console.log("\n" + (fallas ? "❌ " + fallas + " fallas" : "✅ TODO OK"));
if (fallas) console.log(tabla());
