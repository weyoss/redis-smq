/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ICallback, ILogger, IRedisConfig, Runnable } from 'redis-smq-common';

import type {
  IQueueParams,
  IQueueParsedParams,
  IRedisSMQParsedConfig,
} from '../../contracts/index.js';
import type { ICoordinatorConfig } from './coordinator-config.js';
import type { IQueueWorkerPayload } from './types/queue-worker.js';
import type { WorkerAbstract } from '../common/workers/worker-abstract.js';
import RecoverOrphanedQueueLockWorker from './recover-orphaned-queue-lock.worker.js';
import PublishScheduledWorker from './publish-scheduled.worker.js';
import RequeueDelayedWorker from './requeue-delayed.worker.js';
import RequeueImmediateWorker from './requeue-immediate.worker.js';
import ReapConsumersWorker from './reap-consumers.worker.js';

/**
 * The five queue-scoped background workers, packaged together.
 *
 * This is the *unit of work* that `Coordinator` spawns per leased queue.
 * It owns nothing but construction, start, and shutdown — no leases, no
 * tracking, no `AllQueues()` scan. Those belong to the coordinator.
 */
export class QueueWorkerSet extends Runnable {
  private readonly workers: WorkerAbstract[];
  protected override logger: ILogger;

  constructor(
    queue: IQueueParams,
    coordinatorConfig: Readonly<ICoordinatorConfig>,
    config: IRedisSMQParsedConfig,
    redisConfig: IRedisConfig,
    logger: ILogger,
  ) {
    super();
    this.logger = logger;
    const queueParsedParams: IQueueParsedParams = {
      queueParams: queue,
      groupId: null,
    };

    // Shared payload for all five workers. `intervalMs` is deliberately
    // NOT set here — each worker gets its own below, matching the
    // per-cadence config the coordinator passed in.
    const base: Omit<IQueueWorkerPayload, 'intervalMs'> = {
      config,
      redisConfig,
      queueParsedParams,
      loggerContext: { namespaces: logger.getNamespaces() },
    };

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
