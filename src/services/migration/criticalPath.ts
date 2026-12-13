/**
 * Critical path method (CPM) over a migration task DAG. Pure and deterministic.
 *
 * Units and assumptions (docs/MIGRATION_ENGINE.md):
 * - Durations are whole elapsed calendar days; day 0 = the plan's planning_start. A task with ES = 3 and duration
 *   5 occupies days 3..7 and finishes at offset 8 (finish-to-start dependencies, no lag).
 * - Unlimited resources: independent tasks run in parallel. This is NOT resource-constrained scheduling.
 * - Zero-duration tasks are milestones.
 * - Ties (topological order, critical path choice) are broken by task id.
 */

export interface CpmTask { id: string; duration: number; depends_on: readonly string[] }

export interface CpmTaskResult {
  id: string;
  earliest_start: number;
  earliest_finish: number;
  latest_start: number;
  latest_finish: number;
  slack: number;
  critical: boolean;
}

export type CpmResult =
  | { ok: true; order: string[]; tasks: Map<string, CpmTaskResult>; duration: number; critical_path: string[]; critical_task_ids: string[] }
  | { ok: false; reason: 'dependency_cycle' | 'missing_predecessor' | 'invalid_duration'; task_ids: string[] };

export function criticalPath(tasks: readonly CpmTask[]): CpmResult {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const bad = tasks.filter((t) => !Number.isInteger(t.duration) || t.duration < 0).map((t) => t.id).sort();
  if (bad.length) return { ok: false, reason: 'invalid_duration', task_ids: bad };
  const missing = tasks.filter((t) => t.depends_on.some((d) => !byId.has(d))).map((t) => t.id).sort();
  if (missing.length) return { ok: false, reason: 'missing_predecessor', task_ids: missing };

  // Kahn's algorithm with an id-ordered ready set.
  const indegree = new Map(tasks.map((t) => [t.id, new Set(t.depends_on).size]));
  const successors = new Map<string, string[]>(tasks.map((t) => [t.id, []]));
  for (const t of tasks) for (const d of new Set(t.depends_on)) successors.get(d)!.push(t.id);
  const ready = tasks.filter((t) => indegree.get(t.id) === 0).map((t) => t.id).sort();
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const s of successors.get(id)!) {
      const n = indegree.get(s)! - 1;
      indegree.set(s, n);
      if (n === 0) { ready.push(s); ready.sort(); }
    }
  }
  if (order.length !== tasks.length) {
    return { ok: false, reason: 'dependency_cycle', task_ids: tasks.filter((t) => indegree.get(t.id)! > 0).map((t) => t.id).sort() };
  }

  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  for (const id of order) {
    const t = byId.get(id)!;
    const start = Math.max(0, ...t.depends_on.map((d) => ef.get(d)!));
    es.set(id, start);
    ef.set(id, start + t.duration);
  }
  const duration = Math.max(0, ...order.map((id) => ef.get(id)!));
  const lf = new Map<string, number>();
  const ls = new Map<string, number>();
  for (const id of [...order].reverse()) {
    const succ = successors.get(id)!;
    const finish = succ.length ? Math.min(...succ.map((s) => ls.get(s)!)) : duration;
    lf.set(id, finish);
    ls.set(id, finish - byId.get(id)!.duration);
  }
  const results = new Map<string, CpmTaskResult>();
  for (const id of order) {
    const slack = ls.get(id)! - es.get(id)!;
    results.set(id, { id, earliest_start: es.get(id)!, earliest_finish: ef.get(id)!, latest_start: ls.get(id)!, latest_finish: lf.get(id)!, slack, critical: slack === 0 });
  }
  const critical = order.filter((id) => results.get(id)!.critical);

  // One critical path: walk back from the id-smallest critical *end* task (no successors) finishing at `duration`,
  // so trailing zero-duration milestones are part of the path.
  const path: string[] = [];
  const end = critical.filter((id) => ef.get(id) === duration && successors.get(id)!.length === 0).sort()[0];
  for (let cur = end; cur !== undefined;) {
    path.unshift(cur);
    const start = es.get(cur)!;
    cur = [...new Set(byId.get(cur)!.depends_on)].filter((d) => results.get(d)!.critical && ef.get(d) === start).sort()[0];
  }
  return { ok: true, order, tasks: results, duration, critical_path: path, critical_task_ids: [...critical].sort() };
}
