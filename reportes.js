// Generadores de reportes sin dependencias externas.
// PDF: administrativo, con gráficas y resumen visual.
// Excel: libro .xlsx con datos tabulares para análisis.

import { deflateRawSync } from 'node:zlib';
import { db, esPostgres } from './db.js';

const LIMITE_MOVIMIENTOS = 10000;
const MAXIMO_DIAS = 1830; // 5 años
const DESPLAZAMIENTO_BOGOTA_MS = -5 * 60 * 60 * 1000;
const ANCHO_PAGINA = 612;
const ALTO_PAGINA = 792;
const MARGEN = 36;
const ANCHO_UTIL = ANCHO_PAGINA - MARGEN * 2;

const COLOR_TEXTO = '0.18 0.16 0.16 rg';
const COLOR_SUAVE = '0.42 0.39 0.38 rg';
const COLOR_ENTRADA = '0.24 0.58 0.39 rg';
const COLOR_SALIDA = '0.76 0.30 0.30 rg';
const COLOR_AJUSTE = '0.83 0.60 0.20 rg';
const PALETA = [
  '0.84 0.44 0.25 rg',
  '0.34 0.53 0.75 rg',
  '0.33 0.64 0.44 rg',
  '0.79 0.61 0.24 rg',
  '0.58 0.41 0.70 rg',
  '0.42 0.63 0.68 rg',
  '0.70 0.43 0.48 rg',
  '0.44 0.44 0.44 rg'
];

export class ErrorReporte extends Error {}

function esFechaValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [anio, mes, dia] = valor.split('-').map(Number);
  if (anio < 2000 || anio > 2100) return false;

  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio &&
    fecha.getUTCMonth() === mes - 1 &&
    fecha.getUTCDate() === dia;
}

export function validarRango(desde, hasta) {
  if (!esFechaValida(desde) || !esFechaValida(hasta)) {
    throw new ErrorReporte('Indica las fechas en formato AAAA-MM-DD.');
  }
  if (desde > hasta) {
    throw new ErrorReporte('La fecha inicial no puede ser posterior a la final.');
  }

  const dias = (
    Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)
  ) / 86400000;

  if (dias > MAXIMO_DIAS) {
    throw new ErrorReporte('El rango máximo permitido es de 5 años.');
  }

  return { desde, hasta };
}

function sumarUnDia(fechaISO) {
  const fecha = new Date(`${fechaISO}T00:00:00Z`);
  fecha.setUTCDate(fecha.getUTCDate() + 1);
  return fecha.toISOString().slice(0, 10);
}

function limitesConsulta({ desde, hasta }) {
  // Bogotá es UTC-5 todo el año. El límite final es exclusivo.
  const diaSiguiente = sumarUnDia(hasta);
  if (esPostgres) {
    return [`${desde}T05:00:00Z`, `${diaSiguiente}T05:00:00Z`];
  }
  return [`${desde} 05:00:00`, `${diaSiguiente} 05:00:00`];
}

function fechaComoDate(valor) {
  if (valor instanceof Date) return valor;
  if (typeof valor === 'number') return new Date(valor);
  const texto = String(valor ?? '').trim();
  return new Date(texto.includes('T') ? texto : `${texto.replace(' ', 'T')}Z`);
}

function formatearFechaBogota(valor) {
  const original = fechaComoDate(valor);
  if (Number.isNaN(original.getTime())) return '-';

  const fecha = new Date(original.getTime() + DESPLAZAMIENTO_BOGOTA_MS);
  const dos = numero => String(numero).padStart(2, '0');
  return `${dos(fecha.getUTCDate())}/${dos(fecha.getUTCMonth() + 1)}/` +
    `${fecha.getUTCFullYear()} ${dos(fecha.getUTCHours())}:${dos(fecha.getUTCMinutes())}`;
}

function formatearFechaCorta(fechaISO) {
  const [anio, mes, dia] = fechaISO.split('-');
  return `${dia}/${mes}/${anio}`;
}

function numeroSeguro(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : 0;
}

function conSigno(valor) {
  if (valor > 0) return `+${valor}`;
  return String(valor);
}

async function consultarArticulos() {
  return db.all(`
    SELECT a.id, a.codigo, a.nombre, a.descripcion, a.talla,
           a.stock_inicial, a.stock_actual,
           c.nombre AS categoria, t.nombre AS tipo
    FROM articulos AS a
    JOIN categorias AS c ON c.id = a.categoria_id
    JOIN tipos AS t ON t.id = a.tipo_id
    ORDER BY c.nombre ASC, a.nombre ASC, a.codigo ASC
  `);
}

async function consultarMovimientos(rango) {
  const [inicio, fin] = limitesConsulta(rango);
  const movimientos = await db.all(`
    SELECT m.fecha, m.tipo_movimiento, m.stock_anterior, m.stock_posterior,
           m.motivo, a.id AS articulo_id, a.codigo, a.nombre AS articulo,
           c.nombre AS categoria, u.nombre AS usuario
    FROM movimientos AS m
    JOIN articulos AS a ON a.id = m.articulo_id
    JOIN categorias AS c ON c.id = a.categoria_id
    JOIN usuarios AS u ON u.id = m.usuario_id
    WHERE m.fecha >= ? AND m.fecha < ?
    ORDER BY m.fecha ASC, m.id ASC
    LIMIT ${LIMITE_MOVIMIENTOS + 1}
  `, [inicio, fin]);

  if (movimientos.length > LIMITE_MOVIMIENTOS) {
    throw new ErrorReporte(
      `El rango supera los ${LIMITE_MOVIMIENTOS} movimientos. Acorta las fechas.`
    );
  }

  return movimientos;
}

