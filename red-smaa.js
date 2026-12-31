// Red SMAA: la API de los equipos dice cuáles existen, dónde están (fixed_gps) y qué midieron. No hay listas ni altas a mano:
// un equipo nuevo entra solo en cuanto cumple las reglas.
// Todo se recalcula en cada corrida y para cada hora con sus 24 horas previas: un gas descartado vuelve solo al calibrarse.
const IAS = require('./norma/ias.js');

const API = process.env.SMAA_API_URL || 'https://jciiy1ok97.execute-api.us-east-1.amazonaws.com/default/getData';
const AREA = { latMin: 19.13, latMax: 19.80, lonMin: -99.40, lonMax: -98.80 };   // la malla del modelo de AireGPT
const TOPE = { o3: 600, no2: 1000, co: 50000, pm10: 2000, pm25: 1000 };         // límite físico por hora: gases en ppb, PM en µg/m³
const VECES = 3;            // el promedio del día contra el de las oficiales cercanas
const HOLGURA = { o3: 20, no2: 20, co: 300, pm10: 10, pm25: 10 };               // y además esta diferencia: de noche el ozono oficial baja a 2 ppb y 15 ya sería «7 veces más»
const HORAS = 24;           // horas que se revisan, y horas que se guardan en cada corrida
const MINIMO = 12;          // horas con datos para poder juzgar
const COMPLETA = 75;        // % de lecturas para que una hora cuente
const CERRADO = .65;        // un equipo en interiores varía menos del 65 % que los demás, juntando temperatura y humedad (media geométrica)
const CERCANAS = 3;
const ES_SMAA = /^SMAA_\d+$/;
const CAMPO = { pm25: 'pm25_avg', pm10: 'pm10_avg', o3: 'o3_avg', no2: 'no2_avg', co: 'co_avg', tmp: 'temperature_avg', rh: 'humidity_avg' };
const VARS = ['pm25', 'pm10', 'o3', 'no2', 'co'];
const NIVEL = [null, ['Buena', 'Bajo', 'Verde'], ['Aceptable', 'Moderado', 'Amarillo'], ['Mala', 'Alto', 'Naranja'], ['Muy Mala', 'Muy Alto', 'Rojo'], ['Extremadamente Mala', 'Extremadamente Alto', 'Púrpura']];

const hay = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const media = a => a.reduce((x, y) => x + Number(y), 0) / a.length;
const mediana = a => { const s = a.filter(hay).map(Number).sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

// Las horas se numeran por su cierre, en segundos UTC / 3600. CDMX es UTC-6 todo el año. La hora 24 es la 0 del día siguiente.
const aLocal = h => { const d = new Date((h - 6) * 3600000); return { fecha: d.toISOString().slice(0, 10), hora: d.getUTCHours() }; };
const deLocal = (fecha, hora) => Date.parse(fecha + 'T00:00:00Z') / 3600000 + Number(hora) + 6;

function ubicacion(texto) {
  const p = String(texto || '').split(',').map(Number);
  return p.length === 2 && p.every(Number.isFinite) && (p[0] || p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180 ? { lat: p[0], lon: p[1] } : null;
}
const dentro = u => u.lat >= AREA.latMin && u.lat <= AREA.latMax && u.lon >= AREA.lonMin && u.lon <= AREA.lonMax;
const km = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lon - b.lon) * 111.2 * Math.cos(a.lat * Math.PI / 180));

// {hora de cierre: {pm25, ...}}. Una hora incompleta, un hueco o un valor negativo (lectura fallida) quedan en null.
function porHora(filas) {
  const o = {};
  for (const r of filas || []) {
    if (!r.hour_timestamp_utc) continue;
    const buena = !hay(r.data_completeness) || Number(r.data_completeness) >= COMPLETA;
    o[Math.floor(r.hour_timestamp_utc / 3600) + 1] = Object.fromEntries(Object.entries(CAMPO).map(([k, c]) => [k, buena && hay(r[c]) && (k === 'tmp' || Number(r[c]) >= 0) ? Number(r[c]) : null]));
  }
  return o;
}
const serie = (horas, k, h, n = HORAS) => Array.from({ length: n }, (_, i) => horas[h - n + 1 + i]?.[k] ?? null);

