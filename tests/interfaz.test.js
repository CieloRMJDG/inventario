import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const estilos = readFileSync(new URL('../public/estilos.css', import.meta.url), 'utf8');
const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const manifiesto = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
const icono = readFileSync(new URL('../public/icono-app.svg', import.meta.url), 'utf8');

test('la tabla abre editar y esa pantalla muestra editar y mover stock juntos', () => {
  assert.match(app, /class="boton-editar" data-editar=/);
  assert.match(app, /\$\{iconoLapiz\}/);
  assert.match(app, /\[data-editar\]/);
  assert.match(app, /class="paneles-edicion"/);
  assert.match(app, /<h2 id="titulo-editar">Editar artículo<\/h2>/);
  assert.match(app, /<h2 id="titulo-mover">Mover stock<\/h2>/);
  assert.match(app, /formularioApi\('\/api\/movimientos'/);
  assert.match(app, /name="stock_esperado"/);

  assert.match(estilos, /\.boton-editar\s*\{/);
  assert.match(estilos, /\.paneles-edicion\s*\{/);
  assert.match(estilos, /\.formulario-articulo\.en-tarjeta\s*\{/);

  assert.doesNotMatch(app, /renderizarMovimiento/);
  assert.doesNotMatch(app, /\/inventario\/movimiento/);
});

test('el alta de artículos es rápida y avisa de códigos repetidos', () => {
  assert.match(app, /id="codigo-articulo"/);
  assert.match(app, /id="codigo-estado"/);
  assert.match(app, /codigosExistentes/);
  assert.match(app, /setCustomValidity/);
  assert.match(app, /Guardar y agregar otro/);
  assert.match(app, /<button type="submit" name="accion" value="otro">/);
  assert.doesNotMatch(app, />Guardar artículo</);
  assert.doesNotMatch(app, /evento\.submitter/);
  assert.match(app, /sessionStorage/);
  assert.match(app, /campoCodigo\.focus\(\)/);
  assert.match(app, /detalle-opcional/);
  assert.match(app, /sugerencias-tipos/);

  assert.match(estilos, /\.estado-formulario\s*\{/);
  assert.match(estilos, /#codigo-estado\[data-duplicado="true"\]/);
});

test('las vistas secundarias tienen flecha al panel principal y el panel no', () => {
  assert.match(app, /const iconoFlecha =/);
  assert.match(app, /class="barra-navegacion"/);
  assert.match(app, /class="boton-panel"/);
  assert.match(app, /Ir al panel principal/);
  assert.match(app, /document\.body\.className = 'vista-principal'/);

  assert.match(estilos, /\.barra-navegacion\s*\{/);
  assert.match(estilos, /\.boton-panel\s*\{/);
  assert.match(estilos, /body\.pagina-ingreso \.barra-navegacion/);
  assert.match(estilos, /body\.vista-principal \.barra-navegacion/);

  assert.doesNotMatch(app, /botonVolver/);
  assert.doesNotMatch(app, /Volver a Artículos/);
});

test('los formularios se refrescan aunque la redirección repita el mismo hash', () => {
  assert.match(app, /const destino = formulario\.dataset\.redirect/);
  assert.match(app, /window\.location\.hash === destino/);
  assert.match(app, /manejarRuta\(\)/);
});

test('la administración muestra el estado de la copia en Google Sheets', () => {
  assert.match(app, /Copia en Google Sheets/);
  assert.match(app, /api\('\/api\/hoja'\)/);
  assert.match(app, /Sincronizar todo ahora/);
  assert.match(app, /insignia-ok/);
  assert.match(app, /pendientes/);

  assert.match(estilos, /\.insignia-ok\s*\{/);
  assert.match(estilos, /\.aviso-pendientes\s*\{/);
});

test('los reportes permiten elegir PDF administrativo o Excel', () => {
  assert.match(app, /name="formato"/);
  assert.match(app, /value="pdf"/);
  assert.match(app, /value="excel"/);
  assert.match(app, /PDF administrativo/);
  assert.match(app, /Excel de datos/);
  assert.match(app, /descargarReporte\(datos\.desde, datos\.hasta, formato\)/);
  assert.match(app, /formato === 'excel' \? 'xlsx' : 'pdf'/);
  assert.match(estilos, /\.campo-formato-reporte\s*\{/);
  assert.match(estilos, /\.opcion-formato\s*\{/);
});

test('el panel principal muestra cantidades por categoría y su gráfica al lado', () => {
  assert.match(app, /function contarPorCategoria/);
  assert.match(app, /function graficoPorCategoria/);
  assert.match(app, /class="panel-resumen"/);
  assert.match(app, /class="lista-categorias"/);
  assert.match(app, /class="grafica-donut"/);
  assert.match(app, /stroke-dasharray/);
  assert.match(app, /resumenPorCategoria\(articulos\)/);

  assert.match(estilos, /\.panel-resumen\s*\{/);
  assert.match(estilos, /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  assert.match(estilos, /\.grafica-donut\s*\{/);
});

test('la app web expone icono y manifiesto instalable', () => {
  assert.match(index, /<link rel="icon" href="\/icono-app\.svg" type="image\/svg\+xml">/);
  assert.match(index, /<link rel="apple-touch-icon" href="\/icono-app\.svg">/);
  assert.match(index, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  assert.match(index, /<meta name="theme-color" content="#e96657">/);

  assert.equal(manifiesto.short_name, 'Inventario');
  assert.equal(manifiesto.display, 'standalone');
  assert.equal(manifiesto.start_url, '/');
  assert.ok(Array.isArray(manifiesto.icons) && manifiesto.icons.length >= 1);
  assert.equal(manifiesto.icons[0].src, '/icono-app.svg');

  assert.match(icono, /<svg/);
  assert.match(icono, /#e96657|#cf5145|#f2856f/);
});
