// Carga de la red oficial. Las horas se numeran por su cierre, en segundos UTC / 3600, y solo se pasan a fecha y hora de CDMX
// (UTC-6 todo el año) al leer o escribir. Así la fecha y la hora nunca vienen de husos distintos.
import IAS from './norma/ias.js';

export const PARAMETROS = ['o3', 'pm25', 'pm10', 'no2', 'so2', 'co', 'nox', 'no', 'wsp', 'wdr', 'tmp', 'rh'];
const INDICE = ['pm25', 'pm10', 'o3', 'no2', 'so2', 'co'];
const NIVEL = [null, ['Buena', 'Bajo', 'Verde'], ['Aceptable', 'Moderado', 'Amarillo'], ['Mala', 'Alto', 'Naranja'], ['Muy Mala', 'Muy Alto', 'Rojo'], ['Extremadamente Mala', 'Extremadamente Alto', 'Púrpura']];
const SIN_DATO = ['-', 'n/d', 'nr', 'nv', '**', 'na', 'n/a'];
const FECHA = /^fecha/i, HORA = /^hora/i;
const PRINCIPALES = ['pm25', 'pm10', 'o3'];                                       // sin ninguno de estos no hay IAS: solo con CO o NO2 saldría «Buena» sin saberlo
const SMAA = /^SMAA_\d+$/;                                                        // esos equipos los escribe SmabilityDataCollector
const VALORES = ['pm25_value', 'pm10_value', 'o3_value', 'no2_value', 'so2_value', 'co_value'];
const DEL_IAS = ['ias_numeric_value', 'dominant_pollutant', 'dominant_value', 'category', 'risk_level', 'color_name'];

const SIN_IAS = { dominant_pollutant: 'unknown', dominant_value: 0, category: 'Sin datos', risk_level: 'Sin datos', color_name: 'Gris' };   // «unknown» y 0 ya los usaba la versión anterior

const dos = n => String(n).padStart(2, '0');
export const aLocal = h => { const d = new Date((h - 6) * 3600000); return { fecha: d.toISOString().slice(0, 10), hora: d.getUTCHours() }; };
export const deLocal = (fecha, hora) => Date.parse(fecha + 'T00:00:00Z') / 3600000 + Number(hora) + 6;

// Páginas del mes que cubren la ventana. La hora 24 está en el día que cierra: a las 0:00 del día 1 toca el mes anterior.
export function meses(desde, hasta) {
  const m = new Set(); for (let h = desde; h <= hasta; h++) m.add(aLocal(h - 1).fecha.slice(0, 7)); return [...m];
}
export const direccion = (p, mes) => `http://www.aire.cdmx.gob.mx/estadisticas-consultas/concentraciones/respuesta.php?qtipo=HORARIOS&parametro=${p === 'pm25' ? 'pm2' : p}&anio=${mes.slice(0, 4)}&qmes=${mes.slice(5)}`;

// Tabla horaria del SIMAT: Fecha (DD-MM-AAAA), Hora (1 a 24) y una columna por estación. La hora 24 es la 0 del día siguiente.
export function lee(doc, parametro) {
  const tablas = [...doc.querySelectorAll('table')].map(t => [...t.querySelectorAll('tr')]).sort((a, b) => b.length - a.length);
  const celdas = tr => [...tr.querySelectorAll('td, th')].map(c => c.textContent.trim()), filas = (tablas[0] || []).map(celdas);
  const i = filas.findIndex(f => f.length > 2 && f.some(x => FECHA.test(x)) && f.some(x => HORA.test(x)));
  if (i < 0) return [];
  const cab = filas[i], iF = cab.findIndex(x => FECHA.test(x)), iH = cab.findIndex(x => HORA.test(x)), salida = [];
  for (const f of filas.slice(i + 1)) {
    const d = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(f[iF] || ''), hora = /^\d{1,2}$/.test(f[iH] || '') ? Number(f[iH]) : -1;
    if (!d || hora < 0 || hora > 24) continue;
    const h = deLocal(`${d[3]}-${dos(d[2])}-${dos(d[1])}`, hora);
    for (let c = iH + 1; c < cab.length; c++) {
      const texto = f[c]; if (!cab[c] || !texto) continue;
      const nada = SIN_DATO.includes(texto.toLowerCase()), v = nada ? null : /^-?\d+(\.\d+)?$/.test(texto) ? Number(texto) : NaN;
      if (Number.isNaN(v)) continue;
      salida.push({ id: cab[c], parametro, h, v, crudo: nada ? texto.toUpperCase() : String(v) });
    }
  }
  return salida;
}