// Marca los equipos en interiores comparándolos entre sí, solo en las horas en que cada uno tiene datos: un equipo con huecos no
// parece quieto por eso. Hacen falta otros dos; sin ellos, o con menos de 12 horas, el equipo no aparece en la respuesta.
// Con 29 días hasta el 30-dic-2026: SMAA_010, que está en interiores, quedó entre 0.20 y 0.60; 004, 007 y 009, de 0.75 para arriba.
function interiores(equipos, h) {
  const salida = {}, rango = (e, k, H) => { const v = H.map(t => e.horas[t]?.[k]).filter(hay); return v.length < Math.max(MINIMO, H.length * .75) ? null : Math.max(...v) - Math.min(...v); };
  for (const e of equipos) {
    const H = Array.from({ length: HORAS }, (_, i) => h - i).filter(t => hay(e.horas[t]?.tmp) && hay(e.horas[t]?.rh)); if (H.length < MINIMO) continue;
    const otros = equipos.filter(q => q !== e).map(q => ['tmp', 'rh'].map(k => rango(q, k, H))).filter(r => r.every(x => x !== null)); if (otros.length < 2) continue;
    const [t, r] = ['tmp', 'rh'].map((k, i) => { const m = mediana(otros.map(o => o[i])); return m > 0 ? rango(e, k, H) / m : 1; });
    salida[e.id] = Math.sqrt(t * r) < CERRADO;
  }
  return salida;
}

// Equipo válido: null si pasa, o el motivo por el que queda fuera.
function motivoEquipo({ lugar, interior, segundos, conDatos, movil }) {
  if (!(segundos <= 3600)) return 'sin señal';
  if (!lugar) return 'sin ubicación';
  if (!dentro(lugar)) return 'fuera del área del modelo';
  if (movil) return 'en modo móvil';                                             // de recorrido: su posición fija no es donde mide
  if (interior) return 'en interiores';
  if (conDatos < MINIMO) return 'pocas horas con datos';
  return null;
}

// Contaminante válido: null si pasa, o el motivo por el que se deja en blanco. `equipo` y `oficial` son las mismas 24 horas.
function motivoGas(equipo, oficial, holgura = 0) {
  const e = equipo.filter(hay);
  if (e.length < MINIMO) return 'pocas horas con datos';
  if (e.every(v => v === 0)) return 'siempre en 0';
  const pares = equipo.map((v, i) => [v, oficial[i]]).filter(([a, b]) => hay(a) && hay(b));
  if (pares.length < MINIMO) return null;                                        // sin referencia no se castiga al equipo
  // Promedio y no mediana: la mediana del ozono la deciden las horas de la noche y borraba tardes que sí coincidían.
  const a = media(pares.map(p => p[0])), b = media(pares.map(p => p[1]));
  return b > 0 && Math.abs(a - b) > holgura && (a > b * VECES || a < b / VECES) ? `fuera de rango: ${a.toFixed(0)} contra ${b.toFixed(0)}` : null;
}

// Mediana por hora de las 3 oficiales más cercanas que sí miden `k`. `oficiales` = [{id, lat, lon, horas}], gases en ppb.
function referencia(oficiales, lugar, k, desde, hasta) {
  const L = oficiales.filter(o => { let n = 0; for (let h = desde; h <= hasta; h++) if (hay(o.horas[h]?.[k])) n++; return n >= MINIMO; })
    .sort((a, b) => km(a, lugar) - km(b, lugar)).slice(0, CERCANAS);
  return { ids: L.map(o => o.id), en: h => mediana(L.map(o => o.horas[h]?.[k])) };
}

// Lo que se guarda de un equipo válido: por hora, lo medido (crudo), lo que se publica (null si no pasa), PM de 12 h, CO de 8 h e IAS.
function calcula(equipo, oficiales, cierre) {
  const desde = cierre - HORAS - 12 - HORAS, refs = Object.fromEntries(VARS.map(k => [k, referencia(oficiales, equipo.lugar, k, cierre - HORAS + 1, cierre)]));
  const limpio = {}, motivos = {}, antes = {};
  for (let h = desde; h <= cierre; h++) {
    const c = equipo.horas[h]; if (!c) continue;
    if (equipo.cerrado?.has(h)) { limpio[h] = Object.fromEntries(Object.keys(CAMPO).map(k => [k, null])); continue; }   // estuvo en interiores
    limpio[h] = { tmp: c.tmp, rh: c.rh };
    for (const k of VARS) {
      const v = c[k], razon = motivoGas(serie(equipo.horas, k, h), Array.from({ length: HORAS }, (_, i) => refs[k].en(h - HORAS + 1 + i)), HOLGURA[k]);
      limpio[h][k] = razon || v === null || v > TOPE[k] ? null : v;
      if (h === cierre && razon) motivos[k] = razon;
      if (h > cierre - HORAS && h < cierre && razon && v) antes[k] = [...(antes[k] || []), aLocal(h).hora + ' h ' + razon];
    }
  }
  const de = (k, h) => limpio[h]?.[k] ?? null, filas = [];
  for (let h = cierre - HORAS + 1; h <= cierre; h++) {
    if (!equipo.horas[h]) continue;
    const i = IAS.indice(de, VARS, h);
    filas.push({ h, ...aLocal(h), crudo: equipo.horas[h], valor: limpio[h], pm25_12h: IAS.base(de, 'pm25', h), pm10_12h: IAS.base(de, 'pm10', h), co_8h: IAS.base(de, 'co', h),
      ias: i && { n: i.n ?? 201, contaminante: i.max, valor: i.por[i.max].v, categoria: NIVEL[i.nivel][0], riesgo: NIVEL[i.nivel][1], color: NIVEL[i.nivel][2] } });
  }
  return { filas, motivos, antes, referencias: Object.fromEntries(VARS.map(k => [k, refs[k].ids])) };
}

