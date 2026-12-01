const app = document.querySelector('#app');
const apiBase = window.location.hostname.endsWith('.github.io')
  ? 'https://bodegastakeinventario.vercel.app'
  : '';

function enlace(ruta) {
  return `#${ruta}`;
}

const iconoLapiz = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
const iconoFlecha = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>`;

const escapar = valor => String(valor ?? '').replace(/[&<>"']/g, caracter => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[caracter]);

async function api(ruta, opciones = {}) {
  const respuesta = await fetch(`${apiBase}${ruta}`, {
    credentials: 'include',
    ...opciones,
    headers: {
      ...(opciones.body ? { 'Content-Type': 'application/json' } : {}),
      ...opciones.headers
    }
  });
  const contenido = await respuesta.json();

  if (!respuesta.ok) {
    throw new Error(contenido.error || 'No se pudo completar la operación.');
  }

  return contenido;
}

function enviarFormulario(ruta, datos, metodo = 'POST') {
  return api(ruta, {
    method: metodo,
    body: JSON.stringify(datos)
  });
}

function fechaLocalColombia() {
  return new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function descargarRespaldo() {
  const respuesta = await fetch(`${apiBase}/api/respaldo`, {
    credentials: 'include'
  });

  if (!respuesta.ok) {
    const contenido = await respuesta.json().catch(() => ({}));
    throw new Error(contenido.error || 'No se pudo descargar el respaldo.');
  }

  const blob = await respuesta.blob();
  const enlaceDescarga = URL.createObjectURL(blob);
  const ancla = document.createElement('a');
  ancla.href = enlaceDescarga;
  ancla.download = `respaldo-inventario-${fechaLocalColombia()}.json`;
  document.body.appendChild(ancla);
  ancla.click();
  ancla.remove();
  setTimeout(() => URL.revokeObjectURL(enlaceDescarga), 1000);
}

async function descargarReporte(desde, hasta, formato = 'pdf') {
  const consulta = new URLSearchParams({ desde, hasta, formato });
  const respuesta = await fetch(`${apiBase}/api/reportes?${consulta}`, {
    credentials: 'include'
  });

  if (!respuesta.ok) {
    const contenido = await respuesta.json().catch(() => ({}));
    throw new Error(contenido.error || 'No se pudo generar el reporte.');
  }

  const tipo = (respuesta.headers.get('content-type') || '').toLowerCase();
  const tiposEsperados = formato === 'excel'
    ? ['spreadsheetml.sheet', 'application/vnd.openxmlformats']
    : ['application/pdf'];
  if (!tiposEsperados.some(esperado => tipo.includes(esperado))) {
    throw new Error(`El servidor no devolvió un archivo ${formato.toUpperCase()}.`);
  }

  const extension = formato === 'excel' ? 'xlsx' : 'pdf';
  const blob = await respuesta.blob();
  const enlaceDescarga = URL.createObjectURL(blob);
  const ancla = document.createElement('a');
  ancla.href = enlaceDescarga;
  ancla.download = `reporte-inventario-${desde}-a-${hasta}.${extension}`;
  document.body.appendChild(ancla);
  ancla.click();
  ancla.remove();
  setTimeout(() => URL.revokeObjectURL(enlaceDescarga), 1000);
}

function pagina(titulo, contenido) {
  document.title = `${titulo} | Inventario`;
  app.innerHTML = `
    <nav class="barra-navegacion" aria-label="Navegación principal">
      <a class="boton-panel" href="${enlace('/inventario')}" title="Ir al panel principal" aria-label="Ir al panel principal">
        ${iconoFlecha}
        <span>Panel principal</span>
      </a>
    </nav>
    ${contenido}
  `;
}

function mostrarError(error) {
  let aviso = app.querySelector('[role="alert"]');

  if (!aviso) {
    aviso = document.createElement('p');
    aviso.setAttribute('role', 'alert');
    app.prepend(aviso);
  }

  aviso.textContent = error.message;
}

function formularioApi(ruta, redireccion, contenido, clase = '', metodo = 'POST') {
  return `<form class="${clase}" data-api="${ruta}" data-metodo="${metodo}" data-redirect="${enlace(redireccion)}">${contenido}</form>`;
}

function renderizarIngreso() {
  pagina('Ingreso', `
    <div class="tarjeta-ingreso">
      <h1>Inventario</h1>
      <p class="subtitulo">Ingresa con tu cuenta autorizada.</p>
      ${formularioApi('/api/session', '/inventario', `
        <label>Usuario
          <input name="usuario" autocomplete="username" required>
        </label>
        <label>Contraseña
          <input name="contrasena" type="password" autocomplete="current-password" required>
        </label>
        <button type="submit">Iniciar sesión</button>
      `, 'formulario-ingreso')}
    </div>
  `);
  document.body.className = 'pagina-ingreso';
}

const coloresGrafica = [
  '#e96657', '#f2a65a', '#4c9f9b', '#7b6cb5', '#5b8dd9', '#c96a9c', '#8aa75f'
];

function contarPorCategoria(articulos) {
  const conteos = new Map();
  for (const articulo of articulos) {
    const categoria = articulo.categoria || 'Sin categoría';
    conteos.set(categoria, (conteos.get(categoria) || 0) + 1);
  }
  return [...conteos.entries()]
    .map(([categoria, cantidad]) => ({ categoria, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad);
}

function graficoPorCategoria(conteos) {
  const total = conteos.reduce((suma, fila) => suma + fila.cantidad, 0);
  if (!total) {
    return '<p class="campo-ayuda">Aún no hay artículos para graficar.</p>';
  }

  const radio = 54;
  const circunferencia = 2 * Math.PI * radio;
  let acumulado = 0;

  const segmentos = conteos.map((fila, indice) => {
    const longitud = (fila.cantidad / total) * circunferencia;
    const inicio = acumulado;
    acumulado += longitud;
    const color = coloresGrafica[indice % coloresGrafica.length];

    return `<circle cx="70" cy="70" r="${radio}" fill="none"
      stroke="${color}" stroke-width="18"
      stroke-dasharray="${longitud.toFixed(2)} ${(circunferencia - longitud).toFixed(2)}"
      stroke-dashoffset="${(-inicio).toFixed(2)}"
      transform="rotate(-90 70 70)"></circle>`;
  }).join('');

  const descripcion = conteos
    .map(fila => `${fila.categoria}: ${fila.cantidad}`)
    .join(', ');

  return `
    <div class="grafica-donut" role="img" aria-label="Distribución de artículos. ${escapar(descripcion)}">
      <svg viewBox="0 0 140 140" aria-hidden="true">
        <circle cx="70" cy="70" r="${radio}" fill="none" stroke="#f1e7e0" stroke-width="18"></circle>
        ${segmentos}
      </svg>
      <div class="grafica-centro">
        <strong>${total}</strong>
        <span>artículos</span>
      </div>
    </div>
  `;
}

function resumenPorCategoria(articulos) {
  const conteos = contarPorCategoria(articulos);
  const total = conteos.reduce((suma, fila) => suma + fila.cantidad, 0);

  const filas = conteos.map((fila, indice) => {
    const color = coloresGrafica[indice % coloresGrafica.length];
    const porcentaje = total ? Math.round((fila.cantidad / total) * 100) : 0;
    return `
      <li>
        <span class="punto-categoria" style="background:${color}"></span>
        <span class="nombre-categoria">${escapar(fila.categoria)}</span>
        <strong>${fila.cantidad}</strong>
        <span class="porcentaje">${porcentaje}%</span>
      </li>
    `;
  }).join('');

  return `
    <section class="panel-resumen" aria-label="Resumen del inventario por categoría">
      <div class="tarjeta-resumen">
        <h2>Cantidad por categoría</h2>
        ${total ? `<ul class="lista-categorias">${filas}</ul>` : '<p class="campo-ayuda">Aún no hay artículos registrados.</p>'}
      </div>
      <div class="tarjeta-resumen tarjeta-grafica">
        <h2>Distribución</h2>
        ${graficoPorCategoria(conteos)}
      </div>
    </section>
  `;
}

function renderizarArticulos(usuario, articulos) {
  const filas = articulos.map(articulo => `
    <tr class="fila-articulo" data-busqueda="${escapar([
      articulo.codigo,
      articulo.nombre,
      articulo.descripcion || '',
      articulo.categoria,
      articulo.tipo,
      articulo.talla || '',
      articulo.stock_inicial,
      articulo.stock_actual
    ].join(' '))}">
      <td>${escapar(articulo.codigo)}</td>
      <td>${escapar(articulo.nombre)}</td>
      <td class="columna-descripcion">${escapar(articulo.descripcion || '—')}</td>
      <td>${escapar(articulo.categoria)}</td>
      <td>${escapar(articulo.tipo)}</td>
      <td>${escapar(articulo.talla || '—')}</td>
      <td>${articulo.stock_inicial}</td>
      <td>${articulo.stock_actual}</td>
      <td>
        <button type="button" class="boton-editar" data-editar="${escapar(articulo.codigo)}"
          title="Editar ${escapar(articulo.nombre)}" aria-label="Editar ${escapar(articulo.nombre)}">
          ${iconoLapiz}
        </button>
      </td>
    </tr>
  `).join('');

  pagina('Artículos', `
    <div class="encabezado">
      <div>
        <h1>Artículos</h1>
        <p class="subtitulo">Sesión de ${escapar(usuario.nombre)}</p>
      </div>
      ${formularioApi('/api/session', '/', '<button class="boton-secundario" type="submit">Cerrar sesión</button>', '', 'DELETE')}
    </div>
    <nav class="acciones" aria-label="Acciones del inventario">
      <a class="boton" href="${enlace('/inventario/nuevo')}">+ Agregar artículo</a>
      <a class="boton boton-secundario" href="${enlace('/inventario/historial')}">Historial</a>
      <a class="boton boton-secundario" href="${enlace('/reportes')}">Reportes</a>
      ${usuario.perfil === 'administrador'
        ? `<a class="boton boton-secundario" href="${enlace('/usuarios')}">Administrar usuarios</a>`
        : ''}
    </nav>
    ${resumenPorCategoria(articulos)}
    <div class="busqueda-articulos" role="search">
      <label for="buscar-articulos">Buscar artículos
        <input id="buscar-articulos" type="search" placeholder="Nombre, código, descripción, categoría o tipo" autocomplete="off">
      </label>
      <p id="resultado-busqueda" class="resultado-busqueda" aria-live="polite"></p>
    </div>
    <div class="tabla">
      <table aria-label="Artículos del inventario">
        <thead><tr>
          <th scope="col">Código</th><th scope="col">Artículo</th>
          <th scope="col">Descripción</th><th scope="col">Categoría</th>
          <th scope="col">Tipo</th><th scope="col">Talla</th>
          <th scope="col">Stock inicial</th><th scope="col">Stock actual</th>
          <th scope="col">Editar</th>
        </tr></thead>
        <tbody id="lista-articulos">
          ${filas || '<tr><td colspan="9">Aún no hay artículos registrados.</td></tr>'}
          <tr id="sin-resultados" hidden><td colspan="9">No hay artículos que coincidan con la búsqueda.</td></tr>
        </tbody>
      </table>
    </div>
  `);
  document.body.className = 'vista-principal';

  const campoBusqueda = document.querySelector('#buscar-articulos');
  const filasArticulos = [...document.querySelectorAll('.fila-articulo')];
  const avisoBusqueda = document.querySelector('#resultado-busqueda');
  const filaSinResultados = document.querySelector('#sin-resultados');
  const normalizarTexto = texto => texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es');

  campoBusqueda.addEventListener('input', () => {
    const terminos = normalizarTexto(campoBusqueda.value)
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    let visibles = 0;

    filasArticulos.forEach(fila => {
      const coincide = terminos.every(termino =>
        normalizarTexto(fila.dataset.busqueda).includes(termino)
      );
      fila.hidden = !coincide;
      if (coincide) visibles += 1;
    });

    filaSinResultados.hidden = visibles > 0 || filasArticulos.length === 0;
    avisoBusqueda.textContent = filasArticulos.length === 0
      ? ''
      : terminos.length > 0 && visibles === 0
        ? 'No se encontraron artículos.'
        : `Mostrando ${visibles} de ${filasArticulos.length} artículos.`;
  });
  campoBusqueda.dispatchEvent(new Event('input'));
}

async function renderizarUsuarios(consulta) {
  const [usuarios, hoja] = await Promise.all([
    api('/api/usuarios'),
    api('/api/hoja').catch(() => ({
      configurada: false,
      pendientes: 0,
      ultimaSincronizacion: null,
      ultimoError: null
    }))
  ]);
  const cuentas = usuarios.filter(cuenta => cuenta.perfil === 'inventario');
  const mensaje = consulta.get('registrado') === '1'
    ? 'Cuenta de inventario creada correctamente.'
    : consulta.get('promovido') === '1'
      ? 'La cuenta ahora tiene perfil de administrador.'
      : consulta.get('restablecida') === '1'
        ? 'La contraseña se restableció correctamente.'
        : consulta.get('sincronizado') === '1'
          ? 'El inventario completo se envió a Google Sheets.'
          : '';
  const opciones = cuentas.map(cuenta =>
    `<option value="${escapar(cuenta.usuario)}">${escapar(cuenta.nombre)} (${escapar(cuenta.usuario)})</option>`
  ).join('');
  const filasUsuarios = usuarios.map(cuenta => `
    <tr>
      <td>${escapar(cuenta.nombre)}</td>
      <td>${escapar(cuenta.usuario)}</td>
      <td>${cuenta.perfil === 'administrador' ? 'Administrador' : 'Inventario'}</td>
    </tr>
  `).join('');

  const fechaCopia = hoja.ultimaSincronizacion
    ? new Date(hoja.ultimaSincronizacion)
    : null;
  const textoFecha = fechaCopia && !Number.isNaN(fechaCopia.getTime())
    ? fechaCopia.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Todavía no se ha sincronizado.';
  const estadoCopia = hoja.configurada
    ? `<p><span class="insignia insignia-ok">Conectada</span></p>
       <p class="campo-ayuda">Última copia: ${escapar(textoFecha)}</p>
       ${hoja.pendientes > 0
         ? `<p class="aviso-pendientes" role="status">Hay ${hoja.pendientes} cambio(s) pendiente(s). Usa “Sincronizar todo ahora” para recuperarlos.</p>`
         : ''}
       ${hoja.ultimoError
         ? `<p class="aviso-pendientes" role="status">Último error: ${escapar(hoja.ultimoError)}</p>`
         : ''}`
    : `<p><span class="insignia insignia-error">Sin configurar</span></p>
       <p class="campo-ayuda">Agrega <code>GOOGLE_SHEETS_URL</code> y <code>GOOGLE_SHEETS_SECRET</code> en Vercel y publica el Apps Script de la carpeta <code>google-sheets</code>.</p>`;

  pagina('Administrar usuarios', `
    <header class="introduccion-formulario">
      <p class="etiqueta-seccion">Administración</p>
      <h1>Administrar usuarios</h1>
      <p>Registra personal de inventario y restablece sus contraseñas cuando sea necesario.</p>
    </header>
    ${mensaje ? `<p role="status">${escapar(mensaje)}</p>` : ''}
    <section class="seccion-administracion">
      <h2>Copia en Google Sheets</h2>
      <p>Cada artículo y cada movimiento se copian automáticamente a la hoja. Si una copia falla, queda pendiente y se recupera con la sincronización completa.</p>
      ${estadoCopia}
      ${formularioApi('/api/hoja', '/usuarios?sincronizado=1', `
        <input type="hidden" name="accion" value="completa">
        <div class="acciones-formulario">
          <button type="submit"${hoja.configurada ? '' : ' disabled'}>Sincronizar todo ahora</button>
        </div>
      `, 'formulario-articulo')}
    </section>
    <section class="seccion-administracion">
      <h2>Registrar personal</h2>
      <p>Las cuentas creadas aquí tendrán el perfil de inventario.</p>
      ${formularioApi('/api/usuarios', '/usuarios?registrado=1', `
        <label class="campo">Nombre de la persona
          <input name="nombre" maxlength="80" autocomplete="name" required>
        </label>
        <label class="campo">Usuario para iniciar sesión
          <input name="usuario" maxlength="40" autocomplete="username" required>
        </label>
        <label class="campo">Contraseña
          <input name="contrasena" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>
          <span class="campo-ayuda">Debe tener al menos 12 caracteres.</span>
        </label>
        <label class="campo">Confirmar contraseña
          <input name="confirmar_contrasena" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>
        </label>
        <div class="acciones-formulario"><button type="submit">Registrar persona</button></div>
      `, 'formulario-articulo')}
    </section>
    <section class="seccion-administracion">
      <h2>Promover a administrador</h2>
      <p>Esto conserva la contraseña actual y concede permisos de administración.</p>
      ${cuentas.length
        ? formularioApi('/api/usuarios/promover', '/usuarios?promovido=1', `
            <label class="campo">Cuenta de inventario
              <select name="usuario" required>
                <option value="">Selecciona una cuenta</option>${opciones}
              </select>
            </label>
            <div class="acciones-formulario"><button type="submit">Promover cuenta</button></div>
          `, 'formulario-articulo')
        : '<p>No hay cuentas activas de inventario para promover.</p>'}
      <div class="tabla">
        <table aria-label="Perfiles de usuario">
          <thead><tr><th scope="col">Nombre</th><th scope="col">Usuario</th><th scope="col">Perfil</th></tr></thead>
          <tbody>${filasUsuarios || '<tr><td colspan="3">No hay cuentas activas.</td></tr>'}</tbody>
        </table>
      </div>
    </section>
    <section class="seccion-administracion">
      <h2>Restablecer contraseña</h2>
      <p>Define una contraseña nueva para una cuenta activa de inventario. No se puede consultar la anterior.</p>
      ${cuentas.length
        ? formularioApi('/api/usuarios/restablecer', '/usuarios?restablecida=1', `
            <label class="campo">Persona
              <select name="usuario" required>
                <option value="">Selecciona una cuenta</option>${opciones}
              </select>
            </label>
            <label class="campo">Contraseña nueva
              <input name="contrasena_nueva" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>
              <span class="campo-ayuda">Debe tener entre 12 y 128 caracteres.</span>
            </label>
            <label class="campo">Confirmar contraseña nueva
              <input name="confirmar_contrasena_nueva" type="password" minlength="12" maxlength="128" autocomplete="new-password" required>
            </label>
            <div class="acciones-formulario"><button type="submit">Restablecer contraseña</button></div>
          `, 'formulario-articulo')
        : '<p>No hay cuentas activas de inventario para restablecer.</p>'}
    </section>
  `);
  document.body.className = '';
}

async function renderizarNuevoArticulo() {
  const [articulos, { categorias, tipos }] = await Promise.all([
    api('/api/articulos'),
    api('/api/opciones-articulos')
  ]);

  const codigosExistentes = new Map(
    articulos.map(articulo => [articulo.codigo.trim().toUpperCase(), articulo])
  );

  const leerPreferencia = clave => {
    try { return sessionStorage.getItem(clave) || ''; } catch { return ''; }
  };
  const guardarPreferencia = (clave, valor) => {
    try { sessionStorage.setItem(clave, valor); } catch { /* Sin almacenamiento, sigue funcionando. */ }
  };

  const categoriaRecordada = leerPreferencia('inventario.categoria');
  const tipoRecordado = leerPreferencia('inventario.tipo');

  const opciones = (filas, seleccionada) => filas
    .map(fila => `<option${fila.nombre === seleccionada ? ' selected' : ''}>${escapar(fila.nombre)}</option>`)
    .join('');
  const sugerenciasTipos = tipos
    .map(fila => `<option value="${escapar(fila.nombre)}"></option>`)
    .join('');

  pagina('Agregar artículo', `
    <header class="introduccion-formulario">
      <p class="etiqueta-seccion">Inventario</p>
      <h1>Agregar artículo</h1>
      <p>Escribe el código y la cantidad. Los datos opcionales van al final.</p>
    </header>
    <p id="estado-nuevo" class="estado-formulario" role="status" aria-live="polite"></p>
    ${formularioApi('/api/articulos', '/inventario', `
      <label class="campo">Código
        <input id="codigo-articulo" name="codigo" maxlength="25" autocomplete="off"
          autocapitalize="characters" spellcheck="false" placeholder="Ej. MKCO-CAM-01" required>
        <span id="codigo-estado" class="campo-ayuda" role="status" aria-live="polite"></span>
      </label>
      <label class="campo">Nombre
        <input name="nombre" maxlength="55" autocomplete="off" placeholder="Ej. Camiseta Stake talla M" required>
      </label>
      <label class="campo">Cantidad que hay ahora
        <input name="stock_inicial" type="number" min="0" step="1" value="0" required>
        <span class="campo-ayuda">Se guarda como stock inicial y stock actual.</span>
      </label>
      <label class="campo">Categoría
        <select name="categoria" required>
          <option value="">Selecciona una categoría</option>${opciones(categorias, categoriaRecordada)}
        </select>
      </label>
      <label class="campo">Tipo
        <select name="tipo"><option value="">Selecciona un tipo</option>${opciones(tipos, tipoRecordado)}</select>
      </label>
      <details class="nuevo-tipo">
        <summary class="boton boton-secundario">El tipo no aparece en la lista</summary>
        <label class="campo">Escribe el tipo nuevo
          <input id="tipo-nuevo" name="tipo_nuevo" maxlength="30" list="sugerencias-tipos" autocomplete="off">
          <span class="campo-ayuda">Hasta 30 caracteres. Si ya existe, elígelo de la lista.</span>
        </label>
        <datalist id="sugerencias-tipos">${sugerenciasTipos}</datalist>
      </details>
      <label class="campo">Talla <span class="campo-ayuda">Opcional</span>
        <input name="talla" maxlength="15" autocomplete="off">
      </label>
      <details class="detalle-opcional">
        <summary>Agregar descripción (opcional)</summary>
        <label class="campo">Descripción <span class="campo-ayuda">Hasta 240 caracteres</span>
          <textarea name="descripcion" maxlength="240" rows="3"></textarea>
        </label>
      </details>
      <div class="acciones-formulario">
        <button type="submit" name="accion" value="otro">Guardar y agregar otro</button>
      </div>
    `, 'formulario-articulo')}
  `);
  document.body.className = '';

  const formulario = document.querySelector('form[data-api="/api/articulos"]');
  const campoCodigo = document.querySelector('#codigo-articulo');
  const estadoCodigo = document.querySelector('#codigo-estado');
  const estado = document.querySelector('#estado-nuevo');
  const tipoExistente = document.querySelector('[name="tipo"]');
  const tipoNuevo = document.querySelector('#tipo-nuevo');

  function normalizarCodigo() {
    campoCodigo.value = campoCodigo.value.trim().toUpperCase();
  }

  function verificarCodigo() {
    const codigo = campoCodigo.value.trim().toUpperCase();
    const existente = codigosExistentes.get(codigo);

    if (!codigo) {
      estadoCodigo.textContent = '';
      campoCodigo.setCustomValidity('');
      return;
    }

    if (existente) {
      estadoCodigo.innerHTML = `Ya existe: <a href="${enlace(`/inventario/editar?codigo=${encodeURIComponent(existente.codigo)}`)}">${escapar(existente.nombre)}</a>. Ábrelo para editarlo.`;
      estadoCodigo.dataset.duplicado = 'true';
      campoCodigo.setCustomValidity('Ese código ya existe. Abre el artículo para editarlo.');
      return;
    }

    estadoCodigo.textContent = 'Código disponible.';
    delete estadoCodigo.dataset.duplicado;
    campoCodigo.setCustomValidity('');
  }

  function recordarSeleccion() {
    const categoria = formulario.elements.categoria.value;
    const tipo = tipoNuevo.value.trim() || tipoExistente.value;
    if (categoria) guardarPreferencia('inventario.categoria', categoria);
    if (tipo) guardarPreferencia('inventario.tipo', tipo);
    return { categoria, tipo };
  }

  function aplicarSeleccion(categoria, tipo) {
    formulario.elements.categoria.value = categoria || '';
    const opcion = [...tipoExistente.options].find(item => item.value === tipo);
    if (opcion) {
      tipoExistente.value = tipo;
      tipoNuevo.value = '';
    } else {
      tipoExistente.value = '';
      tipoNuevo.value = tipo || '';
    }
  }

  campoCodigo.addEventListener('input', verificarCodigo);
  campoCodigo.addEventListener('blur', () => {
    normalizarCodigo();
    verificarCodigo();
  });

  tipoExistente.addEventListener('change', () => {
    if (tipoExistente.value) tipoNuevo.value = '';
  });
  tipoNuevo.addEventListener('input', () => {
    if (tipoNuevo.value.trim()) tipoExistente.value = '';
  });

  formulario.addEventListener('submit', async evento => {
    evento.preventDefault();
    evento.stopPropagation();
    normalizarCodigo();
    verificarCodigo();
    if (!formulario.reportValidity()) return;

    const seleccion = recordarSeleccion();
    const datos = Object.fromEntries(new FormData(formulario).entries());
    const botones = formulario.querySelectorAll('button[type="submit"]');

    try {
      estado.textContent = 'Guardando...';
      botones.forEach(boton => { boton.disabled = true; });
      await enviarFormulario('/api/articulos', datos, 'POST');

      codigosExistentes.set(datos.codigo.toUpperCase(), {
        codigo: datos.codigo,
        nombre: datos.nombre
      });
      estado.textContent = `${datos.nombre} guardado. Puedes agregar otro.`;
      formulario.reset();
      aplicarSeleccion(seleccion.categoria, seleccion.tipo);
      verificarCodigo();
      campoCodigo.focus();
    } catch (error) {
      estado.textContent = error.message;
    } finally {
      botones.forEach(boton => { boton.disabled = false; });
    }
  });

  verificarCodigo();
  campoCodigo.focus();
}

async function renderizarEditarArticulo(codigo) {
  const [articulos, { categorias, tipos }] = await Promise.all([
    api('/api/articulos'),
    api('/api/opciones-articulos')
  ]);
  const articulo = articulos.find(item => item.codigo === codigo);

  if (!articulo) {
    pagina('Artículo no encontrado', '<h1>No se encontró el artículo.</h1>');
    return;
  }

  const opciones = (filas, seleccionada) => filas
    .map(fila => `<option${fila.nombre === seleccionada ? ' selected' : ''}>${escapar(fila.nombre)}</option>`)
    .join('');

  pagina('Editar artículo', `
    <header class="introduccion-formulario">
      <p class="etiqueta-seccion">Inventario</p>
      <h1>Editar artículo</h1>
      <p>${escapar(articulo.nombre)} · <strong>${escapar(articulo.codigo)}</strong></p>
      <p>Stock actual: <strong>${articulo.stock_actual}</strong>. Edita los datos a la izquierda y cambia las existencias con el formulario de la derecha.</p>
    </header>
    <div class="paneles-edicion">
      <section class="tarjeta-formulario" aria-labelledby="titulo-editar">
        <h2 id="titulo-editar">Editar artículo</h2>
        ${formularioApi('/api/articulos', '/inventario', `
          <input type="hidden" name="codigo_original" value="${escapar(articulo.codigo)}">
          <label class="campo">Código<input name="codigo" maxlength="25" value="${escapar(articulo.codigo)}" required></label>
          <label class="campo">Nombre<input name="nombre" maxlength="55" value="${escapar(articulo.nombre)}" required></label>
          <label class="campo">Descripción <span class="campo-ayuda">Opcional, hasta 240 caracteres</span>
            <textarea name="descripcion" maxlength="240" rows="3">${escapar(articulo.descripcion || '')}</textarea>
          </label>
          <label class="campo">Categoría
            <select name="categoria" required>
              <option value="">Selecciona una categoría</option>${opciones(categorias, articulo.categoria)}
            </select>
          </label>
          <label class="campo">Tipo existente
            <select name="tipo"><option value="">Selecciona un tipo</option>${opciones(tipos, articulo.tipo)}</select>
          </label>
          <details class="nuevo-tipo">
            <summary class="boton boton-secundario">Crear un tipo nuevo</summary>
            <label class="campo">Nombre del tipo
              <input id="tipo-nuevo" name="tipo_nuevo" maxlength="30">
              <span class="campo-ayuda">Hasta 30 caracteres.</span>
            </label>
          </details>
          <label class="campo">Talla <span class="campo-ayuda">Opcional</span>
            <input name="talla" maxlength="15" value="${escapar(articulo.talla || '')}">
          </label>
          <div class="acciones-formulario">
            <button type="submit">Guardar cambios</button>
          </div>
        `, 'formulario-articulo en-tarjeta', 'PUT')}
      </section>

      <section class="tarjeta-formulario" aria-labelledby="titulo-mover">
        <h2 id="titulo-mover">Mover stock</h2>
        <p class="campo-ayuda">Stock actual: <strong>${articulo.stock_actual}</strong></p>
        ${formularioApi('/api/movimientos', '/inventario', `
          <input type="hidden" name="codigo" value="${escapar(articulo.codigo)}">
          <input type="hidden" name="stock_esperado" value="${articulo.stock_actual}">
          <label class="campo">Movimiento
            <select name="tipo_movimiento" required>
              <option value="">Selecciona un movimiento</option>
              <option>Entrada</option><option>Salida</option><option>Ajuste</option>
            </select>
          </label>
          <label class="campo">Cantidad
            <input name="cantidad" type="number" min="0" step="1" required>
          </label>
          <p class="campo-ayuda">Para un ajuste, ingresa el total que contaste físicamente y escribe el motivo.</p>
          <label class="campo">Motivo <span class="campo-ayuda">Obligatorio en ajustes</span>
            <input name="motivo" maxlength="140">
          </label>
          <div class="acciones-formulario">
            <button type="submit" class="boton-secundario">Guardar movimiento</button>
          </div>
        `, 'formulario-articulo en-tarjeta')}
      </section>
    </div>
  `);
  document.body.className = '';

  const tipoExistente = document.querySelector('[name="tipo"]');
  const tipoNuevo = document.querySelector('[name="tipo_nuevo"]');
  tipoExistente.addEventListener('change', () => {
    if (tipoExistente.value) tipoNuevo.value = '';
  });
  tipoNuevo.addEventListener('input', () => {
    if (tipoNuevo.value.trim()) tipoExistente.value = '';
  });
}

async function renderizarHistorial() {
  const movimientos = await api('/api/historial');
  const formatoFecha = new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Bogota'
  });
  const filas = movimientos.map(movimiento => {
    const fecha = new Date(movimiento.fecha.replace(' ', 'T') + 'Z');

    return `<tr>
      <td>${escapar(formatoFecha.format(fecha))}</td>
      <td>${escapar(movimiento.codigo)} · ${escapar(movimiento.articulo)}</td>
      <td>${escapar(movimiento.categoria)}</td>
      <td>${escapar(movimiento.tipo_movimiento)}</td>
      <td>${movimiento.stock_anterior} → ${movimiento.stock_posterior}</td>
      <td>${escapar(movimiento.usuario)}</td>
      <td>${escapar(movimiento.motivo || '—')}</td>
    </tr>`;
  }).join('');

  pagina('Historial', `
    <h1>Historial</h1>
    <div class="tabla">
      <table aria-label="Historial de movimientos">
        <thead><tr>
          <th scope="col">Fecha</th><th scope="col">Artículo</th>
          <th scope="col">Categoría</th><th scope="col">Movimiento</th>
          <th scope="col">Stock antes → después</th><th scope="col">Registró</th>
          <th scope="col">Motivo</th>
        </tr></thead>
        <tbody>${filas || '<tr><td colspan="7">Aún no hay movimientos registrados.</td></tr>'}</tbody>
      </table>
    </div>
  `);
  document.body.className = '';
}

async function renderizarReportes(usuario) {
  const hoy = fechaLocalColombia();

  pagina('Reportes', `
    <header class="introduccion-formulario">
      <p class="etiqueta-seccion">Reportes</p>
      <h1>Reportes</h1>
      <p>Elige el formato según lo que necesites: <strong>PDF administrativo</strong> para compartir un resumen visual, o <strong>Excel</strong> para analizar datos con filtros y cálculos.</p>
    </header>
    <form id="formulario-reporte" class="formulario-articulo formulario-reporte">
      <label class="campo">Desde
        <input name="desde" type="date" value="${hoy}" required>
      </label>
      <label class="campo">Hasta
        <input name="hasta" type="date" value="${hoy}" required>
      </label>
      <fieldset class="campo campo-formato-reporte">
        <legend>Formato</legend>
        <label class="opcion-formato">
          <input type="radio" name="formato" value="pdf" checked>
          <span><strong>PDF administrativo</strong><small>Gráficas, resumen ejecutivo e inventario listo para presentar.</small></span>
        </label>
        <label class="opcion-formato">
          <input type="radio" name="formato" value="excel">
          <span><strong>Excel de datos</strong><small>Hojas separadas con inventario, movimientos y análisis para trabajar.</small></span>
        </label>
      </fieldset>
      <div class="acciones-formulario">
        <button type="submit" id="boton-generar-reporte">Generar PDF</button>
      </div>
    </form>
    <p id="estado-reporte" class="reporte-estado" role="status" aria-live="polite"></p>
    <section class="seccion-administracion">
      <h2>Copia de seguridad</h2>
      ${usuario.perfil === 'administrador' ? `
        <p>Descarga todos los artículos, usuarios y movimientos en un archivo JSON. Guárdalo en un lugar seguro.</p>
        <button id="boton-respaldo" type="button" class="boton-secundario">Descargar respaldo</button>
      ` : `
        <p>Esta opción solo está disponible para administradores. Inicia sesión con una cuenta administradora para descargar el respaldo.</p>
      `}
    </section>
  `);
  document.body.className = '';
}

async function iniciar() {
  const fragmento = window.location.hash.slice(1) || (
    window.location.hostname.endsWith('.github.io')
      ? '/'
      : `${window.location.pathname}${window.location.search}`
  );
  const indiceConsulta = fragmento.indexOf('?');
  const ruta = indiceConsulta < 0 ? fragmento : fragmento.slice(0, indiceConsulta);
  const consulta = new URLSearchParams(
    indiceConsulta < 0 ? '' : fragmento.slice(indiceConsulta + 1)
  );
  let usuario;

  try {
    ({ usuario } = await api('/api/session'));
  } catch (error) {
    if (error.message !== 'Inicia sesión para continuar.') throw error;
    if (ruta !== '/') {
      window.location.replace(enlace('/'));
      return;
    }
    renderizarIngreso();
    return;
  }

  if (ruta === '/') {
    window.location.replace(enlace('/inventario'));
  } else if (ruta === '/inventario') {
    renderizarArticulos(usuario, await api('/api/articulos'));
  } else if (ruta === '/inventario/nuevo') {
    await renderizarNuevoArticulo();
  } else if (ruta === '/inventario/editar') {
    await renderizarEditarArticulo(consulta.get('codigo'));
  } else if (ruta === '/inventario/historial') {
    await renderizarHistorial();
  } else if (ruta === '/reportes') {
    renderizarReportes(usuario);
  } else if (ruta === '/usuarios') {
    if (usuario.perfil !== 'administrador') {
      pagina('Acceso denegado', '<h1>Se requiere el perfil de administración.</h1>');
      return;
    }
    await renderizarUsuarios(consulta);
  } else {
    pagina('Página no encontrada', '<h1>Página no encontrada.</h1>');
  }
}

app.addEventListener('submit', async evento => {
  const formulario = evento.target.closest('form[data-api]');
  if (!formulario) return;
  evento.preventDefault();

  try {
    const datos = Object.fromEntries(new FormData(formulario).entries());
    await enviarFormulario(
      formulario.dataset.api,
      datos,
      formulario.dataset.metodo || 'POST'
    );

    const destino = formulario.dataset.redirect;
    if (window.location.hash === destino) {
      // Asignar el mismo hash no dispara "hashchange": refrescamos la vista
      // a mano para que la tabla y el mensaje reflejen el cambio.
      manejarRuta();
    } else {
      window.location.assign(destino);
    }
  } catch (error) {
    mostrarError(error);
  }
});

app.addEventListener('change', evento => {
  const radio = evento.target.closest('#formulario-reporte input[name="formato"]');
  if (!radio) return;
  const boton = document.querySelector('#boton-generar-reporte');
  if (boton) boton.textContent = radio.value === 'excel' ? 'Generar Excel' : 'Generar PDF';
});

app.addEventListener('submit', async evento => {
  const formulario = evento.target.closest('#formulario-reporte');
  if (!formulario) return;
  evento.preventDefault();

  const estado = document.querySelector('#estado-reporte');
  const boton = formulario.querySelector('button[type="submit"]');
  const datos = Object.fromEntries(new FormData(formulario).entries());
  const formato = datos.formato === 'excel' ? 'excel' : 'pdf';
  const etiqueta = formato === 'excel' ? 'Excel' : 'PDF';

  try {
    estado.textContent = `Generando ${etiqueta}...`;
    boton.disabled = true;
    await descargarReporte(datos.desde, datos.hasta, formato);
    estado.textContent = `${etiqueta} descargado correctamente.`;
  } catch (error) {
    estado.textContent = error.message;
  } finally {
    boton.disabled = false;
  }
});

app.addEventListener('click', async evento => {
  const botonEditar = evento.target.closest('[data-editar]');
  if (botonEditar) {
    window.location.assign(
      enlace(`/inventario/editar?codigo=${encodeURIComponent(botonEditar.dataset.editar)}`)
    );
    return;
  }

  const boton = evento.target.closest('#boton-respaldo');
  if (!boton) return;

  const estado = document.querySelector('#estado-reporte');
  try {
    estado.textContent = 'Preparando respaldo...';
    boton.disabled = true;
    await descargarRespaldo();
    estado.textContent = 'Respaldo descargado. Guárdalo en un lugar seguro.';
  } catch (error) {
    estado.textContent = error.message;
  } finally {
    boton.disabled = false;
  }
});

function manejarRuta() {
  iniciar().catch(error => {
    console.error(error);
    pagina('Error', `<h1>No se pudo cargar el inventario</h1><p role="alert">${escapar(error.message)}</p>`);
  });
}

window.addEventListener('hashchange', manejarRuta);
manejarRuta();
