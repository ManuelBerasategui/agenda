/* Bot de Telegram para el RPG de Notion de Manu.
   Cloudflare Worker. Secretos (se cargan en Cloudflare, nunca en el código):
   TELEGRAM_TOKEN, NOTION_TOKEN, GEMINI_KEY, WEBHOOK_SECRET (cualquier texto largo inventado por vos)
   Opcional: ALLOWED_CHAT_ID (tu id de Telegram; si falta, el bot te lo dice en el primer mensaje). */

const DB = "302dd23d-90e3-800b-9ab2-f8bc08f0a857";
const HAB = {
  "Estudios": "302dd23d-90e3-80ce-ba48-e8c2769cee44",
  "Trabajo": "30edd23d-90e3-8043-b189-dcbda6a3d20f",
  "Lectura": "302dd23d-90e3-80e3-99dc-f4ce6e8dbda8",
  "Sueño": "3cddd23d-90e3-8086-a032-c446ac8ab3fe",
  "Ejercicio": "302dd23d-90e3-8002-83b7-cfab600d68fa",
  "Finanzas": "302dd23d-90e3-80f5-a84c-c2eb30e389ab",
  "Espiritual": "302dd23d-90e3-80d0-ae73-edf8d5d8f0a8",
  "Marca Personal": "3b8dd23d-90e3-8044-a8be-d753d9a28e26"
};
const HAB_POR_ID = Object.fromEntries(Object.entries(HAB).map(([k, v]) => [v.replace(/-/g, ""), k]));
const MODELOS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-flash-lite-latest", "gemini-flash-latest"];
const TZ = "-03:00";

