import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { PacientesListComponent } from './pacientes-list.component';
import { SessionService } from '../../../../core/auth/services/session.service';
import { ClinicaActivaService } from '../../../../core/auth/services/clinica-activa.service';
import { SubscriptionService } from '../../../../core/billing/subscription.service';
import { AuthService } from '../../../../core/auth/services/auth.service';
import { ConvexService } from '../../../../core/convex/convex.service';
import { PageLoaderService } from '../../../../core/services/page-loader.service';
import { PlanBuilderService } from '../../../planes/data-access/plan-builder.service';
import { AsignacionesService } from '../../data-access/asignaciones.service';
import { MetricasPacientesService } from '../../data-access/metricas-pacientes.service';
import { ClinicasService } from '../../../clinica/data-access/clinicas.service';
import { DialogService } from '../../../../shared';
import type {
  AsignacionResponsable,
  MetricasPacientesBulk,
} from '../../../../../types/global';

const asignacion = (idPaciente: string, nombreFisio: string) =>
  ({ idPaciente, nombreFisio, apellidoFisio: '' }) as AsignacionResponsable;

describe('PacientesListComponent — cargas HTTP (S04)', () => {
  let asignaciones: Subject<AsignacionResponsable[]>[];
  let metricas: Subject<MetricasPacientesBulk>[];

  beforeEach(async () => {
    asignaciones = [];
    metricas = [];
    await TestBed.configureTestingModule({
      imports: [PacientesListComponent],
      providers: [
        {
          provide: SessionService,
          useValue: {
            usuario: signal({ id: 'yo' }),
            nombreCompleto: signal('Yo'),
            enModoFisio: signal(true),
            esAdmin: signal(false),
            transformarUsuarioConvex: (u: unknown) => u,
          },
        },
        {
          provide: ClinicaActivaService,
          useValue: { selectedClinicaId: signal('c1') },
        },
        { provide: SubscriptionService, useValue: { bloqueada: signal(false) } },
        {
          provide: ConvexService,
          useValue: {
            watchQuery: () => ({
              value: signal(undefined),
              isLoading: signal(false),
              error: signal(null),
            }),
          },
        },
        {
          provide: AsignacionesService,
          useValue: {
            listarAsignaciones: () => {
              const s = new Subject<AsignacionResponsable[]>();
              asignaciones.push(s);
              return s;
            },
          },
        },
        {
          provide: MetricasPacientesService,
          useValue: {
            getMetricasBulk: () => {
              const s = new Subject<MetricasPacientesBulk>();
              metricas.push(s);
              return s;
            },
          },
        },
        {
          provide: PageLoaderService,
          useValue: { register: () => undefined, unregister: () => undefined },
        },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: PlanBuilderService, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: ClinicasService, useValue: {} },
        { provide: DialogService, useValue: {} },
      ],
    })
      .overrideComponent(PacientesListComponent, {
        set: { template: '', imports: [] },
      })
      .compileComponents();
  });

  it('una respuesta vieja no pisa a la nueva al relanzar la carga', () => {
    const fixture = TestBed.createComponent(PacientesListComponent);
    const c = fixture.componentInstance;

    c.reload();
    c.reload();
    expect(asignaciones.length).toBe(2);
    expect(metricas.length).toBe(2);

    asignaciones[1].next([asignacion('p1', 'Nueva')]);
    asignaciones[0].next([asignacion('p1', 'Vieja')]);
    expect(c.getFisioResponsableNombre('p1')).toBe('Nueva');
    expect(asignaciones[0].observed).toBeFalse();

    metricas[1].next({ p1: { adherencia: 80 } } as unknown as MetricasPacientesBulk);
    metricas[0].next({ p1: { adherencia: 10 } } as unknown as MetricasPacientesBulk);
    expect(c.metricasMap()['p1']?.adherencia).toBe(80);
    expect(metricas[0].observed).toBeFalse();
  });
});
