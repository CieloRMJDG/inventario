import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directorioTemporal = mkdtempSync(join(tmpdir(), 'inventario-reportes-'));
process.env.DATABASE_PATH = join(directorioTemporal, 'inventario.sqlite');

const { db } = await import('../db.js');
const {
  generarReportePdf,
  generarReporteExcel,
  validarRango,
  anchoTextoHelvetica,
  dividirTextoAncho
} = await import('../reportes.js');

after(async () => {
  await db.close();
  rmSync(directorioTemporal, { recursive: true, force: true });
});

test('genera un PDF con los movimientos del rango y excluye los de otras fechas', async () => {
  await db.run(`
    INSERT INTO tipos (nombre)
    SELECT ? WHERE NOT EXISTS (SELECT 1 FROM tipos WHERE nombre = ?)
  `, ['Tipo reporte', 'Tipo reporte']);

  const tipo = await db.get('SELECT id FROM tipos WHERE nombre = ?', ['Tipo reporte']);
  const categoria = await db.get('SELECT id FROM categorias WHERE nombre = ?', ['IT']);

  await db.run(`
    INSERT INTO usuarios (usuario, nombre, contrasena_hash)
    VALUES (?, ?, ?)
  `, ['usuario-reporte', 'Usuario Reporte', 'hash-de-prueba']);

  const usuario = await db.get('SELECT id FROM usuarios WHERE usuario = ?', ['usuario-reporte']);

  await db.run(`
    INSERT INTO articulos (
      codigo, nombre, descripcion, categoria_id, tipo_id, talla, stock_inicial, stock_actual
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `, ['REP-1', 'Articulo de reporte', 'Con acento á', categoria.id, tipo.id, 'M', 2, 7]);

  const articulo = await db.get('SELECT id FROM articulos WHERE codigo = ?', ['REP-1']);

  await db.run(`
    INSERT INTO movimientos (
      articulo_id, usuario_id, tipo_movimiento, stock_anterior,
      stock_posterior, motivo, fecha
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `, [articulo.id, usuario.id, 'Entrada', 2, 7, 'Dentro de rango', '2026-11-26 15:30:00']);

  await db.run(`
    INSERT INTO movimientos (
      articulo_id, usuario_id, tipo_movimiento, stock_anterior,
      stock_posterior, motivo, fecha
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `, [articulo.id, usuario.id, 'Salida', 7, 6, 'Fuera de rango', '2026-11-25 15:30:00']);

  await db.run(`
    INSERT INTO articulos (
      codigo, nombre, descripcion, categoria_id, tipo_id, talla, stock_inicial, stock_actual
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `, ['SINMOV', 'Articulo sin movimiento', '', categoria.id, tipo.id, 'S', 4, 4]);

  await db.run(`
    INSERT INTO articulos (
      codigo, nombre, descripcion, categoria_id, tipo_id, talla, stock_inicial, stock_actual
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `, ['AGOTADO', 'Articulo agotado', '', categoria.id, tipo.id, 'L', 0, 0]);

  const pdf = await generarReportePdf({
    desde: '2026-11-26',
    hasta: '2026-11-26',
    nombreUsuario: 'Usuario Reporte'
  });

  const contenido = pdf.toString('latin1');

  assert.ok(Buffer.isBuffer(pdf));
  assert.equal(pdf.subarray(0, 8).toString('latin1'), '%PDF-1.4');
  assert.ok(contenido.includes('Reporte de inventario'));
  assert.ok(contenido.includes('Dentro de rango'));
  assert.ok(!contenido.includes('Fuera de rango'));
  assert.ok(contenido.includes('Resumen del periodo'));
  assert.ok(contenido.includes('Analisis por categoria'));
  assert.ok(contenido.includes('Analisis por tipo'));
  assert.ok(contenido.includes('Unidades en stock por categoria'));
  assert.ok(contenido.includes('Unidades movidas por tipo'));
  assert.ok(contenido.includes('Inventario completo al cierre'));
  assert.ok(contenido.includes('SINMOV'));
  assert.ok(contenido.includes('AGOTADO'));
  assert.ok(contenido.includes('Articulos sin movimiento en el periodo: 2'));
  assert.ok(contenido.includes('Articulos con stock en cero: 1'));
  assert.ok(contenido.includes('/Type /Page'));
  assert.ok(contenido.trimEnd().endsWith('%%EOF'));

  const inicioXref = Number(contenido.match(/startxref\n(\d+)/)?.[1]);
  assert.ok(inicioXref > 0);
  assert.equal(pdf.subarray(inicioXref, inicioXref + 4).toString('latin1'), 'xref');

  const offsets = [...contenido.matchAll(/^(\d{10}) 00000 n $/gm)].map(coincidencia =>
    Number(coincidencia[1])
  );
  assert.ok(offsets.length >= 6);
  offsets.forEach((offset, indice) => {
    assert.ok(
      pdf.subarray(offset).toString('latin1').startsWith(`${indice + 1} 0 obj`),
      `El objeto ${indice + 1} no está en la posición indicada por xref.`
    );
  });
});

