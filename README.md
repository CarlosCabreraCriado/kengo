# Kengo

This project was generated with [Angular CLI](https://github.com/angular/angular-cli) version 17.0.7.

## Development server

Run `ng serve` for a dev server. Navigate to `http://localhost:4200/`. The application will automatically reload if you change any of the source files.

## Code scaffolding

Run `ng generate component component-name` to generate a new component. You can also use `ng generate directive|pipe|service|class|guard|interface|enum|module`.

## Build

Run `ng build` to build the project. The build artifacts will be stored in the `dist/` directory.

## Running unit tests

Run `pnpm run test` to execute the app's unit tests via [Vitest](https://vitest.dev) in jsdom, and `pnpm run test:navegador` for the specs that measure layout (`*.browser.spec.ts`), which run in Chromium. The first time, install it with `pnpm exec playwright install chromium`, or set `CHROME_BIN` to a local Chrome.

## Running end-to-end tests

Run `ng e2e` to execute the end-to-end tests via a platform of your choice. To use this command, you need to first add a package that implements end-to-end testing capabilities.

## Further help

To get more help on the Angular CLI use `ng help` or go check out the [Angular CLI Overview and Command Reference](https://angular.io/cli) page.

## Archive: Directus backup

El dump completo de la base Directus pre-migración está archivado en el tag `archive/directus-backup-final`. Para recuperar el contenido sin cambiar de rama:

```bash
git checkout archive/directus-backup-final -- docs/backup_directus
```

Para empujar el tag al remoto (si aún no lo está):

```bash
git push origin archive/directus-backup-final
```
