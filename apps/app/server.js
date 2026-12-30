const express = require('express');
const path = require('path');
const compression = require('compression');
const { servirPrecomprimidos } = require('../../scripts/precomprimidos');

const app = express();
const PORT = process.env.PORT || 4200;

app.disable('x-powered-by');

// Directorio de archivos estáticos
const staticDir = path.join(__dirname, '../../dist/apps/app/browser');

// `.well-known` va ANTES del static general y con `dotfiles: 'allow'`.
//
// Con la configuración por defecto (`dotfiles: 'ignore'` en send), cualquier
// segmento de ruta que empiece por punto provoca un 404 interno que, por
// fallthrough, acaba en el fallback SPA de abajo: la petición devuelve
// `index.html` con **200 y Content-Type text/html**. El efecto es que
// `curl -I` responde 200 y aun así la verificación de Android App Links y el
// CDN de Apple fallan, sin ningún error visible. Verificar siempre el body.
const wellKnownDir = path.join(staticDir, '.well-known');

app.use(
  '/.well-known',
  express.static(wellKnownDir, {
    dotfiles: 'allow',
    index: false,
    etag: true,
    // Corto a propósito: si el SHA-256 del keystore o el Team ID salen mal,
    // hay que poder corregirlos sin esperar a que caduque una caché larga.
    maxAge: '5m',
    setHeaders: (res, filePath) => {
      // El AASA se sirve sin extensión, así que `send` lo tiparía como
      // application/octet-stream. Apple exige application/json.
      if (path.basename(filePath) === 'apple-app-site-association') {
        res.setHeader('Content-Type', 'application/json');
      }
    },
  }),
);

// Corta el fallthrough: un `.well-known/*` inexistente devuelve un 404 real
// en lugar del index.html, para que un fichero mal nombrado se detecte al
// instante en vez de aparentar que funciona.
app.use('/.well-known', (req, res) => {
  res.status(404).type('text/plain').send('Not found');
});

// Política de caché de los estáticos, según si el nombre cambia con el contenido:
// - Con hash (`main-5AXYYP6X.js`, `chunk-65LWG5r_.js`): inmutables, un año.
// - Los que deciden qué versión de la app se carga: se revalidan siempre. Con
//   caché larga, un navegador se quedaría clavado en la versión antigua y no
//   vería ningún despliegue posterior.
// - El resto (iconos, fuentes, portadas) puede cambiar conservando el nombre,
//   como `material-symbols-subset.woff2`: un día y después ETag.
const HASHED_FILE = /-[A-Za-z0-9_-]{8}\.(js|css)$/;
const REVALIDATED_FILES = new Set([
  'ngsw.json',
  'ngsw-worker.js',
  'safety-worker.js',
  'worker-basic.min.js',
  'manifest.webmanifest',
]);

function cacheControl(filePath) {
  const name = path.basename(filePath);
  if (HASHED_FILE.test(name)) return 'public, max-age=31536000, immutable';
  if (name.endsWith('.html') || REVALIDATED_FILES.has(name)) return 'no-cache';
  return 'public, max-age=86400';
}

// Compresión negociada vía Accept-Encoding: primero los `.br` creados al
// compilar y, para lo demás, al vuelo. Va después de `.well-known` a propósito:
// esos ficheros se sirven siempre tal cual.
app.use(servirPrecomprimidos(staticDir, cacheControl));
app.use(compression());

app.use(
  express.static(staticDir, {
    etag: true,
    setHeaders: (res, filePath) => {
      res.setHeader('Cache-Control', cacheControl(filePath));
    },
  }),
);

// Health check para Railway
app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

// SPA fallback - redirigir todas las rutas a index.html (Express 5 syntax)
app.get('/{*splat}', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(staticDir, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Frontend server running on port ${PORT}`);
});
