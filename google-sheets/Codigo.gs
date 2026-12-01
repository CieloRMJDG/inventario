/**
 * Copia del inventario en Google Sheets.
 *
 * Instrucciones en README.md, sección "Copia en Google Sheets".
 * Este archivo se pega en el editor de Apps Script de la hoja de cálculo.
 */

const HOJA_INVENTARIO = 'Inventario';
const HOJA_MOVIMIENTOS = 'Movimientos';

const CABECERAS_INVENTARIO = [
  'ID', 'Código', 'Nombre', 'Descripción', 'Categoría', 'Tipo',
  'Talla', 'Stock inicial', 'Stock actual', 'Copiado el'
];

const CABECERAS_MOVIMIENTOS = [
  'ID', 'Fecha', 'Código', 'Artículo', 'Categoría', 'Tipo de movimiento',
  'Stock anterior', 'Stock posterior', 'Motivo', 'Usuario'
];

function doGet() {
  return responder({ ok: true, mensaje: 'Copia de inventario conectada.' });
}

function doPost(evento) {
  const bloqueo = LockService.getScriptLock();

  try {
    if (!evento || !evento.postData || !evento.postData.contents) {
      return responder({ ok: false, error: 'La solicitud llegó vacía.' });
    }

    bloqueo.waitLock(30000);

    const secretoEsperado = PropertiesService
      .getScriptProperties()
      .getProperty('SECRETO');

    if (!secretoEsperado) {
      return responder({
        ok: false,
        error: 'Falta la propiedad SECRETO en la configuración del Apps Script.'
      });
    }

    const datos = JSON.parse(evento.postData.contents);

    if (String(datos.secreto || '') !== String(secretoEsperado)) {
      return responder({ ok: false, error: 'El secreto no coincide.' });
    }

    const libro = SpreadsheetApp.getActiveSpreadsheet();
    const inventario = obtenerHoja(libro, HOJA_INVENTARIO, CABECERAS_INVENTARIO);
    const movimientos = obtenerHoja(libro, HOJA_MOVIMIENTOS, CABECERAS_MOVIMIENTOS);

    if (datos.operacion === 'articulo') {
      guardarFila(
        inventario,
        datos.articulo.id,
        filaArticulo(datos.articulo)
      );
      return responder({ ok: true, operacion: 'articulo' });
    }

    if (datos.operacion === 'movimiento') {
      guardarFila(
        movimientos,
        datos.movimiento.id,
        filaMovimiento(datos.movimiento)
      );
      return responder({ ok: true, operacion: 'movimiento' });
    }

    if (datos.operacion === 'todo') {
      const articulos = Array.isArray(datos.articulos) ? datos.articulos : [];
      const historial = Array.isArray(datos.movimientos) ? datos.movimientos : [];

      reemplazarHoja(
        inventario,
        CABECERAS_INVENTARIO,
        articulos.map(filaArticulo)
      );
      reemplazarHoja(
        movimientos,
        CABECERAS_MOVIMIENTOS,
        historial.map(filaMovimiento)
      );

      return responder({
        ok: true,
        operacion: 'todo',
        articulos: articulos.length,
        movimientos: historial.length
      });
    }

    return responder({ ok: false, error: 'Operación no reconocida.' });
  } catch (error) {
    return responder({
      ok: false,
      error: String(error && error.message ? error.message : error)
    });
  } finally {
    try {
      bloqueo.releaseLock();
    } catch (_) {
      // El bloqueo pudo no haberse adquirido.
    }
  }
}

function responder(contenido) {
  return ContentService
    .createTextOutput(JSON.stringify(contenido))
    .setMimeType(ContentService.MimeType.JSON);
}

function obtenerHoja(libro, nombre, cabeceras) {
  let hoja = libro.getSheetByName(nombre);

  if (!hoja) {
    hoja = libro.insertSheet(nombre);
  }

  if (hoja.getLastRow() === 0) {
    hoja.getRange(1, 1, 1, cabeceras.length)
      .setValues([cabeceras])
      .setFontWeight('bold');
    hoja.setFrozenRows(1);
  }

  return hoja;
}

function filaArticulo(articulo) {
  return [
    articulo.id,
    articulo.codigo,
    articulo.nombre,
    articulo.descripcion,
    articulo.categoria,
    articulo.tipo,
    articulo.talla,
    articulo.stockInicial,
    articulo.stockActual,
    new Date()
  ];
}

function filaMovimiento(movimiento) {
  return [
    movimiento.id,
    movimiento.fecha,
    movimiento.codigo,
    movimiento.articulo,
    movimiento.categoria,
    movimiento.tipoMovimiento,
    movimiento.stockAnterior,
    movimiento.stockPosterior,
    movimiento.motivo,
    movimiento.usuario
  ];
}

function buscarFilaPorId(hoja, id) {
  const ultimaFila = hoja.getLastRow();

  if (ultimaFila < 2) return 0;

  const ids = hoja.getRange(2, 1, ultimaFila - 1, 1).getValues();

  for (let indice = 0; indice < ids.length; indice += 1) {
    if (String(ids[indice][0]) === String(id)) {
      return indice + 2;
    }
  }

  return 0;
}

function guardarFila(hoja, id, fila) {
  const existente = buscarFilaPorId(hoja, id);

  if (existente > 0) {
    hoja.getRange(existente, 1, 1, fila.length).setValues([fila]);
  } else {
    hoja.appendRow(fila);
  }
}

function reemplazarHoja(hoja, cabeceras, filas) {
  hoja.clearContents();
  hoja.getRange(1, 1, 1, cabeceras.length)
    .setValues([cabeceras])
    .setFontWeight('bold');
  hoja.setFrozenRows(1);

  if (filas.length > 0) {
    hoja.getRange(2, 1, filas.length, cabeceras.length).setValues(filas);
  }
}
