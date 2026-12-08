import { Injectable, computed, inject } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';

import { Ejercicio, Usuario } from '../../../../types/global';
import { RutinaBuilderService } from '../../rutinas/data-access/rutina-builder.service';
import { PlanBuilderService } from './plan-builder.service';
import { CarritoPointers } from './internal/carrito-pointers';
import {
  AddEjercicioBehavior,
  AddEjercicioOptions,
} from './internal/builder-items-state';

/**
 * Punto de entrada único para "añadir un ejercicio al carrito", compartido
 * por el detalle del ejercicio y el alta rápida desde la lista del catálogo.
 *
 * Decide el destino igual en ambos sitios:
 * 1. Rutina en curso → se añade a la rutina, sin paciente.
 * 2. Plan sin paciente → se pide con el selector y se fija como paciente
 *    del carrito (más los punteros para sobrevivir a una recarga).
 * 3. Plan con paciente → se añade directamente.
 */
@Injectable({ providedIn: 'root' })
export class AnadirAlCarritoService {
  private readonly planBuilder = inject(PlanBuilderService);
  private readonly rutinaBuilder = inject(RutinaBuilderService);
  private readonly dialog = inject(Dialog);

  /** `true` si el carrito activo es una rutina (plantilla sin paciente). */
  readonly enModoRutina = computed(() => this.rutinaBuilder.isActive());

  /** Ids de los ejercicios que ya están en el carrito activo. */
  readonly idsEnCarrito = computed(() =>
    this.enModoRutina()
      ? this.rutinaBuilder.idsEnCarrito()
      : this.planBuilder.idsEnCarrito(),
  );

  /** `true` si el panel del carrito activo está abierto. */
  readonly drawerAbierto = computed(() =>
    this.enModoRutina()
      ? this.rutinaBuilder.drawerOpen()
      : this.planBuilder.drawerOpen(),
  );

  /** Paciente del carrito de plan (null en modo rutina o sin elegir). */
  readonly paciente = computed(() =>
    this.enModoRutina() ? null : this.planBuilder.paciente(),
  );

  /**
   * Añade el ejercicio al carrito activo. Devuelve `true` si se añadió y
   * `false` si ya estaba o si el usuario canceló el selector de paciente.
   */
  async anadir(
    ejercicio: Ejercicio,
    options?: AddEjercicioOptions,
    behavior?: AddEjercicioBehavior,
  ): Promise<boolean> {
    if (this.enModoRutina()) {
      return this.rutinaBuilder.add(ejercicio, options, behavior);
    }

    if (!this.planBuilder.paciente()) {
      const paciente = await this.seleccionarPaciente();
      if (!paciente) return false;

      this.planBuilder.paciente.set(paciente);
      const fisioId = this.planBuilder.fisioId();
      CarritoPointers.set({
        pacienteId: paciente.id,
        ...(fisioId ? { fisioId } : {}),
      });
    }

    return this.planBuilder.addEjercicio(ejercicio, options, behavior);
  }

  private async seleccionarPaciente(): Promise<Usuario | null> {
    const { SelectorPacienteComponent } = await import(
      '../../../shared/ui/selector-paciente/selector-paciente.component'
    );

    const dialogRef = this.dialog.open<Usuario>(SelectorPacienteComponent, {
      width: '500px',
      maxWidth: '95vw',
      panelClass: 'selector-paciente-dialog',
    });

    return (await firstValueFrom(dialogRef.closed)) ?? null;
  }
}