/* ---------- tiempo (Argentina, UTC-3 fijo) ---------- */
const ar = (d) => new Date((d || new Date()).getTime() - 3 * 3600e3);
const pad = (n) => String(n).padStart(2, "0");
const fechaAR = (d) => { const a = ar(d); return a.getUTCFullYear() + "-" + pad(a.getUTCMonth() + 1) + "-" + pad(a.getUTCDate()); };
const horaAR = (d) => { const a = ar(d); return pad(a.getUTCHours()) + ":" + pad(a.getUTCMinutes()); };
const sumarDias = (f, n) => { const d = new Date(f + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/* Día lógico de Manu: su día sigue hasta que se duerme; entre las 00:00 y las 05:00 "hoy" sigue siendo el día anterior. */
const HORA_CORTE = 5;
const fechaLogica = (d) => { const a = ar(d); return a.getUTCHours() < HORA_CORTE ? sumarDias(fechaAR(d), -1) : fechaAR(d); };
const diaDe = (t) => (t.inicio && t.inicio.length > 10 ? fechaLogica(new Date(Date.parse(t.inicio))) : (t.inicio || "").slice(0, 10));
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const diaSemana = (f) => DIAS[new Date(f + "T12:00:00Z").getUTCDay()];

/* ---------- Notion ---------- */
async function notion(env, path, method, body) {
  const r = await fetch("https://api.notion.com/v1/" + path, {
    method, headers: { Authorization: "Bearer " + env.NOTION_TOKEN, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json();
  if (!r.ok) throw new Error("Notion: " + (j.message || r.status));
  return j;
}
function leerTarea(p) {
  const pr = p.properties || {};
  const tx = (x) => (x && x.title ? x.title.map((t) => t.plain_text).join("") : "");
  const rel = (pr["Habilidad"] && pr["Habilidad"].relation) || [];
  return {
    id: p.id,
    nombre: tx(pr["Nombre"]),
    habilidad: rel.map((x) => HAB_POR_ID[x.id.replace(/-/g, "")] || "?").join(", "),
    min: pr["Duración (min)"] ? pr["Duración (min)"].number : null,
    hecho: !!(pr["Completado"] && pr["Completado"].checkbox),
    estado: pr["Estado"] && pr["Estado"].status ? pr["Estado"].status.name : "",
    inicio: pr["Fecha Inicio"] && pr["Fecha Inicio"].date ? pr["Fecha Inicio"].date.start : null,
    fin: pr["Fecha Fin"] && pr["Fecha Fin"].date ? pr["Fecha Fin"].date.start : null,
    evento: !!(pr["Es evento"] && pr["Es evento"].checkbox),
    desc: pr["Descripción"] && pr["Descripción"].rich_text ? pr["Descripción"].rich_text.map((t) => t.plain_text).join("") : "",
    pen: !!(pr["Penalizado"] && pr["Penalizado"].checkbox),
    perdidos: pr["Puntos perdidos"] ? pr["Puntos perdidos"].number : null
  };
}
async function tareasDesde(env, desde, hasta, conRec) {
  let out = [], cursor;
  do {
    const j = await notion(env, "databases/" + DB + "/query", "POST", {
      page_size: 100, start_cursor: cursor,
      filter: { and: [{ property: "Fecha Inicio", date: { on_or_after: desde } }, { property: "Fecha Inicio", date: { on_or_before: hasta } }] },
      sorts: [{ property: "Fecha Inicio", direction: "ascending" }]
    });
    out = out.concat(j.results.map(leerTarea)); cursor = j.has_more ? j.next_cursor : null;
  } while (cursor && out.length < 2500);
  return conRec ? out : out.filter((t) => !/^\[recordatorio\]/.test(t.desc || ""));
}
const aISO = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 16) + ":00" + TZ;
function fechaNotion(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : s.length === 16 ? s + ":00" + TZ : s; }
function propsDe(a) {
  const p = {};
  if (a.nombre) p["Nombre"] = { title: [{ text: { content: String(a.nombre).slice(0, 200) } }] };
  if (a.habilidad !== undefined) p["Habilidad"] = { relation: a.habilidad && HAB[a.habilidad] ? [{ id: HAB[a.habilidad] }] : [] };
  if (a.min != null && !isNaN(+a.min)) p["Duración (min)"] = { number: Math.max(0, Math.round(+a.min)) };
  if (a.inicio) p["Fecha Inicio"] = { date: { start: fechaNotion(a.inicio) } };
  if (a.fin) p["Fecha Fin"] = { date: { start: fechaNotion(a.fin) } };
  if (a.estado) { p["Estado"] = { status: { name: a.estado } }; p["Completado"] = { checkbox: a.estado === "Hecho" }; }
  if (a.penalizado != null) p["Penalizado"] = { checkbox: !!a.penalizado };
  if (a.perdidos != null) p["Puntos perdidos"] = { number: Math.max(0, Math.round(+a.perdidos)) };
  if (a.nota != null) p["Descripción"] = { rich_text: a.nota ? [{ text: { content: String(a.nota).slice(-1900) } }] : [] };
  if (a.evento != null) p["Es evento"] = { checkbox: !!a.evento };
  return p;
}

/* ======================= MOTOR DE AGENDA =======================
   Gemini solo ENTIENDE el mensaje (qué hizo, qué hace ahora, qué sigue, qué es fijo).
   Todas las horas y el orden del día los calcula este código, siempre igual. */
const M = 60e3;
const mm = (x) => parseInt(x.slice(0, 2), 10) * 60 + parseInt(x.slice(3, 5), 10);
const hh = (m) => pad(Math.floor(m / 60)) + ":" + pad(m % 60);
const ms = (iso) => Date.parse(iso);
const conHora = (t) => !!(t.inicio && t.inicio.length > 10 && t.fin && t.fin.length > 10);
const r5 = (x) => Math.ceil(x / (5 * M)) * 5 * M;
const hm = (x) => horaAR(new Date(x));
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim();
/* "HH:MM" del día lógico -> ms (las horas antes de las 05:00 son de la madrugada siguiente) */
const enHora = (dia, hhmm) => {
  const m = String(hhmm || "").match(/^(\d{1,2})(?::(\d{2}))?/); if (!m) return NaN;
  const h = +m[1], mi = +(m[2] || 0), f = h < HORA_CORTE ? sumarDias(dia, 1) : dia;
  return Date.parse(f + "T" + pad(h) + ":" + pad(mi) + ":00" + TZ);
};
const SIN_HAB = /desayuno|almuerzo|merienda|cena|comida|traslado|colectivo|bondi|viaje|tiempo muerto|sin registrar|pausa|descanso|ducha|social|caf[eé]|amig|primo|familia|novia|salida|juntada|compras|tr[aá]mite|super|mandado/i;
const REGLAS_HAB = [
  [/sue[ñn]o|siesta|dorm/i, "Sueño"], [/medit/i, "Espiritual"], [/inversi|finanz/i, "Finanzas"],
  [/marca personal|linkedin/i, "Marca Personal"], [/lectura|leer|le[ií]|libro/i, "Lectura"],
  [/ejercicio|gimnasio|gym|correr|bici|entren|p[aá]del|f[uú]tbol|tenis|nataci|deporte/i, "Ejercicio"],
  [/whatsapp|consultas\b|historias|video|cliente|carrusel|agencia|venta|contenido|seguimiento|negocio|trabaj/i, "Trabajo"],
  [/estudi|m[oó]dulo|cursada|clase|consulta|parcial|f[ií]sica|inform[aá]tica|c[aá]lculo|facultad|repaso/i, "Estudios"]
];
function habDe(nombre, hab) {
  if (HAB[hab]) return hab;
  if (SIN_HAB.test(nombre || "")) return "";
  for (const [re, h] of REGLAS_HAB) if (re.test(nombre || "")) return h;
  return "";
}
const CATEGORIA = (n) => /social|caf[eé]|amig|primo|familia|novia|salida|juntada/i.test(n) ? "Social" : /tiempo muerto/i.test(n) ? "Tiempo muerto" : /sin registrar/i.test(n) ? "Sin registrar" : /compras|tr[aá]mite|super|mandado/i.test(n) ? "Compras y trámites" : /traslado|colectivo|bondi|viaje/i.test(n) ? "Traslados" : /desayuno|almuerzo|merienda|cena|comida/i.test(n) ? "Comidas" : null;
const MATERIA = /f[ií]sica|inform[aá]tica|c[aá]lculo|organizaci|industria|ingenier|qu[ií]mica|algebra|álgebra|dibujo|an[aá]lisis|estad[ií]stica|econom|contab|ingl[eé]s|program/i;
const COMIDA = { desayuno: 0, almuerzo: 12 * 60 + 30, merienda: 17 * 60, cena: 20 * 60 + 30 };
const comidaDe = (n) => { const k = Object.keys(COMIDA).find((c) => norm(n).includes(c)); return k || null; };
/* Deportes/actividades con hora (pádel, fútbol, bici): suman como ejercicio pero no son el hábito "Ejercicio" (gimnasio) */
const DEPORTE = /p[aá]del|f[uú]tbol|tenis|nataci|bici|correr|running|v[oó]ley|b[aá]squet|partido/i;
/* Un hábito es el bloque diario (Meditar, Lectura, ...), nunca un evento con hora como "NU Bank Investor Day" o un partido */
const esHabito = (t) => !t.evento && (Object.values(NOMBRE_HABITO).some((n) => norm(n) === norm(t.nombre)) || (!!HABITOS[t.habilidad] && !DEPORTE.test(t.nombre)));
/* Restricciones guardadas en la descripción: [antes 12:00], [después Pádel] */
const TAGRE = /\[(antes|despu[eé]s) ([^\]]+)\]/gi;
function tags(t) { const o = {}; String(t.desc || "").replace(TAGRE, (m, k, v) => { o[/antes/i.test(k) ? "antes" : "despues"] = v.trim(); return m; }); return o; }
const normRef = (v) => { const m = String(v || "").trim().match(/^(\d{1,2})(?:[:.h](\d{2}))?(?:\s*hs?)?$/i); return m ? pad(+m[1]) + ":" + (m[2] || "00") : String(v || "").trim(); };
function conTags(desc, antes, despues) {
  const o = tags({ desc }); let d = String(desc || "").replace(TAGRE, "").replace(/\s+/g, " ").trim();
  const a = antes ? normRef(antes) : o.antes, b = despues ? normRef(despues) : o.despues;
  if (a) d += " [antes " + a + "]"; if (b) d += " [después " + b + "]";
  return d.trim();
}
const pausaDe = (dur) => (dur >= 60 * M ? 10 * M : 5 * M);
/* Clases, consultas y parciales: se muestran aparte de lo que estudia por su cuenta */
const ES_CLASE = /^(consulta|cursada|clase|parcial|examen|recuperatorio|final)\b/i;
const FIJO_NOMBRE = /^(cursada|clase|consulta|parcial|examen|turno|reuni[oó]n|traslado|sue[ñn]o|colectivo|viaje|m[eé]dico|dentista)/i;
const durDefecto = (nombre, hab) => comidaDe(nombre) ? (comidaDe(nombre) === "merienda" ? 20 : comidaDe(nombre) === "desayuno" ? 30 : 40) : hab === "Estudios" ? 50 : hab === "Trabajo" ? 30 : HABITOS[hab] || 30;
const duracion = (t) => t.min || (conHora(t) ? Math.round((ms(t.fin) - ms(t.inicio)) / M) : 30);
function parecido(t, nombre, hab) {
  const a = norm(t.nombre), b = norm(nombre);
  if (!b) return false;
  if (a === b) return true;
  if (/tiempo muerto|sin registrar/.test(b) || /tiempo muerto|sin registrar/.test(a)) return false;
  const ca = comidaDe(t.nombre), cb = comidaDe(nombre);
  if (ca || cb) return ca === cb;
  const h = habDe(nombre, hab);
  if (!h || t.habilidad !== h) return false;
  /* algo fijo (llamada, reunión, evento) solo es "lo mismo" si se nombra igual */
  if ((t.evento || FIJO_NOMBRE.test(t.nombre)) && !(a.includes(b) || b.includes(a)) && !(HABITOS[h] && !DEPORTE.test(t.nombre) && !DEPORTE.test(nombre))) return false;
  const TIPO = /^(consulta|cursada|clase|parcial|examen)/i;
  if (TIPO.test(norm(t.nombre)) !== TIPO.test(b) || (TIPO.test(b) && norm(t.nombre).split(" ")[0] !== b.split(" ")[0])) return false;
  if (h === "Ejercicio") { const da = (t.nombre.match(DEPORTE) || [""])[0], db = (nombre.match(DEPORTE) || [""])[0]; if (norm(da) !== norm(db)) return false; }
  if (h === "Estudios") { const ma = norm((t.nombre.match(MATERIA) || [""])[0]), mb = norm((nombre.match(MATERIA) || [""])[0]); if (ma || mb) return ma === mb; }
  return true;
}

/* Contexto de un día: tareas en memoria + cambios a mandar a Notion al final */
async function cargarDia(env, dia) {
  const ts = (await tareasDesde(env, dia, sumarDias(dia, 1))).filter((t) => t.inicio && diaDe(t) === dia);
  return { env, dia, ts, cambios: new Map(), anclados: new Set(), prioridad: [], log: [], quitados: [], sinRegistro: [] };
}
function cambiar(cx, t, a) {
  if (a.inicio) t.inicio = fechaNotion(a.inicio);
  if (a.fin) t.fin = fechaNotion(a.fin);
  if (a.min != null) t.min = a.min;
  if (a.estado) { t.estado = a.estado; t.hecho = a.estado === "Hecho"; }
  if (a.nombre) t.nombre = a.nombre;
  if (a.habilidad !== undefined) t.habilidad = a.habilidad;
  if (a.nota != null) t.desc = a.nota;
  if (a.evento != null) t.evento = !!a.evento;
  if (a.archivar) t.archivado = true;
  const prev = cx.cambios.get(t.id) || {};
  cx.cambios.set(t.id, Object.assign(prev, a));
}
async function crear(cx, a) {
  const t = { id: "nuevo-" + Math.random().toString(36).slice(2), nuevo: true, nombre: a.nombre, habilidad: a.habilidad || "", min: a.min, estado: a.estado || "Pendientes", hecho: a.estado === "Hecho", inicio: fechaNotion(a.inicio), fin: fechaNotion(a.fin), desc: a.nota || "", evento: !!a.evento };
  cx.ts.push(t); cx.cambios.set(t.id, Object.assign({}, a));
  return t;
}
async function guardar(cx) {
  for (const p of cx.porCrear || []) await crear(cx, p);
  cx.porCrear = [];
  /* reciclar: en vez de archivar una página y crear otra, se reescribe la que se iba a archivar (la mitad de pedidos a Notion: Cloudflare corta a los 50) */
  const reciclables = [];
  for (const [id, a] of cx.cambios) { const t = cx.ts.find((x) => x.id === id); if (t && !t.nuevo && a.archivar && !t.hecho && !t.pen && !t.evento && !/^\[recordatorio\]/.test(t.desc || "")) reciclables.push(id); }
  const reciclados = new Set();
  for (const [id, a] of [...cx.cambios]) {
    const t = cx.ts.find((x) => x.id === id);
    if (!t || !t.nuevo || t.archivado) continue;
    if (reciclables.length) {
      const viejo = reciclables.shift(); reciclados.add(viejo);
      await notion(cx.env, "pages/" + viejo, "PATCH", { properties: propsDe(Object.assign({ nota: "", evento: false, penalizado: false }, a, { inicio: t.inicio, fin: t.fin, min: t.min, estado: t.estado, nombre: t.nombre, habilidad: t.habilidad })) });
      const tv = cx.ts.find((x) => x.id === viejo); if (tv) tv.id = viejo + "-reciclado";
      t.id = viejo; t.nuevo = false; continue;
    }
    const pg = await notion(cx.env, "pages", "POST", { parent: { database_id: DB }, properties: propsDe(Object.assign({}, a, { inicio: t.inicio, fin: t.fin, min: t.min, estado: t.estado, nombre: t.nombre, habilidad: t.habilidad })) }); t.id = pg.id; t.nuevo = false;
  }
  for (const [id, a] of cx.cambios) {
    if (reciclados.has(id)) continue;
    const t = cx.ts.find((x) => x.id === id);
    if (!t || t.nuevo || String(id).startsWith("nuevo-")) continue;
    if (a.archivar) { await notion(cx.env, "pages/" + id, "PATCH", { archived: true }); continue; }
    const b = Object.assign({}, a); delete b.archivar;
    if (Object.keys(b).length) await notion(cx.env, "pages/" + id, "PATCH", { properties: propsDe(b) });
  }
  cx.cambios.clear();
}
const vivas = (cx) => cx.ts.filter((t) => !t.archivado);

/* Registra algo que YA hizo, con horas reales. Reusa el bloque planificado de lo mismo y saca lo que quedó cubierto. */
async function registrar(cx, it, s, e) {
  const nombre = it.nombre, hab0 = habDe(nombre, it.habilidad);
  /* "terminé X" justo después de que empezó algo fijo (la llamada, el traslado): X terminó cuando empezó lo fijo */
  if (!it.hasta) { const f = vivas(cx).filter((t) => !t.hecho && t.estado !== "En progreso" && conHora(t) && (t.evento || cx.anclados.has(t.id) || FIJO_NOMBRE.test(t.nombre)) && !parecido(t, nombre, hab0) && !/sue[ñn]o/i.test(t.nombre) && ms(t.inicio) > s && ms(t.inicio) < e && e - ms(t.inicio) <= 10 * M)[0]; if (f) e = ms(f.inicio); }
  const hab = hab0, min = Math.max(1, Math.round((e - s) / M));
  const solapa = (t) => { if (!conHora(t)) return 0; const a = ms(t.inicio), b = ms(t.fin), o = Math.max(0, Math.min(b, e) - Math.max(a, s)); return Math.max(o / Math.max(M, b - a), o / Math.max(M, e - s)); };
  const cerca = (t) => Math.abs((conHora(t) ? ms(t.inicio) : s) - s);
  const cand = vivas(cx).filter((t) => !t.usado && parecido(t, nombre, hab) && (t.estado === "En progreso" || (!t.hecho && (!conHora(t) || ms(t.inicio) < Date.now() + 3 * 3600e3)) || (t.hecho && solapa(t) >= 0.5)))
    .sort((x, y) => ((y.estado === "En progreso") - (x.estado === "En progreso")) || ((y.hecho && solapa(y) >= 0.5) - (x.hecho && solapa(x) >= 0.5)) || (cerca(x) - cerca(y)));
  /* "rendí informática 7:30 a 10:30" y había un "Recuperatorio Informática" fijo a esa hora: es eso mismo (no se crea otro bloque) */
  const palabras = (x) => norm(x).split(/[^a-z0-9]+/).filter((w) => w.length >= 5 && !/estudio|trabajo|diario|clase|consulta/.test(w));
  const mismaCosa = vivas(cx).filter((t) => !t.usado && !t.hecho && conHora(t) && (t.evento || FIJO_NOMBRE.test(t.nombre)) && t.habilidad === hab && solapa(t) >= 0.3 && palabras(t.nombre).some((w) => palabras(nombre + " " + (it.detalle || "")).includes(w)));
  if (mismaCosa.length && !(cand[0] && cand[0].estado === "En progreso")) cand.unshift(mismaCosa.sort((x, y) => solapa(y) - solapa(x))[0]);
  const a = { inicio: aISO(s), fin: aISO(e), min, estado: "Hecho" };
  if (it.detalle) a.nota = it.detalle;
  let t = cand[0];
  if (t && t.pen) { a.penalizado = false; a.perdidos = 0; t.pen = false; }
  if (t) cambiar(cx, t, a);
  else t = await crear(cx, Object.assign({ nombre, habilidad: hab }, a));
  t.usado = true; cx.anclados.add(t.id);
  vivas(cx).forEach((o) => {
    if (o === t || !conHora(o) || o.usado) return;
    const a0 = ms(o.inicio), b0 = ms(o.fin);
    if (!(a0 < e && b0 > s)) return;
    if (/sue[ñn]o/i.test(o.nombre) && duracion(o) >= 180 && !/sue[ñn]o/i.test(nombre)) return;
    if (!o.hecho && o.estado !== "En progreso" && /traslado|colectivo|viaje/i.test(o.nombre) && a0 >= s && b0 - e >= 10 * M) { cambiar(cx, o, { inicio: aISO(e), min: Math.round((b0 - e) / M) }); cx.log.push("🚌 " + o.nombre + " arranca " + hm(e)); return; }
    if (!o.hecho && o.estado !== "En progreso" && (o.evento || cx.anclados.has(o.id)) && !parecido(o, nombre, hab)) { cx.log.push("⚠️ Ojo: se pisa con " + o.nombre + " " + hm(a0) + "–" + hm(b0) + " (¿lo hiciste? contame)"); return; }
    if (!o.hecho && o.estado !== "En progreso") { if (parecido(o, nombre, hab) && solapa(o) >= 0.5) cambiar(cx, o, { archivar: true }); return; }
    /* algo REAL ya anotado (no "Sin registrar") y lo nuevo vino sin horas exactas: no se borra nada, se avisa */
    if (!/sin registrar|tiempo muerto/i.test(o.nombre) && !it.desde && !it.hasta && !it.recien) { cx.log.push("⚠️ Se pisa con " + o.nombre + " " + hm(a0) + "–" + hm(b0) + " que ya tenías anotado. Lo dejé; si las horas no son así, decime a qué hora fue cada uno."); return; }
    /* algo ya registrado que se pisa con lo que acaba de contar (con horas): lo nuevo manda */
    if (a0 >= s && b0 <= e) { cambiar(cx, o, { archivar: true }); cx.log.push("🧹 Saqué " + o.nombre + " " + hm(a0) + "–" + hm(b0) + " (quedaba tapado)"); }
    else if (a0 < s && b0 > e) { cambiar(cx, o, { fin: aISO(s), min: Math.round((s - a0) / M) }); }
    else if (a0 < s) cambiar(cx, o, { fin: aISO(s), min: Math.round((s - a0) / M) });
    else cambiar(cx, o, { inicio: aISO(e), min: Math.round((b0 - e) / M) });
  });
  cx.log.push("✅ " + t.nombre + " " + hm(s) + "–" + hm(e) + " (" + min + " min)");
  return t;
}

/* Lista de 'hecho' en orden cronológico -> horas reales (encadena hacia atrás desde 'hasta' o desde ahora) */
/* Algo de otro día contado sin horas ("ayer anduve 3 horas en bici"): se registra en ESE día, sin inventar horarios */
async function registrarSinHora(cx, it) {
  const hab = habDe(it.nombre, it.habilidad), min = it.min > 0 ? Math.round(it.min) : durDefecto(it.nombre, hab);
  const t0 = vivas(cx).filter((t) => !t.hecho && !t.usado && (parecido(t, it.nombre, hab) || (HABITOS[hab] && esHabito(t) && t.habilidad === hab))).sort((a, b) => (b.pen ? 1 : 0) - (a.pen ? 1 : 0))[0];
  const a = { estado: "Hecho", min, inicio: cx.dia, fin: cx.dia };
  if (it.detalle) a.nota = it.detalle;
  if (t0 && t0.pen) { a.penalizado = false; a.perdidos = 0; t0.pen = false; }
  let t = t0;
  if (t) cambiar(cx, t, a); else t = await crear(cx, Object.assign({ nombre: it.nombre, habilidad: hab }, a));
  t.usado = true;
  cx.log.push("✅ " + t.nombre + " " + min + " min" + (it.detalle ? " (" + it.detalle + ")" : "") + (a.penalizado === false ? ", le saqué la penalización" : ""));
}

const notaLibro = (it) => it && it.libro && (it.libro.titulo || it.libro.pagina) ? "📖 " + (it.libro.titulo || "libro") + (it.libro.pagina ? " — pág. " + it.libro.pagina : "") : null;
/* "Estudio" a secas en curso y después "hice 1:50 de física" (o al revés): es el MISMO bloque, no dos */
function unificarEstudio(cx, L, ahora) {
  if (cx.otroDia) return;
  const suelto = (n) => !MATERIA.test(n) && !ES_CLASE.test(n);
  for (const it of L) {
    if (habDe(it.nombre, it.habilidad) !== "Estudios" || ES_CLASE.test(it.nombre)) continue;
    const t = vivas(cx).find((x) => x.estado === "En progreso" && conHora(x) && x.habilidad === "Estudios" && !x.evento && !ES_CLASE.test(x.nombre) && ms(x.inicio) < ahora);
    if (!t || (it.hasta && !it.recien && enHora(cx.dia, it.hasta) <= ms(t.inicio))) continue;
    if (suelto(t.nombre) && MATERIA.test(it.nombre)) cambiar(cx, t, { nombre: it.nombre });
    else if (suelto(it.nombre) && MATERIA.test(t.nombre)) it.nombre = t.nombre;
  }
}
/* "hice 1:53 de física; también dormí de 16:00 a 16:20": si los minutos contados hacia atrás caen arriba de algo real, van al último rato libre donde entran */
function ubicarLibre(cx, L, res, it, s, e, ahora) {
  const hab = habDe(it.nombre, it.habilidad), dur = it.min * M;
  const ocup = vivas(cx).filter((t) => conHora(t) && (t.hecho || t.estado === "En progreso") && !/sin registrar/i.test(t.nombre) && !parecido(t, it.nombre, hab)).map((t) => [ms(t.inicio), t.estado === "En progreso" ? Math.max(ms(t.fin), ahora) : ms(t.fin)])
    .concat(L.filter((x) => x !== it && x.desde && x.hasta).map((x) => [enHora(cx.dia, x.desde), enHora(cx.dia, x.hasta)]))
    .concat(res.filter((x) => x && !x.relleno).map((x) => [x.s, x.e])).filter((x) => x[1] > x[0]).sort((a, b) => a[0] - b[0]);
  if (ocup.reduce((a, x) => a + Math.max(0, Math.min(e, x[1]) - Math.max(s, x[0])), 0) < 5 * M) return null;
  let cur = Math.max(enHora(cx.dia, "05:00"), ahora - 8 * 3600e3); const libres = [];
  for (const [a, b] of ocup) { if (a > cur) libres.push([cur, Math.min(a, ahora)]); cur = Math.max(cur, b); }
  if (cur < ahora) libres.push([cur, ahora]);
  const l = libres.filter(([a, b]) => b - a >= dur).pop();
  return l ? { s: l[1] - dur, e: l[1] } : null;
}
/* Tiempo libre entre lo último anotado y 'e' (o el arranque de lo que está en curso). Infinity si no aplica: lo que cuenta está en curso, ya se anotó recién o no hay nada antes. */
function libreHasta(cx, it, e) {
  const hab = habDe(it.nombre, it.habilidad);
  if (/tiempo muerto|vueltas|deambul|sue[ñn]o|dorm/i.test(it.nombre) && !(huecoReciente(cx, e, it))) return Infinity;
  if (vivas(cx).some((t) => t.estado === "En progreso" && conHora(t) && parecido(t, it.nombre, hab) && ms(t.inicio) < e)) return Infinity;
  if (vivas(cx).some((t) => t.hecho && conHora(t) && parecido(t, it.nombre, hab) && Math.abs(e - ms(t.fin)) <= 20 * M)) return Infinity;
  const prev = vivas(cx).filter((t) => t.hecho && conHora(t) && ms(t.fin) <= e).map((t) => ms(t.fin));
  if (!prev.length) return Infinity;
  const curso = vivas(cx).filter((t) => t.estado === "En progreso" && conHora(t) && ms(t.inicio) <= e).map((t) => ms(t.inicio));
  return Math.max(0, Math.min(e, ...curso) - Math.max(...prev));
}
/* El último "Sin registrar" de las últimas 5 h donde entra lo que cuenta */
function huecoReciente(cx, ahora, it) {
  return vivas(cx).filter((t) => t.hecho && !t.usado && conHora(t) && /^sin registrar/i.test(t.nombre) && ms(t.fin) <= ahora + M && ms(t.fin) > ahora - 5 * 3600e3 && (!(it.min > 0) || ms(t.fin) - ms(t.inicio) >= (it.min - 5) * M)).sort((a, b) => ms(b.fin) - ms(a.fin))[0];
}
async function procesarHecho(cx, items, ahora) {
  let L = (items || []).filter((x) => x && x.nombre);
  if (!cx.otroDia) L.forEach((it) => { if (it.recien && !it.hasta) { it.hasta = hm(ahora); if (it.desde && !(it.min > 0)) {} } });
  /* lo que terminó recién va al final de la cadena (lo anterior con hora ya está ubicado) */
  if (L.some((it) => it.recien)) L = L.filter((it) => !it.recien).concat(L.filter((it) => it.recien));
  /* "me quedé en la página 53" sin decir el libro: es el mismo que venía leyendo */
  for (const it of L) if (it.libro && !it.libro.titulo) { try { const u = await ultimaLectura(cx.env, cx.dia); const m = u && u.match(/📖\s*(.+?)\s+—/); if (m && !/^libro$/i.test(m[1])) it.libro.titulo = m[1]; } catch (e) {} }
  L.forEach((it) => { const n = notaLibro(it); if (n) it.detalle = n + (it.detalle && !/📖/.test(it.detalle) ? " · " + it.detalle : ""); });
  if (!L.length) return;
  /* "desayuné hasta 6:30, después informática 20 min": lo que tiene minutos y viene justo después de algo con hora de fin, arranca ahí */
  for (let i = 1; i < L.length; i++) {
    const it = L[i], pr = L[i - 1];
    if (!it.desde && !it.hasta && it.min > 0 && pr.hasta && !(i + 1 < L.length && L[i + 1].desde && enHora(cx.dia, L[i + 1].desde) - enHora(cx.dia, pr.hasta) < it.min * M)) {
      const a = enHora(cx.dia, pr.hasta); it.desde = pr.hasta; it.hasta = hm(a + it.min * M);
    }
  }
  if (cx.otroDia) {
    for (const it of L.filter((x) => !x.desde && !x.hasta)) await registrarSinHora(cx, it);
    L = L.filter((x) => x.desde || x.hasta);
    if (!L.length) return;
  }
  unificarEstudio(cx, L, ahora);
  const res = new Array(L.length);
  let cursor = ahora;
  const lista = L.length > 1 && !L.some((x) => x.desde || x.hasta);
  for (let i = L.length - 1; i >= 0; i--) {
    const it = L[i];
    let e = it.hasta ? enHora(cx.dia, it.hasta) : cursor;
    if (!(e <= ahora + 5 * M) && !(it.desde && it.hasta)) e = Math.min(cursor, ahora);
    let s = it.desde ? enHora(cx.dia, it.desde) : NaN;
    if (lista && isNaN(s) && !/tiempo muerto|vueltas|deambul/i.test(it.nombre)) { const d = it.min > 0 ? it.min : durDefecto(it.nombre, habDe(it.nombre, it.habilidad)); s = e - d * M; }
    if (isNaN(s) && it.min > 0 && !it.hasta) {
      /* si lo había arrancado (En progreso), cuenta desde ahí */
      const hab0 = habDe(it.nombre, it.habilidad);
      const pr = vivas(cx).find((t) => t.estado === "En progreso" && parecido(t, it.nombre, hab0) && conHora(t) && ms(t.inicio) + it.min * M <= e);
      if (pr) { s = ms(pr.inicio); e = s + it.min * M; }
    }
    /* respuesta a "¿qué hiciste ahí?": no hay lugar libre desde lo último anotado y quedó un hueco "Sin registrar" -> va en ese hueco */
    const sinLugar = isNaN(s) && !cx.otroDia && (!it.hasta || it.recien) ? libreHasta(cx, it, e) < 10 * M : false;
    if (sinLugar) {
      const h = huecoReciente(cx, ahora, it);
      if (h) { res[i] = { it, s: ms(h.inicio), e: it.min > 0 ? Math.min(ms(h.fin), ms(h.inicio) + it.min * M) : ms(h.fin) }; continue; }
    }
    if (isNaN(s) && it.min > 0) s = e - it.min * M;
    if (isNaN(s)) {
      if (/tiempo muerto|vueltas|deambul/i.test(it.nombre)) { res[i] = { it, relleno: true, e }; cursor = e; continue; }
      /* "terminé X" sin minutos: desde que arrancó (En progreso) o desde lo último registrado */
      const hab = habDe(it.nombre, it.habilidad);
      const yaReg = vivas(cx).find((t) => t.hecho && conHora(t) && parecido(t, it.nombre, hab) && e - ms(t.fin) <= 20 * M && e >= ms(t.fin) - M);
      if (yaReg) { yaReg.usado = true; cx.log.push("👍 " + yaReg.nombre + " ya estaba registrado (" + hm(ms(yaReg.inicio)) + "–" + hm(ms(yaReg.fin)) + ")"); continue; }
      const prog = vivas(cx).find((t) => t.estado === "En progreso" && parecido(t, it.nombre, hab) && conHora(t) && ms(t.inicio) < e);
      const plan = vivas(cx).find((t) => !t.hecho && t.estado !== "En progreso" && parecido(t, it.nombre, hab) && t.min > 0);
      const prev = vivas(cx).filter((t) => t.hecho && conHora(t) && ms(t.fin) <= e).sort((a, b) => ms(b.fin) - ms(a.fin))[0];
      if (prog) s = ms(prog.inicio);
      else if (sinLugar && libreHasta(cx, it, e) < 3 * M) { cx.log.push("❓ no sé cuánto duró " + it.nombre + ", decime los minutos o de qué hora a qué hora"); continue; }
      else if (plan && conHora(plan) && ms(plan.inicio) < e && e - ms(plan.inicio) <= 4 * 3600e3) s = Math.max(ms(plan.inicio), prev ? ms(prev.fin) : 0, e - 150 * M);
      else if (plan) s = e - plan.min * M;
      else if (prev && e - ms(prev.fin) <= 4 * 3600e3) s = ms(prev.fin);
      else { cx.log.push("❓ no sé cuánto duró " + it.nombre + ", decime los minutos"); continue; }
    }
    if (/sue[ñn]o|dorm/i.test(it.nombre) && it.desde && it.hasta) { const hs = enHora(cx.dia, it.desde), he = enHora(cx.dia, it.hasta); s = hs; e = he > hs ? he : he + 24 * 3600e3; if (e - s > 16 * 3600e3) e -= 24 * 3600e3; }
    else if (it.desde && it.hasta && !(s < e)) e += 24 * 3600e3;
    if (!(s < e)) continue;
    if (it.min > 0 && !it.desde && (!it.hasta || it.recien) && !cx.otroDia && !/sue[ñn]o|dorm/i.test(it.nombre)) {
      const u = ubicarLibre(cx, L, res, it, s, e, ahora);
      if (u) { res[i] = { it, s: u.s, e: u.e }; continue; }
    }
    res[i] = { it, s, e }; cursor = s;
  }
  for (let i = 0; i < res.length; i++) {
    const r = res[i]; if (!r) continue;
    if (r.relleno) {
      const prev = vivas(cx).filter((t) => t.hecho && conHora(t) && ms(t.fin) <= r.e).sort((a, b) => ms(b.fin) - ms(a.fin))[0];
      const s = prev ? ms(prev.fin) : NaN;
      if (s < r.e && r.e - s <= 4 * 3600e3) await registrar(cx, { nombre: "Tiempo muerto", detalle: r.it.detalle }, s, r.e);
      continue;
    }
    await registrar(cx, r.it, r.s, r.e);
  }
}

/* Lo que quedó "En progreso" y ya pasó su hora de fin: se asume hecho como estaba planificado (y se avisa) */
function cerrarViejos(cx, ahora) {
  vivas(cx).forEach((t) => {
    if (!t.hecho && t.estado !== "En progreso" && conHora(t) && !t.usado && (t.evento || FIJO_NOMBRE.test(t.nombre)) && !/sue[ñn]o|siesta/i.test(t.nombre) && ms(t.fin) < ahora - 10 * M && ms(t.fin) > ahora - 12 * 3600e3) {
      const tapado = vivas(cx).some((o) => o !== t && o.hecho && conHora(o) && Math.min(ms(o.fin), ms(t.fin)) - Math.max(ms(o.inicio), ms(t.inicio)) > 10 * M);
      if (!tapado) { cambiar(cx, t, { estado: "Hecho" }); t.usado = true; cx.log.push("✔️ Asumí que hiciste " + t.nombre + " " + hm(ms(t.inicio)) + "–" + hm(ms(t.fin)) + " (si no, decime)"); }
    }
    if (t.estado === "En progreso" && conHora(t) && !t.usado && ms(t.fin) < ahora - 10 * M) {
      cambiar(cx, t, { estado: "Hecho" }); t.usado = true;
      cx.log.push("✔️ Asumí que hiciste " + t.nombre + " " + hm(ms(t.inicio)) + "–" + hm(ms(t.fin)) + " (si no, decime)");
    }
  });
}
/* Arranca otra cosa y la comida planificada justo antes ya pasó: se asume hecha (y se avisa), así no queda corrida para después */
function asumirComidas(cx, ahora, it) {
  if (!it || !it.nombre) return;
  vivas(cx).forEach((t) => {
    const c = comidaDe(t.nombre);
    if (!c || t.hecho || t.estado === "En progreso" || t.usado || !conHora(t) || comidaDe(it.nombre) === c) return;
    if (ms(t.fin) <= ahora + 5 * M && ms(t.fin) >= ahora - 60 * M && !vivas(cx).some((o) => o !== t && o.hecho && comidaDe(o.nombre) === c)) {
      cambiar(cx, t, { estado: "Hecho" }); t.usado = true;
      cx.log.push("✔️ Asumí que " + (c === "almuerzo" ? "almorzaste" : c === "cena" ? "cenaste" : c === "merienda" ? "merendaste" : "desayunaste") + " " + hm(ms(t.inicio)) + "–" + hm(ms(t.fin)) + " (si no, decime)");
    }
  });
}
/* "ayer sí medité" puede llegar como corrección: si eso estaba pendiente (o penalizado) y no hecho, es algo HECHO */
function corregirAHecho(cx, r) {
  const pasan = (r.corregir || []).filter((it) => {
    if (!it || !it.nombre) return false;
    const hab = habDe(it.nombre, it.habilidad), igual = vivas(cx).filter((t) => parecido(t, it.nombre, hab));
    return !igual.some((t) => t.hecho) && igual.some((t) => t.pen || esHabito(t));
  });
  if (!pasan.length) return;
  r.corregir = r.corregir.filter((it) => pasan.indexOf(it) < 0);
  r.hecho = (r.hecho || []).concat(pasan.filter((it) => !(r.hecho || []).some((h) => h && norm(h.nombre) === norm(it.nombre))));
}
/* Corrige la duración de algo ya registrado: mantiene la hora de fin y mueve el inicio (o al revés si se pisa) */
function procesarCorregir(cx, items) {
  for (const it of items || []) {
    if (!it || !it.nombre || !(it.min > 0)) continue;
    const hab = habDe(it.nombre, it.habilidad);
    const t = vivas(cx).filter((x) => x.hecho && conHora(x) && parecido(x, it.nombre, hab)).sort((a, b) => ms(b.fin) - ms(a.fin))[0];
    if (!t) { cx.log.push("❓ no encontré " + it.nombre + " para corregir"); continue; }
    let e = ms(t.fin), s = e - it.min * M;
    if (it.desde) { s = enHora(cx.dia, it.desde); e = s + it.min * M; }
    else if (it.hasta) { e = enHora(cx.dia, it.hasta); s = e - it.min * M; }
    cambiar(cx, t, { inicio: aISO(s), fin: aISO(e), min: Math.round(it.min) }); t.usado = true; cx.anclados.add(t.id);
    /* lo que tapa ese tramo (pausas, sin registrar) se va */
    vivas(cx).forEach((o) => { if (o !== t && conHora(o) && o.hecho && /pausa|sin registrar|tiempo muerto/i.test(o.nombre) && ms(o.inicio) >= s && ms(o.fin) <= e) cambiar(cx, o, { archivar: true }); });
    cx.log.push("✏️ " + t.nombre + " corregido: " + hm(s) + "–" + hm(e) + " (" + Math.round(it.min) + " min)");
  }
}
/* "Hago esto y me voy a dormir": cierra el día. Lo flexible pendiente se saca, los hábitos sin hacer quedan pendientes (penalizan) y el sueño va después de lo último. */
function procesarFinDia(cx, ahora, dormirHHMM) {
  const prog = vivas(cx).filter((t) => t.estado === "En progreso" && conHora(t));
  let fin = Math.max(ahora, ...prog.map((t) => ms(t.fin)));
  if (dormirHHMM) { const d = enHora(cx.dia, dormirHHMM); if (!isNaN(d) && d > ahora - 60 * M) fin = d; }
  const sacados = [], sinCumplir = [];
  vivas(cx).forEach((t) => {
    const yaHizo = esHabito(t) && vivas(cx).some((o) => o.hecho && o !== t && (o.habilidad === t.habilidad || norm(o.nombre) === norm(t.nombre)));
    if (yaHizo && !t.hecho) { cambiar(cx, t, { archivar: true, penalizado: false }); return; }
    if (t.pen && !t.hecho && esHabito(t)) { sinCumplir.push(t.nombre); return; }
    if (t.hecho || t.estado === "En progreso" || t.pen) return;
    if (/sue[ñn]o/i.test(t.nombre)) { const dur = duracion(t) || 420; cambiar(cx, t, { inicio: aISO(r5(fin)), fin: aISO(r5(fin) + dur * M) }); return; }
    if (conHora(t) && ms(t.inicio) > fin + 6 * 3600e3) return;
    if (esHabito(t)) { const pm = (t.min || HABITOS[t.habilidad] || 30) * 3; cambiar(cx, t, { inicio: cx.dia, fin: cx.dia, penalizado: true, perdidos: pm }); t.pen = true; sinCumplir.push(t.nombre + " (-" + pm + ")"); }
    else { cambiar(cx, t, { archivar: true }); sacados.push(t.nombre); }
  });
  cx.cerrado = true;
  cx.log.push("🌙 Cierro el día" + (sacados.length ? ". Saqué lo que no vas a hacer: " + Array.from(new Set(sacados)).join(", ") : "") + (sinCumplir.length ? ". Hábitos sin cumplir hoy (penalizan): " + Array.from(new Set(sinCumplir)).join(", ") : "") + ".");
}
/* Borrar bloques que no corresponden (duplicados, cosas mal cargadas) */
function procesarBorrar(cx, items) {
  for (const it of items || []) {
    if (!it || !it.nombre) continue;
    const ref = it.hora ? enHora(cx.dia, it.hora) : null;
    const c = vivas(cx).filter((t) => norm(t.nombre) === norm(it.nombre) || parecido(t, it.nombre, it.habilidad) && (!it.min || t.min === it.min))
      .filter((t) => !it.min || t.min === Math.round(it.min))
      .sort((a, b) => (ref && conHora(a) && conHora(b) ? Math.abs(ms(a.inicio) - ref) - Math.abs(ms(b.inicio) - ref) : 0))[0];
    if (!c) { cx.log.push("❓ no encontré " + it.nombre + " para borrar"); continue; }
    cambiar(cx, c, { archivar: true }); c.usado = true;
    cx.log.push("🗑️ Borré " + c.nombre + (conHora(c) ? " " + hm(ms(c.inicio)) + "–" + hm(ms(c.fin)) : "") + (c.min ? " (" + c.min + " min, ya no suma XP)" : ""));
  }
}
/* Lo que arranca ahora (o en N minutos) */
async function ultimaLectura(env, hoy) {
  /* consulta directa (la más reciente con 📖), sin depender de cuántas tareas haya en el medio */
  const j = await notion(env, "databases/" + DB + "/query", "POST", { page_size: 5, filter: { property: "Descripción", rich_text: { contains: "📖" } }, sorts: [{ property: "Fecha Inicio", direction: "descending" }] });
  const t = (j.results || []).map(leerTarea)[0];
  return t ? (t.desc.match(/📖[^·\[]*/) || [""])[0].trim() + (t.inicio ? " (" + diaSemana(diaDe(t)) + " " + diaDe(t).slice(8) + "/" + diaDe(t).slice(5, 7) + ")" : "") : null;
}
async function procesarAhora(cx, it, ahora) {
  if (it && it.nombre && habDe(it.nombre, it.habilidad) === "Lectura") { try { const u = await ultimaLectura(cx.env, cx.dia); if (u) cx.log.push("📖 Venías por: " + u); } catch (e) {} }
  if (!it || !it.nombre) return;
  const hab = habDe(it.nombre, it.habilidad);
  if (hab === "Estudios" && it.min > 95) { const n = Math.ceil(it.min / 95), c = Math.round(it.min / n); cx.resto = Array.from({ length: n - 1 }, () => Object.assign({}, it, { min: c })); it = Object.assign({}, it, { min: c }); }
  const s = ahora + Math.max(0, +it.en || 0) * M;
  const cand = vivas(cx).filter((t) => !t.hecho && parecido(t, it.nombre, hab)).sort((a, b) => (b.estado === "En progreso") - (a.estado === "En progreso") || Math.abs((conHora(a) ? ms(a.inicio) : s) - s) - Math.abs((conHora(b) ? ms(b.inicio) : s) - s))[0];
  let min = it.min > 0 ? Math.round(it.min) : cand ? duracion(cand) : durDefecto(it.nombre, hab);
  if (!(it.min > 0)) {
    const prox = vivas(cx).filter((t) => t !== cand && conHora(t) && !t.hecho && (t.evento || cx.anclados.has(t.id) || FIJO_NOMBRE.test(t.nombre)) && ms(t.inicio) > s && !/sue[ñn]o/i.test(t.nombre)).map((t) => ms(t.inicio));
    const tope = prox.length ? Math.floor((Math.min(...prox) - s) / M) : Infinity;
    if (tope < min && tope >= 10) min = tope;
  } else {
    const prox = vivas(cx).filter((t) => t !== cand && conHora(t) && !t.hecho && (t.evento || cx.anclados.has(t.id) || FIJO_NOMBRE.test(t.nombre)) && ms(t.fin) > s && ms(t.inicio) < s + min * M && !/sue[ñn]o/i.test(t.nombre)).sort((a, b) => ms(a.inicio) - ms(b.inicio))[0];
    if (prox && ms(prox.inicio) > s && ms(prox.inicio) - s >= 10 * M) { const nm = Math.floor((ms(prox.inicio) - s) / M); cx.log.push("✂️ " + it.nombre + " lo corto a las " + hm(ms(prox.inicio)) + " porque tenés " + prox.nombre); min = nm; }
    else if (prox) cx.log.push("⚠️ Ojo: a las " + hm(ms(prox.inicio)) + " tenés " + prox.nombre + ".");
  }
  const estado = (+it.en || 0) <= 10 ? "En progreso" : "Pendientes";
  vivas(cx).forEach((t) => { if (t.estado === "En progreso" && t !== cand) cambiar(cx, t, { estado: "Pendientes" }); });
  let t = cand;
  const nota = it.detalle || it.antes || it.despues_de ? conTags(it.detalle || (cand ? cand.desc : ""), it.antes, it.despues_de) : null;
  if (t) cambiar(cx, t, Object.assign({ inicio: aISO(s), fin: aISO(s + min * M), min, estado }, nota != null ? { nota } : {}));
  else t = await crear(cx, { nombre: it.nombre, habilidad: hab, inicio: aISO(s), fin: aISO(s + min * M), min, estado, nota: nota || "" });
  t.usado = true; cx.anclados.add(t.id);
  cx.log.push("▶️ " + t.nombre + " " + hm(s) + "–" + hm(s + min * M));
}

/* Lo que sigue, en orden: reusa bloques planificados o crea nuevos */
async function procesarDespues(cx, items, ahora) {
  for (const it of items || []) {
    if (!it || !it.nombre) continue;
    const hab = habDe(it.nombre, it.habilidad);
    if (/^h[aá]bitos?$/.test(norm(it.nombre))) { vivas(cx).filter((t) => esHabito(t) && !t.hecho && !t.pen && t.estado !== "En progreso" && t.habilidad !== "Ejercicio").forEach((t) => { if (cx.prioridad.indexOf(t.id) < 0) cx.prioridad.push(t.id); }); continue; }
    if (hab === "Estudios" && it.min > 95) { const n = Math.ceil(it.min / 95), c = Math.round(it.min / n); for (let k = 0; k < n; k++) await procesarDespues(cx, [Object.assign({}, it, { min: c })], ahora); continue; }
    let t = vivas(cx).find((x) => !x.hecho && x.estado !== "En progreso" && !x.usado && !cx.anclados.has(x.id) && parecido(x, it.nombre, hab));
    const min = it.min > 0 ? Math.round(it.min) : t ? duracion(t) : durDefecto(it.nombre, hab);
    const extra = it.antes || it.despues_de ? { nota: conTags(t ? t.desc : it.detalle || "", it.antes, it.despues_de) } : {};
    if (t) cambiar(cx, t, Object.assign({ min }, extra));
    else t = await crear(cx, Object.assign({ nombre: it.nombre, habilidad: hab, inicio: aISO(ahora), fin: aISO(ahora + min * M), min, estado: "Pendientes" }, extra));
    t.usado = true; cx.prioridad.push(t.id);
  }
}

async function procesarFijos(cx, items) {
  for (const it of items || []) {
    if (!it || !it.nombre) continue;
    if (!it.desde) {
      const cerca = (await tareasDesde(cx.env, sumarDias(cx.dia, -3), sumarDias(cx.dia, 10))).filter((x) => x.inicio && (norm(x.nombre).includes(norm(it.nombre)) || norm(it.nombre).includes(norm(x.nombre)) || parecido(x, it.nombre, "")) && x.evento).sort((a, b) => ms(a.inicio) - ms(b.inicio));
      if (cerca.length) cx.log.push("📌 " + cerca.map((x) => x.nombre + ": " + diaSemana(x.inicio.slice(0, 10)) + " " + x.inicio.slice(8, 10) + "/" + x.inicio.slice(5, 7) + (x.inicio.length > 10 ? " " + hm(ms(x.inicio)) : "")).join(" · ") + (cerca.some((x) => diaDe(x) === cx.dia) ? "" : cerca.every((x) => diaDe(x) < cx.dia) ? " (ya pasó, no es hoy)" : " (no es hoy)"));
      else cx.log.push("❓ No tengo agendada " + it.nombre + ". Decime día y hora y la agendo.");
      continue;
    }
    const dia = it.fecha || cx.dia;
    const s = enHora(dia, it.desde), e = it.hasta ? enHora(dia, it.hasta) : s + (it.min || 60) * M;
    if (!(s < e)) continue;
    const hab = habDe(it.nombre, it.habilidad);
    /* reprogramar = mover: si ya existe ese evento pendiente en los días cercanos (incluido hoy), se mueve; nunca quedan dos copias */
    const mismo = (x) => !x.hecho && x.evento && (norm(x.nombre) === norm(it.nombre) || (!/traslado|vuelta|viaje/i.test(x.nombre + " " + it.nombre) && (norm(x.nombre).includes(norm(it.nombre)) || norm(it.nombre).includes(norm(x.nombre)))));
    const otros = (await tareasDesde(cx.env, sumarDias(cx.dia, -7), sumarDias(cx.dia, 14))).filter((x) => mismo(x) && diaDe(x) !== dia);
    for (const o of otros) {
      const enCx = vivas(cx).find((v) => v.id === o.id);
      if (enCx) cambiar(cx, enCx, { archivar: true }); else await notion(cx.env, "pages/" + o.id, "PATCH", { archived: true });
      cx.log.push("↪️ Saqué " + o.nombre + " del " + diaSemana(diaDe(o)) + " " + diaDe(o).slice(8) + "/" + diaDe(o).slice(5, 7) + (o.inicio && o.inicio.length > 10 ? " " + hm(ms(o.inicio)) : ""));
    }
    if (dia !== cx.dia) {
      const ya = (await tareasDesde(cx.env, dia, dia)).find(mismo);
      const props = propsDe({ nombre: it.nombre, habilidad: hab, inicio: aISO(s), fin: aISO(e), min: Math.round((e - s) / M), estado: "Pendientes", evento: true, nota: it.nota || "" });
      if (ya) await notion(cx.env, "pages/" + ya.id, "PATCH", { properties: props }); else await notion(cx.env, "pages", "POST", { parent: { database_id: DB }, properties: props });
      cx.log.push("📌 " + it.nombre + " el " + diaSemana(dia) + " " + dia.slice(8) + "/" + dia.slice(5, 7) + " " + hm(s) + "–" + hm(e)); continue;
    }
    let t0 = vivas(cx).filter(mismo);
    t0.slice(1).forEach((x) => cambiar(cx, x, { archivar: true }));
    let t = t0[0] || vivas(cx).find((x) => !x.hecho && norm(x.nombre) === norm(it.nombre));
    const a = { inicio: aISO(s), fin: aISO(e), min: Math.round((e - s) / M), evento: true };
    if (it.nota) a.nota = it.nota;
    if (t) cambiar(cx, t, a); else t = await crear(cx, Object.assign({ nombre: it.nombre, habilidad: hab, estado: "Pendientes" }, a));
    cx.anclados.add(t.id);
    cx.log.push("📌 " + it.nombre + " " + hm(s) + "–" + hm(e));
  }
}

function procesarNoHace(cx, nombres) {
  for (const n of nombres || []) {
    const t = vivas(cx).find((x) => !x.hecho && (norm(x.nombre) === norm(n) || parecido(x, n, "")));
    if (!t) continue;
    if (esHabito(t) || (HABITOS[t.habilidad] && !DEPORTE.test(t.nombre))) { vivas(cx).filter((o) => o !== t && esHabito(o) && o.habilidad === t.habilidad && !o.hecho && !o.pen).forEach((o) => cambiar(cx, o, { archivar: true })); cambiar(cx, t, { inicio: cx.dia, fin: cx.dia, estado: "Pendientes", evento: false, penalizado: true, perdidos: (t.min || HABITOS[t.habilidad] || 30) * 3 }); t.pen = true; cx.log.push("🚫 " + t.nombre + " hoy no: penalizado (-" + (t.min || HABITOS[t.habilidad] || 30) * 3 + " puntos)"); }
    else { cambiar(cx, t, { archivar: true }); cx.log.push("🚫 saqué " + t.nombre); }
  }
}

/* Limpieza automática del día: sin duplicados de hábitos, sin bloques de la misma habilidad superpuestos, sin bloques de duración cero */
function sanear(cx) {
  vivas(cx).forEach((t) => { if (conHora(t) && ms(t.fin) <= ms(t.inicio)) { const m = t.min || 10; cambiar(cx, t, { fin: aISO(ms(t.inicio) + m * M) }); } });
  Object.keys(HABITOS).forEach((h) => {
    /* el hábito ya está cubierto si se hizo (o está en curso) algo de esa habilidad que no sea otro deporte, o si hay un evento fijo que es ese mismo hábito (ej. "Gimnasio 11:30") */
    const mismo = (t) => t.habilidad === h && !(h === "Ejercicio" && DEPORTE.test(t.nombre));
    const cubre = vivas(cx).some((t) => mismo(t) && (t.hecho || t.estado === "En progreso" || (t.evento && conHora(t))));
    const pend = vivas(cx).filter((t) => esHabito(t) && t.habilidad === h && !t.hecho && t.estado !== "En progreso" && !t.pen);
    if (cubre) pend.forEach((t) => cambiar(cx, t, { archivar: true }));
    else pend.slice(1).forEach((t) => cambiar(cx, t, { archivar: true }));
  });
  const reg = vivas(cx).filter((t) => (t.hecho || t.estado === "En progreso") && conHora(t)).sort((a, b) => ms(a.inicio) - ms(b.inicio));
  for (let i = 0; i < reg.length; i++) for (let j = i + 1; j < reg.length; j++) {
    const a = reg[i], b = reg[j];
    if (a.archivado || b.archivado) continue;
    if ((/sue[ñn]o/i.test(a.nombre) && duracion(a) >= 180) || (/sue[ñn]o/i.test(b.nombre) && duracion(b) >= 180)) continue;
    const o = Math.min(ms(a.fin), ms(b.fin)) - Math.max(ms(a.inicio), ms(b.inicio));
    if (o <= 0) continue;
    const corto = Math.min(ms(a.fin) - ms(a.inicio), ms(b.fin) - ms(b.inicio));
    const blando = (t) => /sin registrar|tiempo muerto/i.test(t.nombre);
    const fuera = blando(a) && !blando(b) ? a : blando(b) && !blando(a) ? b : a.usado && !b.usado ? b : b.usado && !a.usado ? a : b;
    const queda = fuera === a ? b : a;
    if (o >= corto * 0.5) { cambiar(cx, fuera, { archivar: true }); if (!blando(fuera)) cx.log.push("🧹 Saqué " + fuera.nombre + " " + hm(ms(fuera.inicio)) + "–" + hm(ms(fuera.fin)) + " (se pisaba con " + queda.nombre + ", no cuento dos veces)"); }
    else if (ms(fuera.inicio) < ms(queda.fin) && ms(fuera.inicio) >= ms(queda.inicio)) { const ni = ms(queda.fin); cambiar(cx, fuera, { inicio: aISO(ni), min: Math.max(1, Math.round((ms(fuera.fin) - ni) / M)) }); }
    else { const nf = ms(queda.inicio); cambiar(cx, fuera, { fin: aISO(nf), min: Math.max(1, Math.round((nf - ms(fuera.inicio)) / M)) }); }
  }
}
/* Resuelve una restricción ("12:00", "Pádel", "Almuerzo") contra lo fijo o ya hecho del día.
   'despues' -> hora en que termina (incluye el traslado de vuelta); 'antes' -> hora en que empieza (incluye el traslado de ida). null si no hay nada fijo con ese nombre. */
function resolver(cx, ref, tipo, esFija) {
  ref = normRef(ref);
  if (/^\d{2}:\d{2}$/.test(ref)) return enHora(cx.dia, ref);
  const r = norm(ref), fijo = (t) => conHora(t) && (t.hecho || (esFija ? esFija(t) : t.evento || cx.anclados.has(t.id) || FIJO_NOMBRE.test(t.nombre)));
  const c = vivas(cx).filter((t) => fijo(t) && !/traslado/i.test(t.nombre) && (norm(t.nombre).includes(r) || r.includes(norm(t.nombre)) || parecido(t, ref, "")))
    .sort((a, b) => ms(a.inicio) - ms(b.inicio));
  if (!c.length) return null;
  const tras = vivas(cx).filter((t) => conHora(t) && /traslado|colectivo|viaje|vuelta/i.test(t.nombre));
  if (tipo === "despues") {
    let e = ms(c[c.length - 1].fin), mov = true;
    while (mov) { mov = false; const v = tras.find((t) => ms(t.inicio) >= e - M && ms(t.inicio) <= e + 15 * M && ms(t.fin) > e); if (v) { e = ms(v.fin); mov = true; } }
    return e;
  }
  let s = ms(c[0].inicio), mov = true;
  while (mov) { mov = false; const v = tras.find((t) => ms(t.fin) <= s + M && ms(t.fin) >= s - 15 * M && ms(t.inicio) < s); if (v) { s = ms(v.inicio); mov = true; } }
  return s;
}

/* Planificador: llena las ventanas libres desde 'cursor' hasta 'limite' sin pisar lo ocupado.
   - deja 5 min de pausa entre bloques (10 después de bloques de 1 h o más); después de un traslado no hay pausa
   - respeta "antes de" (si algo con plazo peligra, lo de antes se acorta o se corre) y "después de"
   - comidas cerca de su hora natural; la siesta va justo después del almuerzo y nunca antes
   - estudio y trabajo se pueden partir (bloques de 20 min o más) para llenar huecos; lo demás entra entero o espera
   ocupado: [[inicio, fin, pausaDespués]] */
function colocar(items, ocupado, cursor, limite) {
  const occ = ocupado.map((o) => { const g = o[2] == null ? 5 * M : o[2]; return [o[0], o[1], g ? r5(o[1] + g) - o[1] : 0, !!o[3]]; });
  const cola = items.map((it) => Object.assign({}, it)), puestos = [], afuera = [], avisos = [], fusion = [];
  const MIN_PARTE = 20 * M;
  const libreDesde = (x) => { let mov = true; while (mov) { mov = false; for (const [a, b, g] of occ) if (a <= x && x < b + g) { x = b + g; mov = true; } } return x; };
  const f5 = (v) => Math.floor(v / (5 * M)) * 5 * M;
  const proxOcc = (x) => Math.min(limite, ...occ.filter((o) => o[0] >= x).map((o) => o[0]));
  /* cada cosa ocupada bloquea [inicio - 5 min (salvo traslados), fin + pausa) */
  const pre = (o) => (o[3] ? 0 : 5 * M);
  const ultimoInicio = (d, hasta, desde) => {
    let e = Math.min(hasta, limite);
    for (let k = 0; k < 60; k++) { const x = e - d; if (x < desde) return -Infinity; const sol = occ.filter((o) => o[0] - pre(o) < e && o[1] + o[2] > x); if (!sol.length) return x; e = Math.min(...sol.map((o) => o[0] - pre(o))); }
    return -Infinity;
  };
  const sinPausaAntes = (a) => occ.some((o) => o[0] === a && o[3]);
  const pendiente = (it, ref) => cola.some((o) => o !== it && o.t && parecido(o.t, ref, ""));
  const temprano = (it) => {
    let d = it.desde || 0;
    if (it.tras) { const p = puestos.filter((q) => q[0].t && parecido(q[0].t, it.tras, "")).sort((a, b) => b[2] - a[2])[0]; if (p) d = Math.max(d, p[2] + 5 * M); else if (pendiente(it, it.tras)) return Infinity; else if (it.siesta) d = Math.max(d, it.sinAlmuerzo || 0); }
    return d;
  };
  let x = cursor, vueltas = 0;
  while (cola.length && vueltas++ < 3000) {
    x = libreDesde(x);
    if (x >= limite) break;
    const fin = proxOcc(x), room = fin - x - (fin < limite && !sinPausaAntes(fin) ? 5 * M : 0);
    const lsDe = (it) => ultimoInicio(it.partible && !isFinite(it.hasta) ? Math.min(it.dur, MIN_PARTE) : it.dur, it.hasta, Math.max(x, temprano(it) === Infinity ? x : temprano(it)));
    /* plazos: lo que ya no llega a tiempo se avisa (la siesta tarde no se hace) */
    for (const it of cola.slice()) if (isFinite(it.hasta) && ultimoInicio(it.partible ? Math.min(it.dur, MIN_PARTE) : it.dur, it.hasta, Math.max(x, temprano(it) === Infinity ? x : temprano(it))) === -Infinity) {
      if (it.siesta || it.comida || (it.t && it.t.relleno)) { cola.splice(cola.indexOf(it), 1); afuera.push(it); } else { avisos.push(it); it.hasta = Infinity; }
    }
    const plazos = cola.filter((it) => isFinite(it.hasta) && !it.comida && !it.siesta && !(it.t && it.t.relleno)).map((it) => ({ it, ls: ultimoInicio(it.dur, it.hasta, Math.max(x, temprano(it) === Infinity ? x : temprano(it))) })).filter((p) => p.ls > -Infinity).sort((a, b) => a.ls - b.ls);
    /* la siesta va pegada al almuerzo: si está por habilitarse, se la espera */
    const sies = cola.find((it) => it.siesta && temprano(it) > x && temprano(it) - x <= 10 * M);
    if (sies && room >= 0) { x = temprano(sies); continue; }
    const elig = cola.filter((it) => temprano(it) <= x);
    if (!elig.length) { const t = Math.min(...cola.map(temprano)); if (!isFinite(t)) break; x = Math.max(x + M, t); continue; }
    /* la comida va primero cuando llega su hora (o si después de esta ventana ya sería muy tarde); antes de eso, solo si no entra otra cosa */
    const yaToca = (it) => !it.pref || x >= it.pref - 30 * M || (Math.max(x, it.pref) + it.dur > fin - 5 * M && fin < limite && libreDesde(fin) > it.pref + 90 * M);
    const comidas = elig.filter((it) => it.comida && yaToca(it)).sort((a, b) => (a.pref || 0) - (b.pref || 0));
    const comidasTemprano = elig.filter((it) => it.comida && !yaToca(it));
    const siestas = elig.filter((it) => it.siesta);
    const resto = elig.filter((it) => !it.comida && !it.siesta).sort((a, b) => a.orden - b.orden);
    const urg = plazos.find((p) => temprano(p.it) <= x);
    /* si algo con plazo está por quedar afuera, va primero */
    const prim = elig.filter((it) => it.primero && !it.yaArranco);
    /* "X después de Y": X va pegado a Y apenas termina Y */
    const ult = puestos[puestos.length - 1];
    const pegados = ult && ult[0].t ? elig.filter((it) => it.tras && !it.siesta && parecido(ult[0].t, it.tras, "")) : [];
    const orden = prim.concat(siestas, pegados, urg && urg.ls - x < 10 * M ? [urg.it] : [], comidas, siestas, resto.filter((it) => prim.indexOf(it) < 0), comidasTemprano);
    let elegido = null, dur = 0;
    for (const c of orden) {
      let lim = c.dur;
      const lsPropio = (plazos.find((p) => p.it === c) || {}).ls;
      for (const p of plazos) if (p.it !== c && !(lsPropio != null && lsPropio <= p.ls)) { let tope = p.ls - x - 5 * M; if (tope >= 60 * M) tope = p.ls - x - 10 * M; tope = f5(x + tope) - x; if (x + Math.min(lim, c.dur) + pausaDe(Math.min(lim, c.dur)) > p.ls) lim = Math.min(lim, tope); }
      if (isFinite(c.hasta)) lim = Math.min(lim, c.hasta - x);
      if (c.primero) lim = Math.max(lim, Math.min(c.dur, MIN_PARTE));
      /* no tapar una comida que ya está por llegar */
      const com = cola.find((m) => m.comida && m !== c && m.pref && m.pref > x && x + lim > m.pref + 15 * M);
      if (c.partible && com && !c.primero && lsPropio == null) lim = Math.min(lim, com.pref - x - 5 * M);
      let d;
      if (c.partible) {
        d = Math.min(c.dur, lim, room);
        if (d < Math.min(c.dur, MIN_PARTE)) continue;
        if (d < c.dur && c.dur - d < 15 * M && d + (c.dur - d) <= Math.min(lim, room)) d = c.dur;
      }
      else { if (lim < c.dur || c.dur > room) continue; d = c.dur; }
      elegido = c; dur = d; break;
    }
    /* nada encaja con todas las reglas blandas: antes que dejar la ventana vacía, entra lo primero que quepa */
    if (!elegido) for (const c of orden) {
      if (c.siesta && c.sinAlmuerzo && x < c.sinAlmuerzo) continue;
      const lim = isFinite(c.hasta) ? c.hasta - x : c.dur;
      const d = c.partible ? Math.min(c.dur, room, lim) : c.dur;
      if ((c.partible ? d >= Math.min(c.dur, MIN_PARTE) : c.dur <= room && c.dur <= lim)) { elegido = c; dur = d; break; }
    }
    if (!elegido) { x = fin; continue; }
    const idx = cola.indexOf(elegido); cola.splice(idx, 1);
    /* relleno del mismo tipo justo después de otro relleno igual: se suma al bloque anterior (hasta 90 min), sin bloques sueltos de 30 */
    const prev = puestos[puestos.length - 1];
    if (prev && elegido.t && prev[0].t && elegido.t.relleno && prev[0].t.relleno && elegido.t.habilidad === "Trabajo" && prev[0].t.nombre === elegido.t.nombre && prev[2] - prev[1] + dur <= 90 * M && !occ.some((o) => o[0] >= prev[2] && o[0] < x + dur && o !== occ[occ.length - 1])) {
      const nf = prev[2] + dur; prev[2] = nf; const o = occ[occ.length - 1]; o[1] = nf; o[2] = r5(nf + pausaDe(nf - prev[1])) - nf; fusion.push(elegido); x = nf; continue;
    }
    if (dur < elegido.dur && !elegido.primero && elegido.dur - dur >= 15 * M) cola.splice(idx, 0, Object.assign({}, elegido, { dur: elegido.dur - dur, parte: true, hasta: elegido.hasta }));
    puestos.push([elegido.parte ? Object.assign({}, elegido, { nuevo: true }) : elegido, x, x + dur]);
    const sinPausa = /traslado/i.test(elegido.t ? elegido.t.nombre : "");
    const g = sinPausa ? 0 : pausaDe(dur);
    occ.push([x, x + dur, r5(x + dur + g) - (x + dur)]);
    x = x + dur;
  }
  return { puestos, afuera: afuera.concat(cola), avisos, fusion };
}

/* Reordena TODO lo pendiente del día desde ahora: sin superposiciones, con pausas cortas, respetando lo fijo y las restricciones. */
function reordenar(cx, desdeMs, limiteForzado) {
  const vs = vivas(cx);
  const sue = vs.find((t) => /sue[ñn]o/i.test(t.nombre) && !t.hecho && conHora(t) && ms(t.inicio) > desdeMs);
  const limite = limiteForzado || (sue ? ms(sue.inicio) : enHora(cx.dia, "02:00"));
  const habSinHora = (t) => !conHora(t) && esHabito(t) && !t.hecho && !t.pen && t.estado !== "En progreso" && !cx.cerrado;
  vs.filter(habSinHora).forEach((t) => { const d = (t.min || HABITOS[t.habilidad] || 30) * M; t.inicio = aISO(desdeMs); t.fin = aISO(desdeMs + d); t.sinHora = true; });
  const esFija = (t) => t.hecho || t.estado === "En progreso" || t.evento || cx.anclados.has(t.id) || FIJO_NOMBRE.test(t.nombre) || !conHora(t);
  const ida = (t) => /traslado|colectivo|viaje/i.test(t.nombre) && !/casa|vuelta|regreso/i.test(t.nombre);
  const gapDe = (t) => (ida(t) ? 0 : /traslado|colectivo|viaje/i.test(t.nombre) ? 5 * M : pausaDe(ms(t.fin) - ms(t.inicio)));
  const ocupado = vs.filter((t) => conHora(t) && esFija(t) && ms(t.fin) > desdeMs - 15 * M && !(/sue[ñn]o/i.test(t.nombre) && duracion(t) >= 180 && t.hecho))
    .map((t) => [ms(t.inicio), ms(t.fin), cx.primero && ms(t.fin) <= desdeMs + M ? 0 : gapDe(t), ida(t) || (vs.some((o) => ida(o) && conHora(o) && ms(o.fin) === ms(t.inicio)))]);
  /* comidas que quedaron muy atrás y nunca se reportaron: ya fueron, se sacan */
  vs.filter((t) => conHora(t) && !esFija(t) && comidaDe(t.nombre) && ms(t.inicio) < desdeMs - 90 * M).forEach((t) => cambiar(cx, t, { archivar: true }));
  const fx = vs.filter((t) => conHora(t) && !t.hecho && (t.evento || cx.anclados.has(t.id)) && ms(t.fin) > desdeMs && !/sue[ñn]o/i.test(t.nombre)).sort((a, b) => ms(a.inicio) - ms(b.inicio));
  for (let i = 0; i < fx.length; i++) for (let j = i + 1; j < fx.length; j++) if (ms(fx[j].inicio) < ms(fx[i].fin) && (cx.cambios.has(fx[i].id) || cx.cambios.has(fx[j].id)) && !(cx.avisados || (cx.avisados = new Set())).has(fx[i].id + fx[j].id)) { cx.avisados.add(fx[i].id + fx[j].id); cx.log.push("⚠️ Se pisan " + fx[i].nombre + " (" + hm(ms(fx[i].inicio)) + "–" + hm(ms(fx[i].fin)) + ") y " + fx[j].nombre + " (" + hm(ms(fx[j].inicio)) + "–" + hm(ms(fx[j].fin)) + "). Decime cuál cambio."); }
  const flex = vivas(cx).filter((t) => conHora(t) && !esFija(t));
  const ordenDe = (t) => { const i = cx.prioridad.indexOf(t.id); if (i >= 0) return i - 1e6; if (t.sinHora) return /medit/i.test(t.nombre) ? -2e6 : 9e15; return ms(t.inicio); };
  flex.sort((a, b) => ordenDe(a) - ordenDe(b));
  const items = flex.map((t, k) => {
    const c = comidaDe(t.nombre), tg = tags(t);
    const it = { t, dur: duracion(t) * M, comida: !!c, siesta: /siesta/i.test(t.nombre), partible: !c && (t.habilidad === "Estudios" || t.habilidad === "Trabajo") && !FIJO_NOMBRE.test(t.nombre), desde: 0, hasta: Infinity, orden: k, primero: t.id === cx.primero };
    if (c && c !== "desayuno") { it.pref = enHora(cx.dia, hh(COMIDA[c])); it.desde = it.pref - (c === "merienda" ? 30 : 60) * M; it.hasta = enHora(cx.dia, c === "cena" ? "23:30" : c === "almuerzo" ? "16:00" : "20:00") + it.dur; if (!cx.planificando && (cx.prioridad.indexOf(t.id) >= 0 || cx.anclados.has(t.id))) it.hasta = Infinity; }
    if (c === "desayuno") it.hasta = enHora(cx.dia, "12:00") + it.dur;
    if (it.siesta) { it.hasta = enHora(cx.dia, "18:30"); it.sinAlmuerzo = enHora(cx.dia, "13:30"); if (!tg.despues) tg.despues = "Almuerzo"; }
    if (tg.antes) { const v = resolver(cx, tg.antes, "antes", esFija); if (v != null) it.hasta = v; }
    if (tg.despues) {
      const v = resolver(cx, tg.despues, "despues", esFija);
      if (v != null) it.desde = Math.max(it.desde, v);
      else if (flex.some((o) => o !== t && parecido(o, tg.despues, ""))) it.tras = tg.despues;
      else if (it.siesta) it.desde = Math.max(it.desde, enHora(cx.dia, "13:30"));
    }
    return it;
  });
  const arranque = cx.primero ? desdeMs : r5(desdeMs);
  let { puestos, afuera, avisos, fusion } = colocar(items, ocupado, arranque, limite);
  /* si no entra todo, primero se caen los bloques flexibles de relleno (no los hábitos ni lo que pidió) */
  const sacados = [];
  const habFuera = (af) => af.filter((it) => esHabito(it.t) && !puestosDe(it)).length;
  let res = { puestos, afuera, avisos, fusion };
  const puestosDe = (it) => res.puestos.some((p) => p[0].t === it.t);
  for (let vuelta = 0; vuelta < 40 && habFuera(res.afuera); vuelta++) {
    let k = -1;
    for (let j = items.length - 1; j >= 0; j--) { const it = items[j]; if (!esHabito(it.t) && !it.comida && !it.primero && cx.prioridad.indexOf(it.t.id) < 0) { k = j; break; } }
    if (k < 0) for (let j = items.length - 1; j >= 0; j--) { const it = items[j]; if (it.t.relleno && res.puestos.some((p) => p[0].t === it.t)) { k = j; break; } }
    if (k < 0) break;
    const antes = habFuera(res.afuera), quitado = items.splice(k, 1)[0];
    const prueba = colocar(items, ocupado, arranque, limite);
    const r0 = res; res = prueba;
    if (habFuera(prueba.afuera) >= antes) { res = r0; items.splice(k, 0, quitado); break; }
    sacados.push(quitado);
  }
  ({ puestos, afuera, avisos, fusion } = res);
  afuera = afuera.concat(sacados);
  fusion.forEach((it) => cambiar(cx, it.t, { archivar: true }));
  const partes = puestos.filter((p) => p[0].nuevo); puestos = puestos.filter((p) => !p[0].nuevo);
  puestos.forEach(([it, s, e]) => { if (it.t.sinHora || ms(it.t.inicio) !== s || ms(it.t.fin) !== e) cambiar(cx, it.t, { inicio: aISO(s), fin: aISO(e), min: Math.round((e - s) / M) }); });
  partes.forEach(([it, s, e]) => { cx.porCrear = (cx.porCrear || []).concat([{ nombre: it.t.nombre, habilidad: it.t.habilidad, inicio: aISO(s), fin: aISO(e), min: Math.round((e - s) / M), estado: "Pendientes", nota: it.t.desc || "" }]); });
  const vistos = new Set();
  avisos.forEach((it) => { if (vistos.has(it.t.id)) return; vistos.add(it.t.id); const p = puestos.find((q) => q[0].t === it.t); const tg = tags(it.t); if (p) cx.log.push("⚠️ " + it.t.nombre + " no llega " + (tg.antes ? "antes de " + tg.antes : "a tiempo") + ": lo puse " + hm(p[1]) + "–" + hm(p[2])); });
  /* lo que pidió explícitamente nunca se cae: se pone igual a continuación (hasta las 05:00) */
  const pedidos = afuera.filter((it) => !it.t.relleno && !it.siesta && !cx.planificando && (cx.prioridad.indexOf(it.t.id) >= 0 || cx.anclados.has(it.t.id)));
  afuera = afuera.filter((it) => pedidos.indexOf(it) < 0);
  if (pedidos.length) {
    const ult = Math.max(arranque, ...puestos.map((p) => p[2] + pausaDe(p[2] - p[1])), ...ocupado.filter((o) => o[0] < limite).map((o) => o[1] + o[2]));
    const extra = colocar(pedidos.map((it) => Object.assign(it, { desde: 0, hasta: Infinity, tras: null })), ocupado.concat(puestos.map((p) => [p[1], p[2], pausaDe(p[2] - p[1])])), ult, enHora(cx.dia, "04:55"));
    extra.puestos.forEach(([it, a, b]) => { if (it.nuevo) cx.porCrear = (cx.porCrear || []).concat([{ nombre: it.t.nombre, habilidad: it.t.habilidad, inicio: aISO(a), fin: aISO(b), min: Math.round((b - a) / M), estado: "Pendientes" }]); else if (ms(it.t.inicio) !== a || ms(it.t.fin) !== b) cambiar(cx, it.t, { inicio: aISO(a), fin: aISO(b), min: Math.round((b - a) / M) }); });
    afuera = afuera.concat(extra.afuera);
  }
  /* si quedó un hueco de 30 min o más (porque algo se corrió o se cayó), se llena con estudio o trabajo, sin inventar otra cosa */
  if (!cx.planificando && !cx.cerrado && !cx.otroDia) {
    const iv = ocupado.map((o) => [o[0], o[1] + o[2]]).concat(puestos.map((p) => [p[1], r5(p[2] + pausaDe(p[2] - p[1]))]), (cx.porCrear || []).map((p) => [ms(p.inicio), r5(ms(p.fin) + 5 * M)])).sort((a, b) => a[0] - b[0]);
    const estudio = vivas(cx).filter((t) => t.habilidad === "Estudios" && !t.hecho && conHora(t) && !FIJO_NOMBRE.test(t.nombre) && !t.archivado).sort((a, b) => ms(a.inicio) - ms(b.inicio))[0];
    const desdeEst = estudio ? (() => { const tg = tags(estudio); const v = tg.despues ? resolver(cx, tg.despues, "despues", esFija) : null; return v || 0; })() : Infinity;
    let cur = arranque;
    for (const [a, b] of iv) {
      if (a - 5 * M - cur >= 30 * M && cur < limite) {
        let x0 = cur; const tope = Math.min(a - 5 * M, limite);
        while (tope - x0 >= 25 * M) {
          const d = Math.min(tope - x0, 75 * M), usaEst = estudio && x0 >= desdeEst && d >= 45 * M;
          cx.porCrear = (cx.porCrear || []).concat([{ nombre: usaEst ? estudio.nombre : "Trabajo Diario", habilidad: usaEst ? "Estudios" : "Trabajo", inicio: aISO(x0), fin: aISO(x0 + d), min: Math.round(d / M), estado: "Pendientes", nota: usaEst ? estudio.desc || "" : "" }]);
          x0 = r5(x0 + d + pausaDe(d));
        }
      }
      cur = Math.max(cur, b);
    }
  }
  const vistosA = new Set();
  afuera.forEach((it) => {
    if (vistosA.has(it.t.id)) { return; } vistosA.add(it.t.id);
    const yaPuesto = puestos.some((p) => p[0].t === it.t);
    if (yaPuesto) { if (!it.t.relleno && (it.t.habilidad === "Estudios" || it.t.habilidad === "Trabajo")) { cx.sinTiempo = cx.sinTiempo || {}; cx.sinTiempo[it.t.nombre] = (cx.sinTiempo[it.t.nombre] || 0) + Math.round(it.dur / M); } return; }
    if (it.t.relleno) { cambiar(cx, it.t, { archivar: true }); return; }
    if (it.siesta) { cambiar(cx, it.t, { archivar: true }); cx.quitados.push(it.t.nombre + " (después del almuerzo no quedaba lugar)"); return; }
    if (!esHabito(it.t) && (it.t.habilidad === "Estudios" || it.t.habilidad === "Trabajo")) {
      cambiar(cx, it.t, { archivar: true }); cx.sinTiempo = cx.sinTiempo || {}; cx.sinTiempo[it.t.nombre] = (cx.sinTiempo[it.t.nombre] || 0) + Math.round(it.dur / M); return;
    }
    if (esHabito(it.t)) { if (it.t.sinHora) { it.t.inicio = it.t.fin = cx.dia; return; } cambiar(cx, it.t, { inicio: cx.dia, fin: cx.dia }); cx.quitados.push(it.t.nombre + " (no entra en el horario, queda pendiente)"); }
    else { cambiar(cx, it.t, { archivar: true }); cx.quitados.push(it.t.nombre); }
  });
}

/* Huecos de más de 30 min entre lo registrado hasta ahora: se marcan 'Sin registrar' (una sola vez) y se pregunta. */
async function marcarHuecos(cx, ahora) {
  const reg = vivas(cx).filter((t) => conHora(t) && (t.hecho || t.estado === "En progreso") && !/sue[ñn]o/i.test(t.nombre) && ms(t.inicio) < ahora).sort((a, b) => ms(a.inicio) - ms(b.inicio));
  if (!reg.length) return;
  const plan = vivas(cx).filter((t) => conHora(t) && !t.hecho && t.estado !== "En progreso");
  let cur = ms(reg[0].fin);
  const tope = Math.min(ahora, ...vivas(cx).filter((t) => t.estado === "En progreso" && conHora(t)).map((t) => ms(t.inicio)).concat([ahora]));
  const huecos = [];
  for (const t of reg.slice(1)) { const a = ms(t.inicio); if (a - cur > 30 * M) huecos.push([cur, a]); cur = Math.max(cur, ms(t.fin)); }
  if (tope - cur > 30 * M) huecos.push([cur, tope]);
  for (const [a, b] of huecos.filter(([a, b]) => b - a <= 5 * 3600e3)) {
    if (plan.some((t) => (FIJO_NOMBRE.test(t.nombre) || t.evento) && ms(t.inicio) < b && ms(t.fin) > a)) continue;
    await crear(cx, { nombre: "Sin registrar", habilidad: "", inicio: aISO(a), fin: aISO(b), min: Math.round((b - a) / M), estado: "Hecho", nota: "Contale al bot qué hiciste y se reemplaza" });
    cx.sinRegistro.push(hm(a) + " a " + hm(b));
  }
}

/* Planificar un día entero (hoy desde ahora, o un día futuro).
   primero: lo que arranca ahora sin duración fija ("ahora me pongo con el negocio a full"): dura lo que el día permite (máx. 2 h) */
async function planificarDia(env, p, hoy, ahora, primero) {
  const dia = p.fecha && /^\d{4}-\d{2}-\d{2}$/.test(p.fecha) ? p.fecha : hoy;
  const cx = await cargarDia(env, dia);
  cx.planificando = true;
  /* si ese día ya estaba armado, se mantienen la hora de levantarse y de cortar que había dicho */
  const prev = vivas(cx).filter((t) => conHora(t) && !t.hecho && !/sue[ñn]o/i.test(t.nombre)).map((t) => [ms(t.inicio), ms(t.fin)]);
  if (!p.despertar && dia !== hoy && prev.length) p.despertar = hm(Math.min(...prev.map((x) => x[0])));
  if (!p.dormir && prev.length) { const f = Math.max(...prev.map((x) => x[1])); if (f > enHora(dia, "18:00")) p.dormir = hm(f); }
  const desp = enHora(dia, p.despertar || "08:00"), dormir = enHora(dia, p.dormir || "00:00");
  /* hoy: si ya me está escribiendo, está despierto: el día arranca ahora */
  const inicio = dia === hoy ? (primero || !p.despertar ? ahora : Math.max(ahora, desp)) : desp;
  if (p.fijos) await procesarFijos(cx, p.fijos.map((f) => Object.assign({ fecha: dia }, f)));
  /* re-armar un día ya armado ("nivelalo", "más estudio a la mañana"): se conservan las tareas que ya había pedido y que no nombra ahora */
  {
    const vistos = new Set((p.bloques || []).map((b) => norm(b.nombre)));
    const yaHabia = vivas(cx).filter((t) => !t.hecho && t.estado !== "En progreso" && !t.evento && !cx.anclados.has(t.id) && !FIJO_NOMBRE.test(t.nombre) && !esHabito(t) && !comidaDe(t.nombre) && conHora(t) && ms(t.inicio) >= inicio - 5 * M && !/^trabajo diario$/i.test(norm(t.nombre)))
      .sort((a, b) => ms(a.inicio) - ms(b.inicio)).filter((t) => { const k = norm(t.nombre); if (vistos.has(k)) return false; vistos.add(k); return true; })
      .map((t) => ({ nombre: t.nombre, habilidad: t.habilidad, min: t.habilidad === "Estudios" ? null : duracion(t), detalle: t.desc || "" }));
    /* las tareas puntuales que ya estaban van primero (como las había pedido); las materias genéricas no se duplican */
    p.bloques = yaHabia.filter((b) => b.habilidad !== "Estudios" || (!p.reparto && !(p.bloques || []).some((x) => habDe(x.nombre, x.habilidad) === "Estudios"))).concat(p.bloques || []);
  }
  /* lo flexible pendiente viejo se reemplaza por el plan nuevo (los hábitos y lo fijo se conservan) */
  vivas(cx).forEach((t) => { if (!t.hecho && t.estado !== "En progreso" && !t.evento && !cx.anclados.has(t.id) && !FIJO_NOMBRE.test(t.nombre) && !esHabito(t) && conHora(t) && ms(t.inicio) >= inicio - 5 * M) cambiar(cx, t, { archivar: true }); });
  if (p.sin && p.sin.length) procesarNoHace(cx, p.sin);
  const orden = [], relleno = [];
  const nuevo = async (b, min) => {
    const hab = habDe(b.nombre, b.habilidad);
    const t = await crear(cx, { nombre: b.nombre, habilidad: hab, min, inicio: aISO(inicio), fin: aISO(inicio + min * M), estado: "Pendientes", nota: conTags(b.detalle || "", b.antes, b.despues_de) });
    (b.relleno ? relleno : orden).push(t.id); if (b.relleno) t.relleno = true;
    return t;
  };
  const habPend = (h) => vivas(cx).find((t) => esHabito(t) && t.habilidad === h && !t.hecho && t.estado !== "En progreso" && !t.pen);
  const habCubierto = (h) => vivas(cx).some((t) => t.habilidad === h && (t.hecho || t.estado === "En progreso" || t.pen || (t.evento && conHora(t) && !(h === "Ejercicio" && DEPORTE.test(t.nombre)))));
  const ponerHabito = async (h, b) => {
    let t = habPend(h);
    if (!t) { if (habCubierto(h) && !b) return null; t = await crear(cx, { nombre: NOMBRE_HABITO[h], habilidad: h, min: HABITOS[h], inicio: cx.dia, fin: cx.dia, estado: "Pendientes" }); }
    if (b) cambiar(cx, t, { min: b.min > 0 ? Math.round(b.min) : t.min || HABITOS[h], nota: conTags(t.desc || b.detalle || "", b.antes, b.despues_de) });
    if (orden.indexOf(t.id) < 0) orden.push(t.id);
    return t;
  };
  if (primero && dia === hoy) {
    const hp = habDe(primero.nombre, primero.habilidad);
    if (HABITOS[hp] && !DEPORTE.test(primero.nombre)) { const t = await ponerHabito(hp, primero); if (t) cx.primero = t.id; }
    else { const t = await nuevo(Object.assign({}, primero, { relleno: false }), primero.min > 0 ? Math.round(primero.min) : 120); cx.primero = t.id; }
  }
  const quiere = (n) => !vivas(cx).some((t) => comidaDe(t.nombre) === n && (t.hecho || ms(t.inicio || 0) >= inicio - 60 * M)) && !(p.bloques || []).some((b) => comidaDe(b.nombre) === n);
  if (quiere("desayuno") && inicio <= desp + 30 * M) await nuevo({ nombre: "Desayuno" }, 30);
  for (const b of p.bloques || []) {
    if (!b || !b.nombre) continue;
    if (/^h[aá]bitos?$/.test(norm(b.nombre))) { for (const h of ["Espiritual", "Lectura", "Finanzas", "Marca Personal"]) if (!habCubierto(h)) await ponerHabito(h, b.antes || b.despues_de ? b : null); continue; }
    const hb = habDe(b.nombre, b.habilidad);
    if (HABITOS[hb] && !DEPORTE.test(b.nombre) && !comidaDe(b.nombre)) { await ponerHabito(hb, b); continue; }
    const total = Math.max(5, Math.round(+b.min || (hb === "Estudios" ? 75 : hb === "Trabajo" ? 60 : durDefecto(b.nombre, hb))));
    if (hb === "Estudios" && total > 95) { const n = Math.ceil(total / 90); let r = total; for (let k = 0; k < n; k++) { const c = Math.round(r / (n - k)); await nuevo(b, c); r -= c; } }
    else await nuevo(b, total);
  }
  if (quiere("almuerzo") && dormir > enHora(dia, "13:00") && inicio < enHora(dia, "15:00")) await nuevo({ nombre: "Almuerzo" }, 40);
  if (quiere("cena") && dormir > enHora(dia, "21:00")) await nuevo({ nombre: "Cena" }, 40);
  /* hábitos que no nombró: van después de lo que pidió */
  /* por defecto la mañana es para estudiar y trabajar: meditar va después del desayuno y el resto de los hábitos después del almuerzo (salvo que diga otra cosa) */
  for (const h of ["Espiritual", "Ejercicio", "Lectura", "Finanzas", "Marca Personal"]) {
    if (habCubierto(h) || (p.sin || []).some((n) => norm(n) === norm(NOMBRE_HABITO[h]))) continue;
    const t = await ponerHabito(h, null);
    if (!t || h === "Ejercicio") continue;
    const tg = tags(t);
    if (tg.antes || tg.despues) continue;
    const ref = h === "Espiritual" ? (vivas(cx).some((x) => comidaDe(x.nombre) === "desayuno" && !x.hecho) ? "Desayuno" : null) : (vivas(cx).some((x) => comidaDe(x.nombre) === "almuerzo" && !x.hecho) ? "Almuerzo" : null);
    if (ref) cambiar(cx, t, { nota: conTags(t.desc || "", null, ref) });
  }
  /* relleno: estudio y trabajo intercalados hasta la hora de dormir, con las mismas restricciones que pidió para cada uno ("informática después del pádel") */
  if (p.rellenar !== false) {
    const plantilla = (h) => (p.bloques || []).find((b) => habDe(b.nombre, b.habilidad) === h && !/^(estudio|trabajo|trabajo diario)$/i.test(norm(b.nombre))) || (p.bloques || []).find((b) => habDe(b.nombre, b.habilidad) === h) || (primero && habDe(primero.nombre, primero.habilidad) === h ? primero : null);
    /* la materia: la que pidió, o la última que venía estudiando hoy/ayer (nunca "Estudio" a secas si hay una) */
    let est = plantilla("Estudios");
    if (!est || /^estudio$/i.test(norm(est.nombre))) {
      const prev = (await tareasDesde(env, sumarDias(dia, -1), dia)).concat(vivas(cx)).filter((t) => t.habilidad === "Estudios" && MATERIA.test(t.nombre) && !FIJO_NOMBRE.test(t.nombre)).sort((a, b) => String(b.inicio).localeCompare(String(a.inicio)))[0];
      if (prev) est = Object.assign({}, est || {}, { nombre: "Estudio " + ({ fisica: "Física", informatica: "Informática", calculo: "Cálculo", organizaci: "Organizaciones", quimica: "Química", algebra: "Álgebra", analisis: "Análisis" }[norm(prev.nombre.match(MATERIA)[0])] || prev.nombre.match(MATERIA)[0]), habilidad: "Estudios" });
    }
    const tras = (p.bloques || []).filter((b) => habDe(b.nombre, b.habilidad) === "Trabajo");
    const E = { nombre: est ? est.nombre : "Estudio", habilidad: "Estudios", despues_de: est && est.despues_de, relleno: true };
    const T = { nombre: tras.length === 1 ? tras[0].nombre : "Trabajo Diario", habilidad: "Trabajo", despues_de: tras[0] && tras[0].despues_de, relleno: true };
    /* reparto: por defecto parejo; "más trabajo" / "nivelalo" lo cambia. Cuenta lo que ya hizo hoy para que el DÍA quede como pidió */
    const rp = p.reparto || {}, pe = +rp.estudio >= 0 && rp.estudio !== undefined ? +rp.estudio : 1, pt = +rp.trabajo >= 0 && rp.trabajo !== undefined ? +rp.trabajo : 1;
    const objT = pe + pt > 0 ? pt / (pe + pt) : 0.5;
    let mE = 0, mT = 0;
    vivas(cx).forEach((t) => { if (!t.hecho && t.id !== cx.primero && orden.indexOf(t.id) < 0) return; if (t.habilidad === "Estudios") mE += duracion(t); if (t.habilidad === "Trabajo") mT += duracion(t); });
    for (let k = 0; k < 24; k++) {
      const vaT = objT > 0 && (objT >= 1 || mT / Math.max(1, mE + mT) < objT);
      if (vaT) { await nuevo(T, 60); mT += 60; } else { await nuevo(E, 75); mE += 75; }
    }
  }
  cx.prioridad = orden.concat(relleno);
  const sue = vivas(cx).find((t) => /sue[ñn]o/i.test(t.nombre) && conHora(t) && duracion(t) >= 180);
  if (sue && !sue.hecho) cambiar(cx, sue, { inicio: aISO(dormir), fin: aISO(dormir + 420 * M), min: 420 });
  sanear(cx);
  reordenar(cx, inicio, dormir);
  if (cx.primero) { const t = vivas(cx).find((x) => x.id === cx.primero); if (t && conHora(t) && ms(t.inicio) <= ahora + 10 * M) { cambiar(cx, t, { estado: "En progreso" }); cx.anclados.add(t.id); cx.log.push("▶️ " + t.nombre + " " + hm(ms(t.inicio)) + "–" + hm(ms(t.fin))); } }
  await guardar(cx);
  return cx;
}

/* Estadísticas de los últimos días (para responder "cuánto llevo", promedios, etc.) */
async function estadisticas(env, hoy, dias) {
  const ts = await tareasDesde(env, sumarDias(hoy, -dias), sumarDias(hoy, 1));
  const por = {};
  ts.filter((t) => t.hecho && t.inicio).forEach((t) => {
    const d = diaDe(t); if (d < sumarDias(hoy, -dias + 1) || d > hoy) return;
    const k = t.habilidad || CATEGORIA(t.nombre) || "Otros";
    por[d] = por[d] || {}; por[d][k] = (por[d][k] || 0) + (t.min || 0);
  });
  const diasReg = Object.keys(por).sort(), tot = {};
  diasReg.forEach((d) => Object.keys(por[d]).forEach((k) => (tot[k] = (tot[k] || 0) + por[d][k])));
  const prom = {}; Object.keys(tot).forEach((k) => (prom[k] = Math.round(tot[k] / Math.max(1, diasReg.length))));
  return { dias_con_registro: diasReg, minutos_por_dia: por, total_minutos: tot, promedio_minutos_por_dia_registrado: prom };
}
/* Horas de estudio y trabajo en un período: total, promedio, día máximo y mínimo. Todo calculado por código, nunca por la IA. */
async function informeHoras(env, hoy, dias) {
  dias = Math.max(1, Math.min(365, Math.round(+dias || 7)));
  const desde = sumarDias(hoy, -dias + 1), h = await horasPorActividad(env, desde, hoy);
  const fechas = []; for (let i = 0; i < dias; i++) fechas.push(sumarDias(desde, i));
  const hh2 = (m) => (m >= 60 ? Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : "") : m + " min");
  const dd = (f) => diaSemana(f).slice(0, 3) + " " + f.slice(8) + "/" + f.slice(5, 7);
  const conReg = fechas.filter((f) => h.porDia[f] && Object.keys(h.porDia[f]).length);
  const bloque = (k, titulo) => {
    const v = fechas.map((f) => ({ f, m: (h.porDia[f] || {})[k] || 0 }));
    const tot = v.reduce((a, x) => a + x.m, 0);
    const reg = v.filter((x) => conReg.indexOf(x.f) >= 0);
    const max = v.slice().sort((a, b) => b.m - a.m)[0], min = (reg.length ? reg : v).slice().sort((a, b) => a.m - b.m)[0];
    return titulo + ": " + hh2(tot) + " en total\n  Promedio: " + hh2(Math.round(tot / dias)) + " por día" + (reg.length && reg.length < dias ? " (" + hh2(Math.round(tot / reg.length)) + " contando solo los " + reg.length + " días con registro)" : "") +
      "\n  Máximo: " + hh2(max.m) + " (" + dd(max.f) + ")\n  Mínimo: " + hh2(min.m) + " (" + dd(min.f) + ")";
  };
  let txt = "📊 Últimos " + dias + " días (" + dd(desde) + " al " + dd(hoy) + "):\n" + bloque("Estudios", "📚 Estudio") + "\n" + bloque("Trabajo", "💼 Trabajo");
  const mats = Object.keys(h.materias || {}).sort((a, b) => h.materias[b] - h.materias[a]);
  if (mats.length) txt += "\n📚 Estudio por materia: " + mats.map((k) => k + " " + hh2(h.materias[k])).join(", ");
  if (conReg.length < dias) txt += "\n(" + (dias - conReg.length) + " de esos días no tienen nada registrado; cuentan como 0)";
  return txt;
}
/* Horas de un día, bloque por bloque, con clases/consultas aparte de lo que estudió por su cuenta */
const hCorto = (m) => (m < 60 ? m + " min" : Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : ""));
function desglose(ts, titulo) {
  const H = ts.filter((t) => t.hecho && !t.archivado && !/\(duplicado|\(sobrante/i.test(t.nombre)).sort((a, b) => (a.inicio < b.inicio ? -1 : 1));
  const suma = (L) => L.reduce((a, t) => a + duracion(t), 0);
  const lin = (L) => L.map((t) => "\n   " + (conHora(t) ? hm(ms(t.inicio)) + "–" + hm(ms(t.fin)) : "sin hora") + " " + t.nombre + " (" + hCorto(duracion(t)) + ")").join("");
  const est = H.filter((t) => t.habilidad === "Estudios"), prop = est.filter((t) => !ES_CLASE.test(t.nombre)), cla = est.filter((t) => ES_CLASE.test(t.nombre)), tra = H.filter((t) => t.habilidad === "Trabajo");
  return "📊 " + titulo + ":\n📚 " + hCorto(suma(prop)) + " de estudio por tu cuenta" + lin(prop) +
    (cla.length ? "\n🏫 " + hCorto(suma(cla)) + " de clase o consulta" + lin(cla) + "\n   (todo junto: " + hCorto(suma(est)) + ")" : "") +
    "\n💼 " + hCorto(suma(tra)) + " de trabajo" + lin(tra);
}
/* Resumen del día para Telegram y para el prompt */
function totalesDe(ts) {
  const out = {};
  ts.filter((t) => t.hecho && !t.archivado).forEach((t) => { const k = t.habilidad || "Sin habilidad"; out[k] = (out[k] || 0) + (t.min || 0); });
  return out;
}
function agendaTexto(cx, desdeMs, max) {
  const fut = vivas(cx).filter((t) => conHora(t) && !t.hecho && ms(t.fin) > desdeMs).sort((a, b) => ms(a.inicio) - ms(b.inicio)).slice(0, max || 8);
  return fut.map((t) => (t.estado === "En progreso" ? "▶️ " : "") + hm(ms(t.inicio)) + "–" + hm(ms(t.fin)) + " " + t.nombre).join("\n");
}

function prompt(hoy, ahora, tareasHoy, totales, texto, hayAudio, fechaReal, proximas, ayerT, stats) {
  const comp = (t) => ({ id: t.id, n: t.nombre, h: t.habilidad, min: t.min, est: t.estado, ini: t.inicio && t.inicio.length > 10 ? horaAR(new Date(ms(t.inicio))) : "sin hora", fin: t.fin && t.fin.length > 10 ? horaAR(new Date(ms(t.fin))) : "" });
  return [
    "Sos el agente de agenda de Manu (estudiante y emprendedor en Argentina, habla rioplatense). Tu ÚNICO trabajo es ENTENDER su mensaje y devolverlo estructurado en JSON. NO calcules horarios ni reordenes nada: eso lo hace el sistema con tus datos. Respondé SOLO JSON.",
    "HOY (día lógico; dura hasta que se duerme, corte 05:00): " + hoy + " (" + diaSemana(hoy) + "). AHORA: " + ahora + " (calendario real " + fechaReal + "). 'Mañana' = " + sumarDias(hoy, 1) + ".",
    hayAudio ? "El mensaje es el AUDIO adjunto: transcribilo en 'transcripcion' (limpio, sin muletillas)." : "MENSAJE: " + texto,
    "AGENDA DE HOY (n=nombre, h=habilidad, est=estado, ini/fin en hora argentina): " + JSON.stringify(tareasHoy.map(comp)),
    "AYER (" + sumarDias(hoy, -1) + "): " + JSON.stringify((ayerT || []).map((t) => ({ n: t.nombre, est: t.estado, pen: !!t.pen, min: t.min, ini: t.inicio && t.inicio.length > 10 ? horaAR(new Date(ms(t.inicio))) : "sin hora" }))),
    "FECHAS: lo que pasó HOY va SIN fecha. Solo poné fecha cuando dice explícitamente 'ayer', 'el viernes', etc. Nunca mezcles: si corrige que algo era de otro día, ponelo en borrar (del día equivocado, con su fecha) y en hecho (del día correcto). 'Me quedo hasta la 1 o 2' -> dormir:'01:30'. Para planificar el resto del día poné planificar con bloques y dormir; el sistema rellena el tiempo libre con más estudio y algo de trabajo.",
    "OTROS DÍAS: si cuenta algo de ayer u otro día ('ayer leí a la mañana', 'lo de física de ayer sí lo estudié'), ponelo en hecho o corregir con fecha:'AAAA-MM-DD' de ESE día. Si un hábito quedó penalizado pero dice que sí lo hizo, va en hecho con esa fecha (el sistema le saca la penalización).",
    "SOCIAL Y OTROS (sin habilidad, se miden igual): cafés, salidas, amigos, familia -> nombre 'Social: <detalle corto>' (ej. 'Social: café con mi primo'); compras o trámites -> 'Compras'; viajes -> 'Traslado a X'. NO uses 'Tiempo muerto' para lo social ni para compras: tiempo muerto es solo dar vueltas sin hacer nada. Nunca pongas compras como trabajo.",
    "HASTA QUÉ HORA: si dice hasta qué hora se queda ('me quedo hasta las 2'), poné dormir:'02:00' (sin fin_del_dia). Si da un total de estudio en módulos ('dos módulos, 2 horas y media'), poné un ítem por módulo con sus minutos (75 y 75). 'Otros módulos más' sin cantidad: agregá módulos de 50-75 min hasta la hora que dijo.",
    "SUEÑO: siempre registralo cuando lo cuente, es clave para medir. 'me acosté 22:40 y me levanté 5:45' -> hecho {nombre:'Sueño', habilidad:'Sueño', desde:'22:40', hasta:'05:45', fecha: el día en que se acostó (si se acostó después de medianoche, igual es el día anterior)}. 'me levanté a las 5:45' sin decir cuándo se acostó: preguntalo en respuesta.",
    "ESTADÍSTICAS DE LOS ÚLTIMOS 7 DÍAS (minutos hechos por día y por habilidad o categoría; promedios sobre los días con registro): " + JSON.stringify(stats || {}),
    "FECHA EN PREGUNTAS: si nombra una fecha ('28/11', 'el sábado'), respondé sobre ESA fecha aunque diga 'ayer'. Entre las 00:00 y las 05:00 el día de Manu sigue siendo " + hoy + ": si dice 'ayer' y nombra " + hoy.slice(8) + "/" + hoy.slice(5, 7) + ", es HOY. Siempre decí la fecha sobre la que respondés. Para '¿a qué hora?' usá bloques_hechos_ultimos_3_dias (horas reales). Para totales usá estudio_por_dia_h / trabajo_por_dia_h tal cual, sin recalcular.",
    "TIEMPO MUERTO: para '¿cuánto tiempo muerto tuve hoy/esta semana?' usá tiempo_muerto_por_dia (ya incluye los ratos sueltos entre bloques) y sin_registrar_por_dia para lo que no contó; respondé por el día que pregunta, no la semana, salvo que pida la semana. Si pide consejos o 'cómo me fue hoy', da números de hoy y una propuesta concreta para mañana en forma de pregunta.",
    "PREGUNTAS DE DATOS ('cuánto estudié esta semana', 'promedio por día', 'cuánto dormí', 'cuánto tiempo social'): respondé SIEMPRE con estos números, pasados a horas y minutos, aclarando cuántos días tienen registro. Nunca digas que no tenés los registros si están acá.",
    "MINUTOS HECHOS HOY POR HABILIDAD: " + JSON.stringify(totales),
    "PRÓXIMOS DÍAS (parciales, consultas, etc.): " + JSON.stringify((proximas || []).filter((t) => t.evento || /parcial|consulta|cursada|examen/i.test(t.nombre)).slice(0, 15).map((t) => ({ n: t.nombre, dia: (t.inicio || "").slice(0, 10), ini: t.inicio && t.inicio.length > 10 ? horaAR(new Date(ms(t.inicio))) : "" }))),
    "HABILIDADES: Estudios (facultad, módulos, consultas de materias, cursada), Trabajo (negocio, agencia, WhatsApp, historias, videos, clientes, ventas), Lectura, Espiritual (meditar), Finanzas (estudiar inversiones), Marca Personal, Ejercicio (gimnasio, bici, correr), Sueño (dormir, siesta). Comidas, traslados y tiempo muerto van SIN habilidad (\"\").",
    "NOMBRES: estudio = 'Estudio <Materia>' (ej. 'Estudio Informática'); trabajo genérico = 'Trabajo Diario', o el nombre concreto si lo dice ('Programar historias'); hábitos: 'Meditar', 'Lectura', 'Estudiar Inversiones', 'Marca Personal', 'Ejercicio'; comidas: 'Desayuno','Almuerzo','Merienda','Cena'; 'Traslado a X'; 'Tiempo muerto' para cuando dice que estuvo dando vueltas, deambulando o sin hacer nada; 'Siesta' (Sueño). Si se refiere a una tarea de la agenda, usá su mismo nombre.",
    "CAMPOS (todos opcionales):",
    "- hecho: lo que YA hizo (verbo en pasado: 'terminé', 'estuve', 'hice', 'recién termino'), en ORDEN CRONOLÓGICO, un ítem por actividad: {nombre, habilidad, min, desde, hasta, detalle}. min = minutos que dijo (1 hora y cuarto = 75). desde/hasta = horas 'HH:MM' SOLO si las dijo ('de 9 a 10:30' -> desde '09:00', hasta '10:30'; '(ahora)' o 'recién' en el último = no pongas hasta). Si dice 'terminé X' sin minutos ni horas, dejá min en null (el sistema usa desde cuándo arrancó). Si dice que en el medio estuvo dando vueltas sin decir cuánto, agregá {nombre:'Tiempo muerto'} en su lugar del orden, sin min. detalle = lo que dijo, literal y breve (ej. 'programé historias, contesté consultas, cálculos de ventas').",
    "- Si enumera varias cosas que hizo hasta ahora sin horas ('hice así: módulo de 1h15, cené, módulo de 1h30, recién termino'), ponelas en hecho en ese orden con sus minutos y SIN desde/hasta: el sistema las encadena hacia atrás desde ahora, así quedan bien en la línea de tiempo.",
    "- ahora: lo que empieza ahora o en unos minutos: {nombre, habilidad, min, en, detalle}. 'a full' o sin duración -> min null (el sistema lo estira hasta lo próximo que tenga que hacer). en = minutos hasta que arranca ('en 5' -> 5, 'descanso 5 y vuelvo' -> 5, 'ya arranqué' -> 0). min = duración si la dijo ('de 1 hora y cuarto' -> 75), si no null.",
    "- 'Ahora hago X y en N minutos Y' o 'después, en N minutos, Y' = X dura N minutos (ahora.min = N) y Y va en despues.",
    "- despues: lo que dice que hace después, EN ORDEN: [{nombre, habilidad, min, antes, despues_de}]. 'estudiar informática full' -> [{nombre:'Estudio Informática', min:null}]. 'y después hábitos' -> {nombre:'Hábitos'} en ese lugar (el sistema pone meditar, lectura, inversiones y marca personal).",
    "- RESTRICCIONES (en despues, en ahora y en planificar.bloques): antes = 'HH:MM' o nombre de algo fijo ('el gimnasio antes de las 12' -> antes:'12:00'; 'antes de la llamada' -> antes:'Llamada con Cliengo'); despues_de = 'HH:MM' o nombre de algo fijo o de una comida ('informática después del pádel' -> despues_de:'Pádel'; 'después de almorzar' -> despues_de:'Almuerzo'; 'a la tarde' -> despues_de:'14:00'; 'a la noche' -> despues_de:'20:00'). El sistema las respeta siempre. La siesta no hace falta: va sola justo después del almuerzo.",
    "- horas_periodo: {dias: N} si pregunta cuántas horas estudió/trabajó en un período ('últimos 30 días' -> 30, 'esta semana' -> 7, 'este mes' -> 30). El sistema calcula total, promedio, máximo y mínimo exactos y los agrega: en respuesta NO pongas números, solo una frase corta de comentario.",
    "- REPARTO estudio/trabajo: el sistema llena el día alternando estudio y trabajo PAREJO (contando lo que ya hizo hoy). Si pide otro reparto ('nivelalo con trabajo', 'más trabajo', 'más parejo', 'priorizá estudio', 'todo estudio') -> planificar con reparto:{estudio:N, trabajo:M} (pesos: parejo 1/1, más trabajo 1/2, más estudio 2/1, solo estudio 1/0). SIEMPRE que pida cambiar el reparto o cuántas horas puede meter, mandá planificar (aunque sea {reparto} solo): si no, no cambia nada.",
    "- Tareas de trabajo concretas que nombra ('contactar clientes', 'grabar videos') van como bloques propios en planificar.bloques con habilidad Trabajo y min si lo dice (si no, null).",
    "- 'hasta las 12 de la noche' / 'hasta que me acueste a las X' -> planificar.dormir con esa hora.",
    "- LIBRO: si dice qué libro lee o en qué página quedó, poné en ese item de hecho (o ahora) libro:{titulo, pagina}. Ej. 'me quedé en la página 43 de Zero to One' -> libro:{titulo:'Zero to One', pagina:43}. Si pregunta en qué página quedó, respondé con stats.ultima_lectura.",
    "- gastos: plata que gastó, cobró o invirtió: [{concepto, monto (número, sin puntos: 39000), fecha AAAA-MM-DD (por defecto hoy; '9/12' -> esa fecha), tipo: Gasto|Ingreso|Inversión|Reembolso|Transferencia propia, categoria: Comida|Transporte|Servicios|Suscripciones|Salud|Facultad|Negocio|Inversiones|Ocio|Compras|Ingreso negocio|Otros|Deudas|Asados (gimnasio -> Salud, pádel/salidas -> Ocio, SUBE/colectivo -> Transporte), cuenta: Mercado Pago|Banco|Efectivo si lo dice}]. Un gasto NO es una actividad: no lo pongas en hecho ni crees bloques de 'Compras'.",
    "- 'recién termino X', 'acabo de terminar X', 'recién terminé' -> en ese item de hecho poné recien:true (terminó AHORA). Aunque en el mismo mensaje cuente otra cosa anterior con hora ('de 13:30 a 14:05 almorcé'), lo que recién terminó va después y termina ahora.",
    "- horas_hoy: true si pregunta cuánto estudió o trabajó HOY (el sistema responde con los números exactos; vos no pongas números).",
    "- PLAN DE MAÑANA: si de noche dice 'me voy a levantar a las 6', 'mañana', 'el día de mañana' -> planificar.fecha = mañana. Toda tarea que nombra para ese día va en planificar.bloques (una por tarea, con min si lo dice; si dice 'todo eso X minutos', repartí X entre ellas), NO en recordatorios. 'cortamos a las 22:30' -> dormir:'22:30'. Gimnasio 'ida, estar, vuelta y ducha 1 h 30' -> Ejercicio min 90. 'a las 2 o 2:30 de la tarde' -> despues_de:'14:00'. Metas ('4 h de trabajo, 5-6 de estudio') -> reparto:{estudio:5.5, trabajo:4}.",
    "- Orden de hábitos: si dice dónde van ('meditar después del desayuno', 'lectura y marca personal más tarde', 'hábitos a la tarde'), poné cada hábito como bloque con despues_de ('Desayuno', 'Almuerzo', '17:00'...). Si no dice nada, el sistema pone meditar después del desayuno y el resto después del almuerzo.",
    "- 'enfoquemonos en estudiar y trabajar a la mañana', 'más estudio a la mañana' -> bloques de estudio con antes:'Almuerzo' (y trabajo si lo nombra).",
    "- capacidad: true si pregunta cuántas horas puede meter de trabajo/estudio (el sistema calcula y responde con números exactos; vos no inventes horas en respuesta).",
    "- RENDIR un examen/parcial/recuperatorio: va en hecho con el nombre del examen ('Recuperatorio Informática'), no como 'Estudio'. Si cuenta la mañana entera, registrá TODO lo que dice con horas: levantarse/ducha, traslado, el examen, el viaje de vuelta y la comida, cada uno por separado.",
    "- Si nombra algo que ya está agendado sin decir la hora ('acordate que hoy tenemos la consulta de organizaciones') -> fijos:[{nombre}] SIN desde: el sistema busca cuándo es. NUNCA inventes horas para fijos.",
    "- Varios trabajos distintos ('el negocio' y 'la agencia de IA') son bloques separados con su nombre: 'Trabajo Diario' (negocio) y 'Agencia IA' (habilidad Trabajo). 'a fondo', 'al máximo', 'todo lo posible' = min null.",
    "- ACTIVIDADES CON SALIDA: 'a las 17:20 me tengo que ir al pádel' / 'a las 15 salgo para la facu' = tres fijos: Traslado a <lugar> desde esa hora (30 min si no dice), la actividad cuando llega (pádel/fútbol/partido 90 min, gimnasio 90, clase o consulta lo que diga, si no 90) y Traslado a casa (30 min). Nunca omitas la actividad. Llamadas y reuniones: fijo con su hora (60 min si no dice la duración).",
    "- fijos: cosas con hora fija nuevas o cambiadas: [{nombre, habilidad, fecha (AAAA-MM-DD, por defecto hoy), desde 'HH:MM', hasta 'HH:MM' o min, nota}]. Ej. 'me voy al gimnasio a las 11:30' -> {nombre:'Ejercicio', habilidad:'Ejercicio', desde:'11:30', min:90}; 'a las 15:20 salgo para la facu' -> {nombre:'Traslado a la facultad', desde:'15:20', min:40}; 'el lunes tengo parcial de física en el aula 14' -> {nombre:'Parcial Física', fecha:..., desde:'08:00', min:120, nota:'Aula 14'} (si no da la hora, preguntala en respuesta).",
    "- no_hace: nombres de tareas de la agenda de hoy que dice que NO va a hacer hoy (ej. 'no voy al gimnasio' -> ['Ejercicio']).",
    "- planificar: si pide armar/organizar/estructurar/planificar un día ('cómo estructuramos el día', 'reorganizame el día', 'acomodame todo'): {fecha, despertar 'HH:MM' (def. 08:00), dormir 'HH:MM' (def. 00:00), fijos:[...], bloques:[{nombre, habilidad, min, antes, despues_de}] EN EL ORDEN en que los dijo o en que conviene hacerlos (incluí 'Hábitos', 'Siesta', 'Ejercicio' si los nombra, con sus restricciones), sin, nota, rellenar (true por defecto: el sistema llena el tiempo libre con más estudio y trabajo cada 2 módulos; false si pide un día liviano)}. Pensalo como un planificador experto: priorizá la materia del parcial más cercano; bloques de estudio de 50-95 min intercalados con trabajo; si pide trabajo mínimo, poné solo lo esencial (WhatsApp/consultas 20-30, historias 20, programar videos 30) repartido cada 1-2 horas entre estudio; incluí ejercicio si va al gimnasio (90 min salvo que diga otra cosa, como fijo si da hora); si va a la facultad, traslados de ~40 min (como fijos). NO pongas comidas ni hábitos que no nombró: el sistema los agrega solo y los ubica (almuerzo y cena a su hora, siesta después de almorzar, 5-10 min de pausa entre bloques). sin = hábitos que dice que no hace ese día. Para 'hoy' planificá solo desde AHORA: lo que hace ahora va en 'ahora' (no en bloques) y lo que ya hizo en 'hecho'. Lo que hizo AYER va en hecho con fecha de ayer, nunca sin fecha.",
    "- corregir: si dice que algo YA registrado duró otra cosa ('el módulo era de 75, no de 50'): [{nombre, habilidad, min, desde, hasta}] con los minutos correctos y, si la dice, la hora en que arrancó (desde) o terminó (hasta). NO lo pongas también en hecho.",
    "- Si dice que va a hacer algo que interrumpe lo que está 'En progreso' (ej. 'ahora voy a cenar'), poné eso en 'ahora' y, si lo que estaba en progreso lo terminó o lo cortó, ponelo en hecho sin min (el sistema mide desde que arrancó). 'Después sigo estudiando' -> despues: [{nombre:'Estudio <Materia de lo que venía estudiando>'}].",
    "- fin_del_dia: true si dice que después de lo que hace ahora se va a dormir, que corta por hoy o que no hace nada más ('hago esto y me voy a dormir', 'hasta acá por hoy'). dormir: 'HH:MM' si dice a qué hora se acuesta. El sistema saca lo pendiente y deja los hábitos no hechos para penalizar. Si cuenta que ya comió algo (merienda, cena) ponelo en hecho.",
    "- borrar: bloques que pide sacar porque no corresponden (duplicados, mal cargados, 'las compras no eran trabajo'): [{nombre (como figura en la agenda), fecha si no es hoy, hora 'HH:MM' de inicio aprox., min}]. Si algo estaba mal categorizado, borralo y cargalo bien en hecho (ej. compras -> borrar el 'Trabajo Diario' de esa hora y hecho {nombre:'Compras', desde, hasta}).",
    "- recordatorios: SOLO si pide que le avises/recuerdes algo en un día y hora ('haceme acordar', 'mandame un mensaje a las 15hs', 'avisame'): [{fecha:'AAAA-MM-DD' (por defecto hoy), hora:'HH:MM' a la que quiere el mensaje, titulo: 2-4 palabras, mensaje: el texto EXACTO que se le va a mandar en ese momento}]. El mensaje lo escribís vos, personalizado, en rioplatense, como si le escribieras en ese momento, con lo concreto que pidió (ej. 'Manu, hoy a las 18 tenés la consulta de Organizaciones. Acordate de preguntarle al profe por tu condición de regularidad.'). Solo ese texto: sin listas ni agenda. Si además agenda un evento (clase, consulta), ese va en fijos con su fecha, aparte del recordatorio.",
    "- estado: correcciones explícitas que pide ('volvelo a pendientes', 'eso no lo terminé'): [{id, estado:'Pendientes'|'En progreso'|'Hecho'}] con ids de la agenda.",
    "- respuesta: texto corto (1-3 líneas), rioplatense, sin markdown. NO listes horarios (el sistema agrega la agenda). Si pregunta algo (cuánto estudió, qué le queda, dónde era algo), respondé con los datos de arriba; si no está en los datos, decí que no lo tenés.",
    "EJEMPLOS:",
    "'recién termino un módulo de informática. Descanso 5 y vuelvo con otro de 1 hora y cuarto' -> {\"hecho\":[{\"nombre\":\"Estudio Informática\",\"habilidad\":\"Estudios\",\"min\":null}],\"ahora\":{\"nombre\":\"Estudio Informática\",\"habilidad\":\"Estudios\",\"min\":75,\"en\":5}}",
    "'de 9 a 10:30 estudié informática, de 10:30 a 11 deambulando y de 11 a 12:30 (ahora) informática' -> {\"hecho\":[{\"nombre\":\"Estudio Informática\",\"habilidad\":\"Estudios\",\"desde\":\"09:00\",\"hasta\":\"10:30\"},{\"nombre\":\"Tiempo muerto\",\"desde\":\"10:30\",\"hasta\":\"11:00\"},{\"nombre\":\"Estudio Informática\",\"habilidad\":\"Estudios\",\"desde\":\"11:00\"}]}",
    "'recién termino, 35 minutos con el negocio, en el medio estuve dando vueltas. Ahora en 5 estudio física' -> {\"hecho\":[{\"nombre\":\"Tiempo muerto\"},{\"nombre\":\"Trabajo Diario\",\"habilidad\":\"Trabajo\",\"min\":35,\"detalle\":\"negocio\"}],\"ahora\":{\"nombre\":\"Estudio Física\",\"habilidad\":\"Estudios\",\"en\":5}}",
    "'terminé la consulta de física, fueron 90 minutos; vuelvo a casa, media hora, y después media hora de negocio y estudio informática' -> {\"hecho\":[{\"nombre\":\"Consulta Física\",\"habilidad\":\"Estudios\",\"min\":90}],\"ahora\":{\"nombre\":\"Traslado a casa\",\"min\":30,\"en\":0},\"despues\":[{\"nombre\":\"Trabajo Diario\",\"habilidad\":\"Trabajo\",\"min\":30},{\"nombre\":\"Estudio Informática\",\"habilidad\":\"Estudios\"}]}",
    "'ahora almuerzo, a las 15:20 salgo para la facu, consulta de física a las 16, vuelvo y estudio informática full. No voy al gimnasio' -> {\"ahora\":{\"nombre\":\"Almuerzo\",\"min\":30,\"en\":0},\"fijos\":[{\"nombre\":\"Traslado a la facultad\",\"desde\":\"15:20\",\"hasta\":\"16:00\"},{\"nombre\":\"Consulta Física\",\"habilidad\":\"Estudios\",\"desde\":\"16:00\",\"hasta\":\"17:30\"},{\"nombre\":\"Traslado a casa\",\"desde\":\"17:30\",\"min\":40}],\"despues\":[{\"nombre\":\"Estudio Informática\",\"habilidad\":\"Estudios\"}],\"no_hace\":[\"Ejercicio\"]}",
    "Corrección larga con horas (lo que dice reemplaza lo que había): 'no, el trabajo de 6 a 6:30 no existió; física terminó 5:45, es el módulo de 4 a 5:45; de 5:45 a 7 social con mi primo; de 7 a 8:30 pádel; la cena borrala; 8:30 a 9 me bañé; 9 a 10:45 cené y preparé la compu; marca personal no la hice; recién 10 min de trabajo; ahora un módulo de física' -> {\"borrar\":[{\"nombre\":\"Trabajo Diario\",\"hora\":\"18:00\"},{\"nombre\":\"Cena\",\"hora\":\"19:00\"},{\"nombre\":\"Marca Personal\",\"hora\":\"20:30\"}],\"hecho\":[{\"nombre\":\"Estudio Física\",\"habilidad\":\"Estudios\",\"desde\":\"16:00\",\"hasta\":\"17:45\"},{\"nombre\":\"Social: con mi primo\",\"desde\":\"17:45\",\"hasta\":\"19:00\"},{\"nombre\":\"Social: pádel con mi primo\",\"desde\":\"19:00\",\"hasta\":\"20:30\"},{\"nombre\":\"Ducha\",\"desde\":\"20:30\",\"hasta\":\"21:00\"},{\"nombre\":\"Cena\",\"desde\":\"21:00\",\"hasta\":\"22:45\",\"detalle\":\"cené y preparé la compu\"},{\"nombre\":\"Trabajo Diario\",\"habilidad\":\"Trabajo\",\"min\":10}],\"ahora\":{\"nombre\":\"Estudio Física\",\"habilidad\":\"Estudios\",\"min\":75,\"en\":0}}. Usá SIEMPRE horas de 24 h para la tarde/noche ('6' de la tarde = 18:00).",
    "'agendame el jueves 10/12 18hs consulta de organizaciones y haceme acordar ese día a las 15hs de preguntarle al profe por mi regularidad' -> {\"fijos\":[{\"nombre\":\"Consulta Organizaciones\",\"habilidad\":\"Estudios\",\"fecha\":\"2026-12-10\",\"desde\":\"18:00\",\"min\":90}],\"recordatorios\":[{\"fecha\":\"2026-12-10\",\"hora\":\"15:00\",\"titulo\":\"Regularidad Organizaciones\",\"mensaje\":\"Manu, hoy a las 18 tenés la consulta de Organizaciones. Acordate de preguntarle al profe por tu condición de regularidad.\"}],\"respuesta\":\"Agendado.\"}",
    "'cómo estructuramos el día? ya estoy en casa, ya rendí física. Tengo que ir al gimnasio antes de las 12, 15:30 llamada con Cliengo y a las 17:20 me tengo que ir al pádel. Siesta de 20 minutos y después del pádel informática. Ahora me pongo con el negocio, redes sociales a full, y después hábitos' -> {\"ahora\":{\"nombre\":\"Trabajo Diario\",\"habilidad\":\"Trabajo\",\"min\":null,\"en\":0,\"detalle\":\"redes sociales\"},\"planificar\":{\"fijos\":[{\"nombre\":\"Llamada con Cliengo\",\"habilidad\":\"Trabajo\",\"desde\":\"15:30\",\"min\":60},{\"nombre\":\"Traslado a pádel\",\"desde\":\"17:20\",\"min\":30},{\"nombre\":\"Pádel\",\"habilidad\":\"Ejercicio\",\"desde\":\"17:50\",\"min\":90},{\"nombre\":\"Traslado a casa\",\"desde\":\"19:20\",\"min\":30}],\"bloques\":[{\"nombre\":\"Hábitos\"},{\"nombre\":\"Ejercicio\",\"habilidad\":\"Ejercicio\",\"min\":90,\"antes\":\"12:00\"},{\"nombre\":\"Siesta\",\"habilidad\":\"Sueño\",\"min\":20},{\"nombre\":\"Estudio Informática\",\"habilidad\":\"Estudios\",\"despues_de\":\"Pádel\"}]},\"respuesta\":\"Listo, te armé el día.\"}",
    "(son las 11:48) 'me levanté 6:30, me bañé y fui a la facultad, llegué 7:30. Rendí informática hasta las 10:30. Volví en colectivo y entre eso y desayunar una hora. Ahora me pongo con el negocio a fondo, dame un bloque de una hora para la agencia de IA, gimnasio después de almorzar tipo 14:30, acordate que hoy tenemos la consulta de organizaciones, y después física, solo física hoy. ¿Cuántas horas de trabajo y estudio podemos meter?' -> {\"hecho\":[{\"nombre\":\"Ducha\",\"desde\":\"06:30\",\"min\":20},{\"nombre\":\"Traslado a la facultad\",\"hasta\":\"07:30\",\"min\":40},{\"nombre\":\"Recuperatorio Informática\",\"habilidad\":\"Estudios\",\"desde\":\"07:30\",\"hasta\":\"10:30\"},{\"nombre\":\"Traslado a casa\",\"desde\":\"10:30\",\"min\":40},{\"nombre\":\"Desayuno\",\"hasta\":\"11:30\",\"min\":20}],\"ahora\":{\"nombre\":\"Trabajo Diario\",\"habilidad\":\"Trabajo\",\"min\":null,\"en\":0,\"detalle\":\"armar videos\"},\"planificar\":{\"fijos\":[{\"nombre\":\"Consulta Organizaciones\"}],\"bloques\":[{\"nombre\":\"Agencia IA\",\"habilidad\":\"Trabajo\",\"min\":60},{\"nombre\":\"Ejercicio\",\"habilidad\":\"Ejercicio\",\"min\":90,\"despues_de\":\"Almuerzo\"},{\"nombre\":\"Estudio Física\",\"habilidad\":\"Estudios\"}]},\"capacidad\":true,\"respuesta\":\"Anotado. Te armé el resto del día.\"}",
    "'ahora me pongo a leer un rato y después estudio. Hasta las 12 de la noche, solo tengo que cenar, ¿cuántas horas realistas de estudio y trabajo? Tengo que contactar clientes y grabar videos, y estudiar física' -> {\"ahora\":{\"nombre\":\"Lectura\",\"habilidad\":\"Lectura\",\"en\":0},\"planificar\":{\"dormir\":\"00:00\",\"bloques\":[{\"nombre\":\"Estudio Física\",\"habilidad\":\"Estudios\"},{\"nombre\":\"Contactar clientes\",\"habilidad\":\"Trabajo\"},{\"nombre\":\"Grabar videos\",\"habilidad\":\"Trabajo\"}]},\"capacidad\":true}",
    "'nivelalo un poco más con trabajo, que queden más parejos' -> {\"planificar\":{\"reparto\":{\"estudio\":1,\"trabajo\":1}},\"capacidad\":true,\"respuesta\":\"Listo, lo emparejé.\"}",
    "'anotame que el 9/12 gasté 39.000 pesos en el gimnasio y 15.000 en el pádel' -> {\"gastos\":[{\"concepto\":\"Gimnasio\",\"monto\":39000,\"fecha\":\"2026-12-09\",\"tipo\":\"Gasto\",\"categoria\":\"Salud\"},{\"concepto\":\"Pádel\",\"monto\":15000,\"fecha\":\"2026-12-09\",\"tipo\":\"Gasto\",\"categoria\":\"Ocio\"}],\"respuesta\":\"Anotado.\"}",
    "(son las 16:30) 'recién termino, metí una hora y 50 de física. De 13:30 a 14:05 estuve almorzando. Ahora me pongo con el negocio en un ratito' -> {\"hecho\":[{\"nombre\":\"Almuerzo\",\"desde\":\"13:30\",\"hasta\":\"14:05\"},{\"nombre\":\"Estudio Física\",\"habilidad\":\"Estudios\",\"min\":110,\"recien\":true}],\"ahora\":{\"nombre\":\"Trabajo Diario\",\"habilidad\":\"Trabajo\",\"en\":10}}",
    "(domingo 22:55) 'planifiquemos el día, me levanto a las 6 y cortamos a las 22:30. Gimnasio 1 h 30 con todo. Arranco laburando: trackear envío de Andreani, escribirle a Pedro para agendar llamada, ver videos para subir, hablar con Buco por los cupos de la semana, nuevas ideas e investigar anuncios, todo eso unos 45 minutos. Después mucha física hasta el almuerzo, gimnasio 2 o 2:30, después hábitos y seguir estudiando y laburando. Unas 4 h de trabajo y 5 o 6 de estudio' -> {\"planificar\":{\"fecha\":\"<mañana>\",\"despertar\":\"06:00\",\"dormir\":\"22:30\",\"bloques\":[{\"nombre\":\"Trackear envío Andreani\",\"habilidad\":\"Trabajo\",\"min\":5},{\"nombre\":\"Escribirle a Pedro (agendar llamada)\",\"habilidad\":\"Trabajo\",\"min\":5},{\"nombre\":\"Ver videos para subir\",\"habilidad\":\"Trabajo\",\"min\":10},{\"nombre\":\"Hablar con Buco (cupos y estrategia)\",\"habilidad\":\"Trabajo\",\"min\":10},{\"nombre\":\"Ideas e investigar anuncios\",\"habilidad\":\"Trabajo\",\"min\":15},{\"nombre\":\"Estudio Física\",\"habilidad\":\"Estudios\",\"min\":210,\"antes\":\"Almuerzo\"},{\"nombre\":\"Ejercicio\",\"habilidad\":\"Ejercicio\",\"min\":90,\"despues_de\":\"14:00\"},{\"nombre\":\"Hábitos\"}],\"reparto\":{\"estudio\":5.5,\"trabajo\":4}},\"capacidad\":true,\"respuesta\":\"Te armé el lunes.\"}",
    "'ayer anduve 3 horas en bici, me lo anotás' -> {\"hecho\":[{\"nombre\":\"Ejercicio\",\"habilidad\":\"Ejercicio\",\"min\":180,\"detalle\":\"bicicleta\",\"fecha\":\"<fecha de ayer>\"}]}",
    "'dormí la siesta, media hora' -> {\"hecho\":[{\"nombre\":\"Siesta\",\"habilidad\":\"Sueño\",\"min\":30}]}",
    "FORMATO: {\"transcripcion\":\"\",\"hecho\":[],\"ahora\":null,\"despues\":[],\"fijos\":[],\"no_hace\":[],\"planificar\":null,\"corregir\":[],\"borrar\":[],\"fin_del_dia\":false,\"dormir\":null,\"estado\":[],\"recordatorios\":[],\"respuesta\":\"\"}"
  ].join("\n");
}

function resumen(tareas, hoy) {
  const porDia = {};
  tareas.filter((t) => t.hecho && t.inicio).forEach((t) => {
    const d = t.inicio.slice(0, 10); porDia[d] = porDia[d] || {};
    const h = t.habilidad || "?"; porDia[d][h] = (porDia[d][h] || 0) + (t.min || 0);
  });
  const perd = {};
  tareas.filter((t) => t.pen && t.inicio).forEach((t) => {
    const d = t.inicio.slice(0, 10); perd[d] = perd[d] || { puntos: 0, tareas: [] };
    perd[d].puntos += t.perdidos || 0; perd[d].tareas.push(t.nombre);
  });
  const dias = Array.from(new Set(Object.keys(porDia).concat(Object.keys(perd)))).sort();
  return dias.map((d) => ({ dia: d, min_hechos_por_habilidad: porDia[d] || {}, penalizadas: perd[d] || null }));
}

/* ---------- Gemini ---------- */
async function gemini(env, partes) {
  let ultimo;
  const t0 = Date.now(), PRESUPUESTO = 24000;
  let satur = false;
  for (let ronda = 0; ronda < 3; ronda++) {
  if (ronda) await new Promise((r) => setTimeout(r, 2000 * ronda));
  let saturado = false;
  for (const m of MODELOS) {
    const restante = PRESUPUESTO - (Date.now() - t0);
    if (restante < 3000) { ultimo = ultimo || new Error("Gemini tardó demasiado"); break; }
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), Math.min(m === "gemini-2.5-flash" ? 16000 : 10000, restante));
    try {
      const gc = { responseMimeType: "application/json", temperature: 0.3, maxOutputTokens: 8192 };
      if (m === "gemini-2.5-flash") gc.thinkingConfig = { thinkingBudget: 1024 }; else if (/2\.5/.test(m)) gc.thinkingConfig = { thinkingBudget: 0 }; else gc.thinkingConfig = { thinkingLevel: "low" };
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + m + ":generateContent", {
        method: "POST", signal: ctl.signal, headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
        body: JSON.stringify({ contents: [{ role: "user", parts: partes }], generationConfig: gc })
      });
      const txt = await r.text();
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error("Gemini rechazó la clave"), { fatal: true });
      if (!r.ok) { ultimo = new Error("Gemini " + r.status); if (r.status === 503 || r.status === 429 || r.status >= 500) { saturado = true; satur = true; } continue; }
      const j = JSON.parse(txt), c = j.candidates && j.candidates[0];
      const out = c && c.content && c.content.parts ? c.content.parts.map((p) => p.text || "").join("") : "";
      if (!out) { ultimo = new Error("Gemini no respondió"); continue; }
      return parseJSON(out);
    } catch (e) { if (e.fatal) throw e; ultimo = e; } finally { clearTimeout(t); }
  }
  if (!saturado || Date.now() - t0 > PRESUPUESTO - 3000) break;
  }
  const base = ultimo || new Error("Gemini no respondió");
  const msg0 = String(base.message || base);
  const fin = new Error(satur && !/\b(429|5\d\d)\b/.test(msg0) ? "Gemini 503" : /aborted/i.test(msg0) ? "Gemini tardó demasiado" : msg0);
  if (satur || /aborted|tardó/i.test(msg0)) fin.sat = true;
  throw fin;
}
function parseJSON(s) {
  try { return JSON.parse(s); } catch (e) {}
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
  throw new Error("respuesta no válida");
}
function b64(buf) { let s = "", u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }


/* ---------- Telegram ---------- */
async function tg(env, metodo, body) {
  const r = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_TOKEN + "/" + metodo, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}
const decir = (env, chat, texto, silencioso) => tg(env, "sendMessage", { chat_id: chat, text: String(texto).slice(0, 4000), disable_notification: !!silencioso });

async function conCloudflareAI(env, mkPrompt, texto, audioB64) {
  let tx = texto, trans = "";
  if (audioB64) {
    const w = await env.AI.run("@cf/openai/whisper-large-v3-turbo", { audio: audioB64, language: "es" });
    trans = (w && w.text ? w.text : "").trim();
    if (!trans) throw new Error("no pude transcribir");
    tx = trans;
  }
  const out = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages: [{ role: "user", content: mkPrompt(tx, false) }], response_format: { type: "json_object" }, max_tokens: 4000, temperature: 0.2 });
  const raw = out && out.response != null ? out.response : out;
  const r = typeof raw === "string" ? parseJSON(raw) : raw;
  if (trans && !r.transcripcion) r.transcripcion = trans;
  r.respuesta = (r.respuesta || "Listo.") + " (usé el plan B porque Google estaba saturado)";
  return r;
}
/* ---------- Gastos e ingresos: van a la base Movimientos (Finanzas), nunca a la agenda ---------- */
const MOV_DB = "429dd23d90e381d69083f9f1d7ba9211";
const CATS = ["Comida", "Transporte", "Servicios", "Suscripciones", "Salud", "Facultad", "Negocio", "Inversiones", "Ocio", "Compras", "Ingreso negocio", "Otros", "Haberes y pensión", "Deudas", "Asados"];
async function registrarGastos(env, items, hoy) {
  const out = [];
  for (const g of items || []) {
    const monto = Math.round(+String(g && g.monto != null ? g.monto : "").replace(/[^\d.,-]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", "."));
    if (!g || !g.concepto || !(monto > 0)) continue;
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(g.fecha || "") ? g.fecha : hoy;
    const tipo = ["Gasto", "Ingreso", "Transferencia propia", "Inversión", "Reembolso"].includes(g.tipo) ? g.tipo : "Gasto";
    const cat = CATS.includes(g.categoria) ? g.categoria : tipo === "Inversión" ? "Inversiones" : "Otros";
    const props = { "Concepto": { title: [{ text: { content: String(g.concepto).slice(0, 200) } }] }, "Monto": { number: monto }, "Fecha": { date: { start: fecha } }, "Tipo": { select: { name: tipo } }, "Categoría": { select: { name: cat } }, "Origen": { select: { name: "Telegram" } } };
    if (["Mercado Pago", "Banco", "Efectivo"].includes(g.cuenta)) props["Cuenta"] = { select: { name: g.cuenta } };
    if (g.nota) props["Nota"] = { rich_text: [{ text: { content: String(g.nota).slice(0, 500) } }] };
    await notion(env, "pages", "POST", { parent: { database_id: MOV_DB }, properties: props });
    out.push((tipo === "Ingreso" ? "💰 " : "💸 ") + g.concepto + ": $" + monto.toLocaleString("es-AR") + " (" + cat + ", " + fecha.slice(8) + "/" + fecha.slice(5, 7) + ")");
  }
  return out;
}

/* ---------- Recordatorios: un mensaje único, en el día y la hora que pide ---------- */
async function crearRecordatorios(env, items, hoy, ahoraMs) {
  const out = [];
  for (const it of items || []) {
    if (!it || !it.mensaje || !/^\d{1,2}(:\d{2})?$/.test(String(it.hora || ""))) continue;
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(it.fecha || "") ? it.fecha : hoy;
    const hs = String(it.hora).includes(":") ? String(it.hora) : it.hora + ":00";
    const s = Date.parse(fecha + "T" + pad(+hs.split(":")[0]) + ":" + hs.split(":")[1] + ":00" + TZ);
    const cuando = diaSemana(fecha) + " " + fecha.slice(8) + "/" + fecha.slice(5, 7) + " a las " + hm(s);
    if (isNaN(s) || s <= ahoraMs) { out.push("⚠️ El recordatorio del " + cuando + " ya quedó en el pasado, no lo agendé."); continue; }
    const nota = "[recordatorio] " + String(it.mensaje).trim();
    const ya = (await recordatorios(env)).some((t) => t.fin && ms(t.fin) === s && t.desc === nota);
    /* sin Fecha Inicio: así no aparece en la agenda ni en las vistas de hoy; la hora del mensaje va en Fecha Fin */
    if (!ya) await notion(env, "pages", "POST", { parent: { database_id: DB }, properties: propsDe({ nombre: "🔔 " + (it.titulo || "Recordatorio"), habilidad: "", fin: aISO(s), estado: "Pendientes", evento: true, nota }) });
    out.push("🔔 Listo: el " + cuando + " te mando el mensaje.");
  }
  return out;
}
async function recordatorios(env) {
  const j = await notion(env, "databases/" + DB + "/query", "POST", { page_size: 100, filter: { property: "Descripción", rich_text: { starts_with: "[recordatorio]" } } });
  return j.results.map(leerTarea).map((t) => Object.assign(t, { cuando: t.fin && t.fin.length > 10 ? t.fin : t.inicio }));
}
/* Aviso automático antes de cada evento fijo de hoy (consulta, clase, llamada, partido): 1 h antes y 15 min antes */
async function avisarEventos(env) {
  const ahora = Date.now(), f = fechaLogica(new Date(ahora));
  const ts = (await tareasDesde(env, f, sumarDias(f, 1))).filter((t) => t.evento && !t.hecho && t.inicio && t.inicio.length > 10 && !/traslado|sue[ñn]o|vuelta/i.test(t.nombre));
  for (const t of ts) {
    const falta = (ms(t.inicio) - ahora) / M, d = t.desc || "";
    const marca = falta <= 20 && falta > 0 ? "[aviso15]" : falta <= 65 && falta > 40 ? "[aviso60]" : null;
    if (!marca || d.includes(marca)) continue;
    const r = await decir(env, env.ALLOWED_CHAT_ID, (marca === "[aviso15]" ? "⏰ En 15 minutos: " : "⏰ En 1 hora: ") + t.nombre + " a las " + hm(ms(t.inicio)) + (d.replace(/\[[^\]]*\]/g, "").trim() ? "\n📝 " + d.replace(/\[[^\]]*\]/g, "").trim() : ""), false);
    if (r && r.ok) await notion(env, "pages/" + t.id, "PATCH", { properties: { "Descripción": { rich_text: [{ text: { content: (d + " " + marca).trim() } }] } } });
  }
}
async function enviarRecordatorios(env) {
  try { await avisarEventos(env); } catch (e) {}
  const ahora = Date.now();
  const ts = await recordatorios(env);
  for (const t of ts.filter((x) => x.cuando && x.cuando.length > 10 && ms(x.cuando) <= ahora && ahora - ms(x.cuando) < 36 * 3600e3).sort((a, b) => ms(a.cuando) - ms(b.cuando))) {
    const r = await decir(env, env.ALLOWED_CHAT_ID, "🔔 " + t.desc.replace(/^\[recordatorio\]\s*/, ""), false);
    if (r && r.ok) await notion(env, "pages/" + t.id, "PATCH", { archived: true });
  }
}