// Suma los movimientos posteriores al cierre del periodo para reconstruir el
// stock que tenía cada artículo al finalizar el rango seleccionado.
async function consultarNetosPosteriores(rango) {
  const [, fin] = limitesConsulta(rango);
  return db.all(`
    SELECT m.articulo_id,
           SUM(m.stock_posterior - m.stock_anterior) AS neto_posterior
    FROM movimientos AS m
    WHERE m.fecha >= ?
    GROUP BY m.articulo_id
  `, [fin]);
}

function calcularInventario(articulos, movimientos, netos) {
  const movimientosPorArticulo = new Map();

  for (const movimiento of movimientos) {
    const clave = String(movimiento.articulo_id);
    let fila = movimientosPorArticulo.get(clave);
    if (!fila) {
      fila = {
        movimientos: 0,
        entradas: 0,
        salidas: 0,
        ajustes: 0,
        unidadesAjuste: 0,
        netoAjuste: 0,
        unidadesMovidas: 0
      };
      movimientosPorArticulo.set(clave, fila);
    }

    const diferencia = numeroSeguro(movimiento.stock_posterior) -
      numeroSeguro(movimiento.stock_anterior);
    fila.movimientos += 1;

    if (movimiento.tipo_movimiento === 'Entrada') {
      fila.entradas += Math.abs(diferencia);
      fila.unidadesMovidas += Math.abs(diferencia);
    } else if (movimiento.tipo_movimiento === 'Salida') {
      fila.salidas += Math.abs(diferencia);
      fila.unidadesMovidas += Math.abs(diferencia);
    } else {
      fila.ajustes += 1;
      fila.unidadesAjuste += Math.abs(diferencia);
      fila.netoAjuste += diferencia;
      fila.unidadesMovidas += Math.abs(diferencia);
    }
  }

  const netosPorArticulo = new Map(
    netos.map(neto => [String(neto.articulo_id), numeroSeguro(neto.neto_posterior)])
  );

  return articulos.map(articulo => {
    const vacio = {
      movimientos: 0,
      entradas: 0,
      salidas: 0,
      ajustes: 0,
      unidadesAjuste: 0,
      netoAjuste: 0,
      unidadesMovidas: 0
    };
    const movimientosArticulo = movimientosPorArticulo.get(String(articulo.id)) || vacio;
    const netoPosterior = netosPorArticulo.get(String(articulo.id)) || 0;

    // stock_actual es el stock de hoy; al restar lo ocurrido después del cierre
    // obtenemos el stock al final del periodo. El inicial sale de restar el
    // movimiento neto del rango.
    const stockFinal = numeroSeguro(articulo.stock_actual) - netoPosterior;
    const netoRango = movimientosArticulo.entradas -
      movimientosArticulo.salidas +
      movimientosArticulo.netoAjuste;
    const stockInicial = stockFinal - netoRango;

    return {
      id: articulo.id,
      codigo: articulo.codigo,
      nombre: articulo.nombre,
      categoria: articulo.categoria,
      tipo: articulo.tipo,
      talla: articulo.talla || '',
      stockInicial,
      stockFinal,
      diferencia: stockFinal - stockInicial,
      ...movimientosArticulo
    };
  });
}

function resumirPorCampo(inventario, campo) {
  const grupos = new Map();

  for (const fila of inventario) {
    const clave = fila[campo] || 'Sin dato';
    let grupo = grupos.get(clave);
    if (!grupo) {
      grupo = {
        etiqueta: clave,
        articulos: 0,
        unidades: 0,
        entradas: 0,
        salidas: 0,
        ajustes: 0
      };
      grupos.set(clave, grupo);
    }

    grupo.articulos += 1;
    grupo.unidades += fila.stockFinal;
    grupo.entradas += fila.entradas;
    grupo.salidas += fila.salidas;
    grupo.ajustes += fila.unidadesAjuste;
  }

  const lista = [...grupos.values()].sort((a, b) =>
    b.unidades - a.unidades || a.etiqueta.localeCompare(b.etiqueta)
  );
  const totalUnidades = lista.reduce((total, grupo) => total + grupo.unidades, 0);

  return lista.map(grupo => ({
    ...grupo,
    porcentaje: totalUnidades > 0 ? (grupo.unidades / totalUnidades) * 100 : 0
  }));
}

function calcularResumen(movimientos, inventario) {
  const entradas = movimientos.filter(m => m.tipo_movimiento === 'Entrada');
  const salidas = movimientos.filter(m => m.tipo_movimiento === 'Salida');
  const ajustes = movimientos.filter(m => m.tipo_movimiento === 'Ajuste');
  const sumar = (lista, selector) => lista.reduce((total, movimiento) => {
    const valor = Number(selector(movimiento));
    return total + (Number.isFinite(valor) ? valor : 0);
  }, 0);

  return {
    total: movimientos.length,
    entradas: entradas.length,
    salidas: salidas.length,
    ajustes: ajustes.length,
    unidadesEntrada: sumar(entradas, m => m.stock_posterior - m.stock_anterior),
    unidadesSalida: sumar(salidas, m => m.stock_anterior - m.stock_posterior),
    unidadesAjuste: sumar(ajustes,
      m => Math.abs(m.stock_posterior - m.stock_anterior)),
    articulos: new Set(movimientos.map(m => m.codigo)).size,
    articulosTotal: inventario.length,
    totalUnidades: inventario.reduce((total, fila) => total + fila.stockFinal, 0),
    sinMovimiento: inventario.filter(fila => fila.movimientos === 0).length,
    stockCero: inventario.filter(fila => fila.stockFinal === 0).length
  };
}

