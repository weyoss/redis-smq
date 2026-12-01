/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the LICENSE file
 * in the root directory of this source tree.
 */

export interface ICoordinatorConfig {
  /**
   * Internal kill switch. When false the coordinator is inert: it does
   * not acquire leases, spawn workers, or spawn on queue-creation events.
   * Cleanup paths (queue.deleted, shutdown) still run. Not user-tunable —
   * this exists so tests that construct workers directly are the only
   * worker instances on a queue.
   */
  enabled: boolean;
  /** How often the coordinator scans AllQueues() for new, removed, or lease-stale queues. */
  reconcile: number;
  /** How often the scheduled publisher moves due scheduled messages into pending. */
  scheduledPublisher: number;
  /** How often the delayed requeuer moves due delayed messages into pending. */
  delayedRequeuer: number;
  /** How often the immediate requeuer moves requeued messages into pending or delayed. */
  immediateRequeuer: number;
  /** How often the dead-consumer reaper scans for expired consumer heartbeats. */
  reaper: number;
  /** How often the orphaned-lock recoverer scans for locked queues whose lock owner died. */
  lockRecoverer: number;
  /** The WorkersLock key TTL, in seconds. */
  leaseTTL: number;
  /** How often the coordinator extends its WorkersLock lease. Must be < leaseTTL. */
  leaseRefresh: number;
}

const DEFAULTS: Readonly<ICoordinatorConfig> = Object.freeze({
  enabled: true,
  reconcile: 5000,
  scheduledPublisher: 1000,
  delayedRequeuer: 1000,
  immediateRequeuer: 1000,
  reaper: 5000,
  lockRecoverer: 10_000,
  leaseTTL: 30_000,
  leaseRefresh: 10_000,
});

/**
 * Internal-only coordinator configuration.
 *
 * Deliberately *not* part of `IRedisSMQConfig`: these are per-process
 * tuning knobs for background workers, not application-visible runtime
 * configuration. They are not persisted, not versioned, not synced
 * cross-process.
 *
 * `setConfig` exists for internal callers only (test setup today, a
 * future env-var override tomorrow). It is not exported from the package
 * root.
 */
export class CoordinatorConfig {
  private static current: ICoordinatorConfig = { ...DEFAULTS };

  static getConfig(): Readonly<ICoordinatorConfig> {
    return this.current;
  }

  static setConfig(overrides: Partial<ICoordinatorConfig>): void {
    const next = { ...this.current, ...overrides };
    CoordinatorConfig.validate(next);
    // Mutate in place — consumers (Coordinator, QueueWorkerSet) hold this
    // reference and expect to see changes.
    Object.assign(this.current, next);
  }

  static reset(): void {
    Object.assign(this.current, DEFAULTS);
  }

  private static validate(cfg: ICoordinatorConfig): void {
    if (typeof cfg.enabled !== 'boolean') {
      throw new Error(
        `CoordinatorConfig: enabled must be a boolean, got ${typeof cfg.enabled}`,
      );
    }

    const numericFields: (keyof Omit<ICoordinatorConfig, 'enabled'>)[] = [
      'reconcile',
      'scheduledPublisher',
      'delayedRequeuer',
      'immediateRequeuer',
      'reaper',
      'lockRecoverer',
      'leaseTTL',
      'leaseRefresh',
    ];

    for (const field of numericFields) {
      const value = cfg[field];
      if (!Number.isFinite(value) || value < 1000) {
        throw new Error(
          `CoordinatorConfig: ${field} must be >= 1000, got ${value}`,
        );
      }
    }

    if (cfg.leaseTTL < 3000) {
      throw new Error(
        `CoordinatorConfig: leaseTTL must be >= 3000 (RedisLock requires ttl >= 3000ms; ` +
          `leaseTTL is in ms)`,
      );
    }

    if (cfg.leaseRefresh >= cfg.leaseTTL) {
      throw new Error(
        `CoordinatorConfig: leaseRefresh (${cfg.leaseRefresh}ms) must be strictly ` +
          `less than leaseTTL (${cfg.leaseTTL}ms) — otherwise a live worker's lease ` +
          `can expire between refreshes and be stolen`,
      );
    }
  }
}
