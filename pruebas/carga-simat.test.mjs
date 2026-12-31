import test from 'node:test'; import assert from 'node:assert'; import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
import { corre, lee, meses, renglon, aLocal, deLocal, PARAMETROS } from '../lambdas/carga-simat/carga.mjs';
const { corrige } = createRequire(import.meta.url)('../lambdas/api-aire/corrige.js');
const documento = h => new JSDOM(h).window.document;

// Página como la del SIMAT: títulos, encabezado con <td> y horas de 1 a 24. `de(parametro, h)` da el texto de BJU en la hora de cierre h.
const pagina = (p, hasta, de) => {
  let t = '<table><tr><td>menú</td></tr></table><table><tr><td colspan=4>Promedios horarios</td></tr><tr><td>Fecha</td><td>Hora</td><td>BJU</td><td>ZZZ</td></tr>';
  for (let h = hasta - 60; h <= hasta; h++) { const l = aLocal(h - 1), [a, m, d] = l.fecha.split('-'); t += `<tr><td>${d}-${m}-${a}</td><td>${l.hora + 1}</td><td>${de(p, h)}</td><td>9</td></tr>`; }
  return t + '</table>';
};
// Base en memoria que entiende solo las consultas de la carga.
const base = (aqi, tipo) => { const S = { lecturas: [], aqi: aqi.map((r, i) => ({ id: i + 1, ...r })) }; return Object.assign(S, {
  async beginTransaction() {}, async commit() {}, async rollback() {},
  async query(q, v) {
    if (/FROM stations/.test(q)) return [[{ station_id: 'BJU' }, { station_id: 'SMAA_004' }]];
    if (/INTO readings/.test(q)) { S.lecturas.push(...v[0]); return [{}]; }
    if (/FROM readings/.test(q)) return [[]];
    if (/INFORMATION_SCHEMA/.test(q)) return [['ias_numeric_value', 'category', 'dominant_pollutant', 'dominant_value', 'risk_level', 'color_name', 'pm10_value', 'pm25_value', 'o3_value', 'no2_value', 'so2_value', 'co_value'].map(c => ({ c, n: tipo && c !== 'ias_numeric_value' && !/_value$/.test(c) || tipo && c === 'dominant_value' ? 'NO' : 'YES', tipo: c === 'dominant_value' ? 'decimal(10,3)' : tipo || 'varchar(50)', d: null }))];
    if (/FROM air_quality_index WHERE reading/.test(q)) return [S.aqi.filter(r => r.fecha >= v[0]).map(r => ({ ...r }))];
    if (/INTO air_quality_index/.test(q)) { const c = /hour, (.*?)\) VALUES/.exec(q)[1].split(', '), [id, fecha, hora, ...x] = v[0]; S.aqi.push({ id: S.aqi.length + 100, station_id: id, fecha, hora, ...Object.fromEntries(c.map((k, i) => [k, x[i]])) }); return [{}]; }
    if (/^UPDATE air/.test(q)) { Object.assign(S.aqi.find(r => r.id === v[1]), v[0]); return [{}]; }
    if (/^DELETE/.test(q)) { S.aqi = S.aqi.filter(r => !v[0].includes(r.id)); return [{}]; }
    throw new Error('consulta no prevista: ' + q);
  } }); };
const valor = (p, h) => ({ pm10: 50, pm25: 20, o3: 30, co: '0.8', no2: 'nr' })[p] ?? 1;
const fila = (S, fecha, hora, id = 'BJU') => S.aqi.find(r => r.station_id === id && r.fecha === fecha && r.hora === hora);

