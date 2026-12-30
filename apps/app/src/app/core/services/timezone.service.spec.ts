import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';

import { ConvexService } from '../convex/convex.service';
import { getDeviceTz } from '../../shared/utils/date-tz.util';
import { LoggerService } from './logger.service';
import { TimezoneService } from './timezone.service';

describe('TimezoneService.syncWithBackend', () => {
  const tz = getDeviceTz();
  const otra = tz === 'Asia/Tokyo' ? 'America/Lima' : 'Asia/Tokyo';
  let mutation: Mock;
  let service: TimezoneService;

  beforeEach(() => {
    mutation = vi.fn().mockResolvedValue({ accepted: true });
    TestBed.configureTestingModule({
      providers: [
        { provide: ConvexService, useValue: { mutation } },
        { provide: LoggerService, useValue: { warn: () => undefined } },
      ],
    });
    service = TestBed.inject(TimezoneService);
  });

  it('no envía nada si el usuario ya tiene la del dispositivo', async () => {
    await service.syncWithBackend(tz);
    await service.syncWithBackend();

    expect(mutation).not.toHaveBeenCalled();
  });

  it.each([null, otra])('la envía una sola vez si consta %s', async (tzs) => {
    await service.syncWithBackend(tzs);
    await service.syncWithBackend();

    expect(mutation).toHaveBeenCalledTimes(1);
    expect(mutation.mock.lastCall![1]).toStrictEqual({ timezone: tz });
  });

  it('al entrar con otra cuenta compara con la de esa cuenta', async () => {
    await service.syncWithBackend(tz);
    await service.syncWithBackend(null);

    expect(mutation).toHaveBeenCalledTimes(1);
  });

  it('si el envío falla, lo reintenta la próxima vez', async () => {
    mutation.mockRejectedValueOnce(new Error('sin red'));
    await service.syncWithBackend(null);
    await service.syncWithBackend();

    expect(mutation).toHaveBeenCalledTimes(2);
  });
});
