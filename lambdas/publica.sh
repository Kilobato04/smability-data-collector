#!/bin/bash
# Actualiza en AWS la carga del SIMAT o la API de aire. Desde CloudShell, en esta carpeta del repositorio:
#   bash lambdas/publica.sh carga             arma el paquete y ensaya con datos reales, sin escribir ni publicar
#   bash lambdas/publica.sh carga --publica   lo publica
#   bash lambdas/publica.sh api [--publica]
# Antes de publicar guarda la versión actual en ~/respaldo-lambdas. Para regresar:
#   aws lambda update-function-code --function-name <función> --zip-file fileb://<respaldo>
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  carga) F=AirQualityTimeBracketCollector ;;
  api)   F=air-quality-api-cmdx ;;
  *) echo "Uso: bash lambdas/publica.sh carga|api [--publica]"; exit 1 ;;
esac
umask 077
mkdir -p ~/respaldo-lambdas
R=~/respaldo-lambdas/$F-$(date +%Y%m%d-%H%M%S).zip
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
curl -sSf -o "$R" "$(aws lambda get-function --function-name "$F" --query Code.Location --output text)"
echo "Respaldo de la versión actual: $R"
mkdir "$T/antes" "$T/nuevo"; unzip -q "$R" -d "$T/antes"

if [ "$1" = carga ]; then
  # La conexión a la base sale de la función que ya está en AWS; no pasa por el repositorio ni se muestra.
  node lambdas/base.js "$T/antes" > "$T/nuevo/base.mjs"
  cp lambdas/carga-simat/{index.mjs,carga.mjs,package.json} "$T/nuevo/"
  mkdir "$T/nuevo/norma"; cp norma/ias.js norma/smaa-ias.js "$T/nuevo/norma/"
  echo '{ "type": "commonjs" }' > "$T/nuevo/norma/package.json"
  if [ -d "$T/antes/node_modules" ]; then cp -r "$T/antes/node_modules" "$T/nuevo/"; fi
  node --check "$T/nuevo/index.mjs"; node --check "$T/nuevo/carga.mjs"; node --check "$T/nuevo/base.mjs"
else
  cp -r "$T/antes/." "$T/nuevo/"
  node lambdas/api-aire/corrige.js "$T/nuevo/index.js"
  node --check "$T/nuevo/index.js"
fi
(cd "$T/nuevo" && zip -qr ../funcion.zip .)
echo "Paquete listo: $(du -h "$T/funcion.zip" | cut -f1)"
if [ "${2:-}" != --publica ]; then
  if [ "$1" = carga ]; then
    if [ ! -d node_modules/jsdom ] || [ ! -d node_modules/mysql2 ]; then npm install --no-package-lock --no-audit --no-fund --loglevel=error; fi
    ln -s "$PWD/node_modules" "$T/node_modules"
  fi
  node lambdas/ensaya.mjs "$1" "$T/nuevo" || echo "El ensayo falló: no publiques todavía."
  echo "No publiqué nada. Para publicar: bash lambdas/publica.sh $1 --publica"
  exit 0
fi
aws lambda update-function-code --function-name "$F" --zip-file "fileb://$T/funcion.zip" --query '[FunctionName,LastModified]' --output text
aws lambda wait function-updated --function-name "$F"
echo "Publicado: $F"
