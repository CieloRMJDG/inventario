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
