// scripts/copy-demo.d.mts: tells TypeScript the shape of scripts/copy-demo.mjs.
export const DEMO_ORG: string;
export function copyDemoInto(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rowCount: number | null }> },
  orgId: string,
): Promise<Record<string, number>>;
