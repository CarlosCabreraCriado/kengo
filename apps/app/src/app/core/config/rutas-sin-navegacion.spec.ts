import { esRutaSinNavegacion } from './rutas-sin-navegacion';

describe('esRutaSinNavegacion', () => {
  it.each([
    '/login?next=%2Finicio',
    '/invitacion?codigo=ABC&email=a@test.local',
    '/legal/privacidad',
    '/seleccionar-clinica',
    '/mi-plan',
  ])('%s se pinta sin el shell', (url) => {
    expect(esRutaSinNavegacion(url)).toBe(true);
  });

  it.each(['/', '/inicio/fisio', '/mis-pacientes', '/mi-clinica', '/planes/1'])(
    '%s lleva el shell',
    (url) => {
      expect(esRutaSinNavegacion(url)).toBe(false);
    },
  );
});
