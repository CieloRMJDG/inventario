import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directorioTemporal = mkdtempSync(join(tmpdir(), 'inventario-respaldo-'));
process.env.DATABASE_PATH = join(directorioTemporal, 'inventario.sqlite');

const { db } = await import('../db.js');
const { generarRespaldo } = await import('../respaldo.js');
const { restaurarRespaldo } = await import('../restaurar-respaldo.js');

after(async () => {
  await db.close();
  rmSync(directorioTemporal, { recursive: true, force: true });
});

test('el respaldo incluye los datos y excluye las sesiones', async () => {
  const respaldo = await generarRespaldo();

  assert.equal(respaldo.version, 1);
  assert.deepEqual(Object.keys(respaldo.tablas), [
    'categorias', 'tipos', 'usuarios', 'articulos', 'movimientos'
  ]);
  assert.ok(respaldo.tablas.categorias.length >= 4);
  assert.ok(!('sesiones' in respaldo.tablas));
  assert.ok(!('sesiones' in respaldo.conteos));
});

test('restaurar no borra ni sobrescribe y solo inserta lo que falta', async () => {
  await db.run(`
    INSERT INTO tipos (nombre)
    SELECT ? WHERE NOT EXISTS (SELECT 1 FROM tipos WHERE nombre = ?)
  `, ['Tipo respaldo', 'Tipo respaldo']);

  const respaldo = await generarRespaldo();

  const simulacion = await restaurarRespaldo(respaldo);
  assert.equal(simulacion.simulada, true);
  assert.equal(simulacion.insertados, 0);

  const categoria = respaldo.tablas.categorias[0];
  const tipo = respaldo.tablas.tipos[0];
  const totalArticulos = respaldo.tablas.articulos.length;
  respaldo.tablas.articulos.push({
    id: 99999,
    codigo: 'RESP-EXTRA',
    nombre: 'Articulo del respaldo',
    descripcion: '',
    categoria_id: categoria.id,
    tipo_id: tipo.id,
    talla: '',
    stock_inicial: 3,
    stock_actual: 3
  });

  const primera = await restaurarRespaldo(respaldo, { confirmar: true });
  assert.equal(primera.insertados, 1);

  const articulo = await db.get('SELECT * FROM articulos WHERE codigo = ?', ['RESP-EXTRA']);
  assert.equal(articulo.nombre, 'Articulo del respaldo');

  const segunda = await restaurarRespaldo(respaldo, { confirmar: true });
  assert.equal(segunda.insertados, 0);
  assert.equal(segunda.omitidos, primera.filas);

  const conteo = await db.get('SELECT COUNT(*) AS n FROM articulos');
  assert.equal(conteo.n, totalArticulos + 1);
});