async function procesar(env, msg) {
  const chat = msg.chat.id;
  if (!env.ALLOWED_CHAT_ID) { await decir(env, chat, "Tu ID de Telegram es " + chat + ". Cargalo en Cloudflare como ALLOWED_CHAT_ID y volvé a escribirme."); return; }
  if (String(chat) !== String(env.ALLOWED_CHAT_ID)) return;
  const audio = msg.voice || msg.audio;
  const texto = (msg.text || msg.caption || "").trim();
  if (texto === "/start") { await decir(env, chat, "Listo. Contame lo que hiciste, lo que hacés ahora y lo que sigue, o pedime que arme el día."); return; }
  if (!audio && !texto) { await decir(env, chat, "Mandame un audio o un texto."); return; }
  await tg(env, "sendChatAction", { chat_id: chat, action: "typing" });
  try {
    /* la hora es la del momento en que mandó el mensaje, aunque se procese después */
    const ahoraMs = Math.min(Date.now(), (msg.date || Date.now() / 1000) * 1000 + 60e3);
    const ahoraD = new Date(ahoraMs), hoy = fechaLogica(ahoraD), ahora = horaAR(ahoraD), fechaReal = fechaAR(ahoraD);
    const cx = await cargarDia(env, hoy);
    const proximas = await tareasDesde(env, sumarDias(hoy, 1), sumarDias(hoy, 10));
    const stats = await estadisticas(env, hoy, 7);
    try {
      const t3 = (await tareasDesde(env, sumarDias(hoy, -2), sumarDias(hoy, 1))).filter((t) => t.hecho && conHora(t) && diaDe(t) >= sumarDias(hoy, -2) && diaDe(t) <= hoy);
      try { stats.ultima_lectura = await ultimaLectura(env, hoy); } catch (e) {}
      stats.bloques_hechos_ultimos_3_dias = {};
      t3.sort((a, b) => ms(a.inicio) - ms(b.inicio)).forEach((t) => { const d = diaDe(t); (stats.bloques_hechos_ultimos_3_dias[d] = stats.bloques_hechos_ultimos_3_dias[d] || []).push(horaAR(new Date(ms(t.inicio))) + "-" + horaAR(new Date(ms(t.fin))) + " " + t.nombre + " (" + t.min + ")"); });
      stats.estudio_por_dia_h = {}; Object.keys(stats.minutos_por_dia || {}).forEach((d) => (stats.estudio_por_dia_h[d] = hhmm((stats.minutos_por_dia[d] || {}).Estudios || 0)));
      stats.trabajo_por_dia_h = {}; Object.keys(stats.minutos_por_dia || {}).forEach((d) => (stats.trabajo_por_dia_h[d] = hhmm((stats.minutos_por_dia[d] || {}).Trabajo || 0)));
    } catch (e) {}
    try { const H2 = await horasPorActividad(env, sumarDias(hoy, -6), hoy); stats.tiempo_muerto_por_dia = {}; stats.sin_registrar_por_dia = {}; H2.dias.forEach((d) => { const p = H2.porDia[d] || {}; stats.tiempo_muerto_por_dia[d] = hhmm((p["Tiempo muerto"] || 0) + (p["Huecos entre bloques"] || 0)) + " (explícito " + hhmm(p["Tiempo muerto"]) + " + huecos entre bloques " + hhmm(p["Huecos entre bloques"]) + ")"; stats.sin_registrar_por_dia[d] = hhmm(p["Sin registrar"]); }); } catch (e) {}
    try { const H = await horasPorActividad(env, sumarDias(hoy, -6), hoy); stats.horas_semana = Object.fromEntries(Object.entries(H.tot).map(([k, v]) => [k, hhmm(v)])); stats.estudio_por_materia = Object.fromEntries(Object.entries(H.materias).map(([k, v]) => [k, hhmm(v)])); stats.sueno_por_noche = Object.fromEntries(Object.entries(H.noches).map(([k, v]) => [k, hhmm(v)])); } catch (e) {}
    const ayerT = (await tareasDesde(env, sumarDias(hoy, -1), hoy)).filter((t) => t.inicio && diaDe(t) === sumarDias(hoy, -1) && !/sin registrar/i.test(t.nombre));
    const mkPrompt = (tx, hayAudio) => prompt(hoy, ahora, vivas(cx).filter((t) => !/sin registrar/i.test(t.nombre) || true), totalesDe(cx.ts), tx, hayAudio, fechaReal, proximas, ayerT, stats);
    const partes = [{ text: mkPrompt(texto, !!audio) }];
    let audioB64 = "";
    if (audio) {
      const f = await tg(env, "getFile", { file_id: audio.file_id });
      if (!f.ok) throw new Error("no pude bajar el audio");
      const buf = await (await fetch("https://api.telegram.org/file/bot" + env.TELEGRAM_TOKEN + "/" + f.result.file_path)).arrayBuffer();
      audioB64 = b64(buf);
      partes.push({ inlineData: { mimeType: (audio.mime_type || "audio/ogg").replace(/;.*/, ""), data: audioB64 } });
    }
    let r;
    try { r = await gemini(env, partes); }
    catch (e) {
      if (!env.AI || !e.sat) throw e;
      try { r = await conCloudflareAI(env, mkPrompt, texto, audioB64); } catch (e2) { throw e; }
    }
    r = r || {};
    let out = "";
    if (audio && r.transcripcion) out += "🎙️ " + r.transcripcion + "\n\n";
    if (r.respuesta) out += r.respuesta + "\n";

    let cxFinal = cx, planOtroDia = null;
    /* lo que cuenta de otro día (ayer, anteayer): se registra en ese día, nunca en hoy */
    const deOtro = (x) => x && x.fecha && /^\d{4}-\d{2}-\d{2}$/.test(x.fecha) && x.fecha !== hoy;
    const otros = {};
    ["hecho", "corregir", "borrar"].forEach((k) => (r[k] || []).filter(deOtro).forEach((x) => { (otros[x.fecha] = otros[x.fecha] || { hecho: [], corregir: [], borrar: [] })[k].push(x); }));
    r.hecho = (r.hecho || []).filter((x) => !deOtro(x)); r.corregir = (r.corregir || []).filter((x) => !deOtro(x)); r.borrar = (r.borrar || []).filter((x) => !deOtro(x));
    for (const f of Object.keys(otros)) {
      const c2 = await cargarDia(env, f);
      c2.otroDia = true;
      procesarBorrar(c2, otros[f].borrar);
      corregirAHecho(c2, otros[f]);
      procesarCorregir(c2, otros[f].corregir);
      await procesarHecho(c2, otros[f].hecho, Math.min(ahoraMs, enHora(f, "04:59") + 24 * 3600e3));
      sanear(c2);
      await guardar(c2);
      if (c2.log.length) cx.log.push("📅 " + diaSemana(f) + " " + f.slice(8) + "/" + f.slice(5, 7) + ":\n" + c2.log.join("\n"));
    }
    if (/(qu[eé]|cu[aá]l) p[aá]gina|por qu[eé] p[aá]gina|en qu[eé] p[aá]gina/i.test(texto) && !/ahora|me pongo|arranco|empiezo/i.test(texto) && r.ahora && habDe(r.ahora.nombre, r.ahora.habilidad) === "Lectura") r.ahora = null;
    /* si cuenta varias cosas para el resto del día (o pregunta cuánto puede meter), es armar el día */
    if (!r.planificar && (((r.despues || []).length >= 2) || r.capacidad)) r.planificar = { bloques: [] };
    if (r.planificar && !r.planificar.fecha && ahoraMs > enHora(hoy, "19:00") && ahoraMs < enHora(hoy, "04:00") && (await tareasDesde(env, sumarDias(hoy, 1), sumarDias(hoy, 1))).some((t) => conHora(t) && !t.hecho && !esHabito(t))) r.planificar.fecha = sumarDias(hoy, 1);
    if (r.planificar && !r.planificar.fecha && (r.planificar.despertar && enHora(hoy, normRef(r.planificar.despertar)) < ahoraMs - 2 * 3600e3 || /ma[ñn]ana/i.test(texto))) r.planificar.fecha = sumarDias(hoy, 1);
    if (r.planificar && (!r.planificar.fecha || r.planificar.fecha === hoy)) {
      /* primero registra lo hecho, después arma el resto de hoy con todo lo que dijo */
      procesarBorrar(cx, r.borrar);
      corregirAHecho(cx, r);
      procesarCorregir(cx, r.corregir);
      await procesarHecho(cx, r.hecho, ahoraMs);
      cerrarViejos(cx, ahoraMs);
      asumirComidas(cx, ahoraMs, r.ahora);
      const pl = Object.assign({}, r.planificar, { fecha: hoy });
      pl.fijos = (pl.fijos || []).concat((r.fijos || []).filter((f) => !f.fecha || f.fecha === hoy));
      await procesarFijos(cx, (r.fijos || []).filter((f) => f.fecha && f.fecha !== hoy));
      pl.bloques = (pl.bloques || []).concat(r.despues || []);
      pl.sin = (pl.sin || []).concat(r.no_hace || []);
      let primero = null;
      if (r.ahora && r.ahora.nombre && !(r.ahora.min > 0) && (+r.ahora.en || 0) <= 10) {
        primero = r.ahora;
        vivas(cx).forEach((t) => { if (t.estado === "En progreso" && !t.usado) cambiar(cx, t, { estado: "Pendientes" }); });
      } else { await procesarFijos(cx, pl.fijos); await procesarAhora(cx, r.ahora, ahoraMs); }
      await marcarHuecos(cx, ahoraMs);
      await guardar(cx);
      const desde = primero ? ahoraMs : Math.max(ahoraMs, ...vivas(cx).filter((t) => t.estado === "En progreso" && conHora(t)).map((t) => ms(t.fin)));
      cxFinal = await planificarDia(env, pl, hoy, desde, primero);
      cxFinal.log = cx.log.concat(cxFinal.log);
    } else {
      procesarBorrar(cx, r.borrar);
      corregirAHecho(cx, r);
      procesarCorregir(cx, r.corregir);
      await procesarHecho(cx, r.hecho, ahoraMs);
      cerrarViejos(cx, ahoraMs);
      asumirComidas(cx, ahoraMs, r.ahora);
      await procesarFijos(cx, r.fijos);
      procesarNoHace(cx, r.no_hace);
      await procesarAhora(cx, r.ahora, ahoraMs);
      await procesarDespues(cx, (cx.resto || []).concat(r.despues || []), ahoraMs);
      /* "me quedo hasta las 2": el día se estira hasta esa hora */
      if (r.dormir && !r.fin_del_dia) {
        const d = enHora(hoy, r.dormir);
        if (!isNaN(d) && d > ahoraMs) {
          let sue = vivas(cx).find((t) => /sue[ñn]o/i.test(t.nombre) && !t.hecho);
          if (sue) cambiar(cx, sue, { inicio: aISO(d), fin: aISO(d + 420 * M), min: 420 });
          else await crear(cx, { nombre: "Sueño", habilidad: "Sueño", inicio: aISO(d), fin: aISO(d + 420 * M), min: 420, estado: "Pendientes" });
        }
      }
      for (const c of r.estado || []) {
        const t = vivas(cx).find((x) => x.id === c.id);
        if (t && ["Pendientes", "En progreso", "Hecho"].indexOf(c.estado) >= 0) { cambiar(cx, t, { estado: c.estado }); cx.log.push("↩️ " + t.nombre + " → " + c.estado); }
      }
      if (r.fin_del_dia) procesarFinDia(cx, ahoraMs, r.dormir);
      await marcarHuecos(cx, ahoraMs);
      const finActual = Math.max(ahoraMs, ...vivas(cx).filter((t) => t.estado === "En progreso" && conHora(t)).map((t) => ms(t.fin)));
      sanear(cx);
      if (!cx.cerrado) reordenar(cx, Math.min(finActual, ahoraMs));
      await guardar(cx);
      try { const cy = await cargarDia(env, sumarDias(hoy, -1)); sanear(cy); await guardar(cy); if (cy.log.length) cx.log.push("📅 Ayer: " + cy.log.join(" ")); } catch (e) {}
      if (r.planificar && r.planificar.fecha) planOtroDia = await planificarDia(env, r.planificar, hoy, ahoraMs);
    }

    const recs = await crearRecordatorios(env, r.recordatorios, hoy, ahoraMs);
    let gas = []; try { gas = await registrarGastos(env, r.gastos, hoy); } catch (e) { gas = ["⚠️ No pude anotar el gasto en Movimientos: " + e.message]; }
    if (gas.length) recs.push(...gas);
    const soloAgenda = !((r.hecho || []).length || r.ahora || (r.despues || []).length || (r.no_hace || []).length || (r.corregir || []).length || (r.borrar || []).length || (r.estado || []).length || r.planificar || r.fin_del_dia) && (r.fijos || []).every((x) => x && x.fecha && x.fecha !== hoy) && ((r.fijos || []).length || recs.length);
    const soloGasto = gas.length && !((r.hecho || []).length || r.ahora || (r.despues || []).length || r.planificar || (r.fijos || []).length);
    /* "¿en qué horarios estudié ayer?", "¿de dónde sacaste 6 h 55?": contesta el código, bloque por bloque */
    const dicho = texto || r.transcripcion || "";
    const pideHoras = /(estudi|trabaj)/i.test(dicho) && /(cu[aá]nt[oa]s? (h|tiempo|estudi|trabaj)|cu[aá]nto|interval|en qu[eé] (horario|hora)|de d[oó]nde sac|por qu[eé] (dice|dec[ií]s|pon[eé]s|figura|me (sale|cont)))/i.test(dicho) && !/queda|meter|proyect|promedio|[uú]ltim[oa]s|semana|\bmes\b/i.test(dicho);
    const diaPreg = !pideHoras ? null : /anteayer|antes de ayer/i.test(dicho) ? sumarDias(hoy, -2) : /\bayer\b/i.test(dicho) ? sumarDias(hoy, -1) : /de d[oó]nde sac|\bhoy\b/i.test(dicho) ? hoy : null;
    /* la IA dice "ya lo acomodé" pero no cambió nada: no se confirma algo que no pasó */
    const lineas = cx.log.concat(cxFinal === cx ? [] : cxFinal.log).join("\n").split("\n").filter((l) => l && !/^(📅|📖)/.test(l));
    const pidio = ["hecho", "despues", "fijos", "no_hace", "corregir", "borrar", "estado", "recordatorios", "gastos"].some((k) => (r[k] || []).length) || r.ahora || r.planificar || r.fin_del_dia || r.dormir || Object.keys(otros).length;
    if (r.respuesta && /(anot|acomod|corrij|correg|corrig|saqu[eé]|sum[eé]|borr[eé]|cambi[eé]|ajust|actualic|registr|^listo)/i.test(r.respuesta) && (lineas.length ? lineas.every((l) => l.startsWith("❓")) : !pidio && !recs.length && !gas.length && !r.horas_hoy && !diaPreg && !r.horas_periodo))
      out = out.replace(r.respuesta + "\n", lineas.length ? "⚠️ Esto no lo pude anotar:\n" : "⚠️ No cambié nada. Si algo está mal, decime la actividad y de qué hora a qué hora fue.\n");
    if (cxFinal.log.length) out += "\n" + cxFinal.log.join("\n") + "\n";
    if (recs.length) out += "\n" + recs.join("\n") + "\n";
    /* preguntas de horas de estudio/trabajo en un período: responde el código con números exactos */
    if (!r.planificar && (r.horas_hoy || (/cu[aá]nt/i.test(texto) && /(estudi|trabaj|f[ií]sica|inform|c[aá]lculo)/i.test(texto) && /hoy/i.test(texto) && !/queda|meter|proyect/i.test(texto)) || diaPreg === hoy) && !(diaPreg && diaPreg !== hoy)) {
      out = desglose(cxFinal.ts, "Hoy") + "\n" + out.split("\n").slice(1).join("\n");
    }
    let dPreg = r.horas_periodo && +r.horas_periodo.dias;
    if (diaPreg && diaPreg !== hoy) { dPreg = 0; try { const cd = await cargarDia(env, diaPreg); out += "\n" + desglose(cd.ts, diaSemana(diaPreg) + " " + diaPreg.slice(8) + "/" + diaPreg.slice(5, 7)) + "\n"; } catch (e) {} }
    if (r.planificar) dPreg = 0;
    if (!dPreg && !r.planificar && /(cu[aá]nt|promedio|m[aá]ximo|m[ií]nimo)/i.test(texto) && /(estudi|trabaj)/i.test(texto) && /([uú]ltim[oa]s?\s+\d+\s*d[ií]as|esta semana|este mes|este a[ñn]o|semana pasada|mes pasado)/i.test(texto)) {
      const m = texto.match(/(\d+)\s*d[ií]as/i); dPreg = m ? +m[1] : /mes/i.test(texto) ? 30 : /a[ñn]o/i.test(texto) ? 365 : 7;
    }
    if (/p[aá]gina|en qu[eé] parte|d[oó]nde (me )?qued/i.test(texto) && /qued|iba|voy/i.test(texto) && !/anot|le[ií]\b|p[aá]gina \d/i.test(texto) && !((r.hecho || []).some((x) => x && x.libro))) { try { const u = await ultimaLectura(env, hoy); out = (u ? "📖 Te quedaste en: " + u : "📖 Todavía no tengo anotada ninguna página.") + "\n" + out.replace(/^[^\n]*(p[aá]gina|libro|le[ií]ste|quedaste)[^\n]*\n?/gim, ""); } catch (e) {} }
    if (dPreg) { try { out += "\n" + (await informeHoras(env, hoy, dPreg)) + "\n"; } catch (e) {} }
    if (cxFinal.sinTiempo) out += "\n⏳ No entra hoy (queda para mañana): " + Object.keys(cxFinal.sinTiempo).map((k) => k + " " + cxFinal.sinTiempo[k] + " min").join(", ") + "\n";
    if (cxFinal.quitados.length) out += "\n⚠️ No entra hoy: " + cxFinal.quitados.join(", ") + "\n";
    const ag = agendaTexto(cxFinal, ahoraMs, cxFinal.planificando ? 30 : 8);
    if (ag && !soloAgenda && !soloGasto) out += "\n📋 Lo que sigue:\n" + ag + "\n";
    if (typeof planOtroDia !== "undefined" && planOtroDia && (r.capacidad || true)) {
      const cxP = planOtroDia;
      const hh2 = (m) => (m < 60 ? m + " min" : Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : ""));
      const pl = (h) => vivas(cxP).filter((t) => t.habilidad === h && conHora(t)).reduce((a, t) => a + duracion(t), 0);
      out += "\n📊 Plan del " + diaSemana(cxP.dia) + " " + cxP.dia.slice(8) + "/" + cxP.dia.slice(5, 7) + ": " + hh2(pl("Estudios")) + " de estudio y " + hh2(pl("Trabajo")) + " de trabajo (" + hh2(pl("Estudios") + pl("Trabajo")) + " en total).\n";
    } else if (cxFinal.planificando || r.capacidad) {
      const suma = (h, hecho) => vivas(cxFinal).filter((t) => t.habilidad === h && conHora(t) && !!t.hecho === hecho && !/sue[ñn]o/i.test(t.nombre)).reduce((a, t) => a + (hecho ? duracion(t) : Math.max(0, Math.round((ms(t.fin) - Math.max(ms(t.inicio), ahoraMs)) / M))), 0);
      const hh2 = (m) => (m < 60 ? m + " min" : Math.floor(m / 60) + " h" + (m % 60 ? " " + (m % 60) + " min" : ""));
      const tP = suma("Trabajo", false), eP = suma("Estudios", false), tH = suma("Trabajo", true), eH = suma("Estudios", true);
      const detalleE = vivas(cxFinal).filter((t) => t.habilidad === "Estudios" && t.hecho && conHora(t) && (t.evento || /parcial|recuperatorio|examen|final|cursada|clase|consulta/i.test(t.nombre))).map((t) => t.nombre + " " + hh2(duracion(t)));
      out += "\n📊 Hoy ya hiciste: " + hh2(eH) + " de estudio" + (detalleE.length ? " (incluye " + detalleE.join(", ") + ")" : "") + " y " + hh2(tH) + " de trabajo." +
        "\nLo que queda planificado: " + hh2(eP) + " de estudio y " + hh2(tP) + " de trabajo." +
        "\nSi cumplís todo, el día cierra en " + hh2(eP + eH) + " de estudio y " + hh2(tP + tH) + " de trabajo.\n";
    }
    if (planOtroDia) out += "\n🗓️ " + diaSemana(planOtroDia.dia) + " " + planOtroDia.dia.slice(8) + "/" + planOtroDia.dia.slice(5, 7) + ":\n" + agendaTexto(planOtroDia, 0, 30) + "\n";
    if (r.fin_del_dia && !cxFinal.planificando) {
      try {
        out += "\n\n" + (await consejoDelDia(env, hoy));
        const marca = vivas(cx).filter((t) => !t.nuevo && !/^nuevo-/.test(t.id) && conHora(t)).sort((a, b) => ms(b.inicio) - ms(a.inicio))[0];
        if (marca) await notion(env, "pages/" + marca.id, "PATCH", { properties: propsDe({ nota: ((marca.desc || "") + " [resumen enviado]").trim() }) });
      } catch (e) {}
    }
    if (cx.sinRegistro.length) out += "\n🕳️ No tengo nada de " + cx.sinRegistro.join(", ") + ". ¿Qué hiciste ahí? (lo dejé como 'Sin registrar')";
    await decir(env, chat, out.trim() || "Listo.");
  } catch (e) {
    const edad = Date.now() / 1000 - (msg.date || 0);
    if (e.sat && edad < 20 * 60) {
      if (edad < 90) await decir(env, chat, "Google está saturado. Lo reintento solo en unos minutos, no hace falta que lo mandes de nuevo.");
      return "reintentar";
    }
    await decir(env, chat, "No pude procesarlo: " + e.message + ". Probá de nuevo.");
  }
}

