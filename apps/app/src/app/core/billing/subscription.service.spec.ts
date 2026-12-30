import type { Mock } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';

import { SubscriptionService } from './subscription.service';
import { ConvexService } from '../convex/convex.service';
import { SessionService } from '../auth/services/session.service';
import { ClinicaActivaService } from '../auth/services/clinica-activa.service';
import { ExternalBrowserService } from '../services/external-browser.service';
import { PlatformService } from '../services/platform.service';
import { LoggerService } from '../services/logger.service';
import { ToastService } from '../../shared/services/toast/toast.service';

describe('SubscriptionService — guard de pagos en nativo', () => {
  let convexStub: {
    watchQuery: Mock;
    action: Mock;
  };
  let toastStub: {
    info: Mock;
    error: Mock;
    success: Mock;
  };
  let browserStub: { redirect: Mock };

  function setup(isNative: boolean): SubscriptionService {
    convexStub = {
      watchQuery: vi.fn().mockReturnValue({
        value: signal(undefined),
        isLoading: signal(false),
        error: signal(null),
      }),
      action: vi.fn().mockResolvedValue({ url: 'https://stripe.test/session' }),
    };
    toastStub = {
      info: vi.fn(),
      error: vi.fn(),
      success: vi.fn(),
    };
    browserStub = { redirect: vi.fn().mockResolvedValue(undefined) };

    TestBed.configureTestingModule({
      providers: [
        { provide: ConvexService, useValue: convexStub },
        { provide: SessionService, useValue: { misclinicas: signal([]) } },
        {
          provide: ClinicaActivaService,
          useValue: { selectedClinicaId: signal(null) },
        },
        { provide: ToastService, useValue: toastStub },
        { provide: ExternalBrowserService, useValue: browserStub },
        { provide: PlatformService, useValue: { isNative: signal(isNative) } },
        {
          provide: LoggerService,
          useValue: { error: vi.fn() },
        },
      ],
    });
    return TestBed.inject(SubscriptionService);
  }

  describe('en build nativo', () => {
    it('pagosSoloWeb() es true', () => {
      const service = setup(true);
      expect(service.pagosSoloWeb()).toBe(true);
    });

    it('iniciarCheckout es no-op con toast informativo', async () => {
      const service = setup(true);
      await service.iniciarCheckout('clinic-1');
      expect(convexStub.action).not.toHaveBeenCalled();
      expect(browserStub.redirect).not.toHaveBeenCalled();
      expect(toastStub.info).toHaveBeenCalled();
    });

    it('abrirPortal es no-op con toast informativo', async () => {
      const service = setup(true);
      await service.abrirPortal('clinic-1');
      expect(convexStub.action).not.toHaveBeenCalled();
      expect(browserStub.redirect).not.toHaveBeenCalled();
      expect(toastStub.info).toHaveBeenCalled();
    });

    it('reactivar es no-op con toast informativo', async () => {
      const service = setup(true);
      await service.reactivar('clinic-1');
      expect(convexStub.action).not.toHaveBeenCalled();
      expect(toastStub.info).toHaveBeenCalled();
    });

    it('cambiarVariante devuelve false sin llamar al backend', async () => {
      const service = setup(true);
      const resultado = await service.cambiarVariante('clinic-1', 'ilimitada');
      expect(resultado).toBe(false);
      expect(convexStub.action).not.toHaveBeenCalled();
      expect(toastStub.info).toHaveBeenCalled();
    });

    it('cancelar SÍ llega al backend (cancelar no exige IAP)', async () => {
      const service = setup(true);
      await service.cancelar('clinic-1');
      expect(convexStub.action).toHaveBeenCalled();
      expect(toastStub.info).not.toHaveBeenCalled();
    });
  });

  describe('en web', () => {
    it('pagosSoloWeb() es false', () => {
      const service = setup(false);
      expect(service.pagosSoloWeb()).toBe(false);
    });

    it('iniciarCheckout llega al backend y redirige', async () => {
      const service = setup(false);
      await service.iniciarCheckout('clinic-1');
      expect(convexStub.action).toHaveBeenCalled();
      expect(browserStub.redirect).toHaveBeenCalledWith(
        'https://stripe.test/session',
      );
      expect(toastStub.info).not.toHaveBeenCalled();
    });

    it('iniciarCheckout con SUSCRIPCION_A_MEDIDA avisa sin redirigir', async () => {
      const service = setup(false);
      convexStub.action.mockRejectedValue({
        data: { code: 'SUSCRIPCION_A_MEDIDA' },
      });
      await service.iniciarCheckout('clinic-1');
      expect(browserStub.redirect).not.toHaveBeenCalled();
      expect(toastStub.error).toHaveBeenCalledWith(
        'Tu clínica tiene un contrato a medida: escríbenos para cambiarlo',
      );
    });

    it('abrirPortal llega al backend y redirige', async () => {
      const service = setup(false);
      await service.abrirPortal('clinic-1');
      expect(convexStub.action).toHaveBeenCalled();
      expect(browserStub.redirect).toHaveBeenCalled();
    });

    it('cambiarVariante llega al backend', async () => {
      const service = setup(false);
      const resultado = await service.cambiarVariante('clinic-1', 'ilimitada');
      expect(resultado).toBe(true);
      expect(convexStub.action).toHaveBeenCalled();
    });
  });
});
