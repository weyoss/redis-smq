/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the LICENSE file
 * in the root directory of this source tree.
 */

import { defaultConfig } from './default-config.js';
import {
  ConfigurationMessageAuditExpireError,
  InvalidMessageAuditHistorySizeError,
  InvalidMessageAuditQueueSizeError,
} from '../errors/index.js';
import {
  IMessageAuditConfig,
  IMessageAuditHistoryConfig,
  IMessageAuditMessagesConfig,
  IMessageAuditParsedConfig,
} from '../../contracts/index.js';

function parseFiniteNumber(value: unknown, min: number): number | undefined {
  const numericValue = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numericValue) || numericValue < min) return undefined;
  return numericValue;
}

function parseExpire(value: unknown): number | undefined {
  const expire = parseFiniteNumber(value, 0);
  if (expire === undefined) return undefined;
  if (expire !== 0 && expire < 1000) return undefined;
  return expire;
}

function mergeAuditSection<T extends { enabled: boolean }>(
  config: boolean | Partial<T> | undefined,
  defaults: T,
): T {
  if (config === undefined) return { ...defaults };
  if (typeof config === 'boolean') return { ...defaults, enabled: config };
  return { ...defaults, ...config };
}

function parseMessageAuditMessagesConfig(
  config: boolean | Partial<IMessageAuditMessagesConfig> | undefined,
  defaults: IMessageAuditMessagesConfig,
): IMessageAuditMessagesConfig {
  const cfg = mergeAuditSection(config, defaults);
  if (typeof config !== 'object' || config === null) return cfg;

  if ('queueSize' in config) {
    const queueSize = parseFiniteNumber(config.queueSize, 0);
    if (queueSize === undefined) throw new InvalidMessageAuditQueueSizeError();
    cfg.queueSize = queueSize;
  }

  if ('expire' in config) {
    const expire = parseExpire(config.expire);
    if (expire === undefined) throw new ConfigurationMessageAuditExpireError();
    cfg.expire = expire;
  }

  return cfg;
}

function parseUnacknowledgementHistoryConfig(
  config: boolean | Partial<IMessageAuditHistoryConfig> | undefined,
  defaults: IMessageAuditHistoryConfig,
): IMessageAuditHistoryConfig {
  const cfg = mergeAuditSection(config, defaults);
  if (typeof config !== 'object' || config === null) return cfg;

  if ('maxSize' in config) {
    const maxSize = parseFiniteNumber(config.maxSize, 0);
    if (maxSize === undefined) throw new InvalidMessageAuditHistorySizeError();
    cfg.maxSize = maxSize;
  }

  return cfg;
}

export function parseMessageAuditConfig(
  config: boolean | IMessageAuditConfig = {},
): IMessageAuditParsedConfig {
  const userConfig: IMessageAuditConfig =
    typeof config === 'boolean'
      ? {
          acknowledgedMessages: config,
          deadLetteredMessages: config,
          unacknowledgementHistory: config,
        }
      : config;

  const { messageAudit } = defaultConfig;

  return {
    acknowledgedMessages: parseMessageAuditMessagesConfig(
      userConfig.acknowledgedMessages,
      messageAudit.acknowledgedMessages,
    ),
    deadLetteredMessages: parseMessageAuditMessagesConfig(
      userConfig.deadLetteredMessages,
      messageAudit.deadLetteredMessages,
    ),
    unacknowledgementHistory: parseUnacknowledgementHistoryConfig(
      userConfig.unacknowledgementHistory,
      messageAudit.unacknowledgementHistory,
    ),
  };
}
