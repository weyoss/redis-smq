/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the LICENSE file
 * in the root directory of this source tree.
 */

import { CoordinatorConfig } from '../../../src/core/workers/coordinator-config.js';
import { Coordinator } from '../../../src/core/workers/coordinator.js';

export async function shutdownCoordinator() {
  CoordinatorConfig.setConfig({ enabled: false });
  await new Promise<void>((resolve, reject) => {
    Coordinator.shutdown((err) => {
      if (err) return reject(err);
      resolve();
    });
  });
}
