type GateReading = { inFlight(): number; queued(): number };

export interface GaugeSource {
  /** The pages' heavy gate. */
  gate: GateReading;
  /** The CSV downloads' gate, when there is one to report. */
  exportGate?: GateReading;
}

export interface Gauge {
  heapUsedMb: number;
  heapTotalMb: number;
  rssMb: number;
  externalMb: number;
  heavyInFlight: number;
  heavyQueued: number;
  exportsInFlight?: number;
  exportsQueued?: number;
}

const MB = 1024 * 1024;

export function readGauge(source: GaugeSource): Gauge {
  const m = process.memoryUsage();
  return {
    heapUsedMb: Math.round(m.heapUsed / MB),
    heapTotalMb: Math.round(m.heapTotal / MB),
    rssMb: Math.round(m.rss / MB),
    externalMb: Math.round(m.external / MB),
    heavyInFlight: source.gate.inFlight(),
    heavyQueued: source.gate.queued(),
    ...(source.exportGate
      ? { exportsInFlight: source.exportGate.inFlight(), exportsQueued: source.exportGate.queued() }
      : {}),
  };
}

/**
 * One line every `intervalMs` with the numbers Render's graph cannot break
 * down: what the heap is doing versus RSS, and whether the heavy gate is
 * holding anybody. This is how the "+130 MB while dialing" baseline of
 * 2026-10-02 gets a cause instead of a guess — Render shows the container's
 * memory, never which part of it is V8's heap.
 *
 * `unref` so the timer never keeps a process alive on its own.
 */
export function startProcessGauge(options: GaugeSource & {
  intervalMs: number;
  log?: (gauge: Gauge) => void;
}): () => void {
  const log = options.log ?? ((gauge: Gauge) => console.log('[gauge] process', { gauge }));
  const timer = setInterval(() => log(readGauge(options)), options.intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