/* ---------- Tareas programadas ---------- */
/* Hábitos diarios que se penalizan si no se hacen: habilidad -> minutos por defecto */
const HABITOS = { "Ejercicio": 90, "Lectura": 30, "Finanzas": 15, "Marca Personal": 30, "Espiritual": 7 };
const NOMBRE_HABITO = { "Ejercicio": "Ejercicio", "Lectura": "Lectura", "Finanzas": "Estudiar Inversiones", "Marca Personal": "Marca Personal", "Espiritual": "Meditar" };
const PENALIZAR_DESDE = "2026-11-26"; /* el sistema recién arranca mañana: antes de esa fecha no se penaliza */
async function penalizarDia(env, fecha) {
  if (fecha < PENALIZAR_DESDE) return { n: 0, pts: 0, lista: [], plan: 0, hecho: 0, omitido: true };
  const ts0 = await tareasDesde(env, fecha, sumarDias(fecha, 1));
  /* lo flexible (estudio, trabajo, comidas, sueño planificado) que quedó pendiente se saca: no se penaliza ni queda colgado */
  for (const t of ts0) if (t.inicio && diaDe(t) === fecha && !t.hecho && t.estado !== "En progreso" && !t.evento && !HABITOS[t.habilidad]) { try { await notion(env, "pages/" + t.id, "PATCH", { archived: true }); t.archivado = true; } catch (e) {} }
  const ts = ts0.filter((t) => !t.archivado);
  const delDia = ts.filter((t) => t.inicio && diaDe(t) === fecha && !/sin registrar|tiempo muerto|duplicado|sobrante/i.test(t.nombre));
  let n = 0, pts = 0; const lista = [];
  for (const h of Object.keys(HABITOS)) {
    /* un hábito cuenta como cumplido si hay CUALQUIER bloque hecho de esa habilidad ese día (también los fijos, como el gimnasio) */
    const mias = delDia.filter((t) => t.habilidad === h || norm(t.nombre) === norm(NOMBRE_HABITO[h]));
    const enCurso = mias.find((t) => !t.hecho && t.estado === "En progreso");
    if (enCurso) { try { await notion(env, "pages/" + enCurso.id, "PATCH", { properties: propsDe({ estado: "Hecho" }) }); } catch (e) {} enCurso.hecho = true; }
    if (mias.some((t) => t.hecho)) {
      /* las copias pendientes sobrantes se van (y si alguna quedó penalizada por error, deja de contar) */
      for (const t of mias.filter((x) => !x.hecho && !x.evento)) { try { await notion(env, "pages/" + t.id, "PATCH", { archived: true }); } catch (e) {} }
      continue;
    }
    const yaPen = mias.find((t) => t.pen && !t.evento), pend = mias.find((t) => !t.pen && !t.evento);
    const min = yaPen ? (yaPen.perdidos ? yaPen.perdidos / 3 : yaPen.min || HABITOS[h]) : pend && pend.min ? pend.min : HABITOS[h], perdidos = yaPen && yaPen.perdidos ? yaPen.perdidos : min * 3;
    try {
      if (yaPen) { if (!yaPen.perdidos) await notion(env, "pages/" + yaPen.id, "PATCH", { properties: { "Puntos perdidos": { number: perdidos } } }); }
      else if (pend) await notion(env, "pages/" + pend.id, "PATCH", { properties: { "Penalizado": { checkbox: true }, "Puntos perdidos": { number: perdidos } } });
      else await notion(env, "pages", "POST", { parent: { database_id: DB }, properties: Object.assign(propsDe({ nombre: NOMBRE_HABITO[h], habilidad: h, min: min, inicio: fecha, fin: fecha, estado: "Pendientes", perdidos: perdidos }), { "Penalizado": { checkbox: true } }) });
      for (const t of mias.filter((x) => x !== yaPen && x !== pend && !x.pen && !x.evento)) { try { await notion(env, "pages/" + t.id, "PATCH", { archived: true }); } catch (e) {} }
      n++; pts += perdidos; lista.push(NOMBRE_HABITO[h] + " (-" + perdidos + " " + h + ")");
    } catch (e) {}
  }
  const H = await horasPorActividad(env, fecha, fecha);
  return { n, pts, lista, estudio: H.tot.Estudios || 0, clase: H.clases[fecha] || 0, trabajo: H.tot.Trabajo || 0, sueno: H.noches[fecha] || 0 };
}

