/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the LICENSE file
 * in the root directory of this source tree.
 */

import { IWorkerPayload } from '../../common/workers/types/worker.js';
import {
  IQueueParams,
  IQueueParsedParams,
  IRedisSMQParsedConfig,
} from '../../../contracts/index.js';
import { ICoordinatorConfig } from '../coordinator-config.js';
import { IRedisConfig } from 'redis-smq-common';

export type TQueueWorkerSetEvent = {
  'workers.fatal': (err: Error) => void;
};

export interface IQueueWorkerPayload extends IWorkerPayload {
  queueParsedParams: IQueueParsedParams;
}

export type TQueueWorkerSetThreadData = {
  queue: IQueueParams;
  coordinatorConfig: Readonly<ICoordinatorConfig>;
  config: IRedisSMQParsedConfig;
  redisConfig: IRedisConfig;
  loggerNamespaces: string[];
};
