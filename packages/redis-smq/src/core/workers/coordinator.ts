/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  async,
  CallbackEmptyReplyError,
  createLogger,
  ICallback,
  ILogger,
  IRedisClient,
  LockNotAcquiredError,
  RedisLock,
  Runnable,
  Timer,
} from 'redis-smq-common';

import { Configuration } from '../config-manager/configuration.js';
import { Config } from '../common/redis/config.js';
import { Pool } from '../common/redis/connection-pool/pool.js';
import { ERedisConnectionAcquisitionMode } from '../common/redis/connection-pool/types/connection-pool.js';
import { keys } from '../common/redis/keys/keys.js';
import { InternalEventBus } from '../event-bus/internal-event-bus.js';
import { _getQueues } from '../queue-manager/_/_get-queues.js';

import { CoordinatorConfig } from './coordinator-config.js';
import { QueueWorkerSet } from './queue-worker-set.js';

import type {
  IQueueParams,
  IRedisSMQParsedConfig,
} from '../../contracts/index.js';
import { isMainThread } from 'node:worker_threads';

/**
 * The five queue-scoped background workers, packaged together, are
 * spawned per queue under a lease. This is the process-scoped owner.
 *
 * ## Model
 *
 * Before this coordinator existed, each `MessageHandler` (one per
 * consumer × queue) spawned its own `WorkerCluster` of five workers,
 * gated by the queue's `WorkersLock`. Consumers and workers were
 * entangled: a worker set could only run if a consumer was running,
 * and N consumers on one queue produced N clusters racing for one lock.
 *
 * The Coordinator breaks that entanglement. One per process. It scans
 * `AllQueues()` on a fixed cadence, tries to acquire each queue's
 * `WorkersLock` under a lease, spawns a `QueueWorkerSet` for every queue
 * it wins, and tears the set down on queue deletion, lease theft, or
 * process shutdown. Consumers now only `_subscribeConsumer`, `dequeue`,
 * and process; the worker lifecycle is fully out of their hands.
 *
 * ## Lease discipline
 *
 * Leases use `RedisLock` from `redis-smq-common` in **auto-extend mode**
 * with `autoExtendInterval = leaseRefresh * 1000`. That means:
 *
 *   - Acquisition is `SET NX PX leaseTTL this.coordinatorId`.
 *   - The lock extends itself every `leaseRefresh` seconds. The
 *     `leaseRefresh < leaseTTL` constraint is enforced by
 *     `CoordinatorConfig.validate`, so a live coordinator cannot lose
 *     its lease between refreshes.
 *   - A theft (another coordinator overwriting the lease) surfaces as
 *     `locker.error` with `ExtendLockError`. The listener installed in
 *     `tryAcquire` tears down this queue's worker set — the winner is
 *     now the only writer, and we must not touch the queue's worker
 *     lifecycle any longer.
 *   - Shutdown releases via `RedisLock.releaseLock` (ownership-checked
 *     `DEL`). Calling it on an already-stolen lock is a no-op, so the
 *     teardown path is safe whether the lease was lost or not.
 *
 * ## Kill switch
 *
 * `CoordinatorConfig.getConfig().enabled` is an internal test hook.
 * When false, the coordinator is inert: no initial reconcile at
 * `goingUp`, no acquire on `queue.queueCreated`, no work on the
 * reconcile tick. Existing tracked worker sets are NOT torn down —
 * disabling is "stop spawning new work", not "drop what's running". The
 * flag is checked on every tick and every event so that tests can
 * toggle it mid-run and have the next tick honor the change without a
 * `shutdown` / `run` cycle.
 *
 * ## Failure model
 *
 * Coordinator-level errors are logged and swallowed. The next reconcile
 * tick retries. A worker-set error for one queue does not affect other
 * queues. A coordinator error does not crash the process. This differs
 * from the old per-consumer model, where a worker-set error tore down
 * the whole cluster attached to that consumer.
 *
 * ## Shutdown vs in-flight acquire
 *
 * `queue.queueCreated` and reconcile both call `tryAcquire`, which is
 * async (`acquireLock` then `workerSet.run`). Shutdown must not snapshot
 * `trackedQueues` until those callbacks have settled, and must not spawn
 * workers after the coordinator has left the operational state. Otherwise
 * a short test can tear the coordinator down with an empty map, then
 * watch workers go up with nobody left to shut them down.
 */

interface ITrackedQueue {
  readonly queue: IQueueParams;
  readonly workers: QueueWorkerSet;
  readonly lock: RedisLock;
}

