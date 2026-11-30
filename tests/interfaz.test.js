import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const estilos = readFileSync(new URL('../public/estilos.css', import.meta.url), 'utf8');

test('la tabla ofrece solo el botón de editar con un lápiz', () => {
  assert.match(app, /class="boton-editar" data-editar=/);
  assert.match(app, /\$\{iconoLapiz\}/);
  assert.match(app, /\[data-editar\]/);
  assert.match(estilos, /\.boton-editar\s*\{/);

  assert.doesNotMatch(app, /Mover stock/);
  assert.doesNotMatch(app, /renderizarMovimiento/);
  assert.doesNotMatch(app, /\/inventario\/movimiento/);
});
