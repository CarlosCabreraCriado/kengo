import { BuilderItemsState, REPETICIONES_DEFECTO } from './builder-items-state';
import { DESCANSO_DEFECTO_SEG } from '@kengo/shared-models';
import type { Ejercicio } from '../../../../../types/global';

function ejercicio(id: string, extra: Partial<Ejercicio> = {}): Ejercicio {
  return {
    id,
    nombre: `Ejercicio ${id}`,
    descripcion: '',
    categoria: [],
    video: '',
    portada: '',
    ...extra,
  } as Ejercicio;
}

describe('BuilderItemsState', () => {
  let state: BuilderItemsState;

  beforeEach(() => {
    state = new BuilderItemsState();
  });

  it('un duplicado devuelve false y no cambia los items', () => {
    expect(state.add(ejercicio('e1'))).toBe(true);
    expect(state.add(ejercicio('e1'))).toBe(false);
    expect(state.items().length).toBe(1);
  });

  it('idsEnCarrito refleja altas y bajas', () => {
    state.add(ejercicio('e1'));
    state.add(ejercicio('e2'));
    expect([...state.idsEnCarrito()]).toStrictEqual(['e1', 'e2']);

    state.remove('e1');
    expect(state.idsEnCarrito().has('e1')).toBe(false);
    expect(state.idsEnCarrito().has('e2')).toBe(true);
  });

  it("por defecto ('siempre') abre el panel en cada alta", () => {
    state.add(ejercicio('e1'));
    state.closeDrawer();
    state.add(ejercicio('e2'));
    expect(state.drawerOpen()).toBe(true);
  });

  it("'si-vacio' abre el panel solo con el primer ejercicio", () => {
    state.add(ejercicio('e1'), undefined, { abrirDrawer: 'si-vacio' });
    expect(state.drawerOpen()).toBe(true);

    state.closeDrawer();
    state.add(ejercicio('e2'), undefined, { abrirDrawer: 'si-vacio' });
    expect(state.drawerOpen()).toBe(false);
  });

  it('un duplicado no abre el panel', () => {
    state.add(ejercicio('e1'));
    state.closeDrawer();
    state.add(ejercicio('e1'));
    expect(state.drawerOpen()).toBe(false);
  });

  it('sin dosis ni defaults del catálogo usa 3×10 y el descanso por defecto', () => {
    state.add(ejercicio('e1'));
    const [item] = state.items();
    expect(item.series).toBe(3);
    expect(item.repeticiones).toBe(REPETICIONES_DEFECTO);
    expect(REPETICIONES_DEFECTO).toBe(10);
    expect(item.descansoSeg).toBe(DESCANSO_DEFECTO_SEG);
    expect(item.duracionSeg).toBeUndefined();
  });

  it('respeta los defaults del catálogo', () => {
    state.add(ejercicio('e1', { seriesDefecto: 4, repeticionesDefecto: 15 }));
    state.add(ejercicio('e2', { tipo: 'duracion', duracionDefectoSeg: 45 }));
    const [rep, dur] = state.items();
    expect(rep.series).toBe(4);
    expect(rep.repeticiones).toBe(15);
    expect(dur.duracionSeg).toBe(45);
    expect(dur.repeticiones).toBeUndefined();
  });
});
