import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
  computed,
  OnInit,
  OnDestroy,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgOptimizedImage } from '@angular/common';
import { assetUrl, rawAssetUrl } from '../../../../core/utils/asset-url';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ClinicaGestionService } from '../../data-access/clinica-gestion.service';
import { ClinicasService } from '../../data-access/clinicas.service';
import { ImageUploadComponent } from '../../../../shared/ui/image-upload/image-upload.component';
import { emailOptional } from '../../../../shared';
import {
  Ui2DialogHostComponent,
  Ui2DialogHeaderComponent,
  Ui2DialogContentComponent,
  Ui2DialogActionsComponent,
  Ui2InputComponent,
  Ui2ButtonComponent,
  Ui2SegmentedComponent,
  type Ui2SegmentedOption,
} from '../../../../shared/ui-v2';
import type {
  Clinica,
  ClinicaImagen,
  UpdateClinicaPayload,
} from '../../../../../types/global';
import { objectUrlPreviews } from '../../../../shared/utils/object-url-previews';

const MAX_GALLERY_IMAGES = 5;
const MAX_FILE_SIZE_MB = 5;
const ACCEPTED_FORMATS = ['image/png', 'image/jpeg', 'image/webp'];

type EditarClinicaTab = 'info' | 'gallery' | 'branding';

/** Paleta de colores predefinidos (todos con buen contraste sobre blanco) */
const COLOR_PRESETS = [
  '#1e1e1e', // Gris muy oscuro
  '#64748b', // Slate
  '#78716c', // Stone
  '#92400e', // Brown dark
  '#a16207', // Brown amber
  '#dc2626', // Red
  '#e75c3e', // Kengo coral
  '#ea580c', // Orange
  '#d97706', // Amber
  '#ca8a04', // Yellow dark
  '#eab308', // Yellow vibrant
  '#a3a30a', // Yellow olive
  '#16a34a', // Green
  '#059669', // Emerald
  '#0891b2', // Cyan
  '#2563eb', // Blue
  '#4f46e5', // Indigo
  '#7c3aed', // Violet
  '#c026d3', // Fuchsia
  '#db2777', // Pink
  '#be123c', // Rose
];

@Component({
  standalone: true,
  selector: 'app-editar-clinica-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    NgOptimizedImage,
    Ui2DialogHostComponent,
    Ui2DialogHeaderComponent,
    Ui2DialogContentComponent,
    Ui2DialogActionsComponent,
    Ui2InputComponent,
    Ui2ButtonComponent,
    Ui2SegmentedComponent,
  ],
  templateUrl: './editar-clinica-dialog.component.html',
  styleUrl: './editar-clinica-dialog.component.css',
})
export class EditarClinicaDialogComponent implements OnInit, OnDestroy {
  readonly clinica = inject<Clinica>(DIALOG_DATA);
  private readonly dialogRef = inject(DialogRef<boolean>);

  private fb = inject(FormBuilder);
  private dialog = inject(Dialog);
  private clinicaGestionService = inject(ClinicaGestionService);
  private clinicasService = inject(ClinicasService);
  private destroyRef = inject(DestroyRef);

  form = this.fb.group({
    nombre: ['', [Validators.required, Validators.minLength(2)]],
    nombreComercial: ['', [Validators.maxLength(15)]],
    telefono: [''],
    email: ['', emailOptional],
    web: [
      '',
      [Validators.pattern(/^(https?:\/\/)?([\w-]+\.)+[\w-]{2,}(\/[^\s]*)?$/i)],
    ],
    direccion: [''],
    postal: [''],
    nif: [''],
    colorPrimario: ['#e75c3e'],
  });

  loading = signal(false);
  error = signal<string | null>(null);

  // Tabs state
  activeTab = signal<EditarClinicaTab>('info');
  readonly tabOptions: Ui2SegmentedOption[] = [
    { id: 'info', label: 'Información' },
    { id: 'gallery', label: 'Galería' },
    { id: 'branding', label: 'Branding' },
  ];

  // Logo state
  logoFile = signal<File | null>(null);
  existingLogoId = signal<string | null>(null);
  removeLogo = signal(false);

  // Gallery images state
  newImageFiles = signal<File[]>([]);
  /** Previews de las imágenes nuevas: una URL por File, revocada al quitarlo o al cerrar. */
  readonly newImagePreviews = objectUrlPreviews(this.newImageFiles);
  existingImages = signal<ClinicaImagen[]>([]);
  imagesToDelete = signal<string[]>([]);

