import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  ElementRef,
  HostListener,
  inject,
  OnInit,
  signal,
  Signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgOptimizedImage } from '@angular/common';

import { EjerciciosService } from '../../data-access/ejercicios.service';
import { PageLoaderService } from '../../../../core/services/page-loader.service';
import { Ejercicio } from '../../../../../types/global';
import { SafeHtmlPipe } from '../../../../shared/pipes/safe-html.pipe';
import { SessionService } from '../../../../core/auth/services/session.service';
import { ToastService } from '../../../../shared/services/toast/toast.service';
import { AnadirAlCarritoService } from '../../../planes/data-access/anadir-al-carrito.service';
import { CarritoLayoutService } from '../../../planes/data-access/carrito-layout.service';
import { volarAlCarrito } from '../../../planes/utils/volar-al-carrito';

import { ReactiveFormsModule, FormBuilder } from '@angular/forms';
import { debounceTime, distinctUntilChanged, map } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { useResponsive } from '../../../../shared';
import {
  Ui2ButtonComponent,
  Ui2EmptyStateComponent,
  Ui2PillComponent,
  Ui2SearchBoxComponent,
  Ui2SectionComponent,
  Ui2SegmentedComponent,
  Ui2SegmentedOption,
  Ui2SpinnerComponent,
} from '../../../../shared/ui-v2';

type Vista = 'vineta' | 'lista';

