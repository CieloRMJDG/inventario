// Sincronización con una hoja de Google mediante una aplicación web de Apps Script.
// La hoja es una copia de respaldo legible: la base de datos sigue siendo la
// fuente principal y un fallo de Google nunca impide guardar en el inventario.

import { db } from './db.js';

const URL_HOJA = 'GOOGLE_SHEETS_URL';
const SECRETO_HOJA = 'GOOGLE_SHEETS_SECRET';
const TIEMPO_LIMITE_MS = 5000;

export class ErrorHoja extends Error {
  constructor(mensaje, estado = 502) {
    super(mensaje);
    this.estado = estado;
  }
}

export function hojaConfigurada() {
  return Boolean(
    String(process.env[URL_HOJA] ?? '').trim() &&
    String(process.env[SECRETO_HOJA] ?? '').trim()
  );
}

function fechaIso(valor) {
  if (valor instanceof Date) return valor.toISOString();
  const texto = String(valor ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(texto)) {
    return `${texto.replace(' ', 'T')}Z`;
  }
  return texto;
}

function normalizarArticulo(articulo) {
  return {
    id: Number(articulo.id),
    codigo: articulo.codigo,
    nombre: articulo.nombre,
    descripcion: articulo.descripcion || '',
    categoria: articulo.categoria,
    tipo: articulo.tipo,
    talla: articulo.talla || '',
    stockInicial: Number(articulo.stock_inicial),
    stockActual: Number(articulo.stock_actual)
  };
}

function normalizarMovimiento(movimiento) {
  return {
    id: Number(movimiento.id),
    fecha: fechaIso(movimiento.fecha),
    codigo: movimiento.codigo,
    articulo: movimiento.articulo,
    categoria: movimiento.categoria,
    tipoMovimiento: movimiento.tipo_movimiento,
    stockAnterior: Number(movimiento.stock_anterior),
    stockPosterior: Number(movimiento.stock_posterior),
    motivo: movimiento.motivo || '',
    usuario: movimiento.usuario
  };
}

const consultaArticulo = `
  SELECT a.id, a.codigo, a.nombre, a.descripcion, c.nombre AS categoria,
         t.nombre AS tipo, a.talla, a.stock_inicial, a.stock_actual
  FROM articulos AS a
  JOIN categorias AS c ON c.id = a.categoria_id
  JOIN tipos AS t ON t.id = a.tipo_id
`;

const consultaMovimiento = `
  SELECT m.id, m.fecha, m.tipo_movimiento, m.stock_anterior,
         m.stock_posterior, m.motivo, a.codigo, a.nombre AS articulo,
         c.nombre AS categoria, u.nombre AS usuario
  FROM movimientos AS m
  JOIN articulos AS a ON a.id = m.articulo_id
  JOIN categorias AS c ON c.id = a.categoria_id
  JOIN usuarios AS u ON u.id = m.usuario_id
`;

async function enviarHoja(operacion, datos) {
  const url = String(process.env[URL_HOJA] ?? '').trim();
  const secreto = String(process.env[SECRETO_HOJA] ?? '').trim();

  if (!url || !secreto) {
    throw new ErrorHoja('Google Sheets no está configurado.', 400);
  }

  let respuesta;

  try {
    respuesta = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secreto, operacion, ...datos }),
      signal: AbortSignal.timeout(TIEMPO_LIMITE_MS)
    });
  } catch (error) {
    throw new ErrorHoja(
      error?.name === 'TimeoutError'
        ? 'Google Sheets tardó demasiado en responder.'
        : 'No se pudo conectar con Google Sheets.'
    );
  }

  const texto = await respuesta.text();

  if (!respuesta.ok) {
    throw new ErrorHoja(`Google Sheets respondió con el estado ${respuesta.status}.`);
  }

  let contenido;
  try {
    contenido = JSON.parse(texto);
  } catch {
    throw new ErrorHoja(
      'Google Sheets respondió con un formato inesperado. Revisa la implementación de Apps Script.'
    );
  }

  if (contenido?.ok === false) {
    throw new ErrorHoja(contenido.error || 'Google Sheets rechazó la sincronización.');
  }

  return contenido;
}

