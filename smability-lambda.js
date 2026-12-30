// Colector de la red SMAA: lee los equipos en su API y los guarda en la base de la API de aire. Las reglas están en red-smaa.js.
const mysql = require('mysql2/promise');
const axios = require('axios');
const { API, sincroniza } = require('./red-smaa.js');

const DB_CONFIG = {
  host: 'airquality-db.cyzqysiecobv.us-east-1.rds.amazonaws.com',
  user: 'dbadmin',
  password: '02Kilobaterias?',
  database: 'airquality_db'
};

// Una petición a la API SMAA, con un segundo intento si falla.
const lee = async accion => (await axios.get(`${API}?action=${accion}`, { timeout: 12000 })).data;
const pide = accion => lee(accion).catch(() => lee(accion));

// Cualquier evento programado hace lo mismo. Con {"simular": true} informa qué equipos y qué gases entrarían, sin escribir.
exports.handler = async (event) => {
  let connection;
  try {
    connection = await mysql.createConnection(DB_CONFIG);
    return { statusCode: 200, body: JSON.stringify(await sincroniza(connection, { pide, simular: event?.simular === true })) };
  } catch (error) {
    console.error('Falló la corrida:', error);
    return { statusCode: 500, body: JSON.stringify({ error: error.message }) };
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
};
