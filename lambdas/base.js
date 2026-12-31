// Saca el bloque `const DB_CONFIG = {...}` de la función que está en AWS y lo escribe como módulo.
const fs = require('fs'), path = require('path'), dir = process.argv[2];
const de = ['base.mjs', 'index.mjs'].map(f => path.join(dir, f)).filter(fs.existsSync);
const m = de.map(f => /^(?:export )?const DB_CONFIG = \{[\s\S]*?^\};?/m.exec(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'))).find(Boolean);
if (!m) { console.error('No encontré la conexión en la función actual; no publiqué nada.'); process.exit(1); }
process.stdout.write('export ' + m[0].replace(/^export /, '') + '\n');
