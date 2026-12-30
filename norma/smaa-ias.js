/*!
 * smaa-ias.js — Promedios entre puntos e Índice AIRE Y SALUD (IAS) para recorridos SMAA.
 *
 * Fuente oficial de los cortes:
 *   NOM-172-SEMARNAT-2023 "Lineamientos para la obtención y comunicación del Índice de
 *   Calidad del Aire y Riesgos a la Salud", DOF 25-ene-2024 (sustituye a la NOM-172-SEMARNAT-2019).
 *   https://sinaica.inecc.gob.mx/archivo/noms/NOM-172-SEMARNAT-2023-Indice-AIRE-y-SALUD.pdf
 *   Tablas 4 a 9. Para PM10 y PM2.5 se usan los intervalos "A partir de enero de 2026".
 *
 * Uso en navegador:  <script src="smaa-ias.js"></script>  ->  window.SMAAIAS
 * Uso en Node:       const SMAAIAS = require('./smaa-ias.js')
 *
 * SUPUESTOS (marcados con [SUPUESTO] en el código):
 *  1. La NOM está pensada para estaciones fijas con promedios de 1 h, 8 h o 12 h. En un
 *     recorrido móvil se aplica el mismo corte a cada tramo (valor instantáneo promediado
 *     entre dos puntos). Es un IAS "indicativo" de exposición, no un IAS oficial.
 *  2. Unidades del SMAA (confirmadas por Octavio): PM en µg/m³; o3, no2, so2, co y h2s en ppb;
 *     nh3 en ppm; ch4 en %. Se pueden cambiar con opts.units. Para el IAS todo se convierte
 *     a las unidades de la NOM (ppm para gases).
 *  3. Un valor igual al límite superior de una banda pertenece a esa banda (la NOM usa
 *     "> a" con límite superior cerrado).
 *  4. Solo PM2.5, PM10, O3, NO2, SO2 y CO entran al IAS (los que cubre la NOM).
 *     h2s, nh3, ch4, ruido, temperatura y humedad se reportan solo como concentración/valor.
 *  5. Un valor 0 exacto en un gas se trata como "sin sensor / sin lectura" y no participa
 *     en el IAS (opts.zeroIsMissing, por defecto true para gases).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SMAAIAS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- Categorías oficiales (NOM-172-SEMARNAT-2023, colores RGB de la norma) ----------
  var CATEGORIES = [
    { level: 1, key: 'buena',       label: 'Buena',               color: '#00E400', risk: 'Bajo',       advice: 'Disfruta las actividades al aire libre.' },
    { level: 2, key: 'aceptable',   label: 'Aceptable',           color: '#FFFF00', risk: 'Moderado',   advice: 'Disfruta las actividades al aire libre. Personas mayores de 60 años o con enfermedades cardiovasculares o respiratorias: reduzcan las actividades físicas vigorosas.' },
    { level: 3, key: 'mala',        label: 'Mala',                color: '#FF7E00', risk: 'Alto',       advice: 'Es posible realizar actividades al aire libre. Personas sensibles: reduzcan las actividades físicas vigorosas.' },
    { level: 4, key: 'muy_mala',    label: 'Muy mala',            color: '#FF0000', risk: 'Muy alto',   advice: 'Reduce las actividades físicas al aire libre y, de preferencia, hazlas en interiores. Evita la actividad vigorosa o prolongada al aire libre.' },
    { level: 5, key: 'ext_mala',    label: 'Extremadamente mala', color: '#8F3F97', risk: 'Extremadamente alto',    advice: 'Permanece en interiores y reprograma actividades al aire libre.' }
  ];

  // Tabla 12 de la norma, resumida: [a quién, mensaje] por categoría.
  var ENF = 'Con enfermedades cardiovasculares o respiratorias, o más de 60 años', MEN = 'Menores de 12 años y personas gestantes', GEN = 'Población en general';
  var MED = ' Si presentas síntomas o molestias, busca el consejo de tu médico.';
  var MESSAGES = [
    [['Todas las personas', 'Disfruta las actividades al aire libre.']],
    [[ENF, 'Reduce las actividades físicas vigorosas al aire libre. Trotar suave, caminar rápido o moverte en bicicleta es posible.' + MED],
     [MEN + ', y población en general', 'Disfruta las actividades al aire libre.']],
    [[ENF, 'Reduce las actividades físicas al aire libre, tanto las vigorosas como trotar suave, caminar rápido o moverte en bicicleta.' + MED],
     [MEN, 'Reduce las actividades físicas vigorosas al aire libre. En las demás, aumenta los descansos. Con síntomas respiratorios o cardiacos, suspende la actividad y acude a tu médico.'],
     [GEN, 'Es posible realizar actividades al aire libre. Con tos o falta de aire, toma más descansos y haz actividades menos vigorosas.']],
    [[ENF, 'Evita las actividades físicas vigorosas y moderadas, y el tiempo al aire libre. En interiores sin humo de tabaco es posible hacer actividad física.' + MED],
     [MEN + ', y población en general', 'Reduce las actividades físicas al aire libre y, de preferencia, hazlas en interiores sin humo de tabaco. Evita la actividad vigorosa o prolongada al aire libre.']],
    [['Todas las personas', 'Permanece en espacios interiores, donde puedes hacer actividad física, y reprograma tus actividades al aire libre. Con síntomas respiratorios o cardiacos, acude al médico.']]
  ];

  // Límites superiores de las bandas 1..4 (la 5 es "mayor que" el último).
  // decimals = regla de redondeo de la NOM (5.2.4).
  var BREAKPOINTS = {
    pm25: { label: 'PM2.5', unit: 'µg/m³', avg: 'Promedio móvil ponderado 12 h', decimals: 0, upper: [15, 25, 79, 130] },
    pm10: { label: 'PM10',  unit: 'µg/m³', avg: 'Promedio móvil ponderado 12 h', decimals: 0, upper: [45, 50, 132, 213] },
    o3:   { label: 'O₃',    unit: 'ppm',   avg: 'Promedio horario',              decimals: 3, upper: [0.058, 0.090, 0.135, 0.175] },
    no2:  { label: 'NO₂',   unit: 'ppm',   avg: 'Promedio horario',              decimals: 3, upper: [0.053, 0.106, 0.160, 0.213] },
    so2:  { label: 'SO₂',   unit: 'ppm',   avg: 'Promedio horario',              decimals: 3, upper: [0.035, 0.075, 0.185, 0.304] },
    co:   { label: 'CO',    unit: 'ppm',   avg: 'Promedio móvil 8 h',            decimals: 2, upper: [5.00, 9.00, 12.00, 16.00] }
  };

  // Intervalos de PM vigentes en otras fechas (por si se analizan datos históricos).
  var PM_HISTORIC = {
    vigor_2024: { pm25: [15, 41, 79, 130], pm10: [45, 70, 132, 213] }, // al entrar en vigor
    ene_2024:   { pm25: [15, 33, 79, 130], pm10: [45, 60, 132, 213] },
    ene_2026:   { pm25: [15, 25, 79, 130], pm10: [45, 50, 132, 213] }
  };

  var SUPPORT_VARS = ['temperature', 'humidity', 'noise', 'h2s', 'nh3', 'ch4'];
  var DEFAULT_UNITS = { pm25: 'ugm3', pm10: 'ugm3', o3: 'ppb', no2: 'ppb', so2: 'ppb', co: 'ppb' }; // [SUPUESTO 2]
  // Unidades de despliegue (como las manda el sensor).
  var DISPLAY_UNITS = { pm25: 'µg/m³', pm10: 'µg/m³', o3: 'ppb', no2: 'ppb', so2: 'ppb', co: 'ppb',
                        h2s: 'ppb', nh3: 'ppm', ch4: '%', temperature: '°C', humidity: '%', noise: 'dB' };
  var GASES = ['o3', 'no2', 'so2', 'co'];

  // ---------- Utilidades ----------
  function roundNom(v, d) { var f = Math.pow(10, d); return Math.round((v + 1e-12) * f) / f; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function toRad(x) { return x * Math.PI / 180; }

  /** Distancia en metros entre dos coordenadas (fórmula de haversine). */
  function haversine(a, b) {
    var R = 6371008.8, dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  /** Convierte un valor de la unidad del sensor a la unidad de la NOM. */
  function toNomUnit(pollutant, value, units) {
    var u = (units || DEFAULT_UNITS)[pollutant];
    if (!isNum(value)) return null;
    if (pollutant === 'pm25' || pollutant === 'pm10') return u === 'mgm3' ? value * 1000 : value;
    if (u === 'ppb') return value / 1000;
    return value; // ppm
  }

  // ---------- IAS por contaminante ----------
  /**
   * Devuelve la categoría IAS de una concentración ya en unidades de la NOM.
   * @param {string} pollutant  pm25 | pm10 | o3 | no2 | so2 | co
   * @param {number} conc
   * @param {object} [opts] { pmPeriod: 'ene_2026' | 'ene_2024' | 'vigor_2024' }
   */
  function iasFor(pollutant, conc, opts) {
    var bp = BREAKPOINTS[pollutant];
    if (!bp || !isNum(conc) || conc < 0) return null;
    var upper = bp.upper;
    if (opts && opts.pmPeriod && PM_HISTORIC[opts.pmPeriod] && PM_HISTORIC[opts.pmPeriod][pollutant]) {
      upper = PM_HISTORIC[opts.pmPeriod][pollutant];
    }
    var c = roundNom(conc, bp.decimals);
    var idx = 4;
    for (var i = 0; i < upper.length; i++) { if (c <= upper[i]) { idx = i; break; } } // [SUPUESTO 3]
    var cat = CATEGORIES[idx];
    // Posición relativa dentro de la banda (0..1): útil para colorear gradientes o el visor 3D.
    var lo = idx === 0 ? 0 : upper[idx - 1];
    var hi = idx < 4 ? upper[idx] : upper[3] * 1.5;
    return {
      pollutant: pollutant, label: bp.label, unit: bp.unit, concentration: c,
      level: cat.level, category: cat.label, key: cat.key, color: cat.color, risk: cat.risk,
      advice: cat.advice, fraction: Math.min(1, (c - lo) / (hi - lo))
    };
  }

  /**
   * IAS definitivo: el contaminante con la peor categoría. En empate gana el que está
   * más arriba dentro de su banda (fraction), para que el "responsable" sea estable.
   * @param {object} concentrations  { pm25: 30, o3: 0.07, ... } en unidades NOM
   */
  function iasDefinitive(concentrations, opts) {
    var per = {}, worst = null;
    Object.keys(BREAKPOINTS).forEach(function (p) {
      var r = iasFor(p, concentrations[p], opts);
      if (!r) return;
      per[p] = r;
      if (!worst || r.level > worst.level || (r.level === worst.level && r.fraction > worst.fraction)) worst = r;
    });
    return {
      perPollutant: per,
      level: worst ? worst.level : null,
      category: worst ? worst.category : 'Sin datos',
      color: worst ? worst.color : '#FFFFFF', // la NOM usa blanco para "sin datos"
      risk: worst ? worst.risk : null,
      advice: worst ? worst.advice : null,
      responsible: worst ? worst.pollutant : null
    };
  }

  // ---------- Normalización de registros SMAA ----------
  /**
   * Convierte la respuesta de la API SMAA (o su arreglo data) a puntos ordenados por tiempo.
   * La API entrega el más reciente primero y gps como "lat,lon".
   * @param {object|Array} apiResponse
   * @param {object} [opts] { mobileOnly: true, units, zeroIsMissing: true }
   */
  function normalize(apiResponse, opts) {
    opts = opts || {};
    var mobileOnly = opts.mobileOnly !== false;
    var zeroIsMissing = opts.zeroIsMissing !== false;
    var rows = Array.isArray(apiResponse) ? apiResponse : (apiResponse && apiResponse.data) || [];
    var pts = [];
    rows.forEach(function (r) {
      if (mobileOnly && r.mode !== 1) return;
      var lat = null, lon = null;
      if (typeof r.gps === 'string' && r.gps.indexOf(',') > 0) {
        var p = r.gps.split(','); lat = parseFloat(p[0]); lon = parseFloat(p[1]);
      } else if (r.gps && isNum(r.gps.lat)) { lat = r.gps.lat; lon = r.gps.lon != null ? r.gps.lon : r.gps.lng; }
      else if (isNum(r.lat)) { lat = r.lat; lon = isNum(r.lon) ? r.lon : r.lng; }
      if (!isNum(lat) || !isNum(lon) || (lat === 0 && lon === 0)) { if (mobileOnly) return; lat = lon = null; }

      var raw = {}, nom = {};
      Object.keys(BREAKPOINTS).forEach(function (k) {
        var v = r[k];
        if (!isNum(v) || (zeroIsMissing && GASES.indexOf(k) >= 0 && v === 0)) v = null; // [SUPUESTO 5]
        raw[k] = v;
        nom[k] = toNomUnit(k, v, opts.units);
      });
      SUPPORT_VARS.forEach(function (k) { raw[k] = isNum(r[k]) ? r[k] : null; });
      pts.push({ t: (r.timestamp || r.receivedAt) * 1000, lat: lat, lon: lon, raw: raw, nom: nom });
    });
    pts.sort(function (a, b) { return a.t - b.t; });
    // Quita duplicados exactos de timestamp.
    return pts.filter(function (p, i) { return i === 0 || p.t !== pts[i - 1].t; });
  }

  function mean2(a, b) {
    if (isNum(a) && isNum(b)) return (a + b) / 2;
    return isNum(a) ? a : (isNum(b) ? b : null);
  }

  // ---------- Ventana móvil (p. ej. últimos 5 min) ----------
  /**
   * Agrega a cada punto `rolling`: promedio de todas las lecturas dentro de los últimos
   * `windowMin` minutos (incluida la propia), su versión en unidades NOM y su IAS.
   * Suaviza picos aislados del sensor; es la misma idea que los promedios de la NOM pero
   * con una ventana corta adecuada a un recorrido. Un hueco > maxGapSec reinicia la ventana.
   * @param {Array} points  salida de normalize() (ordenada por tiempo)
   * @param {object} [opts] { windowMin: 5, maxGapSec: 600, pmPeriod }
   */
  function rollingWindow(points, opts) {
    opts = opts || {};
    var W = (opts.windowMin || 5) * 60000, maxGap = (opts.maxGapSec || 600) * 1000;
    var vars = Object.keys(BREAKPOINTS).concat(SUPPORT_VARS), start = 0;
    for (var i = 0; i < points.length; i++) {
      if (i > 0 && points[i].t - points[i - 1].t > maxGap) start = i;
      while (points[i].t - points[start].t > W) start++;
      var raw = {}, nom = {};
      vars.forEach(function (k) {
        var sum = 0, n = 0, sumN = 0, nN = 0;
        for (var j = start; j <= i; j++) {
          var v = points[j].raw[k]; if (isNum(v)) { sum += v; n++; }
          if (BREAKPOINTS[k]) { var w = points[j].nom[k]; if (isNum(w)) { sumN += w; nN++; } }
        }
        raw[k] = n ? sum / n : null;
        if (BREAKPOINTS[k]) nom[k] = nN ? sumN / nN : null;
      });
      points[i].rolling = { samples: i - start + 1, spanSec: (points[i].t - points[start].t) / 1000,
                            avg: raw, avgNom: nom, ias: iasDefinitive(nom, opts) };
    }
    return points;
  }

  // ---------- Promedios entre puntos (tramos) ----------
  /**
   * Para cada par de puntos consecutivos crea un tramo con:
   *  - promedio de cada contaminante y variable de soporte (media de los dos extremos)
   *  - distancia, duración, velocidad, punto medio
   *  - IAS por contaminante e IAS definitivo del tramo
   * @param {Array} points  salida de normalize()
   * @param {object} [opts] { maxGapSec: 600, pmPeriod }
   */
  function segments(points, opts) {
    opts = opts || {};
    var maxGap = (opts.maxGapSec || 600) * 1000;
    var out = [];
    for (var i = 1; i < points.length; i++) {
      var a = points[i - 1], b = points[i];
      var dt = b.t - a.t;
      if (dt <= 0 || dt > maxGap) continue; // un hueco largo corta el recorrido
      var dist = (a.lat != null && b.lat != null) ? haversine(a, b) : 0;
      var avgRaw = {}, avgNom = {};
      Object.keys(BREAKPOINTS).forEach(function (k) {
        avgRaw[k] = mean2(a.raw[k], b.raw[k]);
        avgNom[k] = mean2(a.nom[k], b.nom[k]);
      });
      SUPPORT_VARS.forEach(function (k) { avgRaw[k] = mean2(a.raw[k], b.raw[k]); });
      out.push({
        index: out.length, from: a, to: b,
        tStart: a.t, tEnd: b.t, durationSec: dt / 1000,
        distanceM: dist, speedKmh: dist / (dt / 1000) * 3.6,
        mid: a.lat != null && b.lat != null ? { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 } : null,
        avg: avgRaw, avgNom: avgNom,
        ias: iasDefinitive(avgNom, opts),
        rolling: (a.rolling && b.rolling) ? (function () {
          var r = {}, rn = {};
          Object.keys(a.rolling.avg).forEach(function (k) { r[k] = mean2(a.rolling.avg[k], b.rolling.avg[k]); });
          Object.keys(BREAKPOINTS).forEach(function (k) { rn[k] = mean2(a.rolling.avgNom[k], b.rolling.avgNom[k]); });
          return { avg: r, avgNom: rn, ias: iasDefinitive(rn, opts) };
        })() : null
      });
    }
    return out;
  }

  // ---------- Resumen del recorrido ----------
  /**
   * Promedio del recorrido ponderado por tiempo de cada tramo (por defecto) o por distancia.
   * @param {Array} segs  salida de segments()
   * @param {object} [opts] { weightBy: 'time' | 'distance', pmPeriod }
   */
  function summarize(segs, opts) {
    opts = opts || {};
    var byDist = opts.weightBy === 'distance';
    var vars = Object.keys(BREAKPOINTS).concat(SUPPORT_VARS);
    var sum = {}, w = {}, min = {}, max = {}, nomSum = {}, nomW = {};
    var totalDist = 0, totalTime = 0, timeInLevel = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    segs.forEach(function (s) {
      var weight = byDist ? s.distanceM : s.durationSec;
      totalDist += s.distanceM; totalTime += s.durationSec;
      if (s.ias.level) timeInLevel[s.ias.level] += s.durationSec;
      vars.forEach(function (k) {
        var v = s.avg[k]; if (!isNum(v)) return;
        sum[k] = (sum[k] || 0) + v * weight; w[k] = (w[k] || 0) + weight;
        min[k] = min[k] == null ? v : Math.min(min[k], v);
        max[k] = max[k] == null ? v : Math.max(max[k], v);
      });
      Object.keys(BREAKPOINTS).forEach(function (k) {
        var v = s.avgNom[k]; if (!isNum(v)) return;
        nomSum[k] = (nomSum[k] || 0) + v * weight; nomW[k] = (nomW[k] || 0) + weight;
      });
    });
    var mean = {}, meanNom = {};
    vars.forEach(function (k) { mean[k] = w[k] ? sum[k] / w[k] : null; });
    Object.keys(BREAKPOINTS).forEach(function (k) { meanNom[k] = nomW[k] ? nomSum[k] / nomW[k] : null; });
    var worstSeg = segs.reduce(function (m, s) { return (!m || (s.ias.level || 0) > (m.ias.level || 0)) ? s : m; }, null);
    return {
      segments: segs.length, distanceM: totalDist, durationSec: totalTime,
      avgSpeedKmh: totalTime ? totalDist / totalTime * 3.6 : 0,
      mean: mean, min: min, max: max,
      ias: iasDefinitive(meanNom, opts),       // IAS del recorrido completo (con el promedio)
      worstSegment: worstSeg,                  // peor tramo (pico)
      timeInLevelSec: timeInLevel              // exposición: segundos en cada categoría
    };
  }

  /** Atajo: respuesta de la API -> { points (con .rolling), segments (con .ias y .rolling.ias), summary }. */
  function analyze(apiResponse, opts) {
    var pts = normalize(apiResponse, opts);
    rollingWindow(pts, opts);
    var segs = segments(pts, opts);
    return { points: pts, segments: segs, summary: summarize(segs, opts) };
  }

  /** Convierte tramos a GeoJSON (LineString por tramo) listo para Mapbox. */
  function toGeoJSON(segs) {
    return {
      type: 'FeatureCollection',
      features: segs.filter(function (s) { return s.mid; }).map(function (s) {
        var props = { index: s.index, ias_level: s.ias.level, ias_category: s.ias.category,
                      ias_color: s.ias.color, ias_responsible: s.ias.responsible,
                      distance_m: s.distanceM, duration_s: s.durationSec };
        Object.keys(s.avg).forEach(function (k) { props[k] = s.avg[k]; });
        if (s.rolling) {
          props.roll_ias_level = s.rolling.ias.level; props.roll_ias_category = s.rolling.ias.category;
          props.roll_ias_color = s.rolling.ias.color; props.roll_ias_responsible = s.rolling.ias.responsible;
          Object.keys(s.rolling.avg).forEach(function (k) { props['roll_' + k] = s.rolling.avg[k]; });
        }
        return { type: 'Feature', properties: props, geometry: { type: 'LineString',
          coordinates: [[s.from.lon, s.from.lat], [s.to.lon, s.to.lat]] } };
      })
    };
  }

  return {
    SOURCE: 'NOM-172-SEMARNAT-2023 (DOF 25-ene-2024), Tablas 4-9; PM: intervalos a partir de enero de 2026',
    CATEGORIES: CATEGORIES, MESSAGES: MESSAGES, BREAKPOINTS: BREAKPOINTS, PM_HISTORIC: PM_HISTORIC,
    DEFAULT_UNITS: DEFAULT_UNITS, DISPLAY_UNITS: DISPLAY_UNITS, SUPPORT_VARS: SUPPORT_VARS,
    haversine: haversine, toNomUnit: toNomUnit, iasFor: iasFor, iasDefinitive: iasDefinitive,
    normalize: normalize, rollingWindow: rollingWindow, segments: segments, summarize: summarize, analyze: analyze, toGeoJSON: toGeoJSON
  };
});
