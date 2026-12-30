import type { Mock } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { Dialog } from '@angular/cdk/dialog';
import { of } from 'rxjs';

import { PlanDetailComponent } from './plan-detail.component';
import { PlanesService } from '../../data-access/planes.service';
import { PlanBuilderService } from '../../data-access/plan-builder.service';
import { CumplimientoService } from '../../../pacientes/data-access/cumplimiento.service';
import { SessionService } from '../../../../core/auth/services/session.service';
import { PageLoaderService } from '../../../../core/services/page-loader.service';
import { LoggerService } from '../../../../core/services/logger.service';
import { DialogService, ToastService } from '../../../../../app/shared';
import type { PlanCompleto, Usuario } from '../../../../../types/global';

const PACIENTE = {
  id: 'pac1',
  first_name: 'Pablo',
  last_name: 'Test',
  email: 'pablo@test.local',
} as Usuario;

function planDePrueba(overrides: Partial<PlanCompleto> = {}): PlanCompleto {
  return {
    id: 'plan1',
    titulo: 'Plan lumbar',
    descripcion: '',
    estado: 'activo',
    fechaInicio: '2026-01-10',
    fechaFin: '2026-02-10',
    version: 1,
    paciente: PACIENTE,
    fisio: { id: 'fisio1', first_name: 'Fisio', last_name: 'Uno' } as Usuario,
    items: [
      {
        sort: 1,
        ejercicio: {
          id: 'e1',
          nombre: 'Puente glúteo',
          descripcion: '',
          categoria: [],
          video: '',
          portada: '',
        },
        series: 3,
        repeticiones: 12,
        diasSemana: ['L', 'X', 'V'],
      },
    ],
    ...overrides,
  } as PlanCompleto;
}

