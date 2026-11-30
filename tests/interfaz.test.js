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