@Component({
  selector: 'app-ejercicios-list',
  standalone: true,
  imports: [
    RouterLink,
    ReactiveFormsModule,
    NgOptimizedImage,
    SafeHtmlPipe,
    Ui2ButtonComponent,
    Ui2EmptyStateComponent,
    Ui2PillComponent,
    Ui2SearchBoxComponent,
    Ui2SectionComponent,
    Ui2SegmentedComponent,
    Ui2SpinnerComponent,
  ],
  templateUrl: './ejercicios-list.component.html',
  styleUrl: './ejercicios-list.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EjerciciosListComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private elementRef = inject(ElementRef);
  private router = inject(Router);
  public ejerciciosService = inject(EjerciciosService);
  private pageLoader = inject(PageLoaderService);
  private sessionService = inject(SessionService);
  private toast = inject(ToastService);
  private carrito = inject(AnadirAlCarritoService);
  private carritoLayout = inject(CarritoLayoutService);
  private readonly PAGE_LOADER_KEY = 'ejercicios-list';

  // Suscribe el catálogo completo mientras esta pantalla esté montada.
  private readonly _catalogo = this.ejerciciosService.usarCatalogo();

  /** Datos críticos: lista de ejercicios resuelta. */
  readonly pageReady = computed(
    () => !this.ejerciciosService.listaEjerciciosRes.isLoading(),
  );

  public vista = signal<Vista>('lista');

  readonly vistaOptions: Ui2SegmentedOption[] = [
    { id: 'vineta', label: 'Cuadrícula', icon: 'grid_view' },
    { id: 'lista', label: 'Lista', icon: 'view_list' },
  ];

  readonly catalogoTabs: Ui2SegmentedOption[] = [
    { id: 'ejercicios', label: 'Ejercicios' },
    { id: 'rutinas', label: 'Rutinas' },
  ];

  // Set para rastrear qué imágenes ya cargaron
  public imagenesLoaded = signal<Set<string>>(new Set());

  onImageLoad(idEjercicio: string): void {
    this.imagenesLoaded.update((set) => {
      const newSet = new Set(set);
      newSet.add(idEjercicio);
      return newSet;
    });
  }

  isImageLoaded(idEjercicio: string): boolean {
    return this.imagenesLoaded().has(idEjercicio);
  }

  isMovil = useResponsive().esMobile;

  // Estado del menú de categorías
  menuAbierto = signal(false);

  // Cerrar menú al hacer click fuera
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    const menuContainer = this.elementRef.nativeElement.querySelector(
      '.el-cat-dropdown',
    );
    if (menuContainer && !menuContainer.contains(target)) {
      this.menuAbierto.set(false);
    }
  }

  toggleMenu() {
    this.menuAbierto.update((v) => !v);
  }

  closeMenu() {
    this.menuAbierto.set(false);
  }

  public readonly ejercicios = computed<Ejercicio[]>(
    () => this.ejerciciosService.listaEjerciciosRes.value().data,
  );

  public categoriasSeleccionadas = computed(() => {
    return this.ejerciciosService.idsCategoriasSeleccionadas();
  });

  public total = this.ejerciciosService.total;
  public totalPages = this.ejerciciosService.totalPages;
  public page = this.ejerciciosService.page;
  public categorias = this.ejerciciosService.categoriasRes.value;
  public hasActiveFilters = this.ejerciciosService.hasActiveFilters;

  // ---- Formulario de filtros ----
  formularioFiltros = this.fb.group({
    busqueda: [this.ejerciciosService.busqueda()],
    sort: [this.ejerciciosService.sort()],
    pageSize: [this.ejerciciosService.pageSize()],
    categories: [this.ejerciciosService.idsCategoriasSeleccionadas()],
  });

  constructor() {
    // Búsqueda con debounce (mejor UX)
    this.formularioFiltros.controls.busqueda
      .valueChanges!.pipe(
        map((v) => (v ?? '').trim()),
        distinctUntilChanged(),
        debounceTime(500),
        takeUntilDestroyed(),
      )
      .subscribe((v) => this.ejerciciosService.setBusqueda(v));

    // Orden
    this.formularioFiltros.controls.sort
      .valueChanges!.pipe(distinctUntilChanged(), takeUntilDestroyed())
      .subscribe((v) => {
        if (v == 'nombre' || v == '-nombre') {
          this.ejerciciosService.setSort(v);
        }
      });

    // Tamaño de página
    this.formularioFiltros.controls.pageSize
      .valueChanges!.pipe(distinctUntilChanged(), takeUntilDestroyed())
      .subscribe((v) => this.ejerciciosService.setPageSize(Number(v)));

    // Categorías
    this.formularioFiltros.controls.categories
      .valueChanges!.pipe(distinctUntilChanged(), takeUntilDestroyed())
      .subscribe((v) => {
        this.ejerciciosService.idsCategoriasSeleccionadas.set(v ?? []);
      });
  }

  ngOnInit() {
    if (this.isMovil()) this.vista.set('lista');

    // Cargar favoritos del usuario
    this.ejerciciosService.cargarFavoritos();
    this.pageLoader.register(this.PAGE_LOADER_KEY, this.pageReady);
  }

  ngOnDestroy() {
    this.pageLoader.unregister(this.PAGE_LOADER_KEY);
    if (this.popTimer) clearTimeout(this.popTimer);
  }

  getAssetUrl(id: number | string) {
    return this.ejerciciosService.getAssetUrl(String(id));
  }

  get loading() {
    return this.ejerciciosService.listaEjerciciosRes.isLoading();
  }

  get error() {
    return this.ejerciciosService.listaEjerciciosRes.error();
  }

  setVista(value: string) {
    if (value === 'vineta' || value === 'lista') {
      this.vista.set(value);
    }
  }

  onCatalogoTabChange(value: string) {
    if (value === 'rutinas') {
      this.router.navigate(['/rutinas']);
    }
  }

  onBuscar(term: string) {
    this.formularioFiltros.controls.busqueda.setValue(term ?? '');
  }

  // Opcional: helper usado en [selected]
  isCatSelected(
    id: string,
    categoriaSignal: Signal<string[]>,
  ): boolean {
    const arr = categoriaSignal() || [];
    return Array.isArray(arr) && arr.includes(id);
  }

  onCategoriaChange(id: string, checked: boolean) {
    const current = this.formularioFiltros.controls.categories.value ?? [];
    const updated = checked
      ? [...current, id]
      : current.filter((c) => c !== id);

    this.formularioFiltros.controls.categories.setValue(updated);
  }

  toggleCategoria(id: string) {
    this.ejerciciosService.toggleCategoria(id);
  }

  limpiarCategorias() {
    this.formularioFiltros.patchValue(
      { categories: [] },
      { emitEvent: false },
    );

    this.ejerciciosService.limpiarCategorias();
  }

  borrarFiltros() {
    this.formularioFiltros.patchValue(
      { busqueda: '', categories: [] },
      { emitEvent: true },
    );
    this.ejerciciosService.clearFilters();
  }

  // Paginación
  paginaAnterior() {
    this.ejerciciosService.goToPage(this.ejerciciosService.page() - 1);
  }
  siguientePagina() {
    this.ejerciciosService.goToPage(this.ejerciciosService.page() + 1);
  }

  // Recargas manuales
  reloadCategorias() {
    this.ejerciciosService.reloadCategorias();
  }
  reloadEjercicios() {
    this.ejerciciosService.reloadEjercicios();
  }

  // ========= Favoritos =========
  soloFavoritos = computed(() => this.ejerciciosService.soloFavoritos());

  toggleFavorito(event: Event, idEjercicio: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.ejerciciosService.toggleFavorito(idEjercicio);
  }

  toggleSoloFavoritos(): void {
    this.ejerciciosService.toggleSoloFavoritos();
  }

  esFavorito(idEjercicio: string): boolean {
    return this.ejerciciosService.esFavorito(idEjercicio);
  }

  favoritoEnProceso(idEjercicio: string): boolean {
    return this.ejerciciosService.favoritoEnProceso() === idEjercicio;
  }

  // ========= Alta rápida al carrito =========
  /** Solo el fisio construye planes y rutinas (mismo criterio que el detalle). */
  readonly puedeAnadirAlCarrito = this.sessionService.puedeEditarRecursos;

  /** Ejercicio que acaba de entrar: activa el "pop" del botón. */
  readonly recienAnadido = signal<string | null>(null);

  /** Guard de reentrada: un doble toque no abre dos selectores de paciente. */
  private readonly anadiendo = signal(false);
  private popTimer: ReturnType<typeof setTimeout> | null = null;

  enCarrito(idEjercicio: string): boolean {
    return this.carrito.idsEnCarrito().has(idEjercicio);
  }

  async anadirAlCarrito(event: Event, ejercicio: Ejercicio): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    if (this.anadiendo() || this.enCarrito(ejercicio.id)) return;

    // La miniatura se lee antes del await: con el selector de paciente por
    // medio, el evento ya no conserva `currentTarget`.
    const boton = event.currentTarget as HTMLElement | null;
    const media = boton
      ?.closest('a')
      ?.querySelector<HTMLElement>('.el-card-vineta__media, .el-card-lista__media');

    this.anadiendo.set(true);
    try {
      // Dosis del catálogo; el panel solo se abre con el primer ejercicio
      // para poder seguir eligiendo sin que tape la lista.
      const anadido = await this.carrito.anadir(ejercicio, undefined, {
        abrirDrawer: 'si-vacio',
      });
      if (!anadido) return;

      this.lanzarPop(ejercicio.id);
      const tab = this.carritoLayout.tabEl();
      if (media && tab && !this.carrito.drawerAbierto()) {
        volarAlCarrito(media, tab);
      }
      this.toast.success(this.mensajeAnadido(ejercicio), { duration: 1500 });
    } finally {
      this.anadiendo.set(false);
    }
  }

  private mensajeAnadido(ejercicio: Ejercicio): string {
    if (this.carrito.enModoRutina()) {
      return `«${ejercicio.nombre}» añadido a la rutina`;
    }
    const paciente = this.carrito.paciente();
    return paciente
      ? `«${ejercicio.nombre}» añadido al plan de ${paciente.first_name}`
      : `«${ejercicio.nombre}» añadido al plan`;
  }

  private lanzarPop(idEjercicio: string): void {
    if (this.popTimer) clearTimeout(this.popTimer);
    this.recienAnadido.set(idEjercicio);
    this.popTimer = setTimeout(() => {
      this.recienAnadido.set(null);
      this.popTimer = null;
    }, 450);
  }
}
