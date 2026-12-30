import { TestBed } from '@angular/core/testing';
import { ToastService } from '../../shared/services/toast';
import { LoggerService } from './logger.service';
import { PlatformService } from './platform.service';
import {
  CHROMIUM_RECOMENDADO,
  WebviewCompatService,
  parseChromiumVersion,
} from './webview-compat.service';

describe('parseChromiumVersion', () => {
  it('lee la versión de la Android System WebView', () => {
    const ua =
      'Mozilla/5.0 (Linux; Android 10; ELS-NX9 Build/HUAWEIELS-N29; wv) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Version/4.0 Chrome/99.0.4844.88 Mobile Safari/537.36';
    expect(parseChromiumVersion(ua)).toBe(99);
  });

  it('lee la versión de la Huawei WebView, que también anuncia Chrome/NN', () => {
    const ua =
      'Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-AN00; HMSCore 6.11.0.302) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/114.0.5735.196 HuaweiBrowser/14.0.5.302 Mobile Safari/537.36';
    expect(parseChromiumVersion(ua)).toBe(114);
  });

  it('devuelve null fuera de Chromium (Safari iOS)', () => {
    const ua =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 ' +
      '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
    expect(parseChromiumVersion(ua)).toBeNull();
  });
});

describe('WebviewCompatService', () => {
  let toast: { warning: jasmine.Spy };

  function crear(platform: 'android' | 'ios' | 'web', chromium: number | null) {
    toast = { warning: jasmine.createSpy('warning') };
    TestBed.configureTestingModule({
      providers: [
        { provide: ToastService, useValue: toast },
        {
          provide: LoggerService,
          useValue: jasmine.createSpyObj('LoggerService', ['warn']),
        },
        {
          provide: PlatformService,
          useValue: {
            isAndroid: () => platform === 'android',
            isNative: () => platform !== 'web',
          },
        },
      ],
    });
    const service = TestBed.inject(WebviewCompatService);
    (service as { chromium: number | null }).chromium = chromium;
    return service;
  }

  beforeEach(() => sessionStorage.removeItem('kengo:webview-aviso-mostrado'));
  afterEach(() => sessionStorage.removeItem('kengo:webview-aviso-mostrado'));

  it('avisa una sola vez si la WebView de Android es antigua', () => {
    const service = crear('android', CHROMIUM_RECOMENDADO - 1);
    service.avisarSiDesactualizada();
    service.avisarSiDesactualizada();
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it('no avisa con una WebView actual', () => {
    crear('android', CHROMIUM_RECOMENDADO).avisarSiDesactualizada();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('no avisa fuera de Android', () => {
    crear('web', 90).avisarSiDesactualizada();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('formatea el diagnóstico en texto plano', () => {
    const texto = crear('android', 99).formatear({
      appVersion: '1.2.2',
      appBuild: '9',
      fabricante: 'HUAWEI',
      modelo: 'ELS-NX9',
      sistema: 'android 10',
      chromium: 99,
      userAgent: 'UA',
    });
    expect(texto).toBe(
      'Kengo 1.2.2 (9)\nDispositivo: HUAWEI ELS-NX9\nSistema: android 10\nChromium: 99\nUA: UA',
    );
  });
});