test('a las 19:05 del 31 de diciembre pide diciembre y guarda con la fecha de CDMX', async () => {
  const pedidas = [], S = base([]), ahora = Date.parse('2027-01-01T01:05:00Z'), cierre = Math.floor(ahora / 3600000);
  const i = await corre({ connection: S, documento, ahora, baja: async u => { pedidas.push(u); return pagina(/parametro=(\w+)/.exec(u)[1].replace(/^pm2$/, 'pm25'), cierre, valor); } });
  assert.deepStrictEqual(i.cierre, { fecha: '2026-12-31', hora: 19 });
  assert.strictEqual(pedidas.length, PARAMETROS.length); assert.ok(pedidas.every(u => /anio=2026&qmes=12$/.test(u))); assert.ok(pedidas.some(u => /parametro=pm2&/.test(u)));
  assert.ok(fila(S, '2026-12-31', 19)); assert.ok(!S.aqi.some(r => r.fecha > '2026-12-31')); assert.ok(!S.lecturas.some(l => l[2] > '2026-12-31'));
  assert.ok(fila(S, '2026-12-31', 0), 'la hora 24 del 30 es la 0 del 31');
  assert.strictEqual(S.aqi.length, 24); assert.ok(!S.lecturas.some(l => l[0] === 'ZZZ'), 'solo estaciones dadas de alta');
});

test('a medianoche del día 1 usa la página del mes que cierra', () => {
  const h = deLocal('2027-01-01', 0);
  assert.deepStrictEqual(meses(h, h), ['2026-12']); assert.deepStrictEqual(meses(h, h + 1), ['2026-12', '2027-01']);
});

test('borra las filas de hora futura, corrige las de anoche y no toca las de los SMAA', async () => {
  const vieja = (fecha, hora, id = 'BJU') => ({ station_id: id, fecha, hora, pm10_value: 43.7, ias_numeric_value: 112, category: 'Mala', dominant_pollutant: 'pm10' });
  const S = base([vieja('2026-12-30', 22), vieja('2026-12-31', 11, 'SMAA_004'), vieja('2026-12-31', 18), vieja('2026-12-31', 23, 'SMAA_004')]);
  const ahora = Date.parse('2026-12-31T18:05:00Z'), cierre = Math.floor(ahora / 3600000), baja = async u => pagina(/parametro=(\w+)/.exec(u)[1].replace(/^pm2$/, 'pm25'), cierre, valor);
  const antes = JSON.stringify(S.aqi), e = await corre({ connection: S, documento, ahora, baja, simular: true });
  assert.strictEqual(JSON.stringify(S.aqi), antes); assert.strictEqual(S.lecturas.length, 0); assert.strictEqual(e.borradas, 2);
  await corre({ connection: S, documento, ahora, baja });
  assert.ok(!fila(S, '2026-12-31', 18) && !fila(S, '2026-12-31', 23, 'SMAA_004'));
  assert.strictEqual(fila(S, '2026-12-31', 11, 'SMAA_004').ias_numeric_value, 112);
  const r = fila(S, '2026-12-30', 22); assert.ok(Math.abs(r.pm10_value - 50 * .714) < 1e-9); assert.strictEqual(r.category, 'Buena'); assert.strictEqual(r.co_value, .8); assert.strictEqual(r.no2_value, null);
  const otra = await corre({ connection: S, documento, ahora: ahora + 60000, baja }); assert.strictEqual(otra.nuevas + otra.cambiadas + otra.borradas, 0);
});

test('un gas que llega tarde entra en la siguiente corrida, y si una página falla lo demás se guarda', async () => {
  const S = base([]), ahora = Date.parse('2026-12-31T18:03:00Z'), cierre = Math.floor(ahora / 3600000);
  const con = tarde => async u => { const p = /parametro=(\w+)/.exec(u)[1].replace(/^pm2$/, 'pm25'); if (p === 'wsp') throw new Error('caído'); return pagina(p, cierre, (k, h) => k === 'o3' ? (h > cierre - 2 && tarde ? 'nr' : 95) : valor(k, h)); };
  const i = await corre({ connection: S, documento, ahora, baja: con(true) }); assert.ok(Object.keys(i.errores)[0].startsWith('wsp'));
  assert.strictEqual(fila(S, '2026-12-31', 11).o3_value ?? null, null);
  await corre({ connection: S, documento, ahora, baja: con(false) });
  assert.strictEqual(fila(S, '2026-12-31', 11).o3_value, 95); assert.strictEqual(fila(S, '2026-12-31', 11).dominant_pollutant, 'o3');
  await assert.rejects(corre({ connection: S, documento, ahora, baja: async () => '<html></html>' }), /no entregó datos/);
});

