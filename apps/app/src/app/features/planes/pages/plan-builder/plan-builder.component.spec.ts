import { mensajeErrorGuardado } from './plan-builder.component';

describe('mensajeErrorGuardado', () => {
  // Los errores del cliente de Convex llegan con prefijos técnicos delante
  // del mensaje del servidor.
  const deConvex = (msg: string) =>
    `[CONVEX M(plans/mutations:update)] [Request ID: abc] Server Error\nUncaught Error: ${msg}`;

  it('traduce el rechazo de un plan cerrado con historial', () => {
    expect(
      mensajeErrorGuardado(
        deConvex(
          'Este plan ya tiene días registrados y está cerrado. Reactiva el plan antes de cambiar sus fechas o ejercicios.',
        ),
      ),
    ).toBe(
      'Este plan está cerrado y ya tiene días registrados. Reactívalo antes de cambiar sus fechas o ejercicios.',
    );
  });

  it('traduce las fechas invertidas', () => {
    expect(
      mensajeErrorGuardado(
        deConvex(
          'La fecha de inicio no puede ser posterior a la fecha de fin.',
        ),
      ),
    ).toBe('La fecha de inicio no puede ser posterior a la fecha de fin.');
  });

  it('mantiene el aviso de versión histórica', () => {
    expect(
      mensajeErrorGuardado(
        deConvex(
          'Este plan es una versión histórica y no se puede modificar. Gestiona su versión más reciente.',
        ),
      ),
    ).toBe(
      'Este plan ya tiene una versión más reciente. Edita esa versión en su lugar.',
    );
  });

  it('cae al mensaje genérico', () => {
    expect(mensajeErrorGuardado('Network error')).toBe(
      'No se pudo guardar el plan',
    );
  });
});
