/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { IRedisConfig } from 'redis-smq-common';
import { IRedisSMQParsedConfig } from '../../../../contracts/index.js';

export interface IWorkerPayload {
  config: IRedisSMQParsedConfig;
  redisConfig: IRedisConfig;
  loggerContext: { namespaces: string[] };
  /**
   * Tick interval in milliseconds. Optional for backward compatibility —
   * workers constructed directly in tests default to 1000ms.
   */
  intervalMs?: number;
}
