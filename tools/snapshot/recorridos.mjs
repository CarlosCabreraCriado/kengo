/**
 * Recorridos de la app y de la web. La ruta de cada captura (recorrido y
 * nombre) es la clave para comparar dos snapshots: no renombrar, solo añadir.
 *
 * `vista`: `publica` y `web`, sin sesión; `fisio`, la cuenta de prueba tal
 * cual; `paciente`, `sin-clinica` y `varias-clinicas`, adaptadas en el
 * navegador por `filtro-convex.mjs`. Los de `largo` se hacen primero.
 */
const visible = (l) => l.filter({ visible: true }).first();

export const RECORRIDOS = [
  // ───────────── Sin sesión ─────────────
  {
    nombre: '01-acceso',
    vista: 'publica',
    async pasos(r) {
      await r.paso('login', async () => {
        await r.ir('/login');
        await r.foto('01-login');
      });
      await r.paso('login con errores', async () => {
        await r.p.getByLabel('Email', { exact: true }).fill('no-es-un-email');
        await r.p.getByLabel('Contraseña', { exact: true }).focus();
        await r.p.getByLabel('Contraseña', { exact: true }).blur();
        await r.foto('02-login-errores', { completa: false });
      });
      await r.paso('recuperar', async () => {
        await r.ir('/recuperar-password');
        await r.foto('03-recuperar-password');
      });
      await r.paso('restablecer', async () => {
        await r.ir('/reset-password?token=no-valido');
        await r.foto('04-restablecer-password');
      });
      await r.paso('invitación no válida', async () => {
        await r.ir('/invitacion');
        await r.foto('05-invitacion-no-valida');
      });
    },
  },
  {
    nombre: '02-registro',
    vista: 'publica',
    async pasos(r) {
      const escribir = async (label, texto) => {
        await visible(r.p.getByLabel(label)).fill(texto);
        await visible(r.p.getByLabel(label)).blur();
      };
      const siguiente = async () => {
        // El formulario sube al salir del campo y se come el primer clic.
        await r.p.waitForTimeout(400);
        await r.clic('button', /Siguiente/);
        await r.p.waitForTimeout(500);
      };
      await r.paso('datos', async () => {
        await r.ir('/registro');
        await r.foto('01-datos');
      });
      await r.paso('código', async () => {
        await escribir(/^Nombre/, 'Persona');
        await escribir(/^Apellidos/, 'De Prueba');
        await escribir(/^Email/, 'persona@ejemplo.com');
        await siguiente();
        await r.foto('02-codigo');
      });
      await r.paso('seguridad', async () => {
        await siguiente();
        await r.foto('03-seguridad');
      });
      await r.paso('términos', async () => {
        await r.clic('button', /Términos y condiciones/);
        await r.foto('04-terminos', { completa: false });
      });
    },
  },
  {
    nombre: '03-legal',
    vista: 'publica',
    async pasos(r) {
      for (const doc of ['privacidad', 'terminos', 'cookies', 'aviso-legal'])
        await r.paso(doc, async () => {
          await r.ir(`/legal/${doc}`);
          await r.foto(doc, { completa: false });
        });
    },
  },

  // ───────────── Alta y clínicas ─────────────
  {
    nombre: '04-onboarding',
    vista: 'sin-clinica',
    async pasos(r) {
      await r.paso('fisio', async () => {
        await r.ir('/onboarding');
        await r.foto('01-soy-fisio');
      });
      await r.paso('crear clínica', async () => {
        await r.p.getByText('CREAR MI CLÍNICA').first().click();
        await r.foto('02-crear-clinica', { completa: false });
        await r.cerrar();
      });
      await r.paso('paciente', async () => {
        await r.ir('/onboarding');
        await r.p.getByText('Soy paciente').first().click();
        await r.foto('03-soy-paciente');
      });
      await r.paso('código', async () => {
        await r.p.getByText('TENGO UN CÓDIGO').first().click();
        await r.foto('04-vincular-codigo', { completa: false });
      });
    },
  },
  {
    nombre: '05-varias-clinicas',
    vista: 'varias-clinicas',
    async pasos(r) {
      await r.paso('elegir', async () => {
        await r.ir('/seleccionar-clinica');
        await r.foto('01-seleccionar-clinica');
      });
    },
  },

  // ───────────── Fisio ─────────────
  {
    nombre: '10-fisio-inicio',
    vista: 'fisio',
    async pasos(r) {
      await r.paso('panel', async () => {
        await r.ir('/inicio/fisio');
        await r.foto('01-panel');
      });
      await r.paso('notificaciones', async () => {
        await r.clic('button', /notificacion/i);
        await r.foto('02-notificaciones', { completa: false });
        await r.cerrar();
      });
    },
  },
  {
    nombre: '11-fisio-pacientes',
    vista: 'fisio',
    async pasos(r) {
      await r.paso('lista', async () => {
        await r.ir('/mis-pacientes');
        await r.foto('01-lista');
      });
      await r.paso('activos', async () => {
        await visible(r.p.getByText(/^\s*Activos/)).click();
        await r.foto('02-activos', { completa: false });
      });
      await r.paso('sin resultados', async () => {
        await visible(r.p.getByText(/^\s*Todos/)).click();
        await visible(
          r.p.locator('input[placeholder^="Buscar por nombre"]'),
        ).fill('zzzz');
        await r.p.waitForTimeout(700);
        await r.foto('03-sin-resultados', { completa: false });
      });
      await r.paso('añadir', async () => {
        await r.ir('/mis-pacientes');
        await r.clic('button', r.movil ? /Añadir paciente/ : /Añadir$/);
        await r.foto('04-anadir-paciente', { completa: false });
      });
      await r.paso('asignación', async () => {
        await r.ir('/mis-pacientes/asignacion');
        await r.foto('05-asignacion');
      });
    },
  },
  {
    nombre: '12-fisio-ficha',
    vista: 'fisio',
    async pasos(r) {
      const ficha = `/mis-pacientes/${r.datos.pacienteId}`;
      await r.paso('ficha', async () => {
        await r.ir(ficha);
        await r.foto('01-ficha');
      });
      await r.paso('acceso', async () => {
        await r.clic('button', /Gestionar acceso/);
        await r.foto('02-gestionar-acceso', { completa: false });
        await r.cerrar();
      });
      await r.paso('acciones', async () => {
        await r.ir(ficha);
        await r.clic('button', /Más acciones/);
        await r.foto('03-mas-acciones', { completa: false });
        await r.p
          .getByText(/Editar/)
          .filter({ visible: true })
          .first()
          .click();
        await r.foto('04-editar-paciente', { completa: false });
      });
      await r.paso('sesión', async () => {
        await r.ir(`${ficha}/sesion/${r.datos.fechaSesion}`);
        await r.foto('05-detalle-sesion');
      });
    },
  },
  {
    nombre: '13-fisio-ejercicios',
    vista: 'fisio',
    async pasos(r) {
      await r.paso('lista', async () => {
        await r.ir('/ejercicios');
        await r.foto('01-lista');
      });
      await r.paso('categorías', async () => {
        await r.clic('button', /Categorías/);
        await r.foto('02-categorias', { completa: false });
      });
      await r.paso('búsqueda', async () => {
        await r.ir('/ejercicios');
        await visible(
          r.p.locator('input[placeholder^="Buscar ejercicio"]'),
        ).fill('squat');
        await r.p.waitForTimeout(800);
        await r.foto('03-busqueda', { completa: false });
      });
      await r.paso('detalle', async () => {
        await r.ir(`/ejercicios/${r.datos.ejercicioId}`);
        await r.foto('04-detalle');
      });
      // Cada filtro es una petición: la foto espera a su respuesta.
      await r.paso('filtros', async () => {
        await r.ir('/ejercicios');
        await r.clic('button', /Siguiente/);
        await r.foto('05-pagina-2', { completa: false });
        await r.clic('button', /Categorías/);
        await visible(
          r.p.locator('.el-cat-option', { hasText: 'Hombro' }),
        ).click();
        await r.clic('button', /Aplicar/);
        await r.foto('06-categoria', { completa: false });
      });
      await r.paso('favoritos', async () => {
        await r.ir('/ejercicios');
        await r.clic('button', /Solo favoritos/);
        await r.foto('07-favoritos', { completa: false });
      });
    },
  },
  {
    nombre: '14-fisio-rutinas',
    vista: 'fisio',
    async pasos(r) {
      await r.paso('lista', async () => {
        await r.ir('/rutinas');
        await r.foto('01-lista');
      });
      await r.paso('acciones', async () => {
        await r.clic('button', /Más acciones/);
        await r.foto('02-acciones', { completa: false });
      });
      await r.paso('crear', async () => {
        await r.ir('/rutinas');
        await r.clic('button', /Crear rutina/);
        await r.foto('03-crear', { completa: false });
      });
      await r.paso('editar', async () => {
        await r.ir(`/rutinas/${r.datos.rutinaId}/editar`);
        await r.foto('04-editar');
      });
    },
  },
  {
    nombre: '15-fisio-crear-plan',
    vista: 'fisio',
    async pasos(r) {
      // El carrito vive en el navegador: hasta «Guardar» no se escribe nada.
      await r.paso('nuevo plan', async () => {
        await r.ir(`/mis-pacientes/${r.datos.pacienteId}`);
        await r.clic('button', /Nuevo plan/);
        await r.p.waitForTimeout(600);
        await r.foto('01-nuevo-plan', { completa: false });
      });
      await r.paso('añadir ejercicios', async () => {
        await r.clic('button', /^Cerrar$/);
        await r.p.waitForTimeout(600);
        for (let i = 0; i < 3; i++) {
          await r.clic('button', /Añadir al carrito/);
          await r.p.waitForTimeout(600);
          // El carrito se abre solo al añadir el primero.
          if (await r.p.locator('.ui2-cart__backdrop').isVisible())
            await r.clic('button', /^Cerrar$/);
          await r.p.waitForTimeout(400);
        }
        await r.foto('02-ejercicios-elegidos', { completa: false });
      });
      await r.paso('carrito', async () => {
        await r.clic('button', /Abrir carrito/);
        await r.p.waitForTimeout(600);
        await r.foto('03-carrito', { completa: false });
      });
      await r.paso('configurar', async () => {
        await r.clic('button', /Configurar plan/);
        await r.p.waitForURL(/\/planes\/nuevo/);
        await r.foto('04-configurar-plan');
      });
    },
  },
  {
    nombre: '16-fisio-plan',
    vista: 'fisio',
    async pasos(r) {
      const plan = `/planes/${r.datos.planActivoId ?? r.datos.planId}`;
      await r.paso('detalle', async () => {
        await r.ir(plan);
        await r.foto('01-detalle');
      });
      await r.paso('editar', async () => {
        await r.ir(`${plan}/editar`);
        await r.foto('02-editar');
      });
    },
  },
  {
    nombre: '17-fisio-mensajes',
    vista: 'fisio',
    async pasos(r) {
      await r.paso('bandeja', async () => {
        await r.ir('/mensajes');
        await r.foto('01-bandeja', { completa: false });
      });
      await r.paso('hilo', async () => {
        await r.ir(`/mensajes/${r.datos.conversacionId}`);
        await r.foto('02-hilo', { completa: false });
      });
    },
  },
  {
    nombre: '18-fisio-clinica',
    vista: 'fisio',
    async pasos(r) {
      await r.paso('clínica', async () => {
        await r.ir('/mi-clinica');
        await r.foto('01-clinica');
      });
      await r.paso('editar', async () => {
        await r.clic('button', /^\W*(edit)?\s*Editar/);
        await r.foto('02-editar-clinica', { completa: false });
      });
      await r.paso('código', async () => {
        await r.ir('/mi-clinica');
        await r.clic('button', r.movil ? /Añadir fisioterapeuta/ : /Añadir$/);
        await r.foto('03-anadir-fisio', { completa: false });
      });
      await r.paso('suscripción', async () => {
        await r.ir('/mi-clinica/suscripcion');
        await r.foto('04-suscripcion');
      });
    },
  },
  {
    nombre: '19-perfil',
    vista: 'fisio',
    async pasos(r) {
      await r.paso('perfil', async () => {
        await r.ir('/perfil');
        await r.foto('01-datos');
      });
      const secciones = ['Seguridad', 'Notificaciones', 'Legal', 'Cuenta'];
      for (const [i, s] of secciones.entries())
        await r.paso(s, async () => {
          await r.ir('/perfil');
          const cabecera = r.p.getByRole('heading', { name: s, exact: true });
          await cabecera.click();
          await r.p.waitForTimeout(400);
          await cabecera.scrollIntoViewIfNeeded();
          await r.foto(`0${i + 2}-${s.toLowerCase()}`, { completa: false });
        });
    },
  },

  // ───────────── Paciente ─────────────
  {
    nombre: '20-paciente-inicio',
    vista: 'paciente',
    async pasos(r) {
      await r.paso('inicio', async () => {
        await r.ir('/inicio/paciente');
        await r.foto('01-inicio');
      });
    },
  },
  {
    nombre: '21-paciente-actividad',
    vista: 'paciente',
    async pasos(r) {
      for (const [i, v] of ['hoy', 'calendario', 'estadisticas'].entries())
        await r.paso(v, async () => {
          await r.ir(`/actividad-personal/${v}`);
          await r.foto(`0${i + 1}-${v}`);
        });
      await r.paso('vista previa', async () => {
        await r.ir('/actividad-personal/hoy');
        await r.p.getByText(r.datos.primerEjercicio).first().click();
        await r.foto('04-vista-previa', { completa: false });
      });
    },
  },
  {
    nombre: '22-paciente-sesion',
    vista: 'paciente',
    largo: true,
    async pasos(r) {
      const pulsar = (nombre) => r.clic('button', nombre);
      const sinDescanso = async () => {
        await pulsar(/Continuar/);
        await r.p.waitForTimeout(500);
      };
      await r.ir('/mi-plan');
      await r.foto('01-resumen');
      await r.p
        .getByText(/Comenzar sesión/i)
        .first()
        .click();
      await r.p.waitForTimeout(900);
      await r.foto('02-ejercicio', { completa: false });
      if (r.movil)
        await r.paso('lista', async () => {
          await pulsar(/Ver todos los ejercicios/);
          await r.foto('03-lista-ejercicios', { completa: false });
          await pulsar(/^Cerrar/);
          await r.p.waitForTimeout(500);
        });
      await pulsar(/Serie completada/);
      await r.p.waitForTimeout(700);
      await r.foto('04-descanso', { completa: false });
      await sinDescanso();
      await pulsar(/Completar/);
      await r.p.waitForTimeout(700);
      await r.foto('05-descanso-entre-ejercicios', { completa: false });
      await sinDescanso();
      await r.paso('salir', async () => {
        await r.p.locator('app-sesion-progress-header button').first().click();
        await r.foto('06-confirmar-salida', { completa: false });
        await pulsar(/Continuar sesión/);
        await r.p.waitForTimeout(500);
      });
      for (let i = 0; i < 2; i++) {
        await pulsar(/Serie completada/);
        await r.p.waitForTimeout(500);
        await sinDescanso();
        await pulsar(/Completar/);
        await r.p.waitForTimeout(500);
        await sinDescanso();
      }
      await r.foto('07-temporizador', { completa: false });

      // Cada serie por tiempo se puede dar por hecha al arrancar la cuenta.
      const serieConTiempo = async (boton) => {
        await pulsar(/Iniciar/);
        await r.p.waitForTimeout(3500);
        await pulsar(boton);
        await r.p.waitForTimeout(500);
      };
      await serieConTiempo(/Serie completada/);
      await sinDescanso();
      await serieConTiempo(/Completar/);
      await r.p.waitForTimeout(1500);
      await r.foto('08-valoracion');
      await r.paso('valoración por ejercicio', async () => {
        await r.clic('button', /feedback detallado/);
        await r.p.waitForTimeout(400);
        await r.foto('09-valoracion-detallada');
        await r.clic('button', /feedback simplificado/);
      });
      await r.paso('valoración rellena', async () => {
        await r.clic('button', 'Dolor 2 de 10');
        await r.p.waitForTimeout(600);
        await r.foto('10-valoracion-rellena', { completa: false });
      });
      await r.paso('fin', async () => {
        await r.clic('button', /Finalizar sesión/);
        await r.p.waitForTimeout(1500);
        await r.foto('11-fin');
      });
    },
  },
  {
    nombre: '23-paciente-mensajes',
    vista: 'paciente',
    async pasos(r) {
      await r.paso('mensajes', async () => {
        await r.ir('/mensajes');
        await r.foto('01-mensajes', { completa: false });
      });
      await r.paso('clínica', async () => {
        await r.ir('/mi-clinica');
        await r.foto('02-clinica');
      });
    },
  },

  // ───────────── Web pública (landing) ─────────────
  {
    nombre: '30-web-portada',
    vista: 'web',
    largo: true,
    async pasos(r) {
      await r.ir('/');
      await r.foto('01-portada', { completa: false });
      const secciones = [
        'clinicas',
        'como',
        'monetizacion',
        'precios',
        'equipo',
        'faq',
        'demo',
        'contacto',
      ];
      for (const [i, id] of secciones.entries())
        await r.paso(id, async () => {
          await r.p.evaluate((x) => {
            document
              .getElementById(x)
              .scrollIntoView({ block: 'start', behavior: 'instant' });
          }, id);
          await r.p.waitForTimeout(900);
          await r.foto(`${String(i + 2).padStart(2, '0')}-${id}`, {
            completa: false,
          });
        });
      await r.paso('entera', async () => {
        await r.ir('/');
        await r.entera('10-entera');
      });
      if (r.movil)
        await r.paso('menú', async () => {
          await r.ir('/');
          await r.p.locator('web-header button').last().click();
          await r.p.waitForTimeout(400);
          await r.foto('11-menu', { completa: false });
        });
      await r.paso('te llamamos', async () => {
        await r.ir('/');
        await r.p.locator('web-contacto-fab button').first().click();
        await r.p.waitForTimeout(500);
        await r.foto('12-te-llamamos', { completa: false });
      });
    },
  },
  {
    nombre: '31-web-paginas',
    vista: 'web',
    async pasos(r) {
      const rutas = ['soporte', 'eliminar-cuenta', 'legal/privacidad'];
      for (const [i, ruta] of rutas.entries())
        await r.paso(ruta, async () => {
          await r.ir(`/${ruta}`);
          await r.foto(`0${i + 1}-${ruta.replace('/', '-')}`, {
            completa: false,
          });
        });
    },
  },
];
