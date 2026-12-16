// The ops settings of config/sync-config.json. The checks live in ./schema.mjs (the one schema shared with the build check and the watchdog);
// this file only re-exports them so the existing imports keep working. The browser has its own tolerant reader in assets/js/ops.js.
export { LIMITS, SYNC_LEVELS, MAINT_MODES, isoMs, checkHighLoad, checkNotice, checkMaintenance, checkOps, notExpired } from './schema.mjs';
