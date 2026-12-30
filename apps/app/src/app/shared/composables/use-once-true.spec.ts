import { signal } from '@angular/core';

import { useOnceTrue } from './use-once-true';

describe('useOnceTrue', () => {
  it('se queda en true aunque la condición deje de cumplirse', () => {
    const cargada = signal(false);
    const vista = useOnceTrue(cargada);
    expect(vista()).toBe(false);

    cargada.set(true);
    expect(vista()).toBe(true);

    cargada.set(false);
    expect(vista()).toBe(true);
  });
});
