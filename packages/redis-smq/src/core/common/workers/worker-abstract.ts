/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ICallback, ILogger, Runnable, Timer } from 'redis-smq-common';
import { IWorkerPayload } from './types/worker.js';
import { isMainThread } from 'node:worker_threads';

export abstract class WorkerAbstract extends Runnable<Record<string, never>> {
  private timer: Timer | null = null;
  private workInFlight = false;
  private readonly workWaiters: ICallback[] = [];

  protected initialized = false;
  protected config;
  protected redisConfig;
  protected readonly intervalMs: number;

  protected abstract override readonly logger: ILogger;

  constructor(payload: IWorkerPayload) {
    super();
    const { redisConfig, config, intervalMs } = payload;
    this.redisConfig = redisConfig;
    this.config = config;
    this.intervalMs = intervalMs ?? 1000;
  }

  protected override finalizeUp() {
    this.timer?.schedule(this.onTick, this.intervalMs);
    super.finalizeUp();
  }

  protected override goingUp(): ((cb: ICallback<void>) => void)[] {
    return super.goingUp().concat([
      (cb) => {
        if (!isMainThread) {
          import('../../../redis-smq/redis-smq.js').then(({ RedisSMQ }) => {
            RedisSMQ.initialize(this.redisConfig, cb);
          });
          return;
        }
        cb();
      },
      (cb) => {
        this.logger.debug('Setting up workers timer');
        this.timer = new Timer(this.logger);
        this.timer.run(cb);
      },
    ]);
  }

  protected override goingDown(): ((cb: ICallback<void>) => void)[] {
    return [
      // 1. Stop the timer. Prevents new ticks from being scheduled.
      (cb: ICallback) => {
        if (this.timer) {
          this.timer.shutdown(cb);
          return;
        }
        cb();
      },

      // 2. Wait for the in-flight work() chain to settle.
      (cb: ICallback) => {
        if (this.workInFlight) {
          this.workWaiters.push(cb);
        } else {
          cb();
        }
      },

      // 3. Subprocess-only.
      (cb: ICallback) => {
        if (!isMainThread) {
          import('../../../redis-smq/redis-smq.js').then(({ RedisSMQ }) => {
            RedisSMQ.shutdown(() => cb());
          });
          return;
        }
        cb();
      },
    ].concat(super.goingDown());
  }

  private drainWorkWaiters(): void {
    if (this.workWaiters.length === 0) return;
    const waiters = this.workWaiters.splice(0);
    for (const w of waiters) {
      try {
        w();
      } catch {
        /* isolate */
      }
    }
  }

  protected onTick = () => {
    if (!this.isOperational() || this.workInFlight) return;

    this.workInFlight = true;

    try {
      this.work((err) => {
        // Guard against a work() that invokes its callback twice.
        if (!this.workInFlight) return;

        this.workInFlight = false;
        this.drainWorkWaiters();

        if (err) {
          this.logger.error('Error during workers execution', err);
          this.handleError(err);
          return;
        }

        if (this.isOperational()) {
          this.timer?.schedule(this.onTick, this.intervalMs);
        }
      });
    } catch (err) {
      // Synchronous throw from work() — most commonly a
      // `Pool.getInstance()` thrown inside withShared, but any sync
      // throw from the work() body lands here. Route it through the
      // same completion path as an async error so `workInFlight` is
      // cleared and any waiting `goingDown` step 2 is drained.
      //
      // Without this catch, a sync throw from work() would leave
      // `workInFlight = true` forever and a later `goingDown` step 2
      // would wait on a waiter that is never drained — deadlock.
      this.workInFlight = false;
      this.drainWorkWaiters();
      const syncErr = err instanceof Error ? err : new Error(String(err));
      this.logger.error('Error during workers execution', syncErr);
      this.handleError(syncErr);
    }
  };

  protected override handleError = (err: Error) => {
    // Not operational → torn-down infrastructure. Swallow.
    if (!this.isOperational()) {
      this.logger.debug(
        `Ignoring error in worker ${this.constructor.name} while not operational: ${err.message}`,
      );
      return;
    }

    // Operational → crash the worker so the enclosing scope can react.
    this.logger.error(`Fatal error in worker ${this.constructor.name}`, err);
    throw err;
  };

  abstract work(cb: ICallback<void>): void;
}
