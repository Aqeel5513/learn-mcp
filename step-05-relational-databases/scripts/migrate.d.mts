// scripts/migrate.d.mts: tells TypeScript the shape of scripts/migrate.mjs (plain JavaScript).
export function migrate(options: {
  connectionString: string;
  schema?: string;
  log?: (msg: string) => void;
}): Promise<string[]>;
