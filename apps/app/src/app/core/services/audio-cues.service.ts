import { Injectable, inject } from '@angular/core';
import { LoggerService } from './logger.service';

interface Tono {
  /** Frecuencia en Hz. */
  frecuencia: number;
  /** Duración en segundos. */
  duracion: number;
  /** Retraso respecto al instante actual, en segundos. */
  retraso?: number;
}

/** Ataque y caída de la envolvente: evitan el "clic" al abrir/cerrar el oscilador. */
const RAMPA_SEG = 0.01;
const VOLUMEN = 0.25;

type AudioContextCtor = typeof AudioContext;

/**
 * Pitidos cortos para los temporizadores de la sesión, generados con Web Audio
 * (sin assets ni plugins).
 *
 * El `AudioContext` se crea de forma perezosa y **síncrona** en la primera
 * llamada: debe ocurrir dentro de un gesto del usuario (el botón «Iniciar»)
 * para que iOS/WKWebView y Chrome desbloqueen el audio. Cualquier fallo es un
 * no-op: el feedback háptico sigue funcionando aunque no haya sonido.
 */
@Injectable({ providedIn: 'root' })
export class AudioCuesService {
  private readonly logger = inject(LoggerService);
  private ctx: AudioContext | null = null;
  private noDisponible = false;

  /** Cada número de la cuenta de preparación (3, 2, 1). */
  cuenta(): void {
    this.reproducir([{ frecuencia: 880, duracion: 0.12 }]);
  }

  /** Arranque del tiempo del ejercicio. */
  inicio(): void {
    this.reproducir([{ frecuencia: 1320, duracion: 0.35 }]);
  }

  /** Fin del tiempo del ejercicio. */
  fin(): void {
    this.reproducir([
      { frecuencia: 1320, duracion: 0.15 },
      { frecuencia: 1760, duracion: 0.3, retraso: 0.2 },
    ]);
  }

  private reproducir(tonos: Tono[]): void {
    const ctx = this.obtenerContexto();
    if (!ctx) return;

    try {
      // Tras volver de segundo plano el contexto puede quedar suspendido.
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }

      const ahora = ctx.currentTime;
      for (const tono of tonos) {
        const inicio = ahora + (tono.retraso ?? 0);
        const fin = inicio + tono.duracion;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(tono.frecuencia, inicio);

        gain.gain.setValueAtTime(0, inicio);
        gain.gain.linearRampToValueAtTime(VOLUMEN, inicio + RAMPA_SEG);
        gain.gain.setValueAtTime(VOLUMEN, fin - RAMPA_SEG);
        gain.gain.linearRampToValueAtTime(0, fin);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(inicio);
        osc.stop(fin);
      }
    } catch (err) {
      this.logger.warn('[AudioCues] No se pudo reproducir el pitido', err);
    }
  }

  private obtenerContexto(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (this.noDisponible || typeof window === 'undefined') return null;

    const Ctor: AudioContextCtor | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: AudioContextCtor })
        .webkitAudioContext;
    if (!Ctor) {
      this.noDisponible = true;
      return null;
    }

    try {
      this.configurarSesionAmbient();
      this.ctx = new Ctor();
      return this.ctx;
    } catch (err) {
      this.noDisponible = true;
      this.logger.warn('[AudioCues] Web Audio no disponible', err);
      return null;
    }
  }

  /**
   * iOS 16.4+: sesión `ambient` para que los pitidos se mezclen con la música
   * del paciente en lugar de pausarla (respeta el interruptor de silencio).
   */
  private configurarSesionAmbient(): void {
    const audioSession = (
      navigator as unknown as { audioSession?: { type: string } }
    ).audioSession;
    if (!audioSession) return;
    try {
      audioSession.type = 'ambient';
    } catch {
      // propiedad no escribible en algunas versiones: ignorar
    }
  }
}
