import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const estilos = readFileSync(new URL('../public/estilos.css', import.meta.url), 'utf8');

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

test('todas las vistas tienen una flecha al panel principal', () => {
  assert.match(app, /const iconoFlecha =/);
  assert.match(app, /class="barra-navegacion"/);
  assert.match(app, /class="boton-panel"/);
  assert.match(app, /Ir al panel principal/);

  assert.match(estilos, /\.barra-navegacion\s*\{/);
  assert.match(estilos, /\.boton-panel\s*\{/);
  assert.match(estilos, /body\.pagina-ingreso \.barra-navegacion/);

  assert.doesNotMatch(app, /botonVolver/);
  assert.doesNotMatch(app, /Volver a Artículos/);
});