function aTextoPdf(valor) {
  const equivalencias = {
    '‘': "'", '’': "'", '“': '"', '”': '"',
    '–': '-', '—': '-', '…': '...', '→': '->',
    '\u00a0': ' '
  };

  let resultado = '';
  for (const caracter of String(valor ?? '')) {
    if (equivalencias[caracter] !== undefined) {
      resultado += equivalencias[caracter];
    } else {
      const codigo = caracter.codePointAt(0);
      if (codigo >= 32 && codigo <= 255) resultado += caracter;
      else if (codigo === 10 || codigo === 13) resultado += ' ';
      else resultado += '?';
    }
  }

  return resultado
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

// Anchos aproximados de Helvetica (unidades de 1/1000 em). Sirven para
// recortar el texto según el ancho real de cada columna y evitar que una
// celda se monte sobre la siguiente.
const ANCHOS_HELVETICA = {
  ' ': 278, '!': 278, '"': 355, '#': 556, '$': 556, '%': 889, '&': 667,
  "'": 191, '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333,
  '.': 278, '/': 278, ':': 278, ';': 278, '<': 584, '=': 584, '>': 584,
  '?': 556, '@': 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722,
  I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667,
  Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667,
  Y: 667, Z: 611,
  '[': 278, '\\': 278, ']': 278, '^': 469, '_': 556, '`': 333,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556,
  i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556,
  q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500,
  y: 500, z: 500,
  '{': 334, '|': 260, '}': 334, '~': 584
};

export function anchoTextoHelvetica(valor, tamaño = 8) {
  let ancho = 0;
  for (const caracter of String(valor ?? '')) {
    ancho += (ANCHOS_HELVETICA[caracter] || 556) * tamaño / 1000;
  }
  // Margen de seguridad para texto en mayúsculas y negritas.
  return ancho * 1.03;
}

function recortarConPuntos(valor, anchoMaximo, tamaño) {
  const puntos = '...';
  if (anchoTextoHelvetica(valor, tamaño) <= anchoMaximo) return valor;

  let recorte = String(valor ?? '');
  while (recorte && anchoTextoHelvetica(`${recorte}${puntos}`, tamaño) > anchoMaximo) {
    recorte = recorte.slice(0, -1);
  }
  return `${recorte}${puntos}`;
}

export function dividirTextoAncho(valor, anchoMaximo, tamaño, limite = 3) {
  const palabras = String(valor ?? '').trim().split(/\s+/).filter(Boolean);
  const lineas = [];
  let linea = '';

  const agregarPalabra = palabra => {
    let resto = palabra;
    while (resto && anchoTextoHelvetica(resto, tamaño) > anchoMaximo) {
      if (linea) {
        lineas.push(linea);
        linea = '';
      }

      let corte = '';
      for (const caracter of resto) {
        if (corte && anchoTextoHelvetica(`${corte}${caracter}`, tamaño) > anchoMaximo) break;
        corte += caracter;
      }
      // Si ni un carácter cabe, lo dejamos solo para no entrar en bucle.
      if (!corte) corte = resto[0];
      lineas.push(corte);
      resto = resto.slice(corte.length);
    }

    if (!resto) return;
    if (!linea) {
      linea = resto;
    } else if (anchoTextoHelvetica(`${linea} ${resto}`, tamaño) <= anchoMaximo) {
      linea += ` ${resto}`;
    } else {
      lineas.push(linea);
      linea = resto;
    }
  };

  for (const palabra of palabras) agregarPalabra(palabra);
  if (linea) lineas.push(linea);
  if (!lineas.length) lineas.push('');

  if (lineas.length > limite) {
    const recortadas = lineas.slice(0, limite);
    recortadas[limite - 1] = recortarConPuntos(
      recortadas[limite - 1],
      anchoMaximo,
      tamaño
    );
    return recortadas;
  }

  return lineas;
}

const numero = valor => String(Math.round(valor * 100) / 100);

class Pdf {
  constructor(meta) {
    this.meta = meta;
    this.paginas = [];
    this.comandos = [];
    this.numero = 1;
    this.y = 0;
    this.nuevaPagina();
  }

  nuevaPagina(columnasTabla = null) {
    if (this.comandos.length) {
      this.paginas.push(this.comandos.join('\n'));
    }
    this.comandos = [];
    this.numero = this.paginas.length + 1;
    this.dibujarCabecera();

    this.y = 698;
    if (columnasTabla) {
      this.dibujarEncabezadoTabla(columnasTabla);
    }
  }

  texto(x, y, valor, opciones = {}) {
    const tamaño = opciones.tamaño || 9;
    const fuente = opciones.fuente || 'F1';
    const color = opciones.color || '0 0 0 rg';
    this.comandos.push(
      'BT',
      color,
      `/${fuente} ${numero(tamaño)} Tf`,
      `1 0 0 1 ${numero(x)} ${numero(y)} Tm`,
      `(${aTextoPdf(valor)}) Tj`,
      'ET'
    );
  }

  anchoTexto(valor, tamaño, negrita = false) {
    // Aproximación suficiente para alinear números con Helvetica.
    return String(valor ?? '').length * tamaño * (negrita ? 0.56 : 0.52);
  }

  textoDerecha(xDerecha, y, valor, opciones = {}) {
    const tamaño = opciones.tamaño || 9;
    const ancho = this.anchoTexto(valor, tamaño, opciones.fuente === 'F2');
    this.texto(xDerecha - ancho, y, valor, opciones);
  }

  rectangulo(x, y, ancho, alto, color) {
    this.comandos.push(
      color,
      `${numero(x)} ${numero(y)} ${numero(ancho)} ${numero(alto)} re f`
    );
  }

  linea(x1, y1, x2, y2) {
    this.comandos.push(
      '0.82 0.82 0.82 RG',
      `${numero(x1)} ${numero(y1)} m`,
      `${numero(x2)} ${numero(y2)} l`,
      'S'
    );
  }

  dibujarCabecera() {
    this.rectangulo(MARGEN, 716, ANCHO_UTIL, 60, '0.98 0.94 0.91 rg');
    this.texto(MARGEN + 10, 758, 'Reporte de inventario', {
      fuente: 'F2', tamaño: 15, color: COLOR_TEXTO
    });
    this.texto(MARGEN + 10, 741,
      `Inventario completo y analisis del periodo: ` +
      `${formatearFechaCorta(this.meta.desde)} a ${formatearFechaCorta(this.meta.hasta)}`,
      { tamaño: 9, color: '0.35 0.32 0.31 rg' }
    );
    this.texto(MARGEN + 10, 726,
      `Generado por ${this.meta.generadoPor || 'Inventario'} - ${this.meta.generadoEn}`,
      { tamaño: 8, color: '0.45 0.42 0.41 rg' }
    );

    this.linea(MARGEN, 28, ANCHO_PAGINA - MARGEN, 28);
    this.texto(ANCHO_PAGINA - MARGEN - 70, 14, `Pagina ${this.numero}`, {
      tamaño: 8, color: '0.45 0.45 0.45 rg'
    });
  }

  tituloSeccion(titulo, reservado = 40) {
    if (this.y - (24 + reservado) < 48) {
      this.nuevaPagina();
    }
    this.y -= 6;
    this.texto(MARGEN, this.y, titulo, { fuente: 'F2', tamaño: 11, color: COLOR_TEXTO });
    this.y -= 16;
  }

  dibujarEncabezadoTabla(columnas) {
    if (this.y - 20 < 48) {
      this.nuevaPagina();
    }
    this.rectangulo(MARGEN, this.y + 3, ANCHO_UTIL, 15, '0.96 0.94 0.92 rg');
    for (const columna of columnas) {
      const opciones = { fuente: 'F2', tamaño: 8 };
      if (columna.alinear === 'derecha') {
        this.textoDerecha(columna.x + columna.ancho - 3, this.y, columna.titulo, opciones);
      } else {
        this.texto(columna.x + 3, this.y, columna.titulo, opciones);
      }
    }
    this.y -= 18;
  }

  agregarFila(columnas, valores, indice) {
    const celdas = columnas.map((columna, indiceColumna) => {
      const valor = valores[indiceColumna];
      const esObjeto = valor !== null && typeof valor === 'object';
      const texto = esObjeto ? valor.texto : valor;
      const color = esObjeto ? valor.color : undefined;
      const lineas = columna.caracteres
        ? dividirTextoAncho(texto, columna.ancho - 6, 8, columna.lineas || 3)
        : [String(texto ?? '')];
      return { lineas, color };
    });
    const lineas = Math.max(...celdas.map(celda => celda.lineas.length));
    const altura = Math.max(17, lineas * 10 + 6);

    if (this.y - altura < 48) {
      this.nuevaPagina(columnas);
    }

    if (indice % 2 === 1) {
      this.rectangulo(MARGEN, this.y - altura + 10, ANCHO_UTIL, altura,
        '0.995 0.985 0.978 rg');
    }

    celdas.forEach((celda, indiceColumna) => {
      const columna = columnas[indiceColumna];
      celda.lineas.forEach((linea, numeroLinea) => {
        const opciones = { tamaño: 8 };
        if (celda.color) opciones.color = celda.color;
        if (columna.alinear === 'derecha') {
          this.textoDerecha(
            columna.x + columna.ancho - 3,
            this.y - numeroLinea * 10,
            linea,
            opciones
          );
        } else {
          this.texto(
            columna.x + 3,
            this.y - numeroLinea * 10,
            linea,
            opciones
          );
        }
      });
    });

    this.linea(MARGEN, this.y - altura + 8, ANCHO_PAGINA - MARGEN, this.y - altura + 8);
    this.y -= altura;
  }

  agregarTarjetas(tarjetas, porFila = 3, alto = 42) {
    const separacion = 8;
    const ancho = (ANCHO_UTIL - separacion * (porFila - 1)) / porFila;

    for (let inicio = 0; inicio < tarjetas.length; inicio += porFila) {
      if (this.y - alto < 52) {
        this.nuevaPagina();
      }
      const fila = tarjetas.slice(inicio, inicio + porFila);
      fila.forEach((tarjeta, indice) => {
        const x = MARGEN + indice * (ancho + separacion);
        this.rectangulo(x, this.y - alto, ancho, alto, '0.98 0.96 0.94 rg');
        this.texto(x + 8, this.y - 15, String(tarjeta.valor), {
          fuente: 'F2', tamaño: 14, color: tarjeta.color || COLOR_TEXTO
        });
        this.texto(x + 8, this.y - 29, tarjeta.etiqueta, {
          tamaño: 7.5, color: COLOR_SUAVE
        });
      });
      this.y -= alto + 6;
    }
  }

  agregarResumen(resumen) {
    this.tituloSeccion('Resumen del periodo', 120);
    this.agregarTarjetas([
      { etiqueta: 'Articulos registrados', valor: resumen.articulosTotal },
      { etiqueta: 'Unidades en stock', valor: resumen.totalUnidades },
      { etiqueta: 'Movimientos del periodo', valor: resumen.total },
      { etiqueta: 'Entradas (unidades)', valor: resumen.unidadesEntrada, color: COLOR_ENTRADA },
      { etiqueta: 'Salidas (unidades)', valor: resumen.unidadesSalida, color: COLOR_SALIDA },
      { etiqueta: 'Ajustes (unidades)', valor: resumen.unidadesAjuste, color: COLOR_AJUSTE }
    ]);
    this.y -= 2;
    this.texto(MARGEN, this.y,
      'El stock final corresponde al cierre del periodo seleccionado.',
      { tamaño: 7.5, color: COLOR_SUAVE });
    this.y -= 16;
  }

  agregarAnalisis(titulo, grupos, columnas) {
    this.tituloSeccion(titulo, 50);
    this.dibujarEncabezadoTabla(columnas);

    if (!grupos.length) {
      this.texto(MARGEN, this.y, 'No hay informacion para este periodo.',
        { tamaño: 9, color: COLOR_SUAVE });
      this.y -= 16;
      return;
    }

    grupos.forEach((grupo, indice) => {
      this.agregarFila(columnas, [
        grupo.etiqueta,
        grupo.articulos,
        grupo.unidades,
        `${grupo.porcentaje.toFixed(1)}%`,
        grupo.entradas,
        grupo.salidas,
        grupo.ajustes
      ], indice);
    });
    this.y -= 10;
  }

  agregarGrafica(titulo, filas, sufijo = 'unidades') {
    if (!filas.length) return;

    this.tituloSeccion(titulo, 24 + filas.length * 17);
    const maximo = Math.max(1, ...filas.map(fila => Number(fila.valor) || 0));
    const anchoEtiqueta = 96;
    const anchoValor = 76;
    const anchoBarra = ANCHO_UTIL - anchoEtiqueta - anchoValor - 10;

    for (const fila of filas) {
      if (this.y - 18 < 52) {
        this.nuevaPagina();
      }
      const valor = Number(fila.valor) || 0;
      const ancho = Math.max(0, Math.round((valor / maximo) * anchoBarra));

      this.texto(MARGEN, this.y, fila.etiqueta, { tamaño: 8.5, color: COLOR_TEXTO });
      this.rectangulo(
        MARGEN + anchoEtiqueta, this.y - 2, anchoBarra, 10, '0.93 0.93 0.93 rg'
      );
      if (ancho > 0) {
        this.rectangulo(
          MARGEN + anchoEtiqueta, this.y - 2, ancho, 10,
          fila.color || PALETA[0]
        );
      }
      this.texto(
        MARGEN + anchoEtiqueta + anchoBarra + 8,
        this.y,
        `${valor} ${sufijo}`.trim(),
        { tamaño: 8, color: COLOR_SUAVE }
      );
      this.y -= 17;
    }
    this.y -= 8;
  }

  agregarGraficaCategorias(grupos) {
    this.agregarGrafica(
      'Unidades en stock por categoria',
      grupos.map((grupo, indice) => ({
        etiqueta: grupo.etiqueta,
        valor: grupo.unidades,
        color: PALETA[indice % PALETA.length]
      }))
    );
  }

  agregarGraficaMovimientos(resumen) {
    this.agregarGrafica('Unidades movidas por tipo', [
      { etiqueta: 'Entradas', valor: resumen.unidadesEntrada, color: COLOR_ENTRADA },
      { etiqueta: 'Salidas', valor: resumen.unidadesSalida, color: COLOR_SALIDA },
      { etiqueta: 'Ajustes', valor: resumen.unidadesAjuste, color: COLOR_AJUSTE }
    ]);
  }

  agregarDestacados(destacados) {
    this.tituloSeccion('Top 10 articulos con mas movimiento', 50);
    if (!destacados.length) {
      this.texto(MARGEN, this.y, 'No se registraron movimientos en el periodo.',
        { tamaño: 9, color: COLOR_SUAVE });
      this.y -= 16;
      return;
    }

    this.dibujarEncabezadoTabla(columnasDestacados);
    destacados.forEach((fila, indice) => {
      this.agregarFila(columnasDestacados, [
        fila.codigo,
        fila.nombre,
        fila.movimientos,
        fila.entradas,
        fila.salidas,
        fila.unidadesAjuste,
        fila.stockFinal
      ], indice);
    });
    this.y -= 10;
  }

  agregarInventario(inventario, resumen) {
    this.tituloSeccion('Inventario completo al cierre', 60);

    if (!inventario.length) {
      this.texto(MARGEN, this.y, 'No hay articulos registrados.',
        { tamaño: 9, color: COLOR_SUAVE });
      this.y -= 16;
      return;
    }

    this.dibujarEncabezadoTabla(columnasInventario);
    inventario.forEach((fila, indice) => {
      const ajuste = fila.netoAjuste;
      const diferencia = fila.diferencia;
      this.agregarFila(columnasInventario, [
        fila.codigo,
        fila.nombre,
        fila.categoria,
        fila.tipo,
        fila.talla || '-',
        fila.stockInicial,
        fila.entradas || '-',
        fila.salidas || '-',
        ajuste === 0 ? '-' : conSigno(ajuste),
        fila.stockFinal,
        diferencia === 0
          ? '-'
          : {
              texto: conSigno(diferencia),
              color: diferencia > 0 ? COLOR_ENTRADA : COLOR_SALIDA
            }
      ], indice);
    });

    this.y -= 10;
    this.texto(MARGEN, this.y,
      `Articulos sin movimiento en el periodo: ${resumen.sinMovimiento}`,
      { tamaño: 8, color: COLOR_SUAVE });
    this.y -= 12;
    this.texto(MARGEN, this.y,
      `Articulos con stock en cero: ${resumen.stockCero}`,
      { tamaño: 8, color: COLOR_SUAVE });
    this.y -= 18;
  }

  agregarDetalleMovimientos(movimientos) {
    this.tituloSeccion('Detalle de movimientos', 50);

    if (!movimientos.length) {
      this.texto(MARGEN, this.y, 'No se registraron movimientos en el periodo.',
        { tamaño: 9, color: COLOR_SUAVE });
      this.y -= 16;
      return;
    }

    this.dibujarEncabezadoTabla(columnasMovimientos);
    movimientos.forEach((movimiento, indice) => {
      this.agregarFila(columnasMovimientos, [
        formatearFechaBogota(movimiento.fecha),
        `${movimiento.codigo} - ${movimiento.articulo}`,
        movimiento.categoria,
        movimiento.tipo_movimiento,
        movimiento.stock_anterior,
        movimiento.stock_posterior,
        movimiento.usuario,
        movimiento.motivo || '-'
      ], indice);
    });
  }

  finalizar() {
    this.paginas.push(this.comandos.join('\n'));

    const objetos = [];
    const kids = this.paginas.map((_, indice) => `${5 + indice * 2} 0 R`).join(' ');

    objetos.push({
      id: 1,
      contenido: `<< /Type /Catalog /Pages 2 0 R >>`
    });
    objetos.push({
      id: 2,
      contenido: `<< /Type /Pages /Kids [${kids}] /Count ${this.paginas.length} >>`
    });
    objetos.push({
      id: 3,
      contenido: `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`
    });
    objetos.push({
      id: 4,
      contenido: `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`
    });

    this.paginas.forEach((contenido, indice) => {
      const idPagina = 5 + indice * 2;
      const idContenido = idPagina + 1;
      objetos.push({
        id: idPagina,
        contenido:
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ANCHO_PAGINA} ${ALTO_PAGINA}] ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${idContenido} 0 R >>`
      });
      const bytes = Buffer.from(`${contenido}\n`, 'latin1');
      objetos.push({
        id: idContenido,
        contenido: Buffer.concat([
          Buffer.from(`<< /Length ${bytes.length} >>\nstream\n`, 'latin1'),
          bytes,
          Buffer.from('endstream', 'latin1')
        ])
      });
    });

    let pdf = Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1');
    const desplazamientos = {};

    for (const objeto of objetos) {
      desplazamientos[objeto.id] = pdf.length;
      const contenido = typeof objeto.contenido === 'string'
        ? Buffer.from(objeto.contenido, 'latin1')
        : objeto.contenido;
      pdf = Buffer.concat([
        pdf,
        Buffer.from(`${objeto.id} 0 obj\n`, 'latin1'),
        contenido,
        Buffer.from('\nendobj\n', 'latin1')
      ]);
    }

    const inicioXref = pdf.length;
    let xref = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
    for (let id = 1; id <= objetos.length; id += 1) {
      xref += `${String(desplazamientos[id]).padStart(10, '0')} 00000 n \n`;
    }

    pdf = Buffer.concat([
      pdf,
      Buffer.from(xref, 'latin1'),
      Buffer.from(
        `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\n` +
        `startxref\n${inicioXref}\n%%EOF\n`,
        'latin1'
      )
    ]);

    return pdf;
  }
}

const columnasCategoria = [
  { titulo: 'Categoria', x: MARGEN, ancho: 132, caracteres: 22 },
  { titulo: 'Articulos', x: MARGEN + 132, ancho: 64, alinear: 'derecha' },
  { titulo: 'Unidades', x: MARGEN + 196, ancho: 78, alinear: 'derecha' },
  { titulo: '%', x: MARGEN + 274, ancho: 48, alinear: 'derecha' },
  { titulo: 'Entradas', x: MARGEN + 322, ancho: 70, alinear: 'derecha' },
  { titulo: 'Salidas', x: MARGEN + 392, ancho: 70, alinear: 'derecha' },
  { titulo: 'Ajustes', x: MARGEN + 462, ancho: 78, alinear: 'derecha' }
];

const columnasTipo = [
  { titulo: 'Tipo', x: MARGEN, ancho: 132, caracteres: 22 },
  { titulo: 'Articulos', x: MARGEN + 132, ancho: 64, alinear: 'derecha' },
  { titulo: 'Unidades', x: MARGEN + 196, ancho: 78, alinear: 'derecha' },
  { titulo: '%', x: MARGEN + 274, ancho: 48, alinear: 'derecha' },
  { titulo: 'Entradas', x: MARGEN + 322, ancho: 70, alinear: 'derecha' },
  { titulo: 'Salidas', x: MARGEN + 392, ancho: 70, alinear: 'derecha' },
  { titulo: 'Ajustes', x: MARGEN + 462, ancho: 78, alinear: 'derecha' }
];

const columnasDestacados = [
  { titulo: 'Codigo', x: MARGEN, ancho: 102, caracteres: 18, lineas: 2 },
  { titulo: 'Articulo', x: MARGEN + 102, ancho: 178, caracteres: 40, lineas: 2 },
  { titulo: 'Movs.', x: MARGEN + 280, ancho: 50, alinear: 'derecha' },
  { titulo: 'Entradas', x: MARGEN + 330, ancho: 55, alinear: 'derecha' },
  { titulo: 'Salidas', x: MARGEN + 385, ancho: 55, alinear: 'derecha' },
  { titulo: 'Ajustes', x: MARGEN + 440, ancho: 50, alinear: 'derecha' },
  { titulo: 'Final', x: MARGEN + 490, ancho: 50, alinear: 'derecha' }
];

const columnasInventario = [
  { titulo: 'Codigo', x: MARGEN, ancho: 102, caracteres: 18, lineas: 2 },
  { titulo: 'Articulo', x: MARGEN + 102, ancho: 120, caracteres: 26, lineas: 2 },
  { titulo: 'Categoria', x: MARGEN + 222, ancho: 56, caracteres: 11, lineas: 1 },
  { titulo: 'Tipo', x: MARGEN + 278, ancho: 46, caracteres: 8, lineas: 1 },
  { titulo: 'Talla', x: MARGEN + 324, ancho: 36, caracteres: 7, lineas: 1 },
  { titulo: 'Inic.', x: MARGEN + 360, ancho: 28, alinear: 'derecha' },
  { titulo: 'Ent.', x: MARGEN + 388, ancho: 28, alinear: 'derecha' },
  { titulo: 'Sal.', x: MARGEN + 416, ancho: 28, alinear: 'derecha' },
  { titulo: 'Aju.', x: MARGEN + 444, ancho: 30, alinear: 'derecha' },
  { titulo: 'Final', x: MARGEN + 474, ancho: 34, alinear: 'derecha' },
  { titulo: 'Dif.', x: MARGEN + 508, ancho: 32, alinear: 'derecha' }
];

const columnasMovimientos = [
  { titulo: 'Fecha', x: MARGEN, ancho: 72, caracteres: 16, lineas: 2 },
  { titulo: 'Articulo', x: MARGEN + 72, ancho: 140, caracteres: 30, lineas: 3 },
  { titulo: 'Categoria', x: MARGEN + 212, ancho: 62, caracteres: 13, lineas: 2 },
  { titulo: 'Tipo', x: MARGEN + 274, ancho: 45, caracteres: 9, lineas: 2 },
  { titulo: 'Ant.', x: MARGEN + 319, ancho: 32, alinear: 'derecha' },
  { titulo: 'Post.', x: MARGEN + 351, ancho: 32, alinear: 'derecha' },
  { titulo: 'Registro', x: MARGEN + 383, ancho: 58, caracteres: 12, lineas: 2 },
  { titulo: 'Motivo', x: MARGEN + 441, ancho: 99, caracteres: 21, lineas: 3 }
];

export async function generarReportePdf({ desde, hasta, nombreUsuario }) {
  const rango = validarRango(desde, hasta);
  const [articulos, movimientos, netos] = await Promise.all([
    consultarArticulos(),
    consultarMovimientos(rango),
    consultarNetosPosteriores(rango)
  ]);

  const inventario = calcularInventario(articulos, movimientos, netos);
  const resumen = calcularResumen(movimientos, inventario);
  const categorias = resumirPorCampo(inventario, 'categoria');
  const tipos = resumirPorCampo(inventario, 'tipo');
  const destacados = inventario
    .filter(fila => fila.movimientos > 0)
    .sort((a, b) =>
      b.movimientos - a.movimientos ||
      b.unidadesMovidas - a.unidadesMovidas ||
      a.codigo.localeCompare(b.codigo)
    )
    .slice(0, 10);

  const pdf = new Pdf({
    desde: rango.desde,
    hasta: rango.hasta,
    generadoPor: nombreUsuario || 'Inventario',
    generadoEn: formatearFechaBogota(new Date())
  });

  pdf.agregarResumen(resumen);
  pdf.agregarAnalisis('Analisis por categoria', categorias, columnasCategoria);
  pdf.agregarGraficaCategorias(categorias);
  pdf.agregarAnalisis('Analisis por tipo', tipos, columnasTipo);
  pdf.agregarGraficaMovimientos(resumen);
  pdf.agregarDestacados(destacados);
  pdf.agregarInventario(inventario, resumen);
  pdf.agregarDetalleMovimientos(movimientos);

  return pdf.finalizar();
}

function escaparXml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function columnaExcel(indice) {
  let n = indice + 1;
  let letras = '';
  while (n > 0) {
    const resto = (n - 1) % 26;
    letras = String.fromCharCode(65 + resto) + letras;
    n = Math.floor((n - 1) / 26);
  }
  return letras;
}

function celdaExcel(fila, columna, valor, estilo = 0) {
  const ref = `${columnaExcel(columna)}${fila}`;
  const s = estilo ? ` s="${estilo}"` : '';
  if (typeof valor === 'number' && Number.isFinite(valor)) {
    return `<c r="${ref}"${s}><v>${valor}</v></c>`;
  }
  const texto = escaparXml(valor ?? '');
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${texto}</t></is></c>`;
}

function filaExcel(numeroFila, valores, estilos = []) {
  const celdas = valores.map((valor, indice) =>
    celdaExcel(numeroFila, indice, valor, estilos[indice] || 0)
  ).join('');
  return `<row r="${numeroFila}">${celdas}</row>`;
}

function hojaXml(filas, anchos = []) {
  const cols = anchos.length
    ? `<cols>${anchos.map((ancho, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${ancho}" customWidth="1"/>`
      ).join('')}</cols>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `${cols}<sheetData>${filas.join('')}</sheetData></worksheet>`;
}

const CRC32_TABLA = (() => {
  const tabla = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabla[i] = c >>> 0;
  }
  return tabla;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC32_TABLA[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function fechaZip(date = new Date()) {
  const anio = Math.max(1980, date.getFullYear());
  const mes = date.getMonth() + 1;
  const dia = date.getDate();
  const hora = date.getHours();
  const min = date.getMinutes();
  const seg = Math.floor(date.getSeconds() / 2);
  const dos = ((anio - 1980) << 9) | (mes << 5) | dia;
  const tiempo = (hora << 11) | (min << 5) | seg;
  return { tiempo, dos };
}

function crearZip(archivos) {
  const local = [];
  const central = [];
  let offset = 0;
  const { tiempo, dos } = fechaZip();

  for (const archivo of archivos) {
    const nombre = Buffer.from(archivo.nombre, 'utf8');
    const datos = Buffer.isBuffer(archivo.contenido)
      ? archivo.contenido
      : Buffer.from(archivo.contenido, 'utf8');
    const comprimido = deflateRawSync(datos);
    const crc = crc32(datos);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(tiempo, 10);
    localHeader.writeUInt16LE(dos, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(comprimido.length, 18);
    localHeader.writeUInt32LE(datos.length, 22);
    localHeader.writeUInt16LE(nombre.length, 26);
    localHeader.writeUInt16LE(0, 28);
    local.push(localHeader, nombre, comprimido);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(tiempo, 12);
    centralHeader.writeUInt16LE(dos, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(comprimido.length, 20);
    centralHeader.writeUInt32LE(datos.length, 24);
    centralHeader.writeUInt16LE(nombre.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    central.push(centralHeader, nombre);

    offset += localHeader.length + nombre.length + comprimido.length;
  }

  const centralBuffer = Buffer.concat(central);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(0, 4);
  fin.writeUInt16LE(0, 6);
  fin.writeUInt16LE(archivos.length, 8);
  fin.writeUInt16LE(archivos.length, 10);
  fin.writeUInt32LE(centralBuffer.length, 12);
  fin.writeUInt32LE(offset, 16);

  return Buffer.concat([...local, centralBuffer, fin]);
}

function estilosXlsx() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2">` +
    `<font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><name val="Calibri"/><color rgb="FFFFFFFF"/></font>` +
    `</fonts>` +
    `<fills count="3">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFE96657"/><bgColor indexed="64"/></patternFill></fill>` +
    `</fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="2">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
    `</cellXfs></styleSheet>`;
}

function libroXlsx(hojas) {
  const sheetXml = hojas.map((hoja, i) =>
    `<sheet name="${escaparXml(hoja.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
  ).join('');
  const rels = hojas.map((_, i) =>
    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
  ).join('');
  const contentTypes = hojas.map((_, i) =>
    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join('');

  return crearZip([
    { nombre: '[Content_Types].xml', contenido:
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      contentTypes + `</Types>` },
    { nombre: '_rels/.rels', contenido:
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>` },
    { nombre: 'xl/workbook.xml', contenido:
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${sheetXml}</sheets></workbook>` },
    { nombre: 'xl/_rels/workbook.xml.rels', contenido:
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      rels +
      `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>` },
    { nombre: 'xl/styles.xml', contenido: estilosXlsx() },
    ...hojas.map((hoja, i) => ({ nombre: `xl/worksheets/sheet${i + 1}.xml`, contenido: hoja.xml }))
  ]);
}

export async function generarReporteExcel({ desde, hasta, nombreUsuario }) {
  const rango = validarRango(desde, hasta);
  const [articulos, movimientos, netos] = await Promise.all([
    consultarArticulos(),
    consultarMovimientos(rango),
    consultarNetosPosteriores(rango)
  ]);

  const inventario = calcularInventario(articulos, movimientos, netos);
  const resumen = calcularResumen(movimientos, inventario);
  const categorias = resumirPorCampo(inventario, 'categoria');
  const tipos = resumirPorCampo(inventario, 'tipo');

  const encabezado = (cols) => cols.map(() => 1);
  const filasResumen = [
    filaExcel(1, ['Reporte de inventario'], [1]),
    filaExcel(2, ['Desde', rango.desde]),
    filaExcel(3, ['Hasta', rango.hasta]),
    filaExcel(4, ['Generado por', nombreUsuario || 'Inventario']),
    filaExcel(5, ['Generado en', formatearFechaBogota(new Date())]),
    filaExcel(6, []),
    filaExcel(7, ['Métrica', 'Valor'], [1, 1]),
    filaExcel(8, ['Artículos registrados', resumen.articulosTotal]),
    filaExcel(9, ['Unidades en stock', resumen.totalUnidades]),
    filaExcel(10, ['Movimientos del periodo', resumen.total]),
    filaExcel(11, ['Entradas (unidades)', resumen.unidadesEntrada]),
    filaExcel(12, ['Salidas (unidades)', resumen.unidadesSalida]),
    filaExcel(13, ['Ajustes (unidades)', resumen.unidadesAjuste]),
    filaExcel(14, ['Artículos con movimiento', resumen.articulos]),
    filaExcel(15, ['Artículos sin movimiento', resumen.sinMovimiento]),
    filaExcel(16, ['Artículos con stock en cero', resumen.stockCero])
  ];

  const columnasInventarioExcel = ['Código', 'Artículo', 'Categoría', 'Tipo', 'Talla', 'Stock inicial', 'Entradas', 'Salidas', 'Ajuste neto', 'Stock final', 'Diferencia', 'Movimientos'];
  const filasInventario = [
    filaExcel(1, columnasInventarioExcel, encabezado(columnasInventarioExcel)),
    ...inventario.map((fila, i) => filaExcel(i + 2, [
      fila.codigo, fila.nombre, fila.categoria, fila.tipo, fila.talla || '',
      fila.stockInicial, fila.entradas, fila.salidas, fila.netoAjuste,
      fila.stockFinal, fila.diferencia, fila.movimientos
    ]))
  ];

  const columnasMovExcel = ['Fecha', 'Código', 'Artículo', 'Categoría', 'Tipo movimiento', 'Stock anterior', 'Stock posterior', 'Diferencia', 'Usuario', 'Motivo'];
  const filasMovimientos = [
    filaExcel(1, columnasMovExcel, encabezado(columnasMovExcel)),
    ...movimientos.map((m, i) => filaExcel(i + 2, [
      formatearFechaBogota(m.fecha), m.codigo, m.articulo, m.categoria,
      m.tipo_movimiento, numeroSeguro(m.stock_anterior), numeroSeguro(m.stock_posterior),
      numeroSeguro(m.stock_posterior) - numeroSeguro(m.stock_anterior),
      m.usuario, m.motivo || ''
    ]))
  ];

  const columnasGrupo = ['Grupo', 'Artículos', 'Unidades', 'Porcentaje', 'Entradas', 'Salidas', 'Ajustes'];
  const filasCategoria = [
    filaExcel(1, columnasGrupo.map(c => c === 'Grupo' ? 'Categoría' : c), encabezado(columnasGrupo)),
    ...categorias.map((g, i) => filaExcel(i + 2, [g.etiqueta, g.articulos, g.unidades, `${g.porcentaje.toFixed(1)}%`, g.entradas, g.salidas, g.ajustes]))
  ];
  const filasTipo = [
    filaExcel(1, columnasGrupo.map(c => c === 'Grupo' ? 'Tipo' : c), encabezado(columnasGrupo)),
    ...tipos.map((g, i) => filaExcel(i + 2, [g.etiqueta, g.articulos, g.unidades, `${g.porcentaje.toFixed(1)}%`, g.entradas, g.salidas, g.ajustes]))
  ];

  return libroXlsx([
    { nombre: 'Resumen', xml: hojaXml(filasResumen, [34, 24]) },
    { nombre: 'Inventario', xml: hojaXml(filasInventario, [16, 30, 18, 16, 10, 12, 10, 10, 12, 12, 12, 12]) },
    { nombre: 'Movimientos', xml: hojaXml(filasMovimientos, [18, 16, 28, 16, 14, 12, 12, 12, 18, 34]) },
    { nombre: 'Por categoria', xml: hojaXml(filasCategoria, [22, 12, 12, 12, 12, 12, 12]) },
    { nombre: 'Por tipo', xml: hojaXml(filasTipo, [22, 12, 12, 12, 12, 12, 12]) }
  ]);
}
