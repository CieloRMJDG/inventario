import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directorioTemporal = mkdtempSync(join(tmpdir(), 'inventario-usuarios-http-'));
process.env.DATABASE_PATH = join(directorioTemporal, 'inventario.sqlite');
process.env.FRONTEND_URL = 'http://localhost:3000';

const { db } = await import('../db.js');
const { crearUsuario } = await import('../autenticacion.js');
const { manejarSolicitud } = await import('../server.js');

const servidor = createServer(manejarSolicitud);
await new Promise(resolver => servidor.listen(0, '127.0.0.1', resolver));
const { port } = servidor.address();
const base = `http://127.0.0.1:${port}`;
const origen = 'http://localhost:3000';

after(async () => {
  await new Promise(resolver => servidor.close(resolver));
  await db.close();
  rmSync(directorioTemporal, { recursive: true, force: true });
});

async function iniciarSesion(usuario, contrasena) {
  const respuesta = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origen },
    body: JSON.stringify({ usuario, contrasena })
  });
  assert.equal(respuesta.status, 200);

  const cookie = respuesta.headers.get('set-cookie');
  assert.ok(cookie?.startsWith('sesion='));
  return cookie.split(';')[0];
}

async function promover(cookie, usuario) {
  return fetch(`${base}/api/usuarios/promover`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origen,
      Cookie: cookie
    },
    body: JSON.stringify({ usuario })
  });
}

test('la ruta de promover cuenta funciona y es idempotente', async () => {
  await crearUsuario('admin-http', 'Admin HTTP', 'clave-segura-1234', 'administrador');
  await crearUsuario('juliana-http', 'Juliana HTTP', 'clave-segura-1234', 'inventario');

  const cookie = await iniciarSesion('admin-http', 'clave-segura-1234');

  const primera = await promover(cookie, 'juliana-http');
  assert.equal(primera.status, 200);
  assert.deepEqual(await primera.json(), { status: 'promoted' });

  const cuenta = await db.get(
    'SELECT perfil FROM usuarios WHERE usuario = ?',
    ['juliana-http']
  );
  assert.equal(cuenta.perfil, 'administrador');

  const segunda = await promover(cookie, 'juliana-http');
  assert.equal(segunda.status, 200);
  assert.deepEqual(await segunda.json(), { status: 'already_admin' });
});

test('una cuenta de inventario no puede promover a otras cuentas', async () => {
  await crearUsuario('inventario-http', 'Inventario HTTP', 'clave-segura-1234', 'inventario');
  const cookie = await iniciarSesion('inventario-http', 'clave-segura-1234');

  const respuesta = await promover(cookie, 'juliana-http');
  assert.equal(respuesta.status, 403);
  assert.match((await respuesta.json()).error, /administración/i);
});
