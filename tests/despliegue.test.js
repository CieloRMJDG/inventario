import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (...partes) => readFileSync(join(raiz, ...partes), 'utf8');

test('las rutas anidadas de usuarios tienen su propia función en Vercel', () => {
  // Vercel solo enruta un nivel con api/[...path].js; sin estos archivos,
  // /api/usuarios/promover y /api/usuarios/restablecer dan 404 de plataforma.
  assert.match(leer('api', 'usuarios', 'promover.js'), /manejador-vercel\.js/);
  assert.match(leer('api', 'usuarios', 'restablecer.js'), /manejador-vercel\.js/);
  assert.match(leer('api', '[...path].js'), /manejador-vercel\.js/);
  assert.match(leer('manejador-vercel.js'), /manejarSolicitud/);
});

test('la creación del esquema PostgreSQL se serializa entre instancias', () => {
  // Vercel arranca varias funciones a la vez. Sin la llave de asesoría,
  // dos CREATE TABLE IF NOT EXISTS pueden chocar en pg_type_typname_nsp_index.
  const codigo = leer('db.js');
  assert.match(codigo, /pg_advisory_xact_lock/);
  assert.match(codigo, /await pool\.connect\(\)/);
  assert.match(codigo, /await cliente\.query\('BEGIN'\)/);
  assert.match(codigo, /await cliente\.query\('COMMIT'\)/);
});

test('el endpoint de reportes normaliza el formato y ofrece PDF o Excel', () => {
  const servidor = leer('server.js');
  assert.match(servidor, /searchParams\.get\('formato'\) \|\| 'pdf'\)\.toLowerCase\(\)/);
  assert.match(servidor, /formato === 'excel'/);
  assert.match(servidor, /generarReporteExcel/);
  assert.match(servidor, /spreadsheetml\.sheet/);
});

test('la copia de Google Sheets usa Apps Script con secreto y reescritura completa', () => {
  const appsScript = leer('google-sheets', 'Codigo.gs');
  const sincronizacion = leer('hoja-google.js');

  assert.match(appsScript, /function doPost/);
  assert.match(appsScript, /getProperty\('SECRETO'\)/);
  assert.match(appsScript, /datos\.operacion === 'todo'/);
  assert.match(appsScript, /buscarFilaPorId/);

  assert.match(sincronizacion, /GOOGLE_SHEETS_URL/);
  assert.match(sincronizacion, /GOOGLE_SHEETS_SECRET/);
  assert.match(sincronizacion, /sincronizarTodo/);
  assert.match(sincronizacion, /intentarSincronizar/);
});