async function guardarMeta(clave, valor) {
  await db.run(`
    INSERT INTO hoja_meta (clave, valor) VALUES (?, ?)
    ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor
  `, [clave, String(valor ?? '')]);
}

async function registrarPendiente(clave) {
  await db.run(`
    INSERT INTO hoja_pendientes (clave) VALUES (?)
    ON CONFLICT (clave) DO NOTHING
  `, [clave]);
}

async function quitarPendiente(clave) {
  await db.run('DELETE FROM hoja_pendientes WHERE clave = ?', [clave]);
}

async function limpiarPendientes() {
  await db.run('DELETE FROM hoja_pendientes');
}

export async function estadoHoja() {
  const [pendientes, metas] = await Promise.all([
    db.get('SELECT COUNT(*) AS total FROM hoja_pendientes'),
    db.all('SELECT clave, valor FROM hoja_meta')
  ]);
  const mapa = Object.fromEntries(metas.map(fila => [fila.clave, fila.valor]));

  return {
    configurada: hojaConfigurada(),
    pendientes: Number(pendientes?.total ?? 0),
    ultimaSincronizacion: mapa.ultima_sincronizacion || null,
    ultimoError: mapa.ultimo_error || null
  };
}

export async function sincronizarArticulo(id) {
  if (!hojaConfigurada()) return { omitido: true };

  const articulo = await db.get(
    `${consultaArticulo} WHERE a.id = ?`,
    [id]
  );

  if (!articulo) {
    throw new ErrorHoja('No se encontró el artículo que se iba a sincronizar.');
  }

  await enviarHoja('articulo', {
    articulo: normalizarArticulo(articulo)
  });
  return { ok: true };
}

export async function sincronizarMovimiento(id) {
  if (!hojaConfigurada()) return { omitido: true };

  const movimiento = await db.get(
    `${consultaMovimiento} WHERE m.id = ?`,
    [id]
  );

  if (!movimiento) {
    throw new ErrorHoja('No se encontró el movimiento que se iba a sincronizar.');
  }

  await enviarHoja('movimiento', {
    movimiento: normalizarMovimiento(movimiento)
  });
  return { ok: true };
}

// Sincroniza una operación sin romper el guardado del inventario.
// Si Google falla, la clave queda pendiente para que la copia completa la recupere.
export async function intentarSincronizar(clave, operacion) {
  try {
    const resultado = await operacion();

    if (resultado?.omitido) {
      return { ok: false, motivo: 'sin-configurar' };
    }

    await quitarPendiente(clave);
    await guardarMeta('ultima_sincronizacion', new Date().toISOString());
    await guardarMeta('ultimo_error', '');
    return { ok: true };
  } catch (error) {
    await registrarPendiente(clave).catch(() => {});
    await guardarMeta(
      'ultimo_error',
      `${new Date().toISOString()} ${error.message}`
    ).catch(() => {});
    console.error('No se pudo sincronizar con Google Sheets:', error.message);
    return { ok: false, error: error.message };
  }
}

export async function sincronizarTodo() {
  if (!hojaConfigurada()) {
    throw new ErrorHoja(
      'Google Sheets no está configurado. Agrega GOOGLE_SHEETS_URL y GOOGLE_SHEETS_SECRET en Vercel.',
      400
    );
  }

  const [articulos, movimientos] = await Promise.all([
    db.all(`${consultaArticulo} ORDER BY a.nombre, a.codigo`),
    db.all(`${consultaMovimiento} ORDER BY m.id`)
  ]);

  await enviarHoja('todo', {
    articulos: articulos.map(normalizarArticulo),
    movimientos: movimientos.map(normalizarMovimiento)
  });

  await limpiarPendientes();
  await guardarMeta('ultima_sincronizacion', new Date().toISOString());
  await guardarMeta('ultimo_error', '');

  return {
    ok: true,
    articulos: articulos.length,
    movimientos: movimientos.length
  };
}
