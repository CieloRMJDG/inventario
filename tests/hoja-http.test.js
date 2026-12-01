import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directorioTemporal = mkdtempSync(join(tmpdir(), 'inventario-hoja-http-'));
process.env.DATABASE_PATH = join(directorioTemporal, 'inventario.sqlite');
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.GOOGLE_SHEETS_URL = 'https://script.google.com/macros/s/prueba/exec';
process.env.GOOGLE_SHEETS_SECRET = 'secreto-de-prueba-largo';

const { db } = await import('../db.js');
const { crearUsuario } = await import('../autenticacion.js');
const { manejarSolicitud } = await import('../server.js');

const fetchReal = globalThis.fetch;
const solicitudesGoogle = [];
const servidor = createServer(manejarSolicitud);
let base;
let cookieAdmin;
let cookieInventario;

before(async () => {
  await new Promise(resolver => servidor.listen(0, '127.0.0.1', resolver));
  base = `http://127.0.0.1:${servidor.address().port}`;

  globalThis.fetch = async (url, opciones) => {
    if (!String(url).startsWith('https://script.google.com')) {
      return fetchReal(url, opciones);
    }

    solicitudesGoogle.push(JSON.parse(opciones.body));
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  await crearUsuario('admin-hoja', 'Admin Hoja', 'clave-segura-1234', 'administrador');
  await crearUsuario('inventario-hoja', 'Inventario Hoja', 'clave-segura-1234', 'inventario');
  cookieAdmin = await iniciarSesion('admin-hoja');
  cookieInventario = await iniciarSesion('inventario-hoja');
});

after(async () => {
  globalThis.fetch = fetchReal;
  await new Promise(resolver => servidor.close(resolver));
  await db.close();
  rmSync(directorioTemporal, { recursive: true, force: true });
});

async function iniciarSesion(usuario) {
  const respuesta = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
    body: JSON.stringify({ usuario, contrasena: 'clave-segura-1234' })
  });
  assert.equal(respuesta.status, 200);
  return respuesta.headers.get('set-cookie').split(';')[0];
}

async function pedir(ruta, cookie, metodo = 'GET', datos) {
  return fetch(`${base}${ruta}`, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000',
      Cookie: cookie
    },
    body: datos ? JSON.stringify(datos) : undefined
  });
}

async function crearArticulo(codigo) {
  return pedir('/api/articulos', cookieAdmin, 'POST', {
    codigo,
    nombre: `Artículo ${codigo}`,
    descripcion: '',
    categoria: 'Marketing',
    tipo_nuevo: 'Camisetas',
    talla: '',
    stock_inicial: '4'
  });
}

test('el estado de la hoja está disponible solo para administradores', async () => {
  const propio = await pedir('/api/hoja', cookieAdmin);
  assert.equal(propio.status, 200);
  const estado = await propio.json();
  assert.equal(estado.configurada, true);
  assert.equal(estado.pendientes, 0);

  const ajeno = await pedir('/api/hoja', cookieInventario);
  assert.equal(ajeno.status, 403);
});

test('crear un artículo lo copia automáticamente a la hoja', async () => {
  solicitudesGoogle.length = 0;

  const respuesta = await crearArticulo('HTTP-HOJA-01');
  assert.equal(respuesta.status, 201);
  const contenido = await respuesta.json();
  assert.equal(contenido.hoja.ok, true);

  assert.equal(solicitudesGoogle.length, 1);
  assert.equal(solicitudesGoogle[0].operacion, 'articulo');
  assert.equal(solicitudesGoogle[0].articulo.codigo, 'HTTP-HOJA-01');
  assert.equal(solicitudesGoogle[0].articulo.stockActual, 4);
});

test('registrar un movimiento lo copia automáticamente a la hoja', async () => {
  solicitudesGoogle.length = 0;

  const respuesta = await pedir('/api/movimientos', cookieAdmin, 'POST', {
    codigo: 'HTTP-HOJA-01',
    tipo_movimiento: 'Entrada',
    cantidad: '2',
    stock_esperado: '4',
    motivo: 'Compra'
  });
  assert.equal(respuesta.status, 201);

  assert.equal(solicitudesGoogle.length, 1);
  assert.equal(solicitudesGoogle[0].operacion, 'movimiento');
  assert.equal(solicitudesGoogle[0].movimiento.codigo, 'HTTP-HOJA-01');
  assert.equal(solicitudesGoogle[0].movimiento.stockPosterior, 6);
});

test('la sincronización completa reescribe la hoja y limpia pendientes', async () => {
  solicitudesGoogle.length = 0;

  const respuesta = await pedir('/api/hoja', cookieAdmin, 'POST', {
    accion: 'completa'
  });
  assert.equal(respuesta.status, 200);

  const contenido = await respuesta.json();
  assert.equal(contenido.ok, true);
  assert.equal(contenido.articulos, 1);
  assert.equal(contenido.movimientos, 1);
  assert.equal(solicitudesGoogle.length, 1);
  assert.equal(solicitudesGoogle[0].operacion, 'todo');

  const estado = await (await pedir('/api/hoja', cookieAdmin)).json();
  assert.equal(estado.pendientes, 0);
});

test('una cuenta de inventario no puede disparar la sincronización completa', async () => {
  const respuesta = await pedir('/api/hoja', cookieInventario, 'POST', {
    accion: 'completa'
  });
  assert.equal(respuesta.status, 403);
});