  // Preview URLs for cleanup
  private previewUrls: string[] = [];

  // Color presets for quick selection
  readonly colorPresets = COLOR_PRESETS;

  // Computed: Logo preview URL
  logoPreviewUrl = computed(() => {
    const file = this.logoFile();
    if (file) {
      const url = URL.createObjectURL(file);
      this.previewUrls.push(url);
      return url;
    }
    if (this.removeLogo()) return null;
    const id = this.existingLogoId();
    return id
      ? `${assetUrl(id, { fit: 'cover', width: 200, height: 200 })}`
      : null;
  });

  // Computed: Can add more images
  canAddMoreImages = computed(() => {
    const existing =
      this.existingImages().length - this.imagesToDelete().length;
    const newImages = this.newImageFiles().length;
    return existing + newImages < MAX_GALLERY_IMAGES;
  });

  // Computed: Remaining slots for images
  remainingImageSlots = computed(() => {
    const existing =
      this.existingImages().length - this.imagesToDelete().length;
    const newImages = this.newImageFiles().length;
    return MAX_GALLERY_IMAGES - existing - newImages;
  });

  ngOnInit() {
    if (this.clinica) {
      this.form.patchValue({
        nombre: this.clinica.nombre || '',
        nombreComercial: this.clinica.nombreComercial || '',
        telefono: this.clinica.telefono || '',
        email: this.clinica.email || '',
        web: this.clinica.web || '',
        direccion: this.clinica.direccion || '',
        postal: this.clinica.postal || '',
        nif: this.clinica.nif || '',
        colorPrimario: this.clinica.colorPrimario || '#e75c3e',
      });

      // Initialize logo
      this.existingLogoId.set(this.clinica.logo ?? null);

      // Initialize gallery images
      this.existingImages.set(this.clinica.imagenes ?? []);
    }
  }

  ngOnDestroy() {
    // Clean up preview URLs
    this.previewUrls.forEach((url) => URL.revokeObjectURL(url));
  }

  // === Logo Methods ===

