/** Cumulative measurements for a resolver. Stage durations can overlap. */
export interface PreparationTimings {
  milliseconds: {
    environment: number;
    lockWait: number;
    analysis: number;
    graph: number;
    registry: number;
    install: number;
    verify: number;
  };
  counts: {
    analysisPasses: number;
    registryRequests: number;
    packageManagerRuns: number;
    manifestReads: number;
    lookupProbes: number;
    /** Full realpathSync attempts in canonicalPath, excluding cache hits and directory shortcuts. */
    realpaths: number;
  };
}

type Phase = keyof PreparationTimings['milliseconds'];

export class PreparationMetrics {
  readonly milliseconds: PreparationTimings['milliseconds'] = {
    environment: 0,
    lockWait: 0,
    analysis: 0,
    graph: 0,
    registry: 0,
    install: 0,
    verify: 0,
  };
  readonly counts: PreparationTimings['counts'] = {
    analysisPasses: 0,
    registryRequests: 0,
    packageManagerRuns: 0,
    manifestReads: 0,
    lookupProbes: 0,
    realpaths: 0,
  };

  measure<T>(phase: Phase, task: () => T): T {
    const start = performance.now();
    try {
      return task();
    } finally {
      this.milliseconds[phase] += performance.now() - start;
    }
  }

  async measureAsync<T>(phase: Phase, task: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await task();
    } finally {
      this.milliseconds[phase] += performance.now() - start;
    }
  }

  snapshot(): PreparationTimings {
    return { milliseconds: { ...this.milliseconds }, counts: { ...this.counts } };
  }
}
