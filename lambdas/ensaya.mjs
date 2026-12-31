// Lo usa publica.sh: corre el paquete ya armado contra la base real, solo para leer.  node ensaya.mjs carga|api carpeta
import { pathToFileURL } from 'url'; import { createRequire } from 'module'; import path from 'path';
const [cual, dir] = process.argv.slice(2), di = console.log, calla = () => {};
console.log = calla;
if (cual === 'carga') {
  const { handler } = await import(pathToFileURL(path.join(dir, 'index.mjs')).href), r = await handler({ simular: true }), i = JSON.parse(r.body);
  if (r.statusCode !== 200) { di(i); process.exit(1); }
  di(`Cierre ${i.cierre.fecha} ${i.cierre.hora}:00 | últimas ${i.horas} h | filas nuevas ${i.nuevas}, por corregir ${i.cambiadas}, iguales ${i.iguales}, con hora futura por borrar ${i.borradas}`);
  di('Lecturas por parámetro:', JSON.stringify(i.lecturas)); if (Object.keys(i.errores).length) di('ERRORES:', JSON.stringify(i.errores));
  if (Object.keys(i.negativas).length) di('Lecturas negativas que no cuentan:', JSON.stringify(i.negativas));
  if (i.noAdmitenVacio.length) di('Columnas que no admiten vacío:', i.noAdmitenVacio.join(', '), '| una hora sin IAS lleva', JSON.stringify(i.sinIas));
  di('Una hora antes del cierre, por estación:', i.ultima.join(' | '));
  di('Benito Juárez, IAS [antes] -> [después]:'); for (const [, h, a, d] of i.ejemplos) di(' ', h, JSON.stringify(a), '->', JSON.stringify(d));
} else {
  const { handler } = createRequire(import.meta.url)(path.join(path.resolve(dir), 'index.js')), ev = { path: '/api/air-quality/current', httpMethod: 'GET', queryStringParameters: null, headers: {} };
  console.error = console.warn = calla;
  const r = await handler(ev), S = JSON.parse(r.body).stations || []; if (r.statusCode !== 200 || !S.length) { di('La API respondió', r.statusCode); process.exit(1); }
  di('Estaciones:', S.length); for (const s of S) di(' ', s.station_id, s.last_reading_time_UTC6, 'IAS', s.ias_numeric_value, s.category, s.dominant_pollutant);
}
process.exit(0);
