import { DestroyRef, Signal, computed, inject } from '@angular/core';

export interface FilePreview {
  file: File;
  url: string;
}

/**
 * Previews `blob:` de una lista de `File` en un signal: cada `File` conserva
 * su URL mientras siga en la lista, la URL de los que salen se revoca y al
 * destruir el componente se revocan todas.
 *
 * Sustituye a llamar `URL.createObjectURL(file)` desde la plantilla, que crea
 * una URL nueva (y la filtra) en cada ciclo de detección de cambios.
 *
 * Debe llamarse en un contexto de inyección (inicializador de campo o
 * constructor del componente).
 */
export function objectUrlPreviews(
  files: Signal<File[]>,
): Signal<FilePreview[]> {
  const urls = new Map<File, string>();

  inject(DestroyRef).onDestroy(() => {
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls.clear();
  });

  return computed(() => {
    const actuales = files();
    const vivos = new Set(actuales);

    for (const [file, url] of urls) {
      if (!vivos.has(file)) {
        URL.revokeObjectURL(url);
        urls.delete(file);
      }
    }

    return actuales.map((file) => {
      let url = urls.get(file);
      if (!url) {
        url = URL.createObjectURL(file);
        urls.set(file, url);
      }
      return { file, url };
    });
  });
}