  openLogoUploader() {
    const dialogRef = this.dialog.open<{ file: File }>(ImageUploadComponent, {
      data: {
        url_perfil: this.existingLogoId()
          ? rawAssetUrl(this.existingLogoId())
          : null,
        resizeToWidth: 512,
        format: 'png',
        quality: 100,
        precargar: !!this.existingLogoId() && !this.removeLogo(),
      },
      width: '100%',
      maxWidth: '500px',
      panelClass: 'ui-dialog-panel',
    });

    dialogRef.closed
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (result?.file) {
          this.logoFile.set(result.file);
          this.removeLogo.set(false);
        }
      });
  }

  clearLogo() {
    this.logoFile.set(null);
    this.removeLogo.set(true);
  }

  // === Gallery Methods ===

  onGalleryImagesSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = input.files;
    if (!files) return;

    const remainingSlots = this.remainingImageSlots();
    const validFiles: File[] = [];

    for (let i = 0; i < Math.min(files.length, remainingSlots); i++) {
      const file = files[i];
      if (this.validateFile(file)) {
        validFiles.push(file);
      }
    }

    if (validFiles.length > 0) {
      this.newImageFiles.update((current) => [...current, ...validFiles]);
    }

    // Clear input to allow re-selecting same files
    input.value = '';
  }

  private validateFile(file: File): boolean {
    if (!ACCEPTED_FORMATS.includes(file.type)) {
      this.error.set('Formato no válido. Usa PNG, JPG o WebP.');
      return false;
    }
    if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      this.error.set(`El archivo supera ${MAX_FILE_SIZE_MB} MB.`);
      return false;
    }
    this.error.set(null);
    return true;
  }

  removeNewImage(index: number) {
    this.newImageFiles.update((current) => {
      const updated = [...current];
      updated.splice(index, 1);
      return updated;
    });
  }

  markImageForDeletion(id: string) {
    this.imagesToDelete.update((current) => [...current, id]);
  }

  isImageMarkedForDeletion(id: string): boolean {
    return this.imagesToDelete().includes(id);
  }

  restoreImage(id: string) {
    this.imagesToDelete.update((current) =>
      current.filter((existing) => existing !== id),
    );
  }

  /** Foto sin transformar: el loader de NgOptimizedImage aplica el tamaño (modo `fill`). */
  getExistingImageUrl(fileId: string): string {
    return rawAssetUrl(fileId);
  }

  // === Tabs ===

  setActiveTab(id: string) {
    if (id === 'info' || id === 'gallery' || id === 'branding') {
      this.activeTab.set(id);
    }
  }

  /** Devuelve la primera tab que contenga errores de validación, o null si todo es válido. */
  private firstInvalidTab(): EditarClinicaTab | null {
    const infoControls = [
      'nombre',
      'nombreComercial',
      'nif',
      'telefono',
      'email',
      'web',
      'direccion',
      'postal',
    ];
    if (infoControls.some((name) => this.form.get(name)?.invalid)) {
      return 'info';
    }
    if (this.form.get('colorPrimario')?.invalid) {
      return 'branding';
    }
    return null;
  }

  // === Submit ===

  async onSubmit() {
    if (this.loading()) return;

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      const target = this.firstInvalidTab();
      if (target) this.activeTab.set(target);
      return;
    }

    this.loading.set(true);
    this.error.set(null);

    try {
      // 1. Upload new logo if changed (prefix `logos/`)
      let logoId: string | null | undefined = undefined;
      if (this.logoFile()) {
        const result = await this.clinicaGestionService.uploadFile(
          this.logoFile()!,
          'logos',
        );
        if (!result.success) {
          throw new Error(result.error || 'Error al subir el logo');
        }
        logoId = result.fileId;
      } else if (this.removeLogo()) {
        logoId = null;
      }

      // 2. Upload new gallery images (prefix `clinic-files/`)
      const newImageIds: string[] = [];
      for (const file of this.newImageFiles()) {
        const result = await this.clinicaGestionService.uploadFile(
          file,
          'clinic-files',
        );
        if (!result.success) {
          throw new Error(result.error || 'Error al subir imagen de galería');
        }
        if (result.fileId) {
          newImageIds.push(result.fileId);
        }
      }

      // 3. Build payload
      const formValue = this.form.value;
      const payload: UpdateClinicaPayload = {
        nombre: formValue.nombre?.trim() || undefined,
        nombreComercial: formValue.nombreComercial?.trim() || null,
        telefono: formValue.telefono?.trim() || null,
        email: formValue.email?.trim() || null,
        web: formValue.web?.trim() || null,
        direccion: formValue.direccion?.trim() || null,
        postal: formValue.postal?.trim() || null,
        nif: formValue.nif?.trim() || null,
        colorPrimario: formValue.colorPrimario || null,
      };

      // Add logo if changed
      if (logoId !== undefined) {
        payload.logo = logoId;
      }

      // Add images operations if there are changes
      const hasImageChanges =
        newImageIds.length > 0 || this.imagesToDelete().length > 0;
      if (hasImageChanges) {
        payload.imagenes = {};
        if (newImageIds.length > 0) {
          payload.imagenes.create = newImageIds;
        }
        if (this.imagesToDelete().length > 0) {
          payload.imagenes.delete = this.imagesToDelete();
        }
      }

      // 4. Update clinic
      const result = await this.clinicaGestionService.actualizarClinica(
        this.clinica.id,
        payload,
      );

      if (result.success) {
        // Refresh clinic data
        this.clinicasService.misClinicasRes.reload();
        this.dialogRef.close(true);
      } else {
        this.error.set(result.error || 'Error al actualizar la clínica');
      }
    } catch (err) {
      this.error.set(
        err instanceof Error ? err.message : 'Error al actualizar la clínica',
      );
    } finally {
      this.loading.set(false);
    }
  }

  cerrar() {
    this.dialogRef.close(false);
  }

  // === Color Methods ===

  selectColor(color: string) {
    this.form.patchValue({ colorPrimario: color });
  }

  /**
   * Calcula una versión más oscura del color hex proporcionado
   */
  getDarkerColor(hex: string | null | undefined): string {
    if (!hex) return '#c94a2f';
    const rgb = this.hexToRgb(hex);
    // Oscurecer un 15%
    const darker = {
      r: Math.max(0, Math.round(rgb.r * 0.85)),
      g: Math.max(0, Math.round(rgb.g * 0.85)),
      b: Math.max(0, Math.round(rgb.b * 0.85)),
    };
    return `#${this.componentToHex(darker.r)}${this.componentToHex(darker.g)}${this.componentToHex(darker.b)}`;
  }

  private hexToRgb(hex: string): { r: number; g: number; b: number } {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result
      ? {
          r: parseInt(result[1], 16),
          g: parseInt(result[2], 16),
          b: parseInt(result[3], 16),
        }
      : { r: 231, g: 92, b: 62 };
  }

  private componentToHex(c: number): string {
    const hex = c.toString(16);
    return hex.length === 1 ? '0' + hex : hex;
  }
}
