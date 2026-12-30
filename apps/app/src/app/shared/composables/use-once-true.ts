import { Signal, linkedSignal } from '@angular/core';

/**
 * `true` desde la primera vez que se cumple `condicion`, aunque después deje de
 * cumplirse. Para montar contenido con la primera carga y no desmontarlo en
 * las siguientes (p. ej. al cambiar de clínica).
 */
export function useOnceTrue(condicion: () => boolean): Signal<boolean> {
  return linkedSignal<boolean, boolean>({
    source: condicion,
    computation: (cumple, previo) => cumple || (previo?.value ?? false),
  }).asReadonly();
}
