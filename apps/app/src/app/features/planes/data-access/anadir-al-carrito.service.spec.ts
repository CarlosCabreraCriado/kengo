import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { of } from 'rxjs';

import { AnadirAlCarritoService } from './anadir-al-carrito.service';
import { PlanBuilderService } from './plan-builder.service';
import { RutinaBuilderService } from '../../rutinas/data-access/rutina-builder.service';
import { CarritoPointers } from './internal/carrito-pointers';
import type { Ejercicio, Usuario } from '../../../../types/global';

const EJ = { id: 'e1', nombre: 'Puente' } as Ejercicio;
const PACIENTE = { id: 'pac1', first_name: 'Ana' } as Usuario;

describe('AnadirAlCarritoService', () => {
  let service: AnadirAlCarritoService;
  let rutinaActiva: ReturnType<typeof signal<boolean>>;
  let paciente: ReturnType<typeof signal<Usuario | null>>;
  let planAdd: jasmine.Spy;
  let rutinaAdd: jasmine.Spy;
  let dialogOpen: jasmine.Spy;

  function configurar(resultadoSelector: Usuario | undefined) {
    rutinaActiva = signal(false);
    paciente = signal<Usuario | null>(null);
    planAdd = jasmine.createSpy('addEjercicio').and.returnValue(true);
    rutinaAdd = jasmine.createSpy('add').and.returnValue(true);
    dialogOpen = jasmine
      .createSpy('open')
      .and.returnValue({ closed: of(resultadoSelector) });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: PlanBuilderService,
          useValue: {
            paciente,
            fisioId: signal('fisio1'),
            idsEnCarrito: signal(new Set<string>()),
            drawerOpen: signal(false),
            addEjercicio: planAdd,
          },
        },
        {
          provide: RutinaBuilderService,
          useValue: {
            isActive: rutinaActiva,
            idsEnCarrito: signal(new Set<string>(['r1'])),
            drawerOpen: signal(false),
            add: rutinaAdd,
          },
        },
        { provide: Dialog, useValue: { open: dialogOpen } },
      ],
    });
    service = TestBed.inject(AnadirAlCarritoService);
  }

  afterEach(() => CarritoPointers.clear());

  it('en modo rutina añade a la rutina sin pedir paciente', async () => {
    configurar(PACIENTE);
    rutinaActiva.set(true);

    const ok = await service.anadir(EJ, undefined, { abrirDrawer: 'si-vacio' });

    expect(ok).toBeTrue();
    expect(rutinaAdd).toHaveBeenCalledWith(EJ, undefined, {
      abrirDrawer: 'si-vacio',
    });
    expect(dialogOpen).not.toHaveBeenCalled();
    expect(planAdd).not.toHaveBeenCalled();
    expect(service.idsEnCarrito().has('r1')).toBeTrue();
  });

  it('sin paciente, si se cancela el selector no añade nada', async () => {
    configurar(undefined);

    const ok = await service.anadir(EJ);

    expect(ok).toBeFalse();
    expect(dialogOpen).toHaveBeenCalled();
    expect(planAdd).not.toHaveBeenCalled();
    expect(paciente()).toBeNull();
  });

  it('sin paciente, al elegirlo lo fija con sus punteros y añade', async () => {
    configurar(PACIENTE);

    const ok = await service.anadir(EJ, { series: 2 });

    expect(ok).toBeTrue();
    expect(paciente()).toBe(PACIENTE);
    expect(CarritoPointers.read()?.pacienteId).toBe('pac1');
    expect(planAdd).toHaveBeenCalledWith(EJ, { series: 2 }, undefined);
  });

  it('con paciente añade directamente', async () => {
    configurar(PACIENTE);
    paciente.set(PACIENTE);

    await service.anadir(EJ);

    expect(dialogOpen).not.toHaveBeenCalled();
    expect(planAdd).toHaveBeenCalled();
  });
});
