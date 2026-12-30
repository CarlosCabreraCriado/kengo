import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';
import { Capacitor } from '@capacitor/core';
import { initSentry } from './app/core/telemetry/sentry';

// Marca de plataforma en <html> antes del primer render, para que el CSS pueda
// aligerar la composición en Android (ver `html.platform-android` en styles.css).
if (Capacitor.getPlatform() === 'android') {
  document.documentElement.classList.add('platform-android');
}

// Sentry antes que Angular, para no perder los fallos del arranque. Sin DSN,
// o fuera de la app nativa, resuelve al instante sin cargar nada.
initSentry().finally(() => {
  bootstrapApplication(AppComponent, appConfig).catch((err) =>
    console.error(err),
  );
});
