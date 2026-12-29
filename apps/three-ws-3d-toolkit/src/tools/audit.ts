import { ToolError, fmtBytes, fmtFileSize } from '../config.js';
import { loadModel } from '../io/model.js';
import { openSource } from '../io/source.js';
import { analyze } from './analyze.js';
import { checkBudget, type BudgetName } from './budget.js';
import type { ToolEnv, ToolOutput } from './types.js';
import { validateSource } from './validate.js';

export interface AuditArgs {
  folder?: string;
  budget?: BudgetName;
  validate?: boolean;
  max_files?: number;
}

export interface AuditRow {
  file: string;
  ok: boolean;
  bytes: number;
  triangles: number;
  textureGpu: number;
  validatorErrors: number | null;
  validatorWarnings: number | null;
  /** Stable machine-readable issue codes. */
  codes: string[];
  error?: string;
}

const MODEL_EXT = /\.(glb|gltf|obj|stl|ply)$/i;

/** Inspect, validate and budget-check every model in a folder. Stable codes make it usable in CI. */
export async function auditModelsTool(env: ToolEnv, args: AuditArgs): Promise<ToolOutput> {
  if (!env.workspace) throw new ToolError('audit_models scans a workspace folder; it is not available on the hosted server.', 'remote_no_files');
  const budget = args.budget ?? 'desktop-web';
  const max = Math.min(Math.max(args.max_files ?? 200, 1), 1000);
  const { files, truncated } = await env.workspace.walk(args.folder ?? '.', { match: (n) => MODEL_EXT.test(n), max });
  const rows: AuditRow[] = [];
  for (const file of files) {
    if (env.signal?.aborted) throw new ToolError('Cancelled.', 'cancelled');
    const row: AuditRow = { file, ok: true, bytes: 0, triangles: 0, textureGpu: 0, validatorErrors: null, validatorWarnings: null, codes: [] };
    try {
      const src = await openSource(file, env);
      if (args.validate !== false && (src.format === 'glb' || src.format === 'gltf')) {
        const v = await validateSource(src, { maxIssues: 200 });
        row.validatorErrors = v.counts.errors;
        row.validatorWarnings = v.counts.warnings;
        if (v.counts.errors) row.codes.push('VALIDATION_ERRORS', ...v.groups.error.slice(0, 5).map((g) => `GLTF:${g.code}`));
      }
      const a = analyze(await loadModel(src, env.config.limits), { treeLimit: 0, topologyMaxTriangles: 500_000 });
      row.bytes = a.bytes.total;
      row.triangles = a.counts.renderedTriangles;
      row.textureGpu = a.bytes.textureGpu;
      if (a.scale.verdict === 'huge') row.codes.push('SCALE_HUGE');
      if (a.scale.verdict === 'tiny') row.codes.push('SCALE_TINY');
      if (a.upAxis.likely === 'z') row.codes.push('Z_UP');
      if (a.missing.length) row.codes.push('MISSING_FILE');
      if (a.extensions.requiredButUnsupportedByThree.length) row.codes.push('REQUIRED_EXT_UNSUPPORTED');
      if (a.topology?.nonManifoldEdges) row.codes.push('NON_MANIFOLD');
      if (a.topology?.duplicateTriangles) row.codes.push('DUPLICATE_FACES');
      for (const l of checkBudget(a, budget).over) row.codes.push(`OVER_BUDGET:${l.metric.split(' ')[0]}`);
    } catch (e) {
      row.codes.push('UNREADABLE');
      row.error = (e as Error).message.split('\n')[0];
    }
    row.ok = row.codes.length === 0;
    rows.push(row);
  }
  const bad = rows.filter((r) => !r.ok);
  const table = [
    '| file | size | triangles | texture GPU | validator | issues |',
    '|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.file} | ${fmtFileSize(r.bytes)} | ${r.triangles.toLocaleString('en-US')} | ${fmtBytes(r.textureGpu)} | ${r.validatorErrors === null ? 'n/a' : `${r.validatorErrors} err / ${r.validatorWarnings} warn`} | ${r.codes.join(', ') || 'ok'}${r.error ? ` (${r.error})` : ''} |`,
    ),
  ].join('\n');
  const text = [
    `Audited ${rows.length} model(s) under ${args.folder ?? '.'} against budget "${budget}"${truncated ? ` (stopped at max_files ${max})` : ''}: ${rows.length - bad.length} clean, ${bad.length} with issues.`,
    '',
    rows.length ? table : 'No .glb, .gltf, .obj, .stl or .ply files found (node_modules, .git, dist and build are skipped).',
    bad.length ? '\nNext: inspect_model on a file for details; optimize_model fixes most OVER_BUDGET codes.' : '',
  ].join('\n');
  return { text, data: { budget, truncated, rows } };
}
