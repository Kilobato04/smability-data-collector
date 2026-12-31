const test = require('node:test'), assert = require('node:assert');
const R = require('../red-smaa.js'), IAS = require('../norma/ias.js');
const D = require('./datos/29-dic.json');   // 72 h reales de los equipos y 36 h de la red oficial; coordenadas redondeadas
console.log = console.warn = console.error = () => {};

const copia = () => JSON.parse(JSON.stringify(D));
const pide = O => async a => { const id = (a.match(/deviceID=(\w+)/) || [])[1];
  return a.startsWith('devices') ? { devices: O.devices.map(deviceID => ({ deviceID, last_seen_seconds: O.smaa[deviceID].latest.last_seen_seconds })) } : a.startsWith('latest') ? { data: O.smaa[id].latest } : { data: O.smaa[id].h }; };
const COLS = { stations: 'station_id station_name city placement latitude longitude monitor_type token active', readings: 'value raw_value status local_hour', weighted_readings: 'hourly_value weighted_value avg_8hr_value',
  air_quality_index: 'pm25_value pm10_value o3_value no2_value co_value co_8hr_value ias_numeric_value dominant_pollutant dominant_value category risk_level color_name' };
function base(O, { estaciones = [{ station_id: 'SMAA_004', placement: 'outdoor', active: 1 }, { station_id: 'SMAA_007', placement: 'outdoor', active: 1 }], sinVacios } = {}) {
  const escrito = [];
  return { escrito, beginTransaction() {}, commit() {}, rollback() {}, async execute(sql, v) {
    if (/INFORMATION_SCHEMA/.test(sql)) return [Object.entries(COLS).flatMap(([t, c]) => c.split(' ').map(x => ({ t, c: x, n: t + '.' + x === sinVacios ? 'NO' : 'YES', tipo: 'x' })))];
    if (/FROM readings r JOIN/.test(sql)) return [O.oficiales.flatMap(o => o.filas.map(([t, k, value]) => ({ station_id: o.id, parameter_id: k, fecha: t.slice(0, 10), hora: +t.slice(11, 13), value, latitude: o.lat, longitude: o.lon })))];
    if (/FROM stations/.test(sql)) return [estaciones];
    if (/^\s*(INSERT|UPDATE)/.test(sql)) { assert.strictEqual((sql.match(/\?/g) || []).length, v.length); assert.ok(!v.includes(undefined)); escrito.push([sql, v]); }
    return [[]];
  } };
}
const corre = (O = copia(), op, simular = true) => { const c = base(O, op); return R.sincroniza(c, { pide: pide(O), ahora: O.ahora, simular }).then(i => ({ i, c })); };

