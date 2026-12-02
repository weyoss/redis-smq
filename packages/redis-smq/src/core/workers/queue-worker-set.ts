/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Worker } from 'node:worker_threads';
import { env, ICallback, ILogger, Runnable } from 'redis-smq-common';

import type { ICoordinatorConfig } from './coordinator-config.js';
import type {
  IQueueParams,
  IRedisSMQParsedConfig,
} from '../../contracts/index.js';
import type { IRedisConfig } from 'redis-smq-common';
import {
  TQueueWorkerSetEvent,
  TQueueWorkerSetThreadData,
} from './types/queue-worker.js';
import path from 'path';

const WORKER_THREAD_FILENAME = path.resolve(
  env.getCurrentDir(),
  'queue-worker-set-thread.js',
);

type TChildToParent =
  | {
      t: 'up';
      error?: { name: string; message: string; stack?: string };
    }
  | {
      t: 'down';
      error?: { name: string; message: string; stack?: string };
    };

function reviveError(e?: {
  name: string;
  message: string;
  stack?: string;
}): Error | null {
  if (!e) return null;
  const err = new Error(e.message);
  err.name = e.name;
  err.stack = e.stack;
  return err;
}

/**
 * Main-thread handle for the five queue-scoped workers.
 *
 * One `worker_threads` Worker per leased queue. This class only spawns,
 * waits until the child is up, asks it to shut down, and joins.
 * The workers lock stays on the Coordinator's thread.
 *
 * Unexpected child death while operational emits `workers.fatal` so
 * the Coordinator can drop the lease. exit/error during run() or
 * shutdown() complete those callbacks instead — not fatal to the owner.
 */
export class QueueWorkerSet extends Runnable<TQueueWorkerSetEvent> {
  private thread: Worker | null = null;
  private exitSeen = false;
  private pendingUp: ICallback | null = null;
  private pendingDown: ICallback | null = null;

  protected override logger: ILogger;

  constructor(
    private readonly queue: IQueueParams,
    private readonly coordinatorConfig: Readonly<ICoordinatorConfig>,
    private readonly config: IRedisSMQParsedConfig,
    private readonly redisConfig: IRedisConfig,
    logger: ILogger,
  ) {
    super();
    this.logger = logger.createLogger(this.constructor.name);
  }

  protected override goingUp(): Array<(cb: ICallback<void>) => void> {
    return super.goingUp().concat([
      (cb) => {
        const workerData: TQueueWorkerSetThreadData = {
          queue: this.queue,
          coordinatorConfig: this.coordinatorConfig,
          config: this.config,
          redisConfig: this.redisConfig,
          loggerNamespaces: this.logger.getNamespaces(),
        };

        let thread: Worker;
        try {
          thread = new Worker(WORKER_THREAD_FILENAME, {
            workerData,
            execArgv: process.execArgv,
          });
        } catch (err) {
          return cb(err instanceof Error ? err : new Error(String(err)));
        }

        this.thread = thread;
        this.exitSeen = false;
        this.pendingUp = cb;

        thread.on('message', this.onMessage);
        thread.on('error', this.onThreadError);
        thread.on('exit', this.onThreadExit);
      },
    ]);
  }

  protected override goingDown(): Array<(cb: ICallback<void>) => void> {
    return [
      (cb: ICallback) => {
        const thread = this.thread;
        if (!thread || this.exitSeen) {
          this.detachThread();
          return cb();
        }

        this.pendingDown = (err) => {
          this.detachThread();
          cb(err ?? undefined);
        };

        try {
          thread.postMessage({ t: 'shutdown' });
        } catch {
          this.pendingDown = null;
          this.detachThread();
          cb();
        }
      },
    ].concat(super.goingDown());
  }

  protected override handleError(err: unknown): void {
    if (!this.isOperational()) return;
    const error = err instanceof Error ? err : new Error(String(err));
    this.logger.error(error);
    this.emit('workers.fatal', error);
    this.shutdown(() => void 0);
  }

  private onMessage = (msg: TChildToParent): void => {
    if (msg.t === 'up') {
      const cb = this.pendingUp;
      this.pendingUp = null;
      cb?.(reviveError(msg.error));
      return;
    }

    if (msg.t === 'down') {
      const cb = this.pendingDown;
      this.pendingDown = null;
      cb?.(reviveError(msg.error));
    }
  };

  private onThreadError = (err: Error): void => {
    this.logger.error(
      `QueueWorkerSet thread error for ${this.queue.ns}:${this.queue.name}`,
      err,
    );

    if (this.pendingUp) {
      const cb = this.pendingUp;
      this.pendingUp = null;
      cb(err);
      return;
    }

    if (this.pendingDown) return;

    this.handleError(err);
  };

  private onThreadExit = (code: number): void => {
    this.exitSeen = true;

    const exitErr =
      code === 0
        ? null
        : new Error(
            `QueueWorkerSet thread exited with code ${code} (${this.queue.ns}:${this.queue.name})`,
          );

    if (this.pendingUp) {
      const cb = this.pendingUp;
      this.pendingUp = null;
      cb(exitErr ?? new Error('QueueWorkerSet thread exited during startup'));
      return;
    }

    if (this.pendingDown) {
      const cb = this.pendingDown;
      this.pendingDown = null;
      cb();
      return;
    }

    if (this.isOperational()) {
      this.handleError(
        exitErr ?? new Error('QueueWorkerSet thread exited unexpectedly'),
      );
    }
  };

  private detachThread(): void {
    const thread = this.thread;
    if (!thread) return;
    thread.off('message', this.onMessage);
    thread.off('error', this.onThreadError);
    thread.off('exit', this.onThreadExit);
    this.thread = null;
  }
}