// ---------- Lectura ----------
async function leeEquipos(pide) {
  const lista = ((await pide('devices')).devices || []).filter(d => ES_SMAA.test(d.deviceID)), salida = [];
  const lee = async d => {
    const e = { id: d.deviceID, segundos: d.last_seen_seconds, horas: {} };
    if (e.segundos > 3600) return e;                                             // apagado: no hace falta preguntar más
    try {
      const u = (await pide('latest&deviceID=' + e.id)).data || {};
      Object.assign(e, { lugar: ubicacion(u.fixed_gps), segundos: u.last_seen_seconds, movil: Number(u.mode) === 1 });
      if (e.lugar && dentro(e.lugar)) e.horas = porHora((await pide(`hourly_history&deviceID=${e.id}&days=3`)).data);
    } catch (error) { e.error = error.message; }
    return e;
  };
  for (let i = 0; i < lista.length; i += 4) salida.push(...await Promise.all(lista.slice(i, i + 4).map(lee)));   // de 4 en 4: muchas juntas dan error 500
  return salida;
}

// Horas de la red oficial en la base. El CO está en ppm y aquí se compara en ppb.
async function leeOficiales(connection, cierre) {
  const [filas] = await connection.execute(`
    SELECT r.station_id, r.parameter_id, DATE_FORMAT(r.reading_date, '%Y-%m-%d') AS fecha, r.reading_hour AS hora, r.value, s.latitude, s.longitude
    FROM readings r JOIN stations s ON s.station_id = r.station_id
    WHERE (r.device_source IS NULL OR r.device_source <> 'smability')
      AND r.parameter_id IN ('pm25', 'pm10', 'o3', 'no2', 'co') AND r.reading_date >= ? AND r.value IS NOT NULL`, [aLocal(cierre - 3 * HORAS).fecha]);
  const E = {};
  for (const f of filas) {
    if (ES_SMAA.test(f.station_id) || !hay(f.latitude) || !hay(f.longitude) || Number(f.value) < 0) continue;
    const e = E[f.station_id] ||= { id: f.station_id, lat: Number(f.latitude), lon: Number(f.longitude), horas: {} };
    (e.horas[deLocal(f.fecha, f.hora)] ||= {})[f.parameter_id] = Number(f.value) * (f.parameter_id === 'co' ? 1000 : 1);
  }
  return Object.values(E);
}

// ---------- Escritura ----------
// La base guarda el CO en ppm, igual que en la red oficial.
const enBase = (k, v) => v === null ? null : k === 'co' ? v / 1000 : v;
const CIUDAD = 'Mexico City';

// Copia el ozono de la hora de weighted_readings a air_quality_index en las estaciones oficiales. Lo hacía el código anterior y no se ve
// desde aquí si la función del SIMAT ya lo escribe; se puede quitar cuando se revise esa función.
const ozonoOficial = (connection, cierre) => { const { fecha, hora } = aLocal(cierre); return connection.execute(`
  UPDATE air_quality_index a JOIN weighted_readings w ON w.station_id = a.station_id AND w.reading_date = a.reading_date AND w.reading_hour = a.reading_hour
  SET a.o3_value = w.hourly_value
  WHERE w.parameter_id = 'o3' AND w.hourly_value IS NOT NULL AND a.station_id NOT LIKE 'SMAA%' AND a.reading_date = ? AND a.reading_hour = ?`, [fecha, hora]); };