export class Coordinator extends Runnable {
  private static instance: Coordinator | null = null;
  protected readonly logger: ILogger;
  private readonly config: IRedisSMQParsedConfig;
  private redisClient: IRedisClient | null = null;
  private reconcileTimer: Timer | null = null;
  private reconcileInFlight = false;
  private acquireInFlight = 0;
  private readonly idleWaiters: ICallback[] = [];
  private readonly trackedQueues = new Map<string, ITrackedQueue>();

  private constructor() {
    super();
    this.config = Configuration.getConfig();
    this.logger = createLogger(
      this.config.logger,
      `${this.constructor.name}-${this.getId()}`,
    );
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Static lifecycle
  // ═══════════════════════════════════════════════════════════════════════

  static run(cb: ICallback): void {
    // Do not recursively start a Coordinator inside a worker thread. The
    // workers the Coordinator spawns live in the main thread; a nested
    // Coordinator would run in a separate thread and race the main one
    // on the same leases.
    if (!isMainThread) return cb();

    if (!Coordinator.instance) Coordinator.instance = new Coordinator();
    Coordinator.instance.run(cb);
  }

  static shutdown(cb: ICallback): void {
    if (Coordinator.instance) {
      const inst = Coordinator.instance;
      Coordinator.instance = null;
      return inst.shutdown(cb);
    }
    cb();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Runnable lifecycle
  // ═══════════════════════════════════════════════════════════════════════

  protected override goingUp(): Array<(cb: ICallback) => void> {
    return super.goingUp().concat([
      (cb) => {
        Pool.getInstance().acquire(
          ERedisConnectionAcquisitionMode.SHARED,
          (err, client) => {
            if (err) return cb(err);
            if (!client) return cb(new CallbackEmptyReplyError());
            this.redisClient = client;
            cb();
          },
        );
      },
      (cb) => {
        InternalEventBus.getInstance().on(
          'queue.queueCreated',
          this.onQueueCreated,
        );
        InternalEventBus.getInstance().on(
          'queue.queueDeleted',
          this.onQueueDeleted,
        );
        cb();
      },
      (cb) => {
        this.reconcileTimer = new Timer(this.logger);
        this.reconcileTimer.run(cb);
      },
      (cb) => {
        if (!CoordinatorConfig.getConfig().enabled) {
          // Still schedule the first tick so that a mid-run
          // `setConfig({ enabled: true })` is honored without a
          // shutdown/run cycle.
          this.scheduleReconcile();
          return cb();
        }
        this.reconcile(() => {
          this.scheduleReconcile();
          cb();
        });
      },
    ]);
  }

  protected override goingDown(): Array<(cb: ICallback) => void> {
    return [
      (cb: ICallback) => {
        if (this.reconcileTimer)
          return this.reconcileTimer.shutdown(() => cb());
        cb();
      },
      (cb: ICallback) => {
        InternalEventBus.getInstance().removeListener(
          'queue.queueCreated',
          this.onQueueCreated,
        );
        InternalEventBus.getInstance().removeListener(
          'queue.queueDeleted',
          this.onQueueDeleted,
        );
        cb();
      },
      // Drain in-flight reconcile / acquire / spawn so `trackedQueues`
      // is complete before we snapshot it. Without this, a lock that
      // resolves after the snapshot starts workers nobody will shut down.
      (cb: ICallback) => this.waitUntilIdle(cb),
      (cb: ICallback) => {
        const entries = [...this.trackedQueues.entries()];
        this.trackedQueues.clear();
        if (entries.length === 0) return cb();

        async.each(
          entries,
          ([key, tracked], _index, next) => {
            this.teardownQueue(key, tracked, () => next());
          },
          cb,
        );
      },
      (cb: ICallback) => {
        if (this.redisClient) {
          Pool.getInstance().release(this.redisClient);
          this.redisClient = null;
        }
        cb();
      },
    ].concat(super.goingDown());
  }

  protected override handleError(err: Error): void {
    if (!this.isOperational()) return;
    // Coordinator errors are recoverable at the top of the next tick.
    // We log and continue rather than tearing down the process — a
    // transient Redis blip or one failed reconcile is not fatal.
    this.logger.error(`Coordinator error: ${err.message}`, err);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // In-flight acquire / reconcile drain
  // ═══════════════════════════════════════════════════════════════════════

  private waitUntilIdle(cb: ICallback): void {
    if (!this.reconcileInFlight && this.acquireInFlight === 0) return cb();
    this.idleWaiters.push(cb);
  }

  private flushIdleWaitersIfIdle(): void {
    if (this.reconcileInFlight || this.acquireInFlight > 0) return;
    const waiters = this.idleWaiters.splice(0);
    for (const w of waiters) {
      try {
        w();
      } catch (err) {
        this.logger.error('Coordinator: idle waiter threw', err);
      }
    }
  }

  private beginAcquire(): void {
    this.acquireInFlight += 1;
  }

  private endAcquire(): void {
    this.acquireInFlight = Math.max(0, this.acquireInFlight - 1);
    this.flushIdleWaitersIfIdle();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Reconcile scheduling
  // ═══════════════════════════════════════════════════════════════════════

  private scheduleReconcile(): void {
    const { enabled, reconcile } = CoordinatorConfig.getConfig();
    this.reconcileTimer?.schedule(() => {
      if (!this.isOperational()) return;
      if (!enabled) {
        this.scheduleReconcile();
        return;
      }
      if (this.reconcileInFlight) {
        this.scheduleReconcile();
        return;
      }
      this.reconcileInFlight = true;
      this.reconcile(() => {
        this.reconcileInFlight = false;
        this.flushIdleWaitersIfIdle();
        if (this.isOperational()) this.scheduleReconcile();
      });
    }, reconcile);
  }

  private reconcile(cb: ICallback): void {
    const client = this.redisClient;
    if (!client) return cb();

    _getQueues(client, (err, queues) => {
      if (!this.isOperational()) return cb();

      // `_getQueues` reports an empty queue set as
      // `CallbackEmptyReplyError`. That is not an error here — it
      // means "no queues exist yet".
      const empty =
        err instanceof CallbackEmptyReplyError ||
        (err === null && queues === undefined);

      if (err && !empty) {
        this.logger.error('Coordinator.reconcile: listing queues failed', err);
        return cb();
      }

      const all = queues ?? [];
      const liveKeys = new Set(all.map((q) => this.queueKey(q)));

      // 1) Tear down queues that no longer exist.
      const removals: Array<[string, ITrackedQueue]> = [];
      for (const [key, tracked] of this.trackedQueues) {
        if (!liveKeys.has(key)) removals.push([key, tracked]);
      }
      for (const [key, tracked] of removals) {
        this.dropTracked(key, tracked, () => {
          this.logger.debug(
            `Coordinator.reconcile: tore down workers for removed queue ${key}`,
          );
        });
      }

      // 2) Try to acquire leases for queues we are not yet running.
      const toAcquire = all.filter(
        (q) => !this.trackedQueues.has(this.queueKey(q)),
      );
      if (toAcquire.length === 0) return cb();

      async.each(
        toAcquire,
        (queue, _index, next) => this.tryAcquire(queue, next),
        cb,
      );
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Lease acquisition
  // ═══════════════════════════════════════════════════════════════════════

  private tryAcquire(queue: IQueueParams, cb: ICallback): void {
    const key = this.queueKey(queue);
    if (this.trackedQueues.has(key)) return cb();
    if (!this.isOperational()) return cb();

    const client = this.redisClient;
    if (!client) return cb();

    const lockKey = keys.getQueueKeys(
      queue.ns,
      queue.name,
      null,
    ).keyQueueWorkersLock;
    const { leaseTTL, leaseRefresh } = CoordinatorConfig.getConfig();

    // auto-extend: the lock maintains its own TTL at exactly the
    // cadence the config demands. The `leaseRefresh < leaseTTL`
    // invariant is guaranteed by `CoordinatorConfig.validate`, so
    // this call cannot throw the auto-extend validation errors.
    const lock = new RedisLock(
      client,
      this.logger,
      lockKey,
      leaseTTL,
      /* retryOnFail       */ false,
      /* autoExtend        */ true,
      /* autoExtendInterval */ leaseRefresh,
    );

    // Lease theft surfaces here. RedisLock emits `locker.error` on
    // any extend failure (including `ExtendLockError` when the lease
    // was overwritten by another coordinator) and shuts itself down
    // internally. We react by tearing down this queue's worker set —
    // we no longer own the queue.
    lock.on('locker.error', (err) => {
      const tracked = this.trackedQueues.get(key);
      if (!tracked) return; // already torn down
      this.logger.warn(`Coordinator: lease lost for ${key}: ${err.message}`);
      this.dropTracked(key, tracked, () => void 0);
    });

    this.beginAcquire();
    lock.acquireLock((err) => {
      const done = (nextErr?: Error | null) => {
        this.endAcquire();
        cb(nextErr ?? undefined);
      };

      if (err instanceof LockNotAcquiredError) {
        // Another coordinator owns this queue — nothing to do.
        // The next reconcile tick will try again.
        this.detachLeaseListener(lock);
        return done();
      }
      if (err) {
        this.logger.error(
          `Coordinator.tryAcquire: acquire failed for ${key}`,
          err,
        );
        this.detachLeaseListener(lock);
        return done();
      }

      // Shutdown (or a failed goingUp) raced the Redis round-trip.
      // We won the lock but must not spawn — release and leave.
      if (!this.isOperational()) {
        this.detachLeaseListener(lock);
        lock.releaseLock(() => done());
        return;
      }

      this.spawnWorkers(queue, lock, done);
    });
  }

  private spawnWorkers(
    queue: IQueueParams,
    lock: RedisLock,
    cb: ICallback,
  ): void {
    const key = this.queueKey(queue);

    if (!this.isOperational() || this.trackedQueues.has(key)) {
      this.detachLeaseListener(lock);
      lock.releaseLock(() => cb());
      return;
    }

    const workerSet = new QueueWorkerSet(
      queue,
      CoordinatorConfig.getConfig(),
      this.config,
      Config.getConfig(),
      this.logger,
    );

    const tracked: ITrackedQueue = { queue, workers: workerSet, lock };
    this.trackedQueues.set(key, tracked);

    workerSet.run((err) => {
      if (err) {
        this.logger.error(
          `Coordinator.spawnWorkers: worker set failed for ${key}`,
          err,
        );
        // We hold the lease but cannot use it. Release and let the
        // next tick retry. If shutdown already snapshotted/cleared the
        // map, delete is a no-op.
        this.trackedQueues.delete(key);
        this.detachLeaseListener(lock);
        lock.releaseLock(() => cb());
        return;
      }

      // run() finished after we left the operational state (shutdown
      // waited for UP, then went down while this callback was pending).
      // Leave the entry in the map if shutdown has not snapshotted yet;
      // waitUntilIdle + teardown will shut it down. If the map was
      // already cleared, tear down here so the workers are not leaked.
      if (!this.isOperational() && !this.trackedQueues.has(key)) {
        this.teardownQueue(key, tracked, () => cb());
        return;
      }

      cb();
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Teardown
  // ═══════════════════════════════════════════════════════════════════════

  private dropTracked(
    key: string,
    tracked: ITrackedQueue,
    cb: ICallback,
  ): void {
    this.trackedQueues.delete(key);
    this.teardownQueue(key, tracked, cb);
  }

  private teardownQueue(
    key: string,
    tracked: ITrackedQueue,
    cb: ICallback,
  ): void {
    // Detach the lease listener first so a late extend failure during
    // worker shutdown does not re-enter `dropTracked` on a queue we
    // are already tearing down.
    this.detachLeaseListener(tracked.lock);

    tracked.workers.shutdown((workersErr) => {
      if (workersErr) {
        this.logger.error(
          `Coordinator.teardownQueue: worker shutdown failed for ${key}`,
          workersErr,
        );
      }
      // `releaseLock` is idempotent: no-op when the lock was already
      // shut down due to theft, ownership-checked DEL otherwise.
      tracked.lock.releaseLock(() => cb());
    });
  }

  private detachLeaseListener(lock: RedisLock): void {
    lock.removeAllListeners('locker.error');
  }

  // ═══════════════════════════════════════════════════════════════════════
  // Event handlers
  // ═══════════════════════════════════════════════════════════════════════

  private onQueueCreated = (queue: IQueueParams): void => {
    if (!this.isOperational()) return;
    if (!CoordinatorConfig.getConfig().enabled) return;

    const key = this.queueKey(queue);
    if (this.trackedQueues.has(key)) return;

    this.logger.debug(`Coordinator: queue created event for ${key}`);
    this.tryAcquire(queue, () => void 0);
  };

  private onQueueDeleted = (queue: IQueueParams): void => {
    if (!this.isOperational()) return;

    // Not gated on `enabled`. Cleanup runs even if the coordinator is
    // disabled mid-run — a stale tracked worker set for a deleted
    // queue is a leak that no subsequent tick would fix.
    const key = this.queueKey(queue);
    const tracked = this.trackedQueues.get(key);
    if (!tracked) return;

    this.logger.debug(`Coordinator: queue deleted event for ${key}`);
    this.dropTracked(key, tracked, () => void 0);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // Helpers
  // ═══════════════════════════════════════════════════════════════════════

  private queueKey(queue: IQueueParams): string {
    return `${queue.ns}:${queue.name}`;
  }
}
