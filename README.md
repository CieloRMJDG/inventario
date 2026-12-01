# Sistema de inventario

## Perfiles de usuario

El perfil `inventario` puede usar las funciones del inventario. El perfil
`administrador` tiene ese mismo acceso y además puede crear cuentas de inventario desde
**Administrar usuarios**. Desde esa misma pantalla puede establecer una contraseña nueva
para una cuenta activa de inventario; las contraseñas anteriores nunca se muestran y
las nuevas se guardan como hashes. También puede promover una cuenta de inventario
activa a administradora sin cambiar su contraseña.

Para crear la primera cuenta de administración, ejecuta:

```sh
node crear-usuario.js admin "Nombre de administración" administrador
```

El programa solicitará la contraseña de forma interactiva (mínimo 12 caracteres).
Las cuentas creadas sin indicar un perfil usan `inventario`:

```sh
node crear-usuario.js usuario "Nombre de la persona"
```

## Navegación

Las vistas secundarias muestran arriba a la izquierda una flecha **← Panel principal**
que lleva al listado de artículos. Reemplaza los antiguos enlaces “Volver a Artículos”
que aparecían en cada formulario. La flecha no aparece en el panel principal ni en la
pantalla de ingreso.

## Panel principal

El inicio muestra, sobre la tabla de artículos, un resumen con la **cantidad de
productos por categoría** a la izquierda y su **gráfica de distribución** a la derecha.
El gráfico se
calcula con los artículos existentes y no modifica ni borra datos. En pantallas
pequeñas las dos tarjetas se acomodan una debajo de la otra.

## Artículos: alta rápida, descripción y edición

El botón **+ Agregar artículo** abre un formulario pensado para quien está contando
físicamente el inventario:

- El cursor queda en **Código** al entrar y el código se normaliza en mayúsculas.
- Si el código ya existe, aparece un aviso inmediato con enlace al artículo para editarlo.
- **Cantidad que hay ahora** se pide antes que los datos opcionales.
- La **categoría** y el **tipo** del último artículo se recuerdan para el siguiente.
- El único botón es **Guardar y agregar otro**: guarda, limpia el formulario y lo deja
  listo para el siguiente. Para salir, usa **Volver a Artículos**.
- La descripción va plegada al final y el tipo nuevo sugiere los tipos ya creados.

Cada artículo puede tener una descripción opcional de hasta 240 caracteres. Se muestra
en la tabla del inventario y se puede crear o modificar desde los formularios
**Agregar artículo** y **Editar artículo**.

En la tabla, el botón con un **lápiz** abre una pantalla con **dos tarjetas juntas**:

- **Editar artículo**: código, nombre, descripción, categoría, tipo y talla.
- **Mover stock**: entrada, salida o ajuste con cantidad y motivo.

Los códigos se pueden corregir siempre que no repitan el de otro artículo. El formulario
de **Editar artículo** nunca modifica el stock; las existencias solo cambian desde la
tarjeta de **Mover stock**, que registra el movimiento para conservar el historial.

La columna `descripcion` se agrega automáticamente a una base existente al arrancar la
API, sin borrar ni sobrescribir artículos.

## Reportes PDF

Desde **Reportes PDF** en la barra de acciones se elige una fecha **Desde** y una
fecha **Hasta**. La API genera un PDF con:

- Resumen del periodo: movimientos, artículos involucrados, entradas, salidas y ajustes.
- Detalle de cada movimiento: fecha, artículo, categoría, tipo, stock anterior,
  stock posterior, usuario que registró y motivo.
- Una cabecera con el rango y el nombre de quien genera el reporte.

Las fechas son inclusivas y se interpretan en hora de Bogotá (UTC-5). El endpoint es
`GET /api/reportes?desde=AAAA-MM-DD&hasta=AAAA-MM-DD` y requiere sesión iniciada.
El rango máximo es de 5 años y el PDF está limitado a 10.000 movimientos para evitar
archivos enormes; si se supera, acorta el periodo. El reporte no modifica ni borra datos.

## Copia de seguridad

El perfil `administrador` puede descargar un JSON con **todas** las categorías, tipos,
artículos, usuarios (incluidos sus hashes de contraseña) y movimientos desde
**Reportes PDF > Copia de seguridad**. No incluye sesiones, porque son temporales.

El archivo se llama `respaldo-inventario-AAAA-MM-DD.json`. Guárdalo fuera de la
computadora donde está el código, por ejemplo en tu Google Drive, OneDrive o un USB.

Para restaurarlo en una base nueva o recovery:

```sh
node restaurar-respaldo.js respaldo-inventario-AAAA-MM-DD.json --confirmar
```

El restaurador **solo inserta filas que no existen** (respeta ids, códigos y usuarios),
nunca borra ni sobrescribe. Sin `--confirmar` solo simula y no escribe nada. Si el
destino es PostgreSQL, actualiza las secuencias para que los siguientes registros no
repitan ids.

## Copia en Google Sheets

Además de la base de datos, cada artículo y cada movimiento se copian a una hoja de
Google. La hoja es una **copia legible de respaldo**: la base sigue siendo la fuente
principal y un fallo de Google nunca impide guardar en el inventario. Si una copia falla,
el cambio queda pendiente y se recupera con **Administrar usuarios > Copia en Google
Sheets > Sincronizar todo ahora**.

La hoja tiene dos pestañas:

- **Inventario**: id, código, nombre, descripción, categoría, tipo, talla, stock inicial,
  stock actual y fecha de actualización.
- **Movimientos**: id, fecha, código, artículo, categoría, tipo de movimiento, stock
  anterior, stock posterior, motivo y usuario.

### Conectar la hoja (una sola vez)

1. Crea una hoja de cálculo nueva en https://sheets.google.com.
2. Abre **Extensiones > Apps Script**.
3. Borra el contenido del editor y pega el archivo `google-sheets/Codigo.gs` de este
   repositorio.
4. En Apps Script abre **Configuración del proyecto > Propiedades del script** y agrega
   una propiedad llamada `SECRETO` con una frase larga y aleatoria (por ejemplo, 40
   caracteres). No la compartas ni la pongas en GitHub.
5. Pulsa **Implementar > Nueva implementación > Aplicación web**.
   - **Ejecutar como**: yo.
   - **Quién tiene acceso**: cualquiera.
   - Copia la URL que termina en `/exec`.
6. En **Vercel > Settings > Environment Variables** agrega:
   - `GOOGLE_SHEETS_URL` = la URL `/exec` del paso anterior.
   - `GOOGLE_SHEETS_SECRET` = exactamente el mismo valor de `SECRETO`.
7. Vuelve a desplegar para que Vercel tome las variables.
8. Entra como administrador, abre **Administrar usuarios > Copia en Google Sheets** y
   pulsa **Sincronizar todo ahora** para crear las pestañas y copiar lo que ya existe.

Desde ese momento, al guardar un artículo, editarlo o registrar una entrada, salida o
ajuste, la fila correspondiente se actualiza o se agrega automáticamente en la hoja. La
sincronización completa reescribe las dos pestañas y limpia los pendientes; úsala después
de un fallo de conexión o para reparar la copia.

Los endpoints son `GET /api/hoja` (estado, solo administrador) y `POST /api/hoja`
(sincronización completa, solo administrador). El secreto y la URL de Google nunca se
envían al navegador.

## Despliegue 100% en Vercel (plan gratuito)

El frontend estático vive en `public/` y la API son funciones serverless en `api/`.
Vercel no conserva archivos entre invocaciones, así que los datos **deben** vivir en una
base PostgreSQL externa gratuita (Neon o Supabase tienen plan *free* sin tarjeta).

1. Sube este proyecto a GitHub.
2. Crea una base gratuita en https://neon.tech (o https://supabase.com) y copia su
   *connection string* (`postgres://...`). No la compartas ni la guardes en el repo.
3. En Vercel, importa el repositorio y conserva `outputDirectory: public` y
   `vercel.json`.
4. En **Vercel > Settings > Environment Variables** agrega:
   - `DATABASE_URL` = la cadena `postgres://...` de tu base gratuita.
   - `FRONTEND_URL` = `https://bodegastakeinventario.vercel.app`. Si también usas
     GitHub Pages, agrega ambos orígenes separados por coma.
5. Haz **Deploy** (o un `git push` a `main`). En el primer arranque el API crea el
   esquema y las categorías. Si no existe ninguno de los artículos recuperados en
   `restaurar-articulos.js`, los inserta. Nunca borra ni sobrescribe registros.
6. Crea la cuenta de administración con las variables temporales
   `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_NAME` y `BOOTSTRAP_ADMIN_PASSWORD`
   descritas más abajo.

Las sesiones duran 8 horas y se guardan en la base, así que sobreviven a los reinicios.
Abre la app desde el dominio de Vercel: GitHub Pages es otro dominio y algunos
navegadores bloquean la cookie de sesión.

La base nueva no importa automáticamente datos de SQLite local ni de Render. No subas
`datos/inventario.sqlite` a GitHub.

## Despliegue adicional en GitHub Pages

El workflow `.github/workflows/pages.yml` publica `public/` en
`https://cielormjdg.github.io/inventario/` al subir cambios a `main`. En GitHub,
el workflow intenta habilitar Pages automáticamente; si la configuración del
repositorio lo impide, abre **Settings > Pages** y selecciona **GitHub Actions**
como origen de publicación. Incluye `https://cielormjdg.github.io` en `FRONTEND_URL`
de Vercel como se describe arriba. La aplicación usa navegación con fragmentos
(`#/inventario`) para que GitHub Pages no necesite configurar rutas del servidor.

GitHub Pages y Vercel son dominios distintos. El inicio de sesión usa una cookie
`SameSite=None; Secure`, pero navegadores que bloqueen cookies de terceros pueden
impedir que la sesión funcione desde Pages; en ese caso, usa Vercel.

### Aprovisionar un administrador en Vercel

No subas `datos/inventario.sqlite` a GitHub: contiene cuentas y datos privados, y la
base local no es la base de producción. Puedes usar temporalmente estas variables
privadas en **Vercel > Settings > Environment Variables**:

```text
BOOTSTRAP_ADMIN_USERNAME=charly
BOOTSTRAP_ADMIN_NAME=Charly
BOOTSTRAP_ADMIN_PASSWORD=<contraseña nueva de al menos 12 caracteres>
```

Al desplegar, una cuenta activa existente se promueve a administradora y conserva su
contraseña; si no existe, se crea como administradora con la contraseña indicada.
Una cuenta inactiva no se modifica y el error queda en los logs. Después de verificar
el resultado en los logs de Vercel, elimina las tres variables y vuelve a desplegar.
Nunca pongas la contraseña en GitHub ni en el chat.