// Un equipo nuevo se da de alta aquí, con los mismos datos que tienen 004 y 007 en `stations`.
async function guarda(connection, e, estacion, r) {
  await connection.beginTransaction();
  try {
    if (estacion) await connection.execute('UPDATE stations SET latitude = ?, longitude = ?, city = ?, placement = ? WHERE station_id = ?', [e.lugar.lat, e.lugar.lon, CIUDAD, 'outdoor', e.id]);
    else await connection.execute(`INSERT INTO stations (station_id, station_name, city, placement, latitude, longitude, monitor_type, token, active) VALUES (?, ?, ?, 'outdoor', ?, ?, 'SMAA', 'CUSTOM_ENDPOINT', 1)`,
      [e.id, 'Smability Station ' + e.id.slice(5), CIUDAD, e.lugar.lat, e.lugar.lon]);
    for (const f of r.filas) {
      for (const k of Object.keys(CAMPO)) {
        const v = enBase(k, f.valor[k]), crudo = enBase(k, f.crudo[k]); if (crudo === null) continue;
        // raw_value conserva lo medido aunque el valor publicado quede en blanco.
        await connection.execute(`
          INSERT INTO readings (station_id, parameter_id, reading_date, reading_hour, local_hour, value, raw_value, status, city, placement, device_source, date_imported)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'outdoor', 'smability', CURRENT_TIMESTAMP)
          ON DUPLICATE KEY UPDATE value = VALUES(value), raw_value = VALUES(raw_value), local_hour = VALUES(local_hour), status = VALUES(status), city = VALUES(city), placement = VALUES(placement), device_source = VALUES(device_source), date_imported = CURRENT_TIMESTAMP`,
        [e.id, k, f.fecha, f.hora, f.hora, v, String(crudo), v === null ? 'Invalid' : 'Valid', CIUDAD]);
        const pm = k === 'pm25' ? f.pm25_12h : k === 'pm10' ? f.pm10_12h : null, ocho = k === 'co' ? enBase('co', f.co_8h) : null;
        await connection.execute(`
          INSERT INTO weighted_readings (station_id, parameter_id, reading_date, reading_hour, hourly_value, weighted_value, avg_8hr_value, city, placement, device_source)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'outdoor', 'smability')
          ON DUPLICATE KEY UPDATE hourly_value = VALUES(hourly_value), weighted_value = VALUES(weighted_value), avg_8hr_value = VALUES(avg_8hr_value), city = VALUES(city), placement = VALUES(placement), device_source = 'smability', last_updated = CURRENT_TIMESTAMP`,
        [e.id, k, f.fecha, f.hora, v, pm, ocho, CIUDAD]);
      }
      const [ya] = await connection.execute('SELECT station_id FROM air_quality_index WHERE station_id = ? AND reading_date = ? AND reading_hour = ?', [e.id, f.fecha, f.hora]);
      if (!ya.length) await connection.execute('INSERT INTO air_quality_index (station_id, reading_date, reading_hour) VALUES (?, ?, ?)', [e.id, f.fecha, f.hora]);
      // Las columnas de PM llevan el promedio de 12 h, igual que en la red oficial. Los null también se escriben.
      const campos = { pm25_value: f.pm25_12h, pm10_value: f.pm10_12h, o3_value: f.valor.o3, no2_value: f.valor.no2, co_value: enBase('co', f.valor.co), co_8hr_value: enBase('co', f.co_8h) };
      if (f.ias) Object.assign(campos, { ias_numeric_value: f.ias.n, dominant_pollutant: f.ias.contaminante, dominant_value: enBase(f.ias.contaminante, f.ias.valor), category: f.ias.categoria, risk_level: f.ias.riesgo, color_name: f.ias.color });
      await connection.execute(`UPDATE air_quality_index SET ${Object.keys(campos).map(c => c + ' = ?').join(', ')} WHERE station_id = ? AND reading_date = ? AND reading_hour = ?`, [...Object.values(campos), e.id, f.fecha, f.hora]);
    }
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; }
}

