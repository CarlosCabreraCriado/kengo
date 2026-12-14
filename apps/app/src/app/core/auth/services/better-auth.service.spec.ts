import { TestBed } from '@angular/core/testing';

import {
  BetterAuthService,
  NATIVE_BACKUP_MIN_INTERVAL_MS,
} from './better-auth.service';
import { PlatformService } from '../../services/platform.service';
import { LoggerService } from '../../services/logger.service';

describe('BetterAuthService — copia nativa tras renovar el token', () => {
  let service: BetterAuthService;
  let backupSpy: jasmine.Spy;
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
    backupSpy = spyOn(
      service as unknown as { backupToNative: () => Promise<void> },
      'backupToNative',
    ).and.resolveTo();
    tokenOk = true;
    spyOn(window, 'fetch').and.callFake(() =>
      Promise.resolve(
        tokenOk
          ? new Response(JSON.stringify({ token: 't' }), { status: 200 })
          : new Response(null, { status: 503 }),
      ),
    );
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date('2026-12-14T10:00:00Z'));
  });

  afterEach(() => jasmine.clock().uninstall());

  it('copia la sesión a Preferences tras un token correcto, como mucho una vez por hora', async () => {
    expect((await service.getConvexToken()).ok).toBeTrue();
    expect(backupSpy).toHaveBeenCalledTimes(1);

    jasmine.clock().tick(NATIVE_BACKUP_MIN_INTERVAL_MS - 1);
    await service.getConvexToken();
    expect(backupSpy).toHaveBeenCalledTimes(1);

    jasmine.clock().tick(1);
    await service.getConvexToken();
    expect(backupSpy).toHaveBeenCalledTimes(2);
  });

  it('no copia nada si la renovación falla', async () => {
    tokenOk = false;
    expect((await service.getConvexToken()).ok).toBeFalse();
    expect(backupSpy).not.toHaveBeenCalled();
  });
});
