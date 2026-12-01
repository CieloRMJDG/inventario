// Ruta comodín para las rutas de un solo nivel: /api/articulos, /api/usuarios, etc.
// Vercel solo hace coincidir un nivel con este comodín; las rutas anidadas tienen
// su propio archivo en api/usuarios/.
export { default } from '../manejador-vercel.js';
