/**
 * The Vật tư alert rules (spec §5, B41). They live in the Edge Functions'
 * shared folder so `vt-digest` runs the very same code; this re-export is
 * the only way the app imports them.
 */
export * from '../../../supabase/functions/_shared/vtAlerts.ts'
