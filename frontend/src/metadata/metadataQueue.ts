import { lookupHdrezka, type HdrezkaLookupResult } from "./hdrezkaClient";

interface QueueItem {
  id: string;
  title: string;
}

interface Task extends QueueItem {
  domain: string;
  controller?: AbortController;
}

export interface MetadataQueueOptions {
  fetcher?: typeof lookupHdrezka;
  debounceMs?: number;
  maxConcurrency?: number;
  onStart?: (itemId: string) => void;
  onComplete: (itemId: string, title: string, result: HdrezkaLookupResult) => void;
}

export function createMetadataQueue(options: MetadataQueueOptions) {
  const { fetcher = lookupHdrezka, debounceMs = 500, onStart, onComplete } = options;
  const limit = options.maxConcurrency === 1 ? 1 : 2;
  const tasks = new Map<string, Task>();
  const pending = new Set<Task>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = 0;

  async function run(task: Task, signal: AbortSignal): Promise<void> {
    const { id, title, domain } = task;
    try {
      onStart?.(id);
      if (signal.aborted) return;
      let result: HdrezkaLookupResult;
      try {
        result = await fetcher(title, domain, { signal });
      } catch {
        result = { status: "error", error: "network_error" };
      }
      // Identity also protects against cancel + re-add with the very same ID and title.
      if (tasks.get(id) === task) onComplete(id, title, result);
    } finally {
      if (tasks.get(id) === task) tasks.delete(id);
      running--;
      pump();
    }
  }

  function pump(): void {
    while (timer === undefined && running < limit && pending.size) {
      const task = pending.values().next().value!;
      pending.delete(task);
      task.controller = new AbortController();
      running++;
      void run(task, task.controller.signal);
    }
  }

  function cancel(id: string): void {
    const task = tasks.get(id);
    if (!task) return;
    tasks.delete(id);
    pending.delete(task);
    task.controller?.abort();
  }

  function clear(): void {
    clearTimeout(timer);
    timer = undefined;
    for (const id of tasks.keys()) cancel(id);
  }

  // With idle-only snapshots, the caller explicitly cancels removed active IDs.
  function schedule(items: readonly QueueItem[], domain: string, { keepRunning = false } = {}): void {
    clearTimeout(timer);
    timer = undefined;
    const titles = new Map(items.map(item => [item.id, item.title]));
    for (const [id, task] of tasks) {
      if (keepRunning && task.controller && !titles.has(id) && task.domain === domain) continue;
      if (titles.get(id) !== task.title || task.domain !== domain) cancel(id);
    }
    for (const [id, title] of titles) {
      if (tasks.has(id)) continue;
      const task = { id, title, domain };
      tasks.set(id, task);
      pending.add(task);
    }
    if (pending.size) {
      timer = setTimeout(() => {
        timer = undefined;
        pump();
      }, debounceMs);
    }
  }

  return { schedule, cancel, clear };
}
