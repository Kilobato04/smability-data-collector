// Dice qué equipos y qué gases entrarían ahora mismo, sin escribir en la base:  node simula.js
const log = console.log; console.log = () => {};
require('./smability-lambda.js').handler({ simular: true }).then(r => {
  if (r.statusCode !== 200) { console.error(r.body); process.exit(1); }
  console.log = log; const i = JSON.parse(r.body);
  console.log('Hora de cierre:', i.cierre.fecha, i.cierre.hora + ':00', '| estaciones oficiales leídas:', i.oficiales, '| la base necesita:', i.base.join('; ') || 'nada', i.altaIncompleta ? '| el alta de equipos nuevos pide también: ' + i.altaIncompleta.join(', ') : '');
  for (const [id, e] of Object.entries(i.equipos)) console.log(id, e.publica ? 'ENTRA' + (e.nuevo ? ' (nuevo)' : '') : 'fuera: ' + e.razon, e.publica ? JSON.stringify({ lugar: e.lugar, enBlanco: e.enBlanco, antes: Object.fromEntries(Object.entries(e.antes).map(([k, a]) => [k, a.length + ' horas en blanco, la última: ' + a[a.length - 1]])), ultima: e.ultima }) : '');
});
