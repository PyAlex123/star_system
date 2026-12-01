/* Классы по параллелям. Заменяет parallelOf, groupByParallel из static/js/common.js (строки 61–78).
   Правило то же, что parallel_of в backend/stats.py — сверка: parallel.cases.json (Vitest и tests/test_react.py). */

/** Параллель класса: «5-А», «5 Б», «10-Ф1» → 5, 5, 10; кружок без номера — null. */
export function parallelOf(name: string | null | undefined): number | null {
  const m = /^\s*(\d{1,2})(?!\d)/.exec(String(name || ""));
  return m ? parseInt(m[1], 10) : null;
}

export interface ParallelGroup<T> { parallel: number | null; classes: T[] }

/** Классы по параллелям по возрастанию, без параллели — в конце. Порядок классов внутри сохраняется. */
export function groupByParallel<T extends { name: string }>(classes: T[]): ParallelGroup<T>[] {
  const groups = new Map<number | null, T[]>();
  for (const item of classes) {
    const parallel = parallelOf(item.name);
    if (!groups.has(parallel)) groups.set(parallel, []);
    groups.get(parallel)!.push(item);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => Number(a === null) - Number(b === null) || (a ?? 0) - (b ?? 0))
    .map(([parallel, list]) => ({ parallel, classes: list }));
}