// Lo que va en air_quality_index para una estación y una hora. `de(k, h)` da el promedio horario: PM en µg/m³ y gases en ppb.
export function renglon(de, h) {
  const v = Object.fromEntries(INDICE.map(k => [k, IAS.base(de, k, h)])), i = PRINCIPALES.some(k => v[k] !== null) ? IAS.indice(de, INDICE, h) : null, n = i && NIVEL[i.nivel], enBase = (k, x) => x === null ? null : k === 'co' ? x / 1000 : x;
  return {
    ...Object.fromEntries(INDICE.map(k => [k + '_value', enBase(k, v[k])])),                  // el CO se guarda en ppm
    ias_numeric_value: i ? i.n ?? 201 : null, dominant_pollutant: i ? i.max : null, dominant_value: i ? enBase(i.max, i.por[i.max].v) : null,
    category: n ? n[0] : null, risk_level: n ? n[1] : null, color_name: n ? n[2] : null,
  };
}

const igual = (a, b) => a === null || a === undefined || b === null || b === undefined ? (a ?? null) === (b ?? null)
  : typeof b === 'number' ? Math.abs(Number(a) - b) <= Math.max(.002, Math.abs(b) * .0005) : String(a) === String(b);

export async function corre({ connection, baja, documento, horas = 24, ahora = Date.now(), simular = false }) {
  const cierre = Math.floor(ahora / 3600000), desde = cierre - Math.min(Math.max(horas, 1), 24 * 31) + 1, F = aLocal(desde - 12).fecha;
  const informe = { cierre: aLocal(cierre), horas: cierre - desde + 1, simular, lecturas: {}, errores: {}, nuevas: 0, cambiadas: 0, borradas: 0, iguales: 0, ejemplos: [], ultima: [] };
  const [est] = await connection.query('SELECT station_id FROM stations'), validas = new Set(est.map(e => e.station_id).filter(id => !SMAA.test(id)));

  // 1. Lecturas de la ventana. Cada corrida la repasa completa: el NO2 y el O3 que llegan tarde entran solos.
  const nuevas = [];
  await Promise.all(meses(desde - 11, cierre).map(async mes => {
    for (const p of PARAMETROS) try {
      const L = lee(documento(await baja(direccion(p, mes))), p); if (!L.length) throw new Error('la página llegó sin tabla');
      const u = L.filter(x => validas.has(x.id) && x.h >= desde - 11 && x.h <= cierre); nuevas.push(...u);
      informe.lecturas[p] = (informe.lecturas[p] || 0) + u.filter(x => x.v !== null).length;
    } catch (error) { informe.errores[p + ' ' + mes] = error.message; }
  }));
  if (!nuevas.length) throw new Error('El SIMAT no entregó datos: ' + JSON.stringify(informe.errores));
  if (!simular) for (let i = 0; i < nuevas.length; i += 500) await connection.query(`
    INSERT INTO readings (station_id, parameter_id, reading_date, reading_hour, value, raw_value, status) VALUES ?
    ON DUPLICATE KEY UPDATE value = VALUES(value), raw_value = VALUES(raw_value), status = VALUES(status), date_imported = CURRENT_TIMESTAMP`,
    [nuevas.slice(i, i + 500).map(x => { const l = aLocal(x.h); return [x.id, x.parametro, l.fecha, l.hora, x.v, x.crudo, x.v === null ? 'NR' : 'Valid']; })]);

  // 2. Promedios e IAS, con lo que hay en `readings` más lo recién bajado.
  // Una concentración negativa es una lectura fallida: no cuenta. En `readings` se queda como llegó.
  const D = {}, negativas = new Map(), pon = (id, k, h, v) => {
    if (!validas.has(id)) return;
    const n = v === null ? null : Number(v), mala = n !== null && !(n >= 0); if (mala) negativas.set(id + ' ' + k, (negativas.get(id + ' ' + k) || 0) + 1);
    ((D[id] ||= {})[h] ||= {})[k] = n === null || mala ? null : n * (k === 'co' ? 1000 : 1);
  };
  const [guardadas] = await connection.query(`SELECT station_id, parameter_id, DATE_FORMAT(reading_date, '%Y-%m-%d') AS fecha, reading_hour AS hora, value FROM readings
    WHERE parameter_id IN (?) AND reading_date >= ? AND value IS NOT NULL`, [INDICE, F]);
  for (const r of guardadas) pon(r.station_id, r.parameter_id, deLocal(r.fecha, r.hora), r.value);
  for (const x of nuevas) if (INDICE.includes(x.parametro)) pon(x.id, x.parametro, x.h, x.v);

  informe.negativas = Object.fromEntries(negativas);

  const [cols] = await connection.query("SELECT COLUMN_NAME AS c, IS_NULLABLE AS n, COLUMN_TYPE AS tipo, COLUMN_DEFAULT AS d FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'air_quality_index'");
  const admite = new Set(cols.filter(c => c.n === 'YES').map(c => c.c));
  informe.noAdmitenVacio = DEL_IAS.concat(VALORES).filter(c => !admite.has(c));
  // Hora sin IAS: vacío si la columna lo admite; si no, un texto que lo diga, y si tampoco cabe, el valor de fábrica de la columna.
  const vacio = Object.fromEntries(cols.filter(c => DEL_IAS.includes(c.c)).map(({ c, n, tipo, d }) => {
    const t = String(tipo).toLowerCase(), x = SIN_IAS[c], largo = Number(/char\((\d+)\)/.exec(t)?.[1] ?? (/text/.test(t) ? 255 : 0));
    return [c, n === 'YES' ? null : x === 0 || typeof x === 'string' && (x.length <= largo || t.startsWith('enum') && t.includes(`'${x.toLowerCase()}'`)) ? x : d ?? undefined];
  }));
  informe.sinIas = vacio;
  const [ya] = await connection.query(`SELECT id, station_id, DATE_FORMAT(reading_date, '%Y-%m-%d') AS fecha, reading_hour AS hora, ${[...VALORES, ...DEL_IAS].join(', ')}
    FROM air_quality_index WHERE reading_date >= ?`, [aLocal(desde).fecha]);
  const existe = new Map(ya.map(r => [r.station_id + '|' + deLocal(r.fecha, r.hora), r])), altas = [], cambios = [], bajas = [];
  const muestra = (id, h, antes, r) => { if (id === 'BJU' && informe.ejemplos.length < 24) informe.ejemplos.push([id, Object.values(aLocal(h)).join(' ') + ' h', antes ? [antes.ias_numeric_value, antes.dominant_pollutant] : null, r ? [r.ias_numeric_value, r.dominant_pollutant] : null]); };

  for (let h = desde; h <= cierre; h++) for (const id of validas) {
    const r = renglon((k, t) => D[id]?.[t]?.[k] ?? null, h), sinIas = r.ias_numeric_value === null, hayAlgo = VALORES.some(c => r[c] !== null), antes = existe.get(id + '|' + h);
    if (sinIas) Object.assign(r, vacio);
    if (h === cierre - 1 && hayAlgo) informe.ultima.push(`${id} ${r.ias_numeric_value ?? 'sin IAS'} ${sinIas ? '' : r.dominant_pollutant}`.trim());
    if (!antes) { if (hayAlgo) { altas.push([id, h, r]); muestra(id, h, null, r); } continue; }
    const campos = Object.entries(r).filter(([c, v]) => v !== undefined && (v !== null || admite.has(c)));
    if (campos.every(([c, v]) => igual(antes[c], v))) informe.iguales++;
    else { cambios.push([antes.id, Object.fromEntries(campos)]); muestra(id, h, antes, r); }
  }
  // Filas con hora futura: son las que la versión anterior guardaba de 18:00 a 23:00 con la fecha del día siguiente.
  for (const r of ya) if (deLocal(r.fecha, r.hora) > cierre) bajas.push(r.id);

  Object.assign(informe, { nuevas: altas.length, cambiadas: cambios.length, borradas: bajas.length });
  if (simular) return informe;
  await connection.beginTransaction();
  try {
    const C = [...VALORES, ...DEL_IAS];
    for (const [id, h, r] of altas) {
      const c = C.filter(x => (r[x] ?? null) !== null), l = aLocal(h);
      await connection.query(`INSERT INTO air_quality_index (station_id, reading_date, reading_hour, ${c.join(', ')}) VALUES (?)`, [[id, l.fecha, l.hora, ...c.map(x => r[x])]]);
    }
    for (const [id, campos] of cambios) await connection.query('UPDATE air_quality_index SET ?, last_updated = CURRENT_TIMESTAMP WHERE id = ?', [campos, id]);
    if (bajas.length) await connection.query('DELETE FROM air_quality_index WHERE id IN (?)', [bajas]);
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; }
  return informe;
}
