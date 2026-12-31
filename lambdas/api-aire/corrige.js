// Corrige index.js de la Lambda air-quality-api-cmdx:  node corrige.js index.js
// La API volvía a calcular el IAS de los SMAA al responder, con otra tabla (PM10 con los cortes de PM2.5). Ahora entrega el que
// está en la base, que es el único cálculo. Si el archivo no es el que se revisó, no lo toca.
const fs = require('fs'), ruta = process.argv[2];
const DESDE = '  // Verify IAS calculation is using the correct dominant pollutant\n', HASTA = '    // ADD THIS PART FROM THE SECOND BLOCK\n';

function corrige(texto) {
  const s = texto.replace(/\r\n/g, '\n'), a = s.indexOf(DESDE), b = s.indexOf(HASTA);
  if (a < 0 && b >= 0 && s.includes('IAS: el de la base')) return null;            // ya corregido
  if (a < 0 || b < a || s.indexOf(DESDE, a + 1) >= 0 || s.indexOf(HASTA, b + 1) >= 0) throw new Error('index.js cambió: no encuentro el bloque del IAS y no toqué nada');
  if (!/^\s*if \(isSmabilityDevice\) \{/.test(s.slice(a + DESDE.length))) throw new Error('index.js cambió: el bloque del IAS no empieza como se esperaba');
  return s.slice(0, a) + '  // IAS: el de la base, que calculan SmabilityDataCollector y la carga del SIMAT con la misma norma. Aquí no se recalcula.\n  if (isSmabilityDevice) {\n' + s.slice(b);
}
module.exports = { corrige };
if (ruta) { const n = corrige(fs.readFileSync(ruta, 'utf8')); if (n === null) console.log('Ya estaba corregido.'); else { fs.writeFileSync(ruta, n); console.log('Corregido.'); } }
