import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom, from } from 'rxjs';
import { map } from 'rxjs/operators';
import { ConvexService } from '../../../core/convex/convex.service';
import { LoggerService } from '../../../core/services/logger.service';
import { api } from '../../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../../convex/_generated/dataModel';
import type {
  AsignacionResponsable,
  BulkAsignacionPayload,
  BulkAsignacionResponse,
} from '../../../../types/global';

@Injectable({ providedIn: 'root' })
export class AsignacionesService {
  private convex = inject(ConvexService);
  private logger = inject(LoggerService);

  listarAsignaciones(clinicaId: string): Observable<AsignacionResponsable[]> {
    return from(
      this.convex.query(api.assignments.queries.listByClinic, {
        clinicId: clinicaId as Id<'clinics'>,
      }),
    ).pipe(
      map((assignments) =>
        (assignments ?? []).map(
          (a): AsignacionResponsable => ({
            id: a._id,
            idPaciente: a.paciente?._id ?? a.pacienteId,
            idFisio: a.fisio?._id ?? a.fisioId,
            idClinica: clinicaId,
            nombreFisio: a.fisio?.firstName,
            apellidoFisio: a.fisio?.lastName,
            avatarFisio: undefined,
            fechaCreacion: new Date(a._creationTime).toISOString(),
          }),
        ),
      ),
    );
  }

  bulkAsignar(
    payload: BulkAsignacionPayload,
  ): Observable<BulkAsignacionResponse> {
    return from(this.bulkAssignImpl(payload.clinicId, payload.asignaciones));
  }

  /**
   * Envía el diff tal cual, **incluidos los `fisioId: null`**: para el servidor
   * `null` significa "retirar la asignación de este paciente". Antes se
   * filtraban y la baja se conseguía por efecto colateral de que `bulkAssign`
   * borrase la clínica entera antes de reinsertar — lo que dejaba sin
   * responsable a todos los pacientes ausentes del diff.
   *
   * Tampoco se traga el error: el componente necesita verlo para avisar, y el
   * gate de suscripción de `ConvexService` re-lanza tras abrir su diálogo.
   */
  private async bulkAssignImpl(
    clinicId: string,
    asignaciones: { pacienteId: string; fisioId: string | null }[],
  ): Promise<BulkAsignacionResponse> {
    const { asignadas, eliminadas } = await this.convex.mutation(
      api.assignments.mutations.bulkAssign,
      {
        clinicId: clinicId as Id<'clinics'>,
        assignments: asignaciones as {
          pacienteId: Id<'users'>;
          fisioId: Id<'users'> | null;
        }[],
      },
    );

    return { success: true, asignadas, eliminadas };
  }

  getFisioResponsable(
    pacienteId: string,
    clinicaId: string,
  ): Observable<AsignacionResponsable | null> {
    return from(
      this.convex.query(api.assignments.queries.getFisioResponsable, {
        pacienteId: pacienteId as Id<'users'>,
        clinicId: clinicaId as Id<'clinics'>,
      }),
    ).pipe(
      map((result) => {
        if (!result) return null;
        return {
          id: result._id,
          idPaciente: pacienteId,
          idFisio: result.fisioId,
          idClinica: clinicaId,
          nombreFisio: result.fisioNombre,
          apellidoFisio: result.fisioApellido,
          avatarFisio: result.fisioAvatar,
          fechaCreacion: new Date(result._creationTime).toISOString(),
        };
      }),
    );
  }

  /**
   * Auto-asigna un fisio como responsable de un paciente si no tiene uno.
   *
   * Operación one-shot. Como `AsignacionesService` es singleton, usamos
   * `firstValueFrom` (en lugar de `.subscribe`) para que la suscripción
   * se cierre sola al primer valor. Los callers actuales son fire-and-forget.
   */
  async autoAsignar(
    pacienteId: string,
    fisioId: string,
    clinicaId: string,
  ): Promise<void> {
    const asignacion = await firstValueFrom(
      this.getFisioResponsable(pacienteId, clinicaId),
    );
    if (!asignacion) {
      await this.assignImpl(pacienteId, fisioId, clinicaId);
    }
  }

  private async assignImpl(
    pacienteId: string,
    fisioId: string,
    clinicaId: string,
  ): Promise<void> {
    try {
      await this.convex.mutation(api.assignments.mutations.assign, {
        pacienteId: pacienteId as Id<'users'>,
        fisioId: fisioId as Id<'users'>,
        clinicId: clinicaId as Id<'clinics'>,
      });
    } catch (err) {
      this.logger.warn('[AutoAsignacion] Error auto-asignando:', err);
    }
  }
}
