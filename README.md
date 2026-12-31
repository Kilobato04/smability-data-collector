# 🌩️ Smability Data Collector (AWS Lambda)

Función AWS Lambda que cada hora lee la red de equipos SMAA y la guarda en la base (RDS) de la que sale la API de aire y se alimenta el modelo de AireGPT.

## ⚙️ Cómo funciona

1. Pide a la API SMAA la lista de equipos, su última ubicación (`fixed_gps`) y sus promedios por hora.
2. Decide qué equipos entran: con señal en la última hora, dentro del área del modelo, en exteriores, en modo fijo y con 12 horas de datos en las últimas 24. **Un equipo nuevo entra solo**; no hay lista que actualizar ni tope de equipos. Para sacar uno a mano: `active = 0` en la tabla `stations`.
3. Deja en blanco los contaminantes fuera de rango (promedio de 24 h 3 veces mayor o menor que el de las 3 oficiales cercanas, y con diferencia mayor a la holgura del sensor); vuelven solos al calibrarse. Lo medido se conserva en `readings.raw_value`.
4. Calcula PM de 12 h, CO de 8 h e IAS con la NOM-172 y escribe en `stations`, `readings`, `weighted_readings` y `air_quality_index`.

## 📂 Estructura del Repositorio

- `smability-lambda.js`: entrada de la función. Conexión a la base y a la API SMAA.
- `red-smaa.js`: reglas, cálculos, lectura y escritura.
- `norma/`: cortes y promedios de la NOM-172, copia de los archivos del repo `smaa-movil` para que todos den el mismo número.
- `simula.js`: `node simula.js` dice qué equipos y gases entrarían ahora, sin escribir en la base. En la consola de Lambda, el evento `{"simular": true}` hace lo mismo.
- `pruebas/`: `npm test`, con datos reales del 27 al 29 de diciembre de 2026.
- `deploy.sh`: Script bash para empaquetado y despliegue automatizado hacia AWS CloudShell.
- `package.json`: Definición de dependencias Node.js (`mysql2`, `axios`).

## 🚀 Instalación Local (Desarrollo)

1. Clona este repositorio.
2. Instala las dependencias (Esto generará tu `package-lock.json` automáticamente):
   ```bash
   npm install

## 🚀 Instalación CloudShell
```bash
cd smability-data-collector
git pull origin main
./deploy.sh

## Las otras dos Lambda

`lambdas/` corrige las dos funciones que comparten la base con este colector. Usan la misma norma (`norma/`), así que el IAS se calcula de una sola forma.

- `carga-simat/` es `AirQualityTimeBracketCollector`, que baja la red oficial. Escribe con fecha y hora de CDMX, repasa las últimas 24 horas en cada corrida y no toca los SMAA. Con `{ "horas": 168 }` rehace una semana.
- `api-aire/` corrige `air-quality-api-cmdx` para que entregue el IAS de la base sin recalcularlo.

`bash lambdas/publica.sh carga` y `bash lambdas/publica.sh api` ensayan sin escribir. Con `--publica` actualizan la función y guardan antes un respaldo en `~/respaldo-lambdas`. La conexión a la base se toma de la función que ya está en AWS.
