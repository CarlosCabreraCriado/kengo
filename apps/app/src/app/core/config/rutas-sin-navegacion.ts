/**
 * Rutas que se pintan sin el shell (barra lateral, cabecera y pestañas).
 *
 * `/legal` e `/invitacion` son públicas: las abre gente sin sesión (entre
 * otros, los revisores de App Store y Play). Con el shell puesto se vería una
 * barra lateral con "Mi plan" o "Hola Usuario" sobre datos vacíos.
 */
const RUTAS_SIN_NAVEGACION = [
  '/login',
  '/registro',
  '/magic',
  '/mi-plan',
  '/establecer-password',
  '/recuperar-password',
  '/reset-password',
  '/seleccionar-clinica',
  '/invitacion',
  '/legal',
];

export function esRutaSinNavegacion(url: string): boolean {
  return RUTAS_SIN_NAVEGACION.some((ruta) => url.startsWith(ruta));
}
