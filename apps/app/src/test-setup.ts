// Los specs comparten entorno (`isolate: false`), así que cada test devuelve lo
// que haya espiado y el reloj a su estado original.
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
