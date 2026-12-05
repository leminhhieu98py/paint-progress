/**
 * The Vật tư API (spec 2026-12-05-vattu, contract §4.4; migrations
 * 0045–0048), one entry point split by area under `vattuApi/`. Every list
 * read pages through `readAll` and maps PostgREST rows into the camelCase
 * types of `domain/vattu/types.ts`; every write goes through a definer
 * function, its jsonb the snake_case mirror of the input.
 */
export { NO_PERMISSION, NOT_SAVED, type VtImportResult } from './vattuApi/shared'
export * from './vattuApi/settings'
export * from './vattuApi/masters'
export * from './vattuApi/materials'
export * from './vattuApi/storage'
export * from './vattuApi/projects'
export * from './vattuApi/budget'
export * from './vattuApi/requests'
export * from './vattuApi/stock'
export * from './vattuApi/issues'
export * from './vattuApi/assets'
export * from './vattuApi/history'
export * from './vattuApi/logs'
