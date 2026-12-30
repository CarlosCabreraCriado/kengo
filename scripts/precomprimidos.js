/**
 * Estáticos comprimidos de antemano con Brotli al nivel máximo.
 *
 *   node scripts/precomprimidos.js <carpeta>   crea un `.br` junto a cada fichero
 *   servirPrecomprimidos(carpeta, …)          los sirve (Express)
 *
 * Al vuelo, `compression` tiene que usar un nivel bajo para no gastar CPU en
 * cada petición: `main.js` pesaba un 25 % más. Es solo una mejora: sin `.br`, o
 * si el navegador no admite Brotli, la petición sigue hacia `compression`. El
 * HTML se queda fuera: apenas gana y tiene sus propias reglas en cada servidor.
 */
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { brotliCompress, constants } = require('node:zlib');

const COMPRIMIBLE = /\.(js|css|svg|json)$/;
/** Por debajo de esto no compensa: es también el umbral de `compression`. */
const MINIMO_BYTES = 1024;

const ficherosDe = (carpeta) =>
  fs
    .readdirSync(carpeta, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => path.join(f.parentPath, f.name))
    // `.well-known` se sirve siempre tal cual: lo leen Apple y Google.
    .filter((f) => !path.relative(carpeta, f).startsWith('.'));

async function precomprimir(carpeta) {
  const total = { ficheros: 0, antes: 0, despues: 0 };
  await Promise.all(
    ficherosDe(carpeta)
      .filter((f) => COMPRIMIBLE.test(f))
      .map(async (fichero) => {
        const original = fs.readFileSync(fichero);
        if (original.length < MINIMO_BYTES) return;
        const br = await promisify(brotliCompress)(original, {
          params: {
            [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
            [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
            [constants.BROTLI_PARAM_SIZE_HINT]: original.length,
          },
        });
        fs.writeFileSync(`${fichero}.br`, br);
        total.ficheros++;
        total.antes += original.length;
        total.despues += br.length;
      }),
  );
  return total;
}

/**
 * Middleware para poner delante de `compression` y `express.static`.
 * `cacheControl` recibe el nombre original, sin `.br`: las reglas de caché miran
 * la extensión y el hash.
 */
function servirPrecomprimidos(carpeta, cacheControl) {
  // El despliegue no cambia con el servidor en marcha: se mira una sola vez.
  // La lista también impide salirse de la carpeta con una ruta manipulada.
  const disponibles = new Set(
    fs.existsSync(carpeta)
      ? ficherosDe(carpeta).filter((f) => f.endsWith('.br'))
      : [],
  );
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const fichero = path.join(carpeta, req.path);
    if (!disponibles.has(`${fichero}.br`)) return next();
    res.vary('Accept-Encoding');
    if (!req.acceptsEncodings('br')) return next();
    res.type(path.extname(fichero));
    res.set('Content-Encoding', 'br');
    res.set('Cache-Control', cacheControl(fichero));
    res.sendFile(`${fichero}.br`, { acceptRanges: false });
  };
}

module.exports = { precomprimir, servirPrecomprimidos };

if (require.main === module) {
  const carpeta = path.resolve(process.argv[2] ?? '');
  precomprimir(carpeta).then(({ ficheros, antes, despues }) => {
    const kb = (n) => `${Math.round(n / 1024)} KB`;
    console.log(
      `Brotli: ${ficheros} ficheros, ${kb(antes)} → ${kb(despues)} (${carpeta})`,
    );
  });
}
