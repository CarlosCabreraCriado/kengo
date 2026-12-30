import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { precomprimir, servirPrecomprimidos } from './precomprimidos.js';

const JS = 'console.log("hola");\n'.repeat(200);
let carpeta;
let servidor;

/** Petición sin que nadie descomprima ni añada cabeceras por su cuenta. */
const pedir = (ruta, headers = {}, method = 'GET') =>
  new Promise((ok, mal) => {
    const { port } = servidor.address();
    request({ port, path: ruta, headers, method }, (res) => {
      const trozos = [];
      res.on('data', (t) => trozos.push(t));
      res.on('end', () =>
        ok({
          estado: res.statusCode,
          cabeceras: res.headers,
          cuerpo: Buffer.concat(trozos),
        }),
      );
    })
      .on('error', mal)
      .end();
  });

beforeAll(async () => {
  carpeta = mkdtempSync(path.join(tmpdir(), 'precomprimidos-'));
  mkdirSync(path.join(carpeta, '.well-known'));
  writeFileSync(path.join(carpeta, 'main-ABCDEFGH.js'), JS);
  writeFileSync(path.join(carpeta, 'corto.js'), 'a()');
  writeFileSync(path.join(carpeta, '.well-known/assetlinks.json'), JS);
  await precomprimir(carpeta);

  const app = express();
  app.use(servirPrecomprimidos(carpeta, (f) => `x-${path.basename(f)}`));
  app.use((req, res) => res.send('sigue'));
  await new Promise((ok) => (servidor = app.listen(0, ok)));
});

afterAll(() => {
  servidor.close();
  rmSync(carpeta, { recursive: true });
});

describe('servirPrecomprimidos', () => {
  it('sirve el .br con el tipo y la caché del fichero original', async () => {
    const r = await pedir('/main-ABCDEFGH.js?v=1', {
      'accept-encoding': 'gzip, deflate, br, zstd',
    });
    expect(r.estado).toBe(200);
    expect(r.cabeceras).toMatchObject({
      'content-type': 'text/javascript; charset=utf-8',
      'content-encoding': 'br',
      'cache-control': 'x-main-ABCDEFGH.js',
      vary: 'Accept-Encoding',
    });
    expect(brotliDecompressSync(r.cuerpo).toString()).toBe(JS);

    const repetida = await pedir('/main-ABCDEFGH.js', {
      'accept-encoding': 'br',
      'if-none-match': r.cabeceras.etag,
    });
    expect(repetida.estado).toBe(304);
  });

  it.each([
    ['el navegador no admite Brotli', '/main-ABCDEFGH.js', 'gzip'],
    ['lo rechaza expresamente', '/main-ABCDEFGH.js', 'gzip, br;q=0'],
    ['el fichero no compensa', '/corto.js', 'br'],
    ['es de .well-known', '/.well-known/assetlinks.json', 'br'],
    ['se pide el .br a mano', '/main-ABCDEFGH.js.br', 'br'],
    ['no existe', '/../precomprimidos.js', 'br'],
  ])('deja pasar la petición si %s', async (_, ruta, codificacion) => {
    const r = await pedir(ruta, { 'accept-encoding': codificacion });
    expect(r.cuerpo.toString()).toBe('sigue');
    expect(r.cabeceras['content-encoding']).toBeUndefined();
  });

  it('solo responde a GET y HEAD', async () => {
    const con = { 'accept-encoding': 'br' };
    const head = await pedir('/main-ABCDEFGH.js', con, 'HEAD');
    expect(head.cabeceras['content-encoding']).toBe('br');
    expect(head.cuerpo).toHaveLength(0);
    const post = await pedir('/main-ABCDEFGH.js', con, 'POST');
    expect(post.cuerpo.toString()).toBe('sigue');
  });
});
