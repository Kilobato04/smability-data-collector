// Dice qué equipos y qué gases entrarían ahora mismo, sin escribir en la base:  node simula.js
require('./smability-lambda.js').handler({ simular: true }).then(r => {
  if (r.statusCode !== 200) { console.error(r.body); process.exit(1); }
  const i = JSON.parse(r.body);
  console.log('\nHora de cierre:', i.cierre.fecha, i.cierre.hora + ':00', '| estaciones oficiales leídas:', i.oficiales, '| la base necesita:', i.base.join('; ') || 'nada');
  for (const [id, e] of Object.entries(i.equipos)) console.log(id, e.publica ? 'ENTRA' + (e.nuevo ? ' (nuevo)' : '') : 'fuera: ' + e.razon, e.publica ? JSON.stringify({ lugar: e.lugar, enBlanco: e.enBlanco, ultima: e.ultima }) : '');
});
