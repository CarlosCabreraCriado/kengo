import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';

import {
  BetterAuthService,
  NATIVE_BACKUP_MIN_INTERVAL_MS,
} from './better-auth.service';
import { PlatformService } from '../../services/platform.service';
import { LoggerService } from '../../services/logger.service';

describe('BetterAuthService — copia nativa tras renovar el token', () => {
  let service: BetterAuthService;
  let backupSpy: Mock;
  let tokenOk: boolean;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: PlatformService, useValue: { isNative: () => true } },
        {
          provide: LoggerService,
          useValue: {
            info: () => undefined,
            warn: () => undefined,
            error: () => undefined,
            debug: () => undefined,
            log: () => undefined,
          },
        },
      ],
    });
    service = TestBed.inject(BetterAuthService);
    (service as unknown as { authClient: unknown }).authClient = {
      getCookie: () => 'better-auth.session_token=abc',
    };
    backupSpy = vi
      .spyOn(
        service as unknown as { backupToNative: () => Promise<void> },
        'backupToNative',
      )
      .mockResolvedValue(undefined);
    tokenOk = true;
    vi.spyOn(window, 'fetch').mockImplementation(() =>
      Promise.resolve(
        tokenOk
          ? new Response(JSON.stringify({ token: 't' }), { status: 200 })
          : new Response(null, { status: 503 }),
      ),
    );
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
  });

  it('copia la sesión a Preferences tras un token correcto, como mucho una vez por hora', async () => {
    expect((await service.getConvexToken()).ok).toBe(true);
    expect(backupSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(NATIVE_BACKUP_MIN_INTERVAL_MS - 1);
    await service.getConvexToken();
    expect(backupSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await service.getConvexToken();
    expect(backupSpy).toHaveBeenCalledTimes(2);
  });

  it('no copia nada si la renovación falla', async () => {
    tokenOk = false;
    expect((await service.getConvexToken()).ok).toBe(false);
    expect(backupSpy).not.toHaveBeenCalled();
  });
});