// Lo que la escritura necesita de la base y no se ve desde el código. Da la lista de lo que falta; vacía si todo está bien.
const PIDE = {
  stations: ['station_id', 'station_name', 'city', 'placement', 'latitude', 'longitude', 'monitor_type', 'token', 'active'],
  readings: ['value?', 'raw_value', 'status', 'local_hour'],
  weighted_readings: ['hourly_value?', 'weighted_value?', 'avg_8hr_value?'],
  air_quality_index: ['pm25_value?', 'pm10_value?', 'o3_value?', 'no2_value?', 'co_value?', 'co_8hr_value?', 'ias_numeric_value', 'dominant_pollutant', 'dominant_value', 'category', 'risk_level', 'color_name']
};
async function revisaBase(connection) {
  const [filas] = await connection.execute(`SELECT TABLE_NAME AS t, COLUMN_NAME AS c, IS_NULLABLE AS n, COLUMN_TYPE AS tipo, COLUMN_DEFAULT AS d FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('stations', 'readings', 'weighted_readings', 'air_quality_index')`);
  const C = Object.fromEntries(filas.map(f => [f.t + '.' + f.c, f])), falta = [];
  for (const [t, cols] of Object.entries(PIDE)) for (const x of cols) {
    const c = t + '.' + x.replace('?', ''), f = C[c];
    if (!f) falta.push(c + ' no existe'); else if (x.endsWith('?') && f.n !== 'YES') falta.push(c + ' no acepta vacíos');
  }
  const e = C['readings.status']; if (e && /^enum/i.test(String(e.tipo)) && !/'invalid'/i.test(String(e.tipo))) falta.push("readings.status no acepta 'Invalid'");
  // Columnas obligatorias que el alta de un equipo nuevo no llena. Solo avisa: los equipos ya dados de alta siguen.
  const alta = filas.filter(f => f.t === 'stations' && f.n === 'NO' && f.d === null && !PIDE.stations.includes(f.c)).map(f => f.c);
  return { falta, alta };
}

// Una corrida. `pide` recibe 'latest&deviceID=...' y da el JSON. Con `simular` no escribe nada y solo informa.
async function sincroniza(connection, { pide, ahora = Date.now(), simular = false }) {
  const cierre = Math.floor(ahora / 3600000), equipos = await leeEquipos(pide);
  if (!equipos.some(e => !e.error)) throw new Error('La API SMAA no entregó equipos');
  // Hora por hora, para que lo medido en interiores tampoco cuente en los promedios cuando el equipo sale a la calle.
  // Si en la última hora no se puede saber, vale lo último que se supo.
  const enArea = equipos.filter(e => e.lugar && dentro(e.lugar)), adentro = {};
  for (const e of enArea) e.cerrado = new Set();
  for (let h = cierre - HORAS - 12; h <= cierre; h++) for (const [id, si] of Object.entries(interiores(enArea, h))) { adentro[id] = si; if (si) enArea.find(e => e.id === id).cerrado.add(h); }
  let oficiales = [], aviso = null;
  try { oficiales = await leeOficiales(connection, cierre); } catch (error) { aviso = error.message; }
  if (!oficiales.length) console.warn('Sin horas de la red oficial: no se puede revisar si un gas está fuera de rango.', aviso || '');
  const [filas] = await connection.execute(`SELECT station_id, placement, active FROM stations WHERE station_id LIKE 'SMAA%'`);
  const base = Object.fromEntries(filas.map(f => [f.station_id, f])), informe = { cierre: aLocal(cierre), simular, oficiales: oficiales.length, equipos: {} };
  const { falta, alta } = await revisaBase(connection); informe.base = falta; if (alta.length) informe.altaIncompleta = alta;
  if (informe.base.length && !simular) { console.error('La base no tiene lo necesario; no se guarda nada:', informe.base.join('; ')); throw new Error('Base sin preparar: ' + informe.base.join('; ')); }
  if (!simular) await ozonoOficial(connection, cierre).catch(error => console.error('No se copió el ozono oficial', error));
  for (const e of equipos) {
    const est = base[e.id], apagado = est && est.active !== null && Number(est.active) === 0;
    const razon = e.error ? 'error de la API: ' + e.error : apagado ? 'apagado en la tabla stations' : motivoEquipo({
      ...e, interior: adentro[e.id] ?? est?.placement === 'indoor', conDatos: serie(e.horas, 'pm25', cierre).filter(hay).length });
    if (razon) { informe.equipos[e.id] = { publica: false, razon }; continue; }
    const r = calcula(e, oficiales, cierre), u = r.filas[r.filas.length - 1];
    informe.equipos[e.id] = { publica: true, lugar: e.lugar, nuevo: !est, enBlanco: r.motivos, antes: r.antes, referencias: r.referencias, ultima: u && { fecha: u.fecha, hora: u.hora, ...u.valor, pm25_12h: u.pm25_12h, pm10_12h: u.pm10_12h, ias: u.ias } };
    if (!simular) try { await guarda(connection, e, est, r); } catch (error) { console.error('No se guardó', e.id, error); informe.equipos[e.id] = { publica: false, razon: 'error al guardar: ' + error.message }; }
  }
  console.log('Red SMAA:', JSON.stringify(informe));
  return informe;
}

module.exports = { API, ES_SMAA, AREA, ubicacion, porHora, interiores, motivoEquipo, motivoGas, referencia, calcula, aLocal, deLocal, sincroniza };
