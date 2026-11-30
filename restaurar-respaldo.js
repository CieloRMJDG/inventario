// Restaura un respaldo generado por /api/respaldo.
// Inserta solo filas que no existen: NUNCA borra ni sobrescribe datos.
//
//   node restaurar-respaldo.js respaldo.json           -> simula
//   node restaurar-respaldo.js respaldo.json --confirmar -> inserta lo que falta

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, esPostgres } from './db.js';
import { VERSION_RESPALDO } from './respaldo.js';

const TABLAS = ['categorias', 'tipos', 'usuarios', 'articulos', 'movimientos'];

const INSERTAR = {
  categorias: `
    INSERT INTO categorias (id, nombre) VALUES (?, ?)
    ON CONFLICT DO NOTHING
  `,
  tipos: `
    INSERT INTO tipos (id, nombre) VALUES (?, ?)
    ON CONFLICT DO NOTHING
  `,
  usuarios: `
    INSERT INTO usuarios (id, usuario, nombre, contrasena_hash, activo, perfil)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT DO NOTHING
  `,
  articulos: `
    INSERT INTO articulos (
      id, codigo, nombre, descripcion, categoria_id, tipo_id, talla,
      stock_inicial, stock_actual
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO NOTHING
  `,
  movimientos: `
    INSERT INTO movimientos (
      id, articulo_id, usuario_id, tipo_movimiento, stock_anterior,
      stock_posterior, motivo, fecha
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO NOTHING
  `
};

function validarRespaldo(respaldo) {
  if (!respaldo || typeof respaldo !== 'object') {
    throw new Error('El respaldo no es un archivo JSON válido.');
  }
  if (respaldo.version !== VERSION_RESPALDO) {
    throw new Error(`Versión de respaldo no compatible: ${respaldo.version}.`);
  }
  if (!respaldo.tablas || typeof respaldo.tablas !== 'object') {
    throw new Error('El respaldo no contiene la sección "tablas".');
  }

  for (const tabla of TABLAS) {
    if (!Array.isArray(respaldo.tablas[tabla])) {
      throw new Error(`Faltan los datos de "tablas.${tabla}".`);
    }
  }
}

function fechaParaDestino(valor) {
  const texto = String(valor ?? '').trim();
  if (esPostgres) return texto;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(texto)) return texto;

  const fecha = new Date(texto);
  if (Number.isNaN(fecha.getTime())) return texto;
  return fecha.toISOString().slice(0, 19).replace('T', ' ');
}

function valoresDeFila(tabla, fila) {
  switch (tabla) {
    case 'categorias':
    case 'tipos':
      return [fila.id, fila.nombre];
    case 'usuarios':
      return [
        fila.id, fila.usuario, fila.nombre, fila.contrasena_hash,
        fila.activo, fila.perfil
      ];
    case 'articulos':
      return [
        fila.id, fila.codigo, fila.nombre, fila.descripcion || '',
        fila.categoria_id, fila.tipo_id, fila.talla || null,
        fila.stock_inicial, fila.stock_actual
      ];
    case 'movimientos':
      return [
        fila.id, fila.articulo_id, fila.usuario_id, fila.tipo_movimiento,
        fila.stock_anterior, fila.stock_posterior, fila.motivo || '',
        fechaParaDestino(fila.fecha)
      ];
    default:
      throw new Error(`Tabla desconocida: ${tabla}`);
  }
}

async function actualizarSecuencias(transaccion) {
  if (!esPostgres) return;

  for (const tabla of TABLAS) {
    await transaccion.run(`
      SELECT setval(
        pg_get_serial_sequence('${tabla}', 'id'),
        GREATEST(COALESCE((SELECT MAX(id) FROM ${tabla}), 1), 1)
      )
    `);
  }
}

export async function restaurarRespaldo(respaldo, { confirmar = false } = {}) {
  validarRespaldo(respaldo);
  const total = TABLAS.reduce((suma, tabla) => suma + respaldo.tablas[tabla].length, 0);

  if (!confirmar) {
    return { simulada: true, filas: total, insertados: 0, omitidos: 0 };
  }

  const resultado = { simulada: false, filas: total, insertados: 0, omitidos: 0 };

  await db.transaction(async transaccion => {
    for (const tabla of TABLAS) {
      for (const fila of respaldo.tablas[tabla]) {
        const cambiaron = await transaccion.run(
          INSERTAR[tabla],
          valoresDeFila(tabla, fila)
        );

        if (cambiaron.changes > 0) resultado.insertados += 1;
        else resultado.omitidos += 1;
      }
    }

    await actualizarSecuencias(transaccion);
  });

  return resultado;
}

async function principal() {
  const archivo = process.argv[2];
  const confirmar = process.argv.includes('--confirmar');

  if (!archivo || archivo.startsWith('--')) {
    throw new Error('Uso: node restaurar-respaldo.js respaldo.json [--confirmar]');
  }

  const respaldo = JSON.parse(readFileSync(resolve(archivo), 'utf8'));
  const resultado = await restaurarRespaldo(respaldo, { confirmar });

  console.log(
    resultado.simulada
      ? `Simulación: ${resultado.filas} filas. No se escribió nada.`
      : `Restauración: ${resultado.insertados} insertadas, ` +
        `${resultado.omitidos} omitidas. No se borró ni sobrescribió nada.`
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await principal();
  } finally {
    await db.close();
  }
}