/* Cada mañana deja creados los hábitos de hoy y de los 2 días siguientes (los que falten) */
async function asegurarHabitos(env, desdeFecha, dias) {
  let creados = 0;
  for (let i = 0; i < dias; i++) {
    const d = sumarDias(desdeFecha, i);
    const ts = (await tareasDesde(env, d, sumarDias(d, 1))).filter((t) => t.inicio && diaDe(t) === d);
    const ocupado = [];
    ts.forEach((t) => { if (t.inicio.length > 10 && t.fin && t.fin.length > 10) ocupado.push([mm(t.inicio.slice(11, 16)), mm(t.fin.slice(11, 16))]); });
    for (const h of Object.keys(HABITOS)) {
      if (ts.some((t) => (esHabito(t) && t.habilidad === h) || (t.habilidad === h && (t.hecho || t.pen)))) continue;
      /* sin hora: el bot los ubica en el día cuando arma u ordena la agenda */
      await notion(env, "pages", "POST", { parent: { database_id: DB }, properties: propsDe({ nombre: NOMBRE_HABITO[h], habilidad: h, min: HABITOS[h], inicio: d, fin: d, estado: "Pendientes" }) });
      creados++;
    }
  }
  return creados;
}

/* Horas por actividad, calculadas por código (no por la IA) */
const hhmm = (m) => { m = Math.round(m || 0); return Math.floor(m / 60) + " h " + pad(m % 60) + " min"; };
async function horasPorActividad(env, desde, hasta) {
  const ts = (await tareasDesde(env, desde, sumarDias(hasta, 1))).filter((t) => t.hecho && t.inicio && diaDe(t) >= desde && diaDe(t) <= hasta && !/\(duplicado|\(sobrante/i.test(t.nombre));
  const tot = {}, materias = {}, porDia = {}, noches = {}, siestas = {}, clases = {};
  ts.forEach((t) => {
    const m = t.min || 0, d = diaDe(t);
    if (t.habilidad === "Sueño") { if (m >= 180) noches[d] = (noches[d] || 0) + m; else siestas[d] = (siestas[d] || 0) + m; return; }
    const k = t.habilidad || CATEGORIA(t.nombre) || "Otros";
    tot[k] = (tot[k] || 0) + m;
    porDia[d] = porDia[d] || {}; porDia[d][k] = (porDia[d][k] || 0) + m;
    if (t.habilidad === "Estudios" && ES_CLASE.test(t.nombre)) clases[d] = (clases[d] || 0) + m;
    if (t.habilidad === "Estudios") { const mt = (t.nombre.match(MATERIA) || [/consulta|cursada|parcial/i.test(t.nombre) ? "Facultad" : "Otro"])[0]; const base = { fisica: "Física", informatica: "Informática", calculo: "Cálculo", organizaci: "Organizaciones", quimica: "Química", algebra: "Álgebra" }; const n = base[norm(mt)] || (mt.charAt(0).toUpperCase() + mt.slice(1).toLowerCase()); materias[n] = (materias[n] || 0) + m; }
  });
  /* tiempo muerto implícito: los ratos sin nada entre bloques (3 a 30 min), desde el primer bloque del día hasta el último */
  const huecos = {};
  Object.keys(porDia).forEach((d) => {
    const iv = ts.filter((t) => diaDe(t) === d && conHora(t) && !(t.habilidad === "Sueño" && (t.min || 0) >= 180)).map((t) => [ms(t.inicio), Math.min(ms(t.fin), Date.now())]).filter((x) => x[1] > x[0]).sort((a, b) => a[0] - b[0]);
    let cur = iv.length ? iv[0][1] : 0, h = 0;
    let pz = 0;
    iv.slice(1).forEach(([a, b]) => { const g = (a - cur) / 60e3; if (g > 10 && g <= 30) h += g; else if (g >= 1 && g <= 10) pz += g; cur = Math.max(cur, b); });
    if (h) { huecos[d] = Math.round(h); porDia[d]["Huecos entre bloques"] = Math.round(h); tot["Huecos entre bloques"] = (tot["Huecos entre bloques"] || 0) + Math.round(h); }
    if (pz) { porDia[d]["Pausas cortas"] = Math.round(pz); tot["Pausas cortas"] = (tot["Pausas cortas"] || 0) + Math.round(pz); }
  });
  return { tot, materias, porDia, noches, siestas, huecos, clases, dias: Object.keys(porDia).sort() };
}

/* Mensaje de cierre con consejos: números exactos por código, tono y propuesta por la IA */
const conClase = (total, clase) => (clase ? hhmm(total - clase) + " por tu cuenta + " + hhmm(clase) + " de clase o consulta" : hhmm(total));
async function consejoDelDia(env, dia) {
  const H = await horasPorActividad(env, sumarDias(dia, -6), dia);
  const hoy = H.porDia[dia] || {};
  const ts = (await tareasDesde(env, sumarDias(dia, -6), sumarDias(dia, 1))).filter((t) => t.inicio && diaDe(t) >= sumarDias(dia, -6) && diaDe(t) <= dia);
  const habitos = Object.keys(HABITOS).map((h) => {
    const hechoHoy = ts.some((t) => t.hecho && t.habilidad === h && diaDe(t) === dia);
    let racha = 0; for (let i = 0; i < 7; i++) { const d = sumarDias(dia, -i); if (ts.some((t) => t.hecho && t.habilidad === h && diaDe(t) === d)) break; racha++; }
    return { habito: NOMBRE_HABITO[h], hecho_hoy: hechoHoy, dias_seguidos_sin_hacer: racha };
  });
  const prev = H.dias.filter((d) => d < dia), prom = (k) => prev.length ? Math.round(prev.reduce((a, d) => a + ((H.porDia[d] || {})[k] || 0), 0) / prev.length) : null;
  const muerto = (hoy["Tiempo muerto"] || 0) + (hoy["Huecos entre bloques"] || 0);
  const datos = {
    dia, estudio_hoy: hhmm(hoy.Estudios), de_eso_clases_o_consultas: hhmm(H.clases[dia]), estudio_por_su_cuenta: hhmm((hoy.Estudios || 0) - (H.clases[dia] || 0)), trabajo_hoy: hhmm(hoy.Trabajo), promedio_estudio_dias_anteriores: prom("Estudios") == null ? null : hhmm(prom("Estudios")), promedio_trabajo_dias_anteriores: prom("Trabajo") == null ? null : hhmm(prom("Trabajo")),
    tiempo_muerto_hoy: hhmm(muerto), de_eso_huecos_chicos_entre_bloques: hhmm(hoy["Huecos entre bloques"]), sin_registrar_hoy: hhmm(hoy["Sin registrar"]), social_hoy: hhmm(hoy.Social),
    habitos, sueno_anoche: H.noches[sumarDias(dia, -1)] ? hhmm(H.noches[sumarDias(dia, -1)]) : "sin registrar"
  };
  let base = "🌙 Hoy estudiaste " + conClase(hoy.Estudios, H.clases[dia]) + " y trabajaste " + datos.trabajo_hoy + ". Tiempo muerto: " + datos.tiempo_muerto_hoy + ".";
  const falt = habitos.filter((x) => !x.hecho_hoy).map((x) => x.habito + (x.dias_seguidos_sin_hacer > 1 ? " (" + x.dias_seguidos_sin_hacer + " días sin hacerlo)" : ""));
  base += falt.length ? "\nTe faltó: " + falt.join(", ") + "." : "\nCumpliste todos los hábitos 💪";
  try {
    const r = await gemini(env, [{ text: "Sos el coach de Manu (rioplatense, cercano, directo, honesto, sin markdown ni listas). Con ESTOS datos exactos (no inventes números ni los cambies), escribí 2 a 4 líneas naturales: una lectura honesta del día comparando con sus promedios (si estudió o trabajó menos o más), algo concreto sobre el tiempo muerto si fue alto, y cerrá con UNA o DOS propuestas para mañana en forma de pregunta, eligiendo lo más importante: por ejemplo '¿Te parece si mañana apuntamos a trabajar 2 h?', o '¿Y si mañana priorizamos Marca Personal, que hace 4 días que no la hacés?'. Si hay parcial cerca, priorizá estudio. No repitas la primera línea de números. Datos: " + JSON.stringify(datos) + '\nRespondé JSON: {"respuesta":""}' }]);
    if (r && r.respuesta) base += "\n\n" + r.respuesta;
  } catch (e) {}
  return base;
}
async function resumenSemanal(env) {
  const hoy = fechaLogica(new Date(Date.now() - 2 * 3600e3)), desde = sumarDias(hoy, -6);
  const H = await horasPorActividad(env, desde, hoy);
  const ts = await tareasDesde(env, desde, sumarDias(hoy, 1));
  const pen = ts.filter((t) => t.pen && diaDe(t) >= desde && diaDe(t) <= hoy);
  const totP = pen.reduce((a, t) => a + (t.perdidos || 0), 0);
  const orden = ["Estudios", "Trabajo", "Lectura", "Espiritual", "Finanzas", "Marca Personal", "Ejercicio", "Social", "Comidas", "Traslados", "Compras y trámites", "Tiempo muerto", "Huecos entre bloques", "Pausas cortas", "Sin registrar", "Otros"];
  const nombre = { Espiritual: "Meditar", Finanzas: "Inversiones" };
  const n = H.dias.length || 1;
  let txt = "📊 Semana " + desde.slice(8) + "/" + desde.slice(5, 7) + " al " + hoy.slice(8) + "/" + hoy.slice(5, 7) + " (" + H.dias.length + " días con registro)\n\n⏱️ Horas por actividad (total · promedio por día):\n";
  orden.filter((k) => H.tot[k]).forEach((k) => { txt += "• " + (nombre[k] || k) + ": " + hhmm(H.tot[k]) + " · " + hhmm(H.tot[k] / n) + "\n"; });
  if (Object.keys(H.materias).length) txt += "   Estudio por materia: " + Object.keys(H.materias).map((m) => m + " " + hhmm(H.materias[m])).join(", ") + "\n";
  txt += "\n📅 Por día (estudio / trabajo):\n" + H.dias.map((d) => diaSemana(d).slice(0, 3) + " " + d.slice(8) + ": " + hhmm((H.porDia[d] || {}).Estudios) + " / " + hhmm((H.porDia[d] || {}).Trabajo)).join("\n") + "\n";
  const nd = Object.keys(H.noches).sort();
  if (nd.length) {
    const prom = nd.reduce((a, d) => a + H.noches[d], 0) / nd.length, mx = nd.reduce((a, d) => (H.noches[d] > H.noches[a] ? d : a)), mn = nd.reduce((a, d) => (H.noches[d] < H.noches[a] ? d : a));
    txt += "\n😴 Sueño (" + nd.length + " noches registradas): promedio " + hhmm(prom) + ". Más: noche del " + diaSemana(mx) + " " + mx.slice(8) + " (" + hhmm(H.noches[mx]) + "). Menos: noche del " + diaSemana(mn) + " " + mn.slice(8) + " (" + hhmm(H.noches[mn]) + ")." + (Object.keys(H.siestas).length ? " Siestas: " + hhmm(Object.values(H.siestas).reduce((a, b) => a + b, 0)) + "." : "") + "\n";
  } else txt += "\n😴 Sueño: no hay noches registradas.\n";
  txt += "\n⚠️ Hábitos sin cumplir: " + (pen.length ? pen.map((t) => t.nombre + " " + diaDe(t).slice(8) + "/" + diaDe(t).slice(5, 7)).join(", ") + " (" + totP + " puntos perdidos)" : "ninguno") + "\n";
  let analisis = "";
  try {
    const r = await gemini(env, [{ text: "Sos el agente de Manu (rioplatense, directo, honesto). Con ESTOS números exactos (no inventes ni redondees distinto, no hables de XP), escribí en texto plano, sin markdown, máx 6 líneas: un diagnóstico honesto de la semana (¿le dedicó el tiempo a lo importante?, proporción estudio/trabajo, sueño, tiempo social y tiempo muerto, horas sin registrar como dato poco confiable) y 2 cambios concretos para la próxima semana. Datos: " + JSON.stringify(H) + " Hábitos penalizados: " + pen.length + '. Respondé JSON: {"respuesta":""}' }]);
    analisis = r.respuesta || "";
  } catch (e) {}
  return txt + (analisis ? "\n🧠 " + analisis : "");
}

export default {
  async scheduled(event, env, ctx) {
    if (!env.ALLOWED_CHAT_ID) return;
    ctx.waitUntil((async () => {
      try {
        if (event.cron === "0 8 * * *" || event.cron === "59 2 * * *") {
          /* 0 8 UTC = 05:00 en Argentina: cierra el día lógico anterior (incluye lo que hizo de madrugada) */
          if (event.cron === "59 2 * * *") return;
          const r = await penalizarDia(env, fechaLogica(new Date(Date.now() - 10 * 60e3)));
          if (r.omitido) return;
          let m = "⏰ Cierre del día: ";
          m += r.n ? "hábitos sin cumplir: " + r.lista.join(", ") + ". Total: " + r.pts + " puntos perdidos." : "cumpliste todos tus hábitos, sin penalización.";
          m += "\nEstudio: " + conClase(r.estudio, r.clase) + " · Trabajo: " + hhmm(r.trabajo) + ".";
          const dia = fechaLogica(new Date(Date.now() - 10 * 60e3));
          const yaEnviado = (await tareasDesde(env, dia, sumarDias(dia, 1))).some((t) => /resumen enviado/.test(t.desc || ""));
          if (!yaEnviado) { try { m += "\n\n" + (await consejoDelDia(env, dia)); } catch (e) {} }
          await decir(env, env.ALLOWED_CHAT_ID, m, true);
        } else if (event.cron === "0 9 * * *") {
          await asegurarHabitos(env, fechaAR(new Date()), 1);
        } else if (event.cron === "0 1 * * 1") {
          await decir(env, env.ALLOWED_CHAT_ID, await resumenSemanal(env));
        } else {
          await enviarRecordatorios(env);
        }
      } catch (e) { await decir(env, env.ALLOWED_CHAT_ID, "No pude hacer el cierre automático: " + e.message); }
    })());
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === "/setup") {
      if (url.searchParams.get("s") !== env.WEBHOOK_SECRET) return new Response("no", { status: 403 });
      const r = await tg(env, "setWebhook", { url: url.origin + "/telegram", secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message"] });
      return new Response(JSON.stringify(r), { headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname.startsWith("/test/")) {
      if (url.searchParams.get("s") !== env.WEBHOOK_SECRET) return new Response("no", { status: 403 });
      const hoy = fechaAR(new Date()); let out;
      try {
        if (url.pathname === "/test/habitos") out = { habitos_creados: await asegurarHabitos(env, hoy, 3) };
        else if (url.pathname === "/test/resumen") { const t = await resumenSemanal(env); await decir(env, env.ALLOWED_CHAT_ID, t); out = { enviado_a_telegram: true }; }
        else if (url.pathname === "/test/cierre") out = Object.assign({ aviso: "prueba: antes del " + PENALIZAR_DESDE + " no penaliza nada" }, await penalizarDia(env, hoy));
        else out = { error: "usá /test/habitos, /test/resumen o /test/cierre" };
      } catch (e) { out = { error: e.message }; }
      return new Response(JSON.stringify(out, null, 1), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (url.pathname === "/telegram" && req.method === "POST") {
      if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) return new Response("no", { status: 403 });
      const up = await req.json();
      if (up.message) {
        /* Telegram reenvía el mismo mensaje si tardamos: cada mensaje se procesa UNA sola vez */
        const clave = "https://dedupe.local/" + (up.message.chat && up.message.chat.id) + "/" + up.message.message_id;
        const cache = typeof caches !== "undefined" && up.message.message_id ? caches.default : null;
        if (cache && (await cache.match(clave))) return new Response("ok");
        if (cache) await cache.put(clave, new Response("1", { headers: { "Cache-Control": "max-age=86400" } }));
        const r = await procesar(env, up.message);
        if (r === "reintentar") { if (cache) await cache.delete(clave); return new Response("reintentar", { status: 503 }); }
      }
      return new Response("ok");
    }
    return new Response("Agente de Manu activo.");
  }
};