describe('PlanDetailComponent — copiar plan y reset del carrito', () => {
  let fixture: ComponentFixture<PlanDetailComponent>;
  let builder: {
    isEditMode: ReturnType<typeof signal<boolean>>;
    items: ReturnType<typeof signal<unknown[]>>;
    resetForNewPlan: Mock;
    loadFromPlan: Mock;
    countItemsFor: Mock;
    navigateAndOpenDrawer: Mock;
    getPacienteById: Mock;
  };
  let dialogService: {
    openSheet: Mock;
    confirm: Mock;
    openForm: Mock;
  };
  let cdkDialog: { open: Mock };
  let toast: { success: Mock; error: Mock; warning: Mock };
  let planes: {
    getPlanById: Mock;
    checkPlanHasActivity: Mock;
    updateEstado: Mock;
    removePlan: Mock;
  };
  let session: {
    puedeEditarRecursos: ReturnType<typeof signal<boolean>>;
    enModoPaciente: ReturnType<typeof signal<boolean>>;
    puedeGestionarPacientes: ReturnType<typeof signal<boolean>>;
  };

  async function crear(
    opts: {
      plan?: PlanCompleto;
      queryParams?: Record<string, string>;
      editMode?: boolean;
      puedeEditar?: boolean;
      conActividad?: boolean;
      updateEstadoResult?: string | null;
    } = {},
  ): Promise<void> {
    planes = {
      getPlanById: vi.fn().mockResolvedValue(opts.plan ?? planDePrueba()),
      checkPlanHasActivity: vi
        .fn()
        .mockResolvedValue(opts.conActividad ?? false),
      updateEstado: vi
        .fn()
        .mockResolvedValue(
          opts.updateEstadoResult === undefined
            ? 'plan1'
            : opts.updateEstadoResult,
        ),
      removePlan: vi
        .fn()
        .mockResolvedValue({ softDeleted: opts.conActividad ?? false }),
    };
    builder = {
      isEditMode: signal(opts.editMode ?? false),
      items: signal<unknown[]>([]),
      resetForNewPlan: vi.fn(),
      loadFromPlan: vi.fn().mockReturnValue({ cargados: 1, omitidos: 0 }),
      countItemsFor: vi.fn().mockReturnValue(0),
      navigateAndOpenDrawer: vi.fn(),
      getPacienteById: vi.fn().mockResolvedValue(PACIENTE),
    };
    dialogService = {
      openSheet: vi.fn().mockReturnValue({ closed: of('mismo') }),
      confirm: vi.fn().mockResolvedValue(true),
      openForm: vi.fn(),
    };
    cdkDialog = { open: vi.fn() };
    toast = {
      success: vi.fn(),
      error: vi.fn(),
      warning: vi.fn(),
    };
    session = {
      puedeEditarRecursos: signal(opts.puedeEditar ?? true),
      enModoPaciente: signal(false),
      puedeGestionarPacientes: signal(true),
    };

    await TestBed.configureTestingModule({
      imports: [PlanDetailComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              params: { id: 'plan1' },
              queryParams: opts.queryParams ?? {},
            },
          },
        },
        { provide: PlanesService, useValue: planes },
        { provide: PlanBuilderService, useValue: builder },
        {
          provide: CumplimientoService,
          useValue: {
            getCumplimiento: vi.fn().mockResolvedValue({
              resumen: { diasProgramados: 0, adherenciaReal: 0 },
              dias: [],
            }),
          },
        },
        { provide: SessionService, useValue: session },
        { provide: DialogService, useValue: dialogService },
        { provide: Dialog, useValue: cdkDialog },
        { provide: ToastService, useValue: toast },
        {
          provide: PageLoaderService,
          useValue: {
            register: vi.fn(),
            unregister: vi.fn(),
          },
        },
        {
          provide: LoggerService,
          useValue: { warn: vi.fn(), error: vi.fn() },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PlanDetailComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** Por aria-label: en móvil el botón va solo con icono, sin texto. */
  function botonCopiar(): Element | null {
    const host = fixture.nativeElement as HTMLElement;
    return host.querySelector('button[aria-label="Copiar plan al carrito"]');
  }

  describe('reset del carrito al cargar el detalle', () => {
    it('NO resetea el carrito en una visita normal', async () => {
      await crear();
      expect(builder.resetForNewPlan).not.toHaveBeenCalled();
    });

    it('resetea al llegar con ?action=created', async () => {
      await crear({ queryParams: { action: 'created' } });
      expect(builder.resetForNewPlan).toHaveBeenCalled();
    });

    it('resetea si quedó un modo edición abandonado', async () => {
      await crear({ editMode: true });
      expect(builder.resetForNewPlan).toHaveBeenCalled();
    });
  });

  describe('botón Copiar', () => {
    it('se muestra al fisio incluso en un plan histórico (modificado)', async () => {
      await crear({
        plan: planDePrueba({ estado: 'modificado', planSucesor: 'plan2' }),
      });
      expect(botonCopiar()).not.toBeNull();
    });

    it('no se muestra si el usuario no puede editar recursos', async () => {
      await crear({ puedeEditar: false });
      expect(botonCopiar()).toBeNull();
    });
  });

  describe('copiarPlan', () => {
    it('para el mismo paciente carga el carrito y navega al catálogo', async () => {
      await crear();
      await fixture.componentInstance.copiarPlan();

      expect(builder.getPacienteById).toHaveBeenCalledWith('pac1');
      expect(builder.loadFromPlan).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'plan1' }),
        PACIENTE,
      );
      expect(dialogService.confirm).not.toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalled();
      expect(builder.navigateAndOpenDrawer).toHaveBeenCalled();
    });

    it('para otro paciente abre el selector y usa el elegido', async () => {
      await crear();
      const otra = { ...PACIENTE, id: 'pac2', first_name: 'Ana' } as Usuario;
      dialogService.openSheet.mockReturnValue({ closed: of('otro') });
      cdkDialog.open.mockReturnValue({ closed: of(otra) });

      await fixture.componentInstance.copiarPlan();

      expect(cdkDialog.open).toHaveBeenCalled();
      expect(builder.loadFromPlan).toHaveBeenCalledWith(
        expect.anything(),
        otra,
      );
      expect(builder.navigateAndOpenDrawer).toHaveBeenCalled();
    });

    it('con carrito previo pide confirmación y no carga si se cancela', async () => {
      await crear();
      builder.items.set([{}, {}]);
      dialogService.confirm.mockResolvedValue(false);

      await fixture.componentInstance.copiarPlan();

      expect(dialogService.confirm).toHaveBeenCalled();
      expect(builder.loadFromPlan).not.toHaveBeenCalled();
      expect(builder.navigateAndOpenDrawer).not.toHaveBeenCalled();
    });

    it('no hace nada si el fisio cierra el sheet', async () => {
      await crear();
      dialogService.openSheet.mockReturnValue({ closed: of(null) });

      await fixture.componentInstance.copiarPlan();

      expect(builder.loadFromPlan).not.toHaveBeenCalled();
    });

    it('avisa de los omitidos y no navega si no se copió nada', async () => {
      await crear();
      builder.loadFromPlan.mockReturnValue({ cargados: 0, omitidos: 1 });

      await fixture.componentInstance.copiarPlan();

      expect(toast.error).toHaveBeenCalled();
      expect(builder.navigateAndOpenDrawer).not.toHaveBeenCalled();
    });
  });

  describe('eliminarPlan', () => {
    it('en una v2 avisa de que se elimina el plan completo (no se reactiva la v1)', async () => {
      await crear({
        plan: planDePrueba({
          version: 2,
          planAnterior: 'plan0',
        } as Partial<PlanCompleto>),
        conActividad: true,
      });
      const navigate = vi
        .spyOn(TestBed.inject(Router), 'navigate')
        .mockResolvedValue(true);

      await fixture.componentInstance.eliminarPlan();

      const { message } = dialogService.confirm.mock.lastCall![0];
      expect(message).toContain('plan completo');
      expect(message).not.toContain('volverá a estar disponible');
      expect(planes.removePlan).toHaveBeenCalledWith('plan1');
      expect(toast.success).toHaveBeenCalledWith(
        'Plan cancelado y conservado en el historial',
      );
      expect(navigate).not.toHaveBeenCalledWith(['/planes', 'plan0']);
    });
  });

  describe('cambiarEstado', () => {
    it('al cancelar avisa de que deja de contar desde hoy', async () => {
      await crear();
      await fixture.componentInstance.cambiarEstado('cancelado');

      const { message } = dialogService.confirm.mock.lastCall![0];
      expect(message).toContain('desde hoy');
      expect(planes.updateEstado).toHaveBeenCalledWith('plan1', 'cancelado');
      expect(fixture.componentInstance.plan()?.estado).toBe('cancelado');
    });

    it('si el backend reabre el plan como versión nueva, navega a ella', async () => {
      await crear({
        plan: planDePrueba({ estado: 'cancelado', fechaFin: '2099-12-31' }),
        updateEstadoResult: 'plan2',
      });
      const navigate = vi
        .spyOn(TestBed.inject(Router), 'navigate')
        .mockResolvedValue(true);

      await fixture.componentInstance.cambiarEstado('activo');

      expect(navigate).toHaveBeenCalledWith(['/planes', 'plan2']);
      expect(toast.success).toHaveBeenCalledWith(
        'Plan reactivado como nueva versión desde hoy',
      );
    });

    it('si falla muestra error y no cambia el estado local', async () => {
      await crear({ updateEstadoResult: null });
      await fixture.componentInstance.cambiarEstado('completado');

      expect(toast.error).toHaveBeenCalled();
      expect(fixture.componentInstance.plan()?.estado).toBe('activo');
    });
  });
});
