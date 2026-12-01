/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the LICENSE file
 * in the root directory of this source tree.
 */

import { IWorkerPayload } from '../../common/workers/types/worker.js';
import { IQueueParsedParams } from '../../../contracts/index.js';

export interface IQueueWorkerPayload extends IWorkerPayload {
  queueParsedParams: IQueueParsedParams;
}
