// Lambda AirQualityTimeBracketCollector: baja las tablas horarias del SIMAT, las guarda en `readings` y calcula el promedio
// de 12 h, el de 8 h y el IAS de la red oficial en `air_quality_index`. La lógica está en carga.mjs.
// ./base.mjs (conexión) no está en el repositorio: publica.sh lo arma con la conexión que ya usa la función en AWS.
//
// Evento: sin nada, trabaja las últimas 24 horas en los minutos de TRAMOS. { "forceRun": true } ignora los minutos,
// { "horas": 168 } rehace una semana y { "simular": true } dice qué cambiaría sin escribir.
import mysql from 'mysql2/promise';
import http from 'http';
import https from 'https';
import { JSDOM } from 'jsdom';
import { DB_CONFIG } from './base.mjs';
import { corre } from './carga.mjs';

const TRAMOS = [[0, 15], [25, 27], [42, 44]];

const baja = (url, saltos = 3) => new Promise((bien, mal) => {
  const r = (url.startsWith('https') ? https : http).get(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } }, x => {
    if ([301, 302].includes(x.statusCode) && saltos) { x.resume(); return baja(new URL(x.headers.location, url).href, saltos - 1).then(bien, mal); }
    if (x.statusCode !== 200) { x.resume(); return mal(new Error('El SIMAT respondió ' + x.statusCode)); }
    let t = ''; x.setEncoding('utf8'); x.on('data', d => { t += d; }); x.on('end', () => bien(t)); x.on('error', mal);
  });
  r.setTimeout(15000, () => r.destroy(new Error('El SIMAT no respondió en 15 s'))); r.on('error', mal);
});

export const handler = async (event = {}) => {
  const e = event || {}, minuto = new Date().getUTCMinutes();
  if (!e.forceRun && !e.testBracket && !e.simular && !e.horas && !TRAMOS.some(([a, b]) => minuto >= a && minuto <= b))
    return { statusCode: 200, body: JSON.stringify({ message: 'Fuera de los minutos de carga', minuto }) };
  let connection;
  try {
    connection = await mysql.createConnection(DB_CONFIG);
    const informe = await corre({ connection, baja, documento: html => new JSDOM(html).window.document, horas: Number(e.horas) || 24, simular: !!e.simular });
    console.log('Red oficial:', JSON.stringify(informe));
    return { statusCode: 200, body: JSON.stringify(informe) };
  } catch (error) {
    console.error('Falló la carga del SIMAT', error);
    return { statusCode: 500, body: JSON.stringify({ message: 'Falló la carga del SIMAT', error: error.message }) };
  } finally { if (connection) await connection.end().catch(() => {}); }
};
