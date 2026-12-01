import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directorioTemporal = mkdtempSync(join(tmpdir(), 'inventario-hoja-'));
process.env.DATABASE_PATH = join(directorioTemporal, 'inventario.sqlite');
delete process.env.GOOGLE_SHEETS_URL;
delete process.env.GOOGLE_SHEETS_SECRET;

const { db } = await import('../db.js');
const { crearUsuario } = await import('../autenticacion.js');
const { guardarArticulo } = await import('../articulos.js');
const { registrarMovimiento } = await import('../movimientos.js');
const {
  estadoHoja,
  intentarSincronizar,
  sincronizarArticulo,
  sincronizarMovimiento,
  sincronizarTodo
} = await import('../hoja-google.js');

const fetchOriginal = globalThis.fetch;
let solicitudes = [];

function formulario(datos) {
  return new URLSearchParams(
    Object.entries(datos).map(([clave, valor]) => [clave, String(valor)])
  );
}

function simularGoogle(respuesta = { ok: true }) {
  globalThis.fetch = async (url, opciones) => {
    solicitudes.push({
      url,
      cabeceras: opciones.headers,
      cuerpo: JSON.parse(opciones.body)
    });
    return new Response(JSON.stringify(respuesta), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
}

async function crearArticulo(codigo = 'HOJA-01') {
  return guardarArticulo(formulario({
    codigo,
    nombre: `Artículo ${codigo}`,
    descripcion: 'Copia de prueba',
    categoria: 'Marketing',
    tipo_nuevo: 'Camisetas',
    talla: 'M',
    stock_inicial: '7'
  }));
}

async function crearMovimiento(usuarioId, codigo = 'HOJA-01') {
  return registrarMovimiento(formulario({
    codigo,
    tipo_movimiento: 'Entrada',
    cantidad: '3',
    stock_esperado: '7',
    motivo: 'Compra'
  }), usuarioId);
}

beforeEach(() => {
  solicitudes = [];
  delete process.env.GOOGLE_SHEETS_URL;
  delete process.env.GOOGLE_SHEETS_SECRET;
  globalThis.fetch = fetchOriginal;
});

after(async () => {
  globalThis.fetch = fetchOriginal;
  await db.close();
  rmSync(directorioTemporal, { recursive: true, force: true });
});

test('sin configuración no intenta conectarse y lo informa', async () => {
  const articuloId = await crearArticulo('SIN-CONFIG');

  assert.deepEqual(await sincronizarArticulo(articuloId), { omitido: true });

  const estado = await estadoHoja();
  assert.equal(estado.configurada, false);
  assert.equal(estado.pendientes, 0);
  assert.equal(solicitudes.length, 0);
});

test('sincroniza un artículo con su stock y categoría', async () => {
  process.env.GOOGLE_SHEETS_URL = 'https://script.google.com/macros/s/prueba/exec';
  process.env.GOOGLE_SHEETS_SECRET = 'secreto-de-prueba-largo';
  simularGoogle();

  const articuloId = await crearArticulo('HOJA-01');
  const resultado = await intentarSincronizar(
    `articulo:${articuloId}`,
    () => sincronizarArticulo(articuloId)
  );

  assert.equal(resultado.ok, true);
  assert.equal(solicitudes.length, 1);
  assert.equal(solicitudes[0].cuerpo.secreto, 'secreto-de-prueba-largo');
  assert.equal(solicitudes[0].cuerpo.operacion, 'articulo');
  assert.deepEqual(
    solicitudes[0].cuerpo.articulo,
    {
      id: articuloId,
      codigo: 'HOJA-01',
      nombre: 'Artículo HOJA-01',
      descripcion: 'Copia de prueba',
      categoria: 'Marketing',
      tipo: 'Camisetas',
      talla: 'M',
      stockInicial: 7,
      stockActual: 7
    }
  );

  const estado = await estadoHoja();
  assert.equal(estado.pendientes, 0);
  assert.ok(estado.ultimaSincronizacion);
});

test('sincroniza un movimiento con el usuario que lo registró', async () => {
  process.env.GOOGLE_SHEETS_URL = 'https://script.google.com/macros/s/prueba/exec';
  process.env.GOOGLE_SHEETS_SECRET = 'secreto-de-prueba-largo';
  simularGoogle();

  await crearUsuario('persona-hoja', 'Persona Hoja', 'clave-segura-1234', 'administrador');
  const usuario = await db.get(
    'SELECT id FROM usuarios WHERE usuario = ?',
    ['persona-hoja']
  );
  await crearArticulo('HOJA-02');
  const movimientoId = await crearMovimiento(usuario.id, 'HOJA-02');

  const resultado = await intentarSincronizar(
    `movimiento:${movimientoId}`,
    () => sincronizarMovimiento(movimientoId)
  );

  assert.equal(resultado.ok, true);
  assert.equal(solicitudes[0].cuerpo.operacion, 'movimiento');
  assert.equal(solicitudes[0].cuerpo.movimiento.id, movimientoId);
  assert.equal(solicitudes[0].cuerpo.movimiento.codigo, 'HOJA-02');
  assert.equal(solicitudes[0].cuerpo.movimiento.tipoMovimiento, 'Entrada');
  assert.equal(solicitudes[0].cuerpo.movimiento.stockAnterior, 7);
  assert.equal(solicitudes[0].cuerpo.movimiento.stockPosterior, 10);
  assert.equal(solicitudes[0].cuerpo.movimiento.usuario, 'Persona Hoja');
});

test('sigue la redirección de Apps Script y lee el JSON final', async () => {
  let recibido;
  const mock = createServer((solicitud, respuesta) => {
    if (solicitud.method === 'POST') {
      const partes = [];
      solicitud.on('data', parte => partes.push(parte));
      solicitud.on('end', () => {
        recibido = JSON.parse(Buffer.concat(partes).toString('utf8'));
        respuesta.writeHead(302, { Location: '/resultado' });
        respuesta.end();
      });
      return;
    }

    respuesta.writeHead(200, { 'Content-Type': 'application/json' });
    respuesta.end(JSON.stringify({ ok: true }));
  });

  await new Promise(resolver => mock.listen(0, '127.0.0.1', resolver));
  process.env.GOOGLE_SHEETS_URL =
    `http://127.0.0.1:${mock.address().port}/exec`;
  process.env.GOOGLE_SHEETS_SECRET = 'secreto-de-prueba-largo';

  try {
    const articuloId = await crearArticulo('HOJA-REDIRECT');
    const resultado = await sincronizarArticulo(articuloId);

    assert.equal(resultado.ok, true);
    assert.equal(recibido.operacion, 'articulo');
    assert.equal(recibido.articulo.codigo, 'HOJA-REDIRECT');
    assert.equal(recibido.secreto, 'secreto-de-prueba-largo');
  } finally {
    await new Promise(resolver => mock.close(resolver));
  }
});

test('un fallo de Google deja el cambio pendiente y la copia completa lo recupera', async () => {
  process.env.GOOGLE_SHEETS_URL = 'https://script.google.com/macros/s/prueba/exec';
  process.env.GOOGLE_SHEETS_SECRET = 'secreto-de-prueba-largo';

  const articuloId = await crearArticulo('HOJA-03');
  globalThis.fetch = async () => {
    throw new Error('sin red');
  };

  const fallo = await intentarSincronizar(
    `articulo:${articuloId}`,
    () => sincronizarArticulo(articuloId)
  );

  assert.equal(fallo.ok, false);
  let estado = await estadoHoja();
  assert.equal(estado.pendientes, 1);
  assert.match(estado.ultimoError, /No se pudo conectar con Google Sheets/);

  simularGoogle();
  const totalArticulos = Number(
    (await db.get('SELECT COUNT(*) AS total FROM articulos')).total
  );
  const totalMovimientos = Number(
    (await db.get('SELECT COUNT(*) AS total FROM movimientos')).total
  );
  const completo = await sincronizarTodo();

  assert.equal(completo.ok, true);
  assert.equal(completo.articulos, totalArticulos);
  assert.equal(completo.movimientos, totalMovimientos);
  assert.equal(solicitudes.at(-1).cuerpo.operacion, 'todo');
  assert.equal(solicitudes.at(-1).cuerpo.articulos.length, totalArticulos);
  assert.equal(solicitudes.at(-1).cuerpo.movimientos.length, totalMovimientos);

  estado = await estadoHoja();
  assert.equal(estado.pendientes, 0);
  assert.equal(estado.ultimoError, null);
});