test('una lectura negativa no detiene la carga ni cuenta, y sin PM ni ozono no hay IAS', async () => {
  const S = base([]), ahora = Date.parse('2026-12-31T18:03:00Z'), cierre = Math.floor(ahora / 3600000), de = u => /parametro=(\w+)/.exec(u)[1].replace(/^pm2$/, 'pm25');
  const i = await corre({ connection: S, documento, ahora, baja: async u => { const p = de(u); return pagina(p, cierre, (k, h) => k === 'o3' ? '-3' : k === 'pm10' && h === cierre ? '-1' : valor(k, h)); } });
  assert.ok(i.negativas['BJU o3'] >= 24); const r = fila(S, '2026-12-31', 12); assert.strictEqual(r.o3_value ?? null, null); assert.ok(r.pm10_value > 0 && r.category);
  for (const k of ['o3', 'no2', 'so2', 'pm10', 'pm25']) assert.doesNotThrow(() => renglon((x, h) => x === k ? 0 : null, 500000));
  const solo = renglon(k => k === 'co' ? 1200 : k === 'no2' ? 30 : null, 500000);
  assert.deepStrictEqual([solo.ias_numeric_value, solo.category, solo.co_value, solo.no2_value], [null, null, 1.2, 30]);
});

test('si la tabla no admite vacíos, una hora sin IAS dice «Sin datos» y no conserva el «Buena» anterior', async () => {
  const ahora = Date.parse('2026-12-31T18:03:00Z'), cierre = Math.floor(ahora / 3600000), vieja = { station_id: 'BJU', fecha: '2026-12-31', hora: 11, co_value: .8, ias_numeric_value: 0, category: 'Buena', risk_level: 'Bajo', color_name: 'Verde', dominant_pollutant: 'co', dominant_value: .8 };
  const S = base([vieja], 'varchar(50)'), op = { connection: S, documento, ahora, baja: async u => pagina(/parametro=(\w+)/.exec(u)[1], cierre, p => p === 'co' ? '0.8' : 'nr') };
  await corre(op);
  for (const h of [10, 11]) { const r = fila(S, '2026-12-31', h); assert.deepStrictEqual([r.ias_numeric_value ?? null, r.dominant_pollutant, r.dominant_value, r.category, r.risk_level, r.color_name, r.co_value], [null, 'unknown', 0, 'Sin datos', 'Sin datos', 'Gris', .8]); }
  const i = await corre(op); assert.deepStrictEqual([i.nuevas, i.cambiadas], [0, 0]);
});

test('IAS con los cortes de la norma: BJU del 31-dic a las 11:00 no es Mala', () => {
  const r = renglon((k, h) => ({ pm10: 36.6 / .714, pm25: 19.23 / .694, co: 1230 })[k] ?? null, 500000);
  assert.deepStrictEqual([r.category, r.dominant_pollutant], ['Aceptable', 'pm25']); assert.ok(r.ias_numeric_value > 50 && r.ias_numeric_value <= 100);
});

test('la corrección de la API solo quita el bloque del IAS y no toca un archivo distinto', () => {
  const a = '  // Verify IAS calculation is using the correct dominant pollutant\n  if (isSmabilityDevice) {\n    viejo();\n', b = '    // ADD THIS PART FROM THE SECOND BLOCK\n    sigue();\n  }\n', n = corrige('x\n' + a + b);
  assert.ok(!n.includes('viejo') && n.includes('sigue()') && n.startsWith('x\n')); assert.strictEqual(corrige(n), null); assert.throws(() => corrige('otra cosa'), /no toqué nada/);
});