test('genera un Excel con hojas y datos del rango', async () => {
  const excel = await generarReporteExcel({
    desde: '2026-11-26',
    hasta: '2026-11-26',
    nombreUsuario: 'Usuario Reporte'
  });
  assert.ok(Buffer.isBuffer(excel));
  assert.equal(excel.subarray(0, 2).toString('latin1'), 'PK');

  const { inflateRawSync } = await import('node:zlib');
  const archivos = new Map();
  let offset = 0;
  while (offset + 30 <= excel.length && excel.readUInt32LE(offset) === 0x04034b50) {
    const nombreLen = excel.readUInt16LE(offset + 26);
    const extraLen = excel.readUInt16LE(offset + 28);
    const comprimidoLen = excel.readUInt32LE(offset + 18);
    const nombre = excel.subarray(offset + 30, offset + 30 + nombreLen).toString('utf8');
    const datos = excel.subarray(offset + 30 + nombreLen + extraLen, offset + 30 + nombreLen + extraLen + comprimidoLen);
    archivos.set(nombre, inflateRawSync(datos).toString('utf8'));
    offset += 30 + nombreLen + extraLen + comprimidoLen;
  }

  assert.ok(archivos.has('xl/workbook.xml'));
  assert.ok(archivos.has('xl/worksheets/sheet1.xml'));
  const workbook = archivos.get('xl/workbook.xml');
  assert.ok(workbook.includes('Resumen'));
  assert.ok(workbook.includes('Inventario'));
  assert.ok(workbook.includes('Movimientos'));
  const inventario = archivos.get('xl/worksheets/sheet2.xml');
  assert.ok(inventario.includes('REP-1'));
  assert.ok(inventario.includes('SINMOV'));
});

test('el texto del PDF se ajusta al ancho de su columna y no invade la siguiente', () => {
  const codigo = 'MKCO-BONOCASINO-01';
  assert.ok(anchoTextoHelvetica(codigo, 8) <= 102 - 6);

  const lineas = dividirTextoAncho(
    'CAJA ROJA ESCARAPELAS VACIAS CON LOGO',
    120 - 6,
    8,
    2
  );
  assert.ok(lineas.length <= 2);
  for (const linea of lineas) {
    assert.ok(anchoTextoHelvetica(linea, 8) <= 120 - 6);
  }
});

test('valida el formato y el orden de las fechas', () => {
  assert.throws(
    () => validarRango('26/11/2026', '2026-11-26'),
    /formato AAAA-MM-DD/
  );
  assert.throws(
    () => validarRango('2026-12-01', '2026-11-30'),
    /posterior/
  );
  assert.throws(
    () => validarRango('2020-01-01', '2026-12-31'),
    /5 años/
  );
  assert.deepEqual(validarRango('2026-11-26', '2026-11-27'), {
    desde: '2026-11-26',
    hasta: '2026-11-27'
  });
});
