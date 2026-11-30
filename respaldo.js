// Copia de seguridad legible de todas las tablas con datos del inventario.
// No incluye sesiones: son temporales y contienen hashes de tokens.

import { db } from './db.js';

export const VERSION_RESPALDO = 1;

function fechaIso(valor) {
  if (valor instanceof Date) return valor.toISOString();
  const texto = String(valor ?? '').trim();
  // SQLite guarda CURRENT_TIMESTAMP en UTC con formato "YYYY-MM-DD HH:MM:SS".
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(texto)) {
    return `${texto.replace(' ', 'T')}Z`;
  }
  return texto;
}

async function leerTablas() {
  const [
    categorias,
    tipos,
    usuarios,
    articulos,
    movimientos
  ] = await Promise.all([
    db.all('SELECT id, nombre FROM categorias ORDER BY id'),
    db.all('SELECT id, nombre FROM tipos ORDER BY id'),
    db.all(`
      SELECT id, usuario, nombre, contrasena_hash, activo, perfil
      FROM usuarios ORDER BY id
    `),
    db.all(`
      SELECT id, codigo, nombre, descripcion, categoria_id, tipo_id, talla,
             stock_inicial, stock_actual
      FROM articulos ORDER BY id
    `),
    db.all(`
      SELECT id, articulo_id, usuario_id, tipo_movimiento, stock_anterior,
             stock_posterior, motivo, fecha
      FROM movimientos ORDER BY id
    `)
  ]);

  return {
    categorias,
    tipos,
    usuarios,
    articulos,
    movimientos: movimientos.map(movimiento => ({
      ...movimiento,
      fecha: fechaIso(movimiento.fecha)
    }))
  };
}

export async function generarRespaldo() {
  const tablas = await leerTablas();

  return {
    version: VERSION_RESPALDO,
    generadoEn: new Date().toISOString(),
    conteos: Object.fromEntries(
      Object.entries(tablas).map(([nombre, filas]) => [nombre, filas.length])
    ),
    tablas
  };
}
