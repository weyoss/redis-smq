/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the LICENSE file
 * in the root directory of this source tree.
 */

import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createLogger, ICallback, ILogger, Runnable } from 'redis-smq-common';

import { PublishScheduledWorker } from './publish-scheduled.worker.js';
import { RequeueDelayedWorker } from './requeue-delayed.worker.js';
import { RequeueImmediateWorker } from './requeue-immediate.worker.js';
import { ReapConsumersWorker } from './reap-consumers.worker.js';
import { RecoverOrphanedQueueLockWorker } from './recover-orphaned-queue-lock.worker.js';
import type { WorkerAbstract } from '../common/workers/worker-abstract.js';
import type { IQueueParsedParams } from '../../contracts/index.js';
import {
  IQueueWorkerPayload,
  TQueueWorkerSetThreadData,
} from './types/queue-worker.js';

/**
 * In-thread host for the five queue-scoped workers.
 *
 * Lives only inside `queue-worker-set-thread`. Coordinator never
 * constructs this; it talks to the parent-side `QueueWorkerSet`.
 */
class QueueWorkerSetRuntime extends Runnable {
  private readonly workers: WorkerAbstract[];
  protected override logger: ILogger;

  constructor(data: TQueueWorkerSetThreadData, logger: ILogger) {
    super();
    this.logger = logger;

    const queueParsedParams: IQueueParsedParams = {
      queueParams: data.queue,
      groupId: null,
    };

    const base: Omit<IQueueWorkerPayload, 'intervalMs'> = {
      config: data.config,
      redisConfig: data.redisConfig,
      queueParsedParams,
      loggerContext: { namespaces: logger.getNamespaces() },
    };

    const { coordinatorConfig } = data;

    this.workers = [
      new PublishScheduledWorker({
        ...base,
        intervalMs: coordinatorConfig.scheduledPublisher,
      }),
      new RequeueDelayedWorker({
        ...base,
        intervalMs: coordinatorConfig.delayedRequeuer,
      }),
      new RequeueImmediateWorker({
        ...base,
        intervalMs: coordinatorConfig.immediateRequeuer,
      }),
      new ReapConsumersWorker({
        ...base,
        intervalMs: coordinatorConfig.reaper,
      }),
      new RecoverOrphanedQueueLockWorker({
        ...base,
        intervalMs: coordinatorConfig.lockRecoverer,
      }),
    ];
  }

  protected override goingUp(): Array<(cb: ICallback<void>) => void> {
    return super
      .goingUp()
      .concat(
        this.workers.map((worker) => (next: ICallback) => worker.run(next)),
      );
  }

  protected override goingDown(): Array<(cb: ICallback<void>) => void> {
    return this.workers
      .map((worker) => (next: ICallback) => worker.shutdown(() => next()))
      .concat(super.goingDown());
  }
}

function packError(err: unknown):
  | {
      name: string;
      message: string;
      stack?: string;
    }
  | undefined {
  if (!err) return undefined;
  if (err instanceof Error) {
    return { name: err.name, message: err.message, stack: err.stack };
  }
  return { name: 'Error', message: String(err) };
}

function post(msg: { t: 'up' | 'down'; error?: ReturnType<typeof packError> }) {
  parentPort?.postMessage(msg);
}

async function bootstrap(): Promise<void> {
  if (!parentPort) {
    throw new Error('QueueWorkerSet thread started without a parent port');
  }

  const data = workerData as TQueueWorkerSetThreadData;
  const logger = createLogger(data.config.logger, [
    ...data.loggerNamespaces,
    `QueueWorkerSet:${data.queue.ns}:${data.queue.name}`,
  ]);

  const { RedisSMQ } = await import('../../redis-smq/redis-smq.js');

  await new Promise<void>((resolve, reject) => {
    RedisSMQ.initialize(data.redisConfig, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });

  const runtime = new QueueWorkerSetRuntime(data, logger);

  parentPort.on('message', (msg: { t: string }) => {
    if (msg.t !== 'shutdown') return;

    runtime.shutdown((shutdownErr) => {
      RedisSMQ.shutdown(() => {
        post({ t: 'down', error: packError(shutdownErr) });
        parentPort?.close();
      });
    });
  });

  runtime.run((err) => {
    post({ t: 'up', error: packError(err) });
  });
}

if (!isMainThread) {
  bootstrap().catch((err) => {
    post({ t: 'up', error: packError(err) });
    parentPort?.close();
  });
}
