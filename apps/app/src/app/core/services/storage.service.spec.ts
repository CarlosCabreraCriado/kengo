import type { Mock } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConvexService } from '../convex/convex.service';
import { LoggerService } from './logger.service';
import { PlatformService } from './platform.service';
import { StorageService, UploadError } from './storage.service';

describe('StorageService', () => {
  const signed = {
    uploadUrl:
      'https://acc.r2.cloudflarestorage.com/kengo-assets/logos/x.png?X-Amz-Signature=abc',
    key: 'logos/x.png',
    publicUrl: 'https://assets.kengoapp.com/logos/x.png',
  };
  let isNative: ReturnType<typeof signal<boolean>>;
  let action: Mock;
  let service: StorageService;
  const file = new File([new Uint8Array([1, 2, 3])], 'logo.png', {
    type: 'image/png',
  });

  beforeEach(() => {
    isNative = signal(false);
    action = vi.fn().mockResolvedValue(signed);
    TestBed.configureTestingModule({
      providers: [
        { provide: ConvexService, useValue: { action } },
        {
          provide: PlatformService,
          useValue: { isNative: isNative.asReadonly() },
        },
        {
          provide: LoggerService,
          useValue: { info: () => undefined, error: () => undefined },
        },
      ],
    });
    service = TestBed.inject(StorageService);
  });

  it('en web hace PUT con fetch y devuelve la key', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));

    const result = await service.upload(file, 'logos');

    expect(action).toHaveBeenCalledWith(expect.anything(), {
      filename: 'logo.png',
      contentType: 'image/png',
      size: 3,
      firmarTamano: true,
      prefix: 'logos',
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      signed.uploadUrl,
      expect.objectContaining({ method: 'PUT' }),
    );
    expect(result).toStrictEqual({ key: 'logos/x.png', url: signed.publicUrl });
  });

  it('en web un fallo de red/CORS se reporta como UploadError de red', async () => {
    vi.spyOn(window, 'fetch').mockRejectedValue(
      new TypeError('Failed to fetch'),
    );

    await expect(service.upload(file, 'logos')).rejects.toEqual(
      expect.objectContaining({ name: 'UploadError', stage: 'network' }),
    );
  });

  it('un status no 2xx se reporta como UploadError http con el código', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(null, { status: 403 }),
    );

    await expect(service.upload(file, 'logos')).rejects.toEqual(
      expect.objectContaining({ stage: 'http', status: 403 }),
    );
  });

  it('en nativo usa CapacitorHttp con el binario en base64 y sin recodificar la URL firmada', async () => {
    isNative.set(true);
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockRejectedValue(new Error('En nativo no se usa fetch'));
    const httpSpy = vi
      .spyOn(
        service as unknown as {
          nativeRequest: StorageService['nativeRequest'];
        },
        'nativeRequest',
      )
      .mockResolvedValue({
        status: 200,
        data: '',
        headers: {},
        url: signed.uploadUrl,
      });

    const result = await service.upload(file, 'avatars');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(httpSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        url: signed.uploadUrl,
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        data: btoa(String.fromCharCode(1, 2, 3)),
        dataType: 'file',
        shouldEncodeUrlParams: false,
      }),
    );
    expect(result.key).toBe('logos/x.png');
  });

  it('si la action de firma falla, el error conserva el motivo del backend', async () => {
    action.mockRejectedValue(
      new Error('Uncaught Error: Tipo de archivo no permitido: text/plain'),
    );

    const error = await service.upload(file, 'logos').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UploadError);
    expect((error as UploadError).message).toMatch(
      /Tipo de archivo no permitido/,
    );
  });
});