test('equipos que entran y los que quedan fuera, con su motivo', async () => {
  const { i: { equipos: E } } = await corre();
  assert.deepStrictEqual(Object.keys(E).filter(k => E[k].publica).sort(), ['SMAA_004', 'SMAA_007', 'SMAA_009']);
  assert.strictEqual(E.SMAA_010.razon, 'en interiores');
  assert.strictEqual(E.SMAA_017.razon, 'sin señal');
  for (const k of ['SMAA_001', 'SMAA_005', 'SMAA_006', 'SMAA_011']) assert.strictEqual(E[k].razon, 'fuera del área del modelo');
});
test('gases en blanco: NO2 de 009, CO de 007 y los que siempre dan 0', async () => {
  const { i: { equipos: E } } = await corre();
  assert.match(E.SMAA_009.enBlanco.no2, /fuera de rango/); assert.strictEqual(E.SMAA_009.ultima.no2, null);
  assert.match(E.SMAA_007.enBlanco.co, /fuera de rango/);
  assert.strictEqual(E.SMAA_009.enBlanco.o3, 'siempre en 0'); assert.strictEqual(E.SMAA_004.enBlanco.co, 'siempre en 0');
  for (const k of ['SMAA_004', 'SMAA_007']) for (const g of ['o3', 'pm10', 'pm25']) assert.ok(!(g in E[k].enBlanco), k + ' ' + g);
});
test('un gas calibrado vuelve solo', async () => {
  const O = copia(), h = O.smaa.SMAA_009.h; for (const r of h.slice(-20)) r.no2_avg = 30;
  const { i } = await corre(O); assert.strictEqual(i.equipos.SMAA_009.enBlanco.no2, undefined); assert.strictEqual(i.equipos.SMAA_009.ultima.no2, 30);
});
test('si un equipo se muda, su ubicación cambia y decide si entra', async () => {
  const O = copia(); O.smaa.SMAA_004.latest.fixed_gps = '19.500000,-99.100000'; O.smaa.SMAA_007.latest.fixed_gps = '2.95,-76.70';
  const { i, c } = await corre(O, {}, false);
  assert.deepStrictEqual(c.escrito.find(([s, v]) => /UPDATE stations/.test(s) && v.includes('SMAA_004'))[1].slice(0, 2), [19.5, -99.1]);
  assert.strictEqual(i.equipos.SMAA_007.razon, 'fuera del área del modelo');
  assert.ok(!c.escrito.some(([, v]) => v.includes('SMAA_007')));
});
test('un equipo en recorrido no entra; al volver a modo fijo, sí', async () => {
  const O = copia(); O.smaa.SMAA_004.latest.mode = 1; assert.strictEqual((await corre(O)).i.equipos.SMAA_004.razon, 'en modo móvil');
  O.smaa.SMAA_004.latest.mode = 0; assert.ok((await corre(O)).i.equipos.SMAA_004.publica);
});
test('al salir de interiores entra, sin arrastrar lo que midió adentro', async () => {
  const O = copia(), calle = Object.fromEntries(O.smaa.SMAA_007.h.map(r => [r.hour_timestamp_utc, r])), n = 3;
  for (const r of O.smaa.SMAA_010.h.slice(-n)) for (const k of ['temperature_avg', 'humidity_avg']) r[k] = calle[r.hour_timestamp_utc][k];
  const { i, c } = await corre(O, {}, false), L = c.escrito.filter(([s, v]) => /INTO readings/.test(s) && v[0] === 'SMAA_010' && v[1] === 'pm25');
  assert.ok(i.equipos.SMAA_010.publica); assert.strictEqual(L.filter(([, v]) => v[5] !== null).length, n); assert.ok(L.length > 20);
  const x = O.smaa.SMAA_010.h.slice(-n).reverse().map(r => Math.round(r.pm25_avg)), w = Math.max(.5, Math.round(Math.min(...x) / Math.max(...x) * 100) / 100);
  assert.ok(Math.abs(i.equipos.SMAA_010.ultima.pm25_12h - x.reduce((a, v, j) => a + v * w ** j, 0) / x.reduce((a, _, j) => a + w ** j, 0) * .694) < 1e-9);
});
test('se guarda lo medido y el vacío se escribe', async () => {
  const { c } = await corre(copia(), {}, false);
  const L = c.escrito.filter(([s, v]) => /INTO readings/.test(s) && v[0] === 'SMAA_009' && v[1] === 'no2'); assert.ok(L.length >= 23);
  // La muestra de la red oficial solo trae 36 h: antes de la 01:00 no hay 12 horas para comparar.
  assert.ok(L.filter(([, v]) => v[2] === '2026-12-29' && v[3] >= 1).every(([, v]) => v[5] === null && Number(v[6]) > 0 && v[7] === 'Invalid'));
  assert.ok(c.escrito.some(([s, v]) => /INTO stations/.test(s) && v[0] === 'SMAA_009'));
});
test('PM de 12 horas y ozono, comprobados a mano para 004', async () => {
  const { i } = await corre(), u = i.equipos.SMAA_004.ultima, v = D.smaa.SMAA_004.h.slice(-12).reverse().map(r => Math.round(r.pm10_avg + 1e-9));
  const w = Math.max(.5, Math.round(Math.min(...v) / Math.max(...v) * 100) / 100), s = v.reduce((a, x, n) => a + x * w ** n, 0) / v.reduce((a, _, n) => a + w ** n, 0) * .714;
  assert.ok(Math.abs(u.pm10_12h - s) < 1e-9); assert.notStrictEqual(u.pm10_12h, u.pm10);
  assert.strictEqual(u.o3, D.smaa.SMAA_004.h.at(-1).o3_avg);
});
test('horas faltantes: dejan de contar como cero y se piden 2 de las 3 recientes', () => {
  assert.ok(Math.abs(IAS.ponderado([40, 40, 40, ...Array(9).fill(null)], 'pm10') - 40 * .714) < 1e-9);
  assert.strictEqual(IAS.ponderado([40, null, null, ...Array(9).fill(40)], 'pm10'), null);
});
test('simular no escribe; apagado a mano se respeta; base sin preparar no guarda', async () => {
  assert.strictEqual((await corre()).c.escrito.length, 0);
  const { i } = await corre(copia(), { estaciones: [{ station_id: 'SMAA_004', active: 0 }] }); assert.strictEqual(i.equipos.SMAA_004.razon, 'apagado en la tabla stations');
  await assert.rejects(corre(copia(), { sinVacios: 'readings.value' }, false), /readings.value no acepta vacíos/);
});
test('sin red oficial sigue funcionando', async () => { const O = copia(); O.oficiales = []; const { i } = await corre(O); assert.strictEqual(i.oficiales, 0); assert.ok(i.equipos.SMAA_004.publica); });
test('IAS: PM10 con su propia tabla, sin huecos y con PM incluidas', () => {
  const f = (k, v) => IAS.indice((q, h) => q === k ? v : null, [k], 100);
  const a = f('pm10', 21.605 / .714); assert.strictEqual(a.categoria, 'Buena'); assert.ok(a.n >= 23 && a.n <= 25);
  assert.ok(f('o3', 58.5).n > 50); assert.strictEqual(f('co', 10000).categoria, 'Mala');
});
test('la segunda categoría se llama Aceptable, como en la norma y en la red oficial', async () => {
  const O = copia(); for (const r of O.smaa.SMAA_004.h) r.pm25_avg = 30;          // 30 × 0.694 = 20.8
  assert.strictEqual((await corre(O)).i.equipos.SMAA_004.ultima.ias.categoria, 'Aceptable');
});
test('el ozono alto de la tarde no se borra porque de noche el oficial baje a casi 0', () => {
  // SMAA_004 contra las 3 oficiales cercanas, 24 h al 30-dic 23:00. Con medianas daba 28 contra 7 y lo dejaba en blanco.
  const e = [18, 17, 15, 14, 13, 12, 12, 11, 11, 13, 19, 26, 36, 48, 65, 86, 89, 90, 90, 66, 53, 44, 34, 28];
  const o = [null, 2, 3, 3, 6, 3, 2, 2, 2, 5, 15, 30, 49, 63, 79, 90, 89.5, 93.5, 43, 44, 25, 7, 3, 7];
  assert.strictEqual(R.motivoGas(e, o, 20), null);
  // Solo con horas de la noche: 15 contra 3 ppb está dentro de lo que puede errar el sensor.
  assert.strictEqual(R.motivoGas(Array(24).fill(15), Array(24).fill(3), 20), null);
  assert.match(R.motivoGas(Array(24).fill(177), Array(24).fill(36), 20), /fuera de rango/);
  assert.match(R.motivoGas(Array(24).fill(75), Array(24).fill(690), 300), /fuera de rango/);
});
test('equipos nuevos en CDMX entran solos, sin tope ni altas a mano', async () => {
  const O = copia(), nuevos = ['SMAA_020', 'SMAA_030', 'SMAA_101', ...Array.from({ length: 60 }, (_, i) => 'SMAA_' + (200 + i))];
  nuevos.forEach((id, i) => { O.devices.push(id); O.smaa[id] = JSON.parse(JSON.stringify(O.smaa.SMAA_004)); O.smaa[id].latest.fixed_gps = `${19.25 + i * .008},-99.1${i % 10}`; });
  O.smaa.SMAA_030.latest.fixed_gps = '4.6,-74.1';                                // Bogotá
  const { i, c } = await corre(O, {}, false);
  for (const id of nuevos.filter(x => x !== 'SMAA_030')) assert.ok(i.equipos[id].publica && i.equipos[id].nuevo, id + ' ' + i.equipos[id].razon);
  assert.strictEqual(i.equipos.SMAA_030.razon, 'fuera del área del modelo');
  assert.deepStrictEqual(c.escrito.find(([s, v]) => /INTO stations/.test(s) && v[0] === 'SMAA_020')[1], ['SMAA_020', 'Smability Station 020', 'Mexico City', 19.25, -99.1]);
  assert.ok(c.escrito.some(([s, v]) => /INTO air_quality_index/.test(s) && v[0] === 'SMAA_101'));
});
test('un equipo en interiores con huecos sigue fuera', async () => {
  for (const n of [9, 14]) { const O = copia(); O.smaa.SMAA_010.h.slice(-n).forEach((r, j) => { if (j % 4) r.data_completeness = 20; }); assert.ok(!(await corre(O)).i.equipos.SMAA_010.publica, n + ' horas'); }
});
test('si un equipo falla al leerse, los demás se guardan', async () => {
  const O = copia(), p = pide(O), c = base(O), i = await R.sincroniza(c, { ahora: O.ahora, pide: a => a.includes('latest&deviceID=SMAA_004') ? Promise.reject(new Error('500')) : p(a) });
  assert.match(i.equipos.SMAA_004.razon, /error de la API/); assert.ok(i.equipos.SMAA_007.publica);
});
test('la función: guarda con cualquier evento, simular no escribe y un fallo responde 500', async () => {
  const M = require('module'), carga = M._load; let c = base(D), cae = false;
  M._load = function (r, ...a) {
    if (r === 'mysql2/promise') return { createConnection: async () => { if (cae) throw new Error('sin base'); return Object.assign(c, { end: async () => {} }); } };
    if (r === 'axios') return { get: async u => ({ data: await pide(D)(u.split('?action=')[1]) }) };
    return carga.call(this, r, ...a);
  };
  const reloj = Date.now; Date.now = () => D.ahora;
  try {
    const { handler } = require('../smability-lambda.js');
    for (const e of [{ useBioBox: true, useLocalTimezone: true }, { halfHourProcessing: true }, {}, undefined]) { c = base(D); assert.strictEqual((await handler(e)).statusCode, 200); assert.ok(c.escrito.length > 500); }
    c = base(D); await handler({ simular: true }); assert.strictEqual(c.escrito.length, 0);
    cae = true; assert.strictEqual((await handler({})).statusCode, 500);
  } finally { M._load = carga; Date.now = reloj; }
});
test('hora 24 y cambio de día', () => {
  assert.deepStrictEqual(R.aLocal(R.deLocal('2026-12-28', 24)), { fecha: '2026-12-29', hora: 0 });
  assert.deepStrictEqual(R.aLocal(R.deLocal('2026-12-31', 23) + 1), { fecha: '2027-01-01', hora: 0 });
});
