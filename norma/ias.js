// IAS indicativo de un equipo fijo, marcas por hora y picos aislados. Sin DOM: se prueba con npm test
// Norma: NOM-172-SEMARNAT-2023. Los intervalos y categorías son los de ./smaa-ias.js.
//   O3 y NO2: promedio de 1 h. CO: promedio móvil de 8 h, con 6 h o más.
//   PM2.5 y PM10: promedio ponderado de 12 h, con datos en 2 de las 3 horas más recientes.
// Las horas se numeran como segundos UTC / 3600 y se piden con `de(variable, hora)`, que da el promedio de esa hora
// en las unidades del equipo, o null si tuvo menos del 75 % de sus lecturas.
((raiz, crea) => {
  if (typeof module === 'object' && module.exports) module.exports = crea(require('./smaa-ias.js'));
  else raiz.IASFIJO = crea(raiz.SMAAIAS);
})(typeof self !== 'undefined' ? self : this, N => {
  'use strict';
  // Factores de ajuste de la sección 5.2.5.3 de la norma.
  const AJUSTE = { pm25: .694, pm10: .714 }, VARS = ['pm25', 'pm10', 'o3', 'no2', 'co'];
  const VENTANA = { pm25: 'Promedio ponderado de 12 h', pm10: 'Promedio ponderado de 12 h', o3: 'Promedio de 1 h', no2: 'Promedio de 1 h', co: 'Promedio de 8 h' };
  const media = a => a.reduce((x, y) => x + y, 0) / a.length;
  const mediana = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 };

  // `c` son 12 promedios horarios, del más reciente al más antiguo; null donde faltan. Cada hora conserva su lugar.
  function ponderado(c, k) {
    if (c.slice(0, 3).filter(v => v != null).length < 2) return null;
    const v = c.filter(x => x != null), mx = Math.max(...v), w = mx ? Math.max(.5, Math.round(Math.min(...v) / mx * 100 + 1e-9) / 100) : 1;
    let a = 0, b = 0;
    c.forEach((x, i) => { if (x != null) { a += x * w ** i; b += w ** i } });
    return a / b * AJUSTE[k];
  }
  // Decimales de la Tabla 2, en las unidades del equipo: PM en µg/m³ enteros, O3 y NO2 en ppb enteros (0.001 ppm) y CO de 10 en 10 ppb (0.01 ppm).
  const red = (k, v) => { const p = k === 'co' ? 10 : 1; return Math.round(v / p + 1e-9) * p };
  // Concentración base de una variable al cierre de la hora `h`.
  function base(de, k, h) {
    const n = AJUSTE[k] ? 12 : k === 'co' ? 8 : 1, c = Array.from({ length: n }, (_, i) => { const x = de(k, h - i); return x == null ? null : red(k, x) });
    if (AJUSTE[k]) return ponderado(c, k);
    const v = c.filter(x => x != null);
    return v.length >= (k === 'co' ? 6 : 1) ? media(v) : null;
  }
  // Valor de 0 a 200, que la norma no define: los quiebres de cada categoría se llevan a los de la escala del AQI de la EPA
  // (50, 100, 150 y 200) y entre ellos se interpola en línea recta, como hace la EPA. Cada tramo empieza un decimal de la
  // norma después del anterior, así que el número y la categoría siempre coinciden. `p` es lo que devuelve iasFor. La norma
  // no da tope a Extremadamente mala: ahí no hay número (null) y se muestra «más de 200».
  function numero(p) {
    const { upper, decimals } = N.BREAKPOINTS[p.pollutant], i = p.level - 1; if (i > 3) return null;
    const a = i ? upper[i - 1] + 10 ** -decimals : 0, n0 = i ? i * 50 + 1 : 0, n1 = i * 50 + 50;
    return Math.max(n0, Math.min(n1, Math.round(n0 + (n1 - n0) * (p.concentration - a) / (upper[i] - a) + 1e-9)));
  }
  // Quiebres de un contaminante en las unidades del equipo.
  const quiebres = k => N.BREAKPOINTS[k].upper.map(v => AJUSTE[k] ? v : Math.round(v * 1000));
  // IAS de la hora `h`: la peor categoría entre las variables de `ks` con datos suficientes, o null.
  function indice(de, ks, h) {
    return peor(ks.map(k => [k, base(de, k, h)]), { h });
  }
  const quiebre4 = k => N.BREAKPOINTS[k].upper[3];
  // `resp` son todas las variables que comparten la peor categoría (5.4.2 y Tabla 13).
  function peor(valores, extra) {
    const por = {}, nom = {};
    valores.forEach(([k, v]) => { if (v != null) { nom[k] = N.toNomUnit(k, v); const p = N.iasFor(k, nom[k]); por[k] = { v, ...p, n: numero(p) } } });
    const d = N.iasDefinitive(nom);
    // `n` es el valor más alto y `max` el contaminante que lo da.
    const max = d.level && Object.keys(por).filter(k => por[k].level === d.level).reduce((a, b) => (por[b].n ?? por[b].concentration / quiebre4(b)) > (por[a].n ?? por[a].concentration / quiebre4(a)) ? b : a);
    return d.level ? { ...extra, n: por[max].n, max, nivel: d.level, categoria: d.category, color: d.color, riesgo: d.risk, resp: Object.keys(por).filter(k => por[k].level === d.level), por } : null;
  }

  // Exposición en un recorrido: `v` son los promedios del recorrido, o de un tramo, en las unidades del equipo. Van directo a la
  // tabla, sin factor de ajuste, porque no hay 12 h que ponderar.
  const expo = v => peor(VARS.map(k => [k, v[k] ?? null]), {});

  // Reporte diario: `h0` es la hora que empieza a las 00:00 locales. PM, promedio de 24 h; O3 y NO2, máximo horario; CO, máximo
  // de los promedios de 8 h. La norma pide 18 horas para PM; aquí se pide lo mismo a los gases, para no dar un máximo de pocas horas.
  function diario(de, ks, h0) {
    return peor(ks.map(k => {
      const H = Array.from({ length: 24 }, (_, i) => h0 + i), v = H.map(h => de(k, h)).filter(x => x != null).map(x => red(k, x));
      if (v.length < 18) return [k, null];
      return [k, AJUSTE[k] ? media(v) : k === 'co' ? Math.max(...H.map(h => base(de, k, h)).filter(x => x != null)) : Math.max(...v)];
    }), { h: h0 });
  }

  // Gases del índice que conviene calibrar, según los 7 días que terminan en `h`. El umbral es el límite superior de
  // Buena: `saltos` si más del 10 % de los cambios de una hora a otra pasan de la mitad de ese límite; `alto` si más de la
  // mitad de las horas lo rebasa. Con datos de diciembre de 2026, el NO2 de SMAA_009 dio 26 % y 88 %; en O3 y CO
  // de los demás equipos no pasó de 1 % y 29 %. Las partículas no entran: ese comportamiento puede ser contaminación real.
  const DIAS = 7, MINIMO = 48, SALTOS = .1, ALTO = .5;
  function avisos(de, ks, h) {
    return ks.filter(k => !AJUSTE[k]).map(k => {
      const lim = N.BREAKPOINTS[k].upper[0] * 1000, v = []; let pares = 0, saltos = 0;
      for (let i = h - DIAS * 24 + 1; i <= h; i++) {
        const x = de(k, i), y = de(k, i - 1); if (x == null) continue;
        v.push(x); if (y != null) { pares++; if (Math.abs(x - y) > lim / 2) saltos++ }
      }
      if (v.length < MINIMO) return null;
      const o = { k, saltos: pares > 0 && saltos / pares > SALTOS, alto: v.filter(x => x > lim).length / v.length > ALTO, mediana: mediana(v) };
      return o.saltos || o.alto ? o : null;
    }).filter(Boolean);
  }

  // Hora muy arriba de lo habitual: al menos el doble de la mediana de esa hora del día, y las dos vecinas, en los 30 días
  // previos, y con una diferencia mínima para no marcar cambios chicos. Da { v, usual } o null. No quita el dato.
  const SUBE = { pm25: 15, pm10: 30, o3: 20, no2: 50, co: 500, ch4: .5 };
  function alta(de, k, h) {
    const v = de(k, h); if (v == null || !SUBE[k]) return null;
    const p = [];
    for (let d = 1; d <= 30; d++) for (let o = -1; o <= 1; o++) { const x = de(k, h - d * 24 + o); if (x != null) p.push(x) }
    if (p.length < 20) return null;
    const usual = mediana(p);
    return v >= 2 * usual && v - usual >= SUBE[k] ? { v, usual } : null;
  }

  // Picos aislados: una o dos lecturas al doble o más de las tres anteriores y las tres siguientes. Una subida que dura
  // o que baja poco a poco no se marca. `r` son lecturas [{t, v}] en orden; da los índices. `gap` es la pausa máxima, en s.
  const PICO = { pm25: 30, pm10: 60, o3: 30, no2: 50, co: 1500, ch4: .5 };
  function picos(r, k, gap = 900) {
    const out = [];
    for (let i = 3; i < r.length - 3; i++) for (const n of [1, 2]) {
      if (i + n + 3 > r.length) continue;
      const g = r.slice(i - 3, i + n + 3); if (g.some((x, j) => j && x.t - g[j - 1].t > gap)) continue;
      const m = Math.max(...g.filter((_, j) => j < 3 || j >= 3 + n).map(x => x.v)), p = g.slice(3, 3 + n).map(x => x.v), mx = Math.max(...p);
      if (mx < 2 * m || mx - m < PICO[k] || p.some(x => x < 1.5 * m)) continue;
      for (let j = 0; j < n; j++) out.push(i + j);
      i += n - 1; break;
    }
    return out;
  }
  // Picos de encendido del H2S: lecturas en el tope del sensor sin otra igual pegada, antes o después. Una pausa de más de
  // `pausa` s es un reinicio, así que dos encendidos seguidos también se marcan. Dos topes sin pausa podrían ser gas real.
  // `r` son [{t, v}] en orden, sin huecos; da los índices.
  function topes(r, tope, pausa = 300) {
    const pega = (a, b) => !!a && !!b && a.v >= tope && b.v >= tope && b.t - a.t < pausa;
    return r.flatMap((x, i) => x.v >= tope && !pega(r[i - 1], x) && !pega(x, r[i + 1]) ? [i] : []);
  }
  // Un parámetro que dejó de llegar mientras el equipo sigue reportando. `r` son [{t, v}] en orden, con v no finito donde no
  // llegó. Da la hora de su último dato, o null si sigue llegando o nunca llegó. Con `ceros`, tres días seguidos en 0 también
  // cuentan: la API manda 0 sin sensor, y en aire limpio el O3 real llegó a dar 58 horas seguidas en 0 (SMAA_008).
  const NULO = 3600, CEROS = 72 * 3600;
  function silencio(r, ceros) {
    if (!r.length) return null;
    const fin = r[r.length - 1].t, ult = f => { for (let i = r.length - 1; i >= 0; i--) if (f(r[i].v)) return r[i].t; return null };
    const dato = ult(Number.isFinite), valor = ceros ? ult(v => v > 0) : dato;
    if (valor == null) return null;
    if (dato - valor > CEROS) return valor;
    return fin - dato > NULO ? dato : null;
  }
  // Lo que cambia entre un índice y otro; AQIEPA, de aqi.js, tiene la misma forma. `lugar` ubica el valor en una barra de
  // cinco tramos iguales, de 0 a 100.
  const LEY = N.CATEGORIES.map(c => ({ level: c.level, label: c.label, color: c.color, rango: c.level > 4 ? 'más de 200' : `${c.level > 1 ? c.level * 50 - 49 : 0} a ${c.level * 50}` }));
  const MX = { id: 'mx', sigla: 'IAS', LEY, VENTANA, MENSAJES: N.MESSAGES, decimales: {}, expo, indice, diario, quiebres, lugar: p => p.n == null ? 90 : p.n / 2.5 };
  return { MX, VARS, VENTANA, SUBE, PICO, ponderado, base, numero, quiebres, indice, diario, avisos, alta, picos, topes, silencio };
});
