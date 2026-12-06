/**
 * Versioned migrations for same-day saved football analysis data.
 *
 * Every future feature that changes stored analysis semantics must add a
 * sequential migration here. Migrations are deterministic and must never call
 * AI providers or fetch external data. A migration may return null when the
 * saved payload does not contain enough source data to safely derive a field.
 */
export const CURRENT_ANALYSIS_DATA_VERSION = 1;

/**
 * Version 1 marks the first migration-aware cache format. It intentionally
 * preserves all existing values. Future calculation/market additions must
 * register a real deterministic transform and increment the version.
 */
export const ANALYSIS_DATA_MIGRATIONS: readonly AnalysisDataMigration<unknown>[] = [
  { fromVersion: 0, toVersion: 1, migrate: (value) => value },
];

export interface AnalysisDataMigration<T> {
  fromVersion: number;
  toVersion: number;
  migrate: (value: T) => T;
}

export interface VersionedAnalysisData<T> {
  version: number;
  value: T;
}

export function migrateAnalysisData<T>(
  stored: VersionedAnalysisData<T>,
  targetVersion: number,
  migrations: readonly AnalysisDataMigration<T>[]
): VersionedAnalysisData<T> {
  if (!Number.isInteger(stored.version) || stored.version < 0) {
    throw new Error('Invalid stored analysis data version');
  }
  if (!Number.isInteger(targetVersion) || targetVersion < stored.version) {
    throw new Error('Target analysis data version cannot be older than stored version');
  }

  let version = stored.version;
  let value = stored.value;
  const ordered = [...migrations].sort((a, b) => a.fromVersion - b.fromVersion);

  while (version < targetVersion) {
    const migration = ordered.find((item) => item.fromVersion === version);
    if (!migration || migration.toVersion !== version + 1) {
      throw new Error(`Missing sequential analysis data migration from version ${version}`);
    }
    value = migration.migrate(value);
    version = migration.toVersion;
  }

  return { version, value };
}

/**
 * Apply a registered migration to every saved match item in a daily report.
 * The report itself and unrelated metadata are retained.
 */
export function migrateDailyMatchCollection<T extends {
  selectedMatches?: Array<Record<string, unknown>>;
}>(
  report: T,
  targetVersion: number,
  migrations: readonly AnalysisDataMigration<Record<string, unknown>>[]
): T {
  if (!Array.isArray(report.selectedMatches)) return report;
  return {
    ...report,
    selectedMatches: report.selectedMatches.map((match) => {
      const storedVersion = typeof match.analysisDataVersion === 'number'
        ? match.analysisDataVersion
        : 0;
      const migrated = migrateAnalysisData(
        { version: storedVersion, value: match },
        targetVersion,
        migrations
      );
      return { ...migrated.value, analysisDataVersion: migrated.version };
    }),
  };
}
