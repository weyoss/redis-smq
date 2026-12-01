/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the LICENSE file
 * in the root directory of this source tree.
 */

import { async, ICallback, PanicError } from 'redis-smq-common';
import { ERedisScriptName } from '../common/scripts/registry.js';
import { keys as redisKeys } from '../common/redis/keys/keys.js';
import { _fromMessage } from '../message-manager/_/_from-message.js';
import { _getMessages } from '../message-manager/_/_get-message.js';
import { MessageEnvelope } from '../message/message-envelope.js';
import { withShared } from '../common/redis/connection-pool/with-shared.js';
import { UnexpectedScriptReplyError } from '../errors/index.js';
import { QueueWorkerAbstract } from './queue-worker-abstract.js';
import { EQueueOperationalState, EQueueType } from '../../contracts/index.js';
import { EMessagePropertyStatus } from '../../contracts/index.js';
import { EQueueProperty } from '../queue-manager/types/queue-property.js';
import { EMessageProperty } from '../message/message-property.js';
import { EventMultiplexer } from '../event-bus/event-multiplexer.js';

/**
 * Moves due scheduled messages (delays, CRON, repeats) from the
 * scheduled set into their destination pending queues.
 *
 * ## Consumer-group partitioning
 *
 * Under the previous per-consumer model, this worker was spawned once
 * per `(queue, group)` pair: a PUB/SUB queue with two groups had two
 * independent worker instances, each with `this.queueParsedParams.groupId`
 * set to its group. That model is no longer viable — the coordinator
 * spawns **one** worker per queue, with `this.queueParsedParams.groupId
 * === null`, because it is the queue's worker set, not any one group's.
 *
 * But the Lua script's `keyQueuePending` and `keyQueuePriority` keys
 * are per-group (see `keys.getQueueKeys`), so a single script invocation
 * can only address one group's pending storage. The worker therefore
 * **partitions the due messages by `consumerGroupId`** and runs the
 * script once per group, using the per-group `groupId` derived from
 * each message's `MessageEnvelope.consumerGroupId`.
 *
 * For a POINT_TO_POINT queue, every message has `consumerGroupId ===
 * null`, so the partition produces exactly one group and the behavior
 * is identical to the old per-queue worker.
 *
 * ## Events
 *
 * `scheduler.messagePublished` and `scheduler.messageDeadLettered` fire
 * once per fired/dead-lettered message, with the per-group queue payload
 * `{ queueParams, groupId }`. This preserves the payload shape the old
 * per-group workers emitted — a subscriber that filtered on `groupId`
 * continues to work.
 */

export class PublishScheduledWorker extends QueueWorkerAbstract {
  protected fetchMessageIds = (cb: ICallback<string[]>): void => {
    withShared((redisClient, cb) => {
      const { keyQueueScheduled } = redisKeys.getQueueKeys(
        this.queueParsedParams.queueParams.ns,
        this.queueParsedParams.queueParams.name,
        this.queueParsedParams.groupId,
      );

      const currentTimestamp = Date.now();

      redisClient.zrangebyscore(
        keyQueueScheduled,
        0,
        currentTimestamp,
        0,
        99,
        (err, ids) => {
          if (err) {
            this.logger.error('Error fetching scheduled message IDs', err);
            return cb(err);
          }
          cb(null, ids || []);
        },
      );
    }, cb);
  };

  protected fetchMessages = (
    ids: string[],
    cb: ICallback<MessageEnvelope[]>,
  ): void => {
    if (!ids.length) {
      cb(null, []);
      return;
    }

    this.logger.debug(`Fetching ${ids.length} messages from storage`);

    withShared((redisClient, cb) => {
      _getMessages(redisClient, ids, (err, messages) => {
        if (err) {
          this.logger.error('Error fetching messages', err);
          cb(err);
        } else {
          const messageCount = messages?.length || 0;
          this.logger.debug(`Successfully retrieved ${messageCount} messages`);
          cb(null, messages || []);
        }
      });
    }, cb);
  };

  /**
   * Partition the due messages by `consumerGroupId` and run the
   * scheduled-publish script once per group.
   *
   * Groups are processed serially. There are at most a handful per
   * queue (one per declared PUB/SUB consumer group), so the
   * serialization cost is negligible, and a serial order keeps the
   * failure semantics simple: if group B fails after group A
   * succeeded, group A's messages are already published and their
   * events already emitted — a partial success, which is exactly what
   * the old per-group model also produced.
   */
  protected enqueueMessages = (
    messages: MessageEnvelope[],
    cb: ICallback,
  ): void => {
    if (!messages.length) return cb();

    const byGroup = new Map<string | null, MessageEnvelope[]>();
    for (const m of messages) {
      const gid = m.getConsumerGroupId();
      const bucket = byGroup.get(gid);
      if (bucket) bucket.push(m);
      else byGroup.set(gid, [m]);
    }

    const groups = [...byGroup.entries()];

    this.logger.debug(
      `Partitioned ${messages.length} due scheduled messages into ` +
        `${groups.length} group(s) for queue ` +
        `${this.queueParsedParams.queueParams.ns}:${this.queueParsedParams.queueParams.name}`,
    );

    async.eachOf(
      groups,
      ([groupId, groupMessages], _index, next) => {
        this.enqueueGroup(groupId, groupMessages, next);
      },
      cb,
    );
  };

  /**
   * Run the scheduled-publish script for one consumer group's batch of
   * due messages.
   *
   * `groupId` is the partition key derived from the messages themselves
   * — either `null` for POINT_TO_POINT, or the actual group ID for
   * PUB/SUB. It is **not** `this.queueParsedParams.groupId`, which is
   * always `null` under the coordinator.
   */
  private enqueueGroup = (
    groupId: string | null,
    messages: MessageEnvelope[],
    cb: ICallback,
  ): void => {
    withShared((redisClient, done) => {
      const {
        keyQueueProperties,
        keyQueuePending,
        keyQueuePriority,
        keyQueueScheduled,
        keyQueuePublished,
        keyQueueDeadLetter,
        keyQueueConsumerGroups,
      } = redisKeys.getQueueKeys(
        this.queueParsedParams.queueParams.ns,
        this.queueParsedParams.queueParams.name,
        groupId,
      );

      // Static keys that are the same for all messages in this group's
      // batch. The per-group derivation is what makes the script
      // correct: `keyQueuePending` and `keyQueuePriority` are the
      // pending storages of *this* group.
      const keys: string[] = [
        keyQueueProperties,
        keyQueuePending,
        keyQueuePublished,
        keyQueuePriority,
        keyQueueScheduled,
        keyQueueDeadLetter,
        keyQueueConsumerGroups,
      ];
      const argv: (string | number)[] = [
        // Queue Property Constants (1-8)
        EQueueProperty.QUEUE_TYPE,
        EQueueProperty.MESSAGES_COUNT,
        EQueueProperty.PENDING_MESSAGES_COUNT,
        EQueueProperty.SCHEDULED_MESSAGES_COUNT,
        EQueueProperty.DEAD_LETTERED_MESSAGES_COUNT,
        EQueueType.PRIORITY_QUEUE,
        EQueueType.LIFO_QUEUE,
        EQueueType.FIFO_QUEUE,

        // Queue Operational State Constants (9-14)
        EQueueProperty.OPERATIONAL_STATE,
        EQueueProperty.LOCK_ID,
        EQueueOperationalState.ACTIVE,
        EQueueOperationalState.PAUSED,
        EQueueOperationalState.STOPPED,
        EQueueOperationalState.LOCKED,

        // Message Status Constants (15-17)
        EMessagePropertyStatus.PENDING,
        EMessagePropertyStatus.SCHEDULED,
        EMessagePropertyStatus.DEAD_LETTERED,

        // Message Property Constants (18-40)
        EMessageProperty.ID,
        EMessageProperty.STATUS,
        EMessageProperty.MESSAGE,
        EMessageProperty.SCHEDULED_AT,
        EMessageProperty.PUBLISHED_AT,
        EMessageProperty.PROCESSING_STARTED_AT,
        EMessageProperty.DEAD_LETTERED_AT,
        EMessageProperty.ACKNOWLEDGED_AT,
        EMessageProperty.UNACKNOWLEDGED_AT,
        EMessageProperty.LAST_UNACKNOWLEDGED_AT,
        EMessageProperty.LAST_SCHEDULED_AT,
        EMessageProperty.REQUEUED_AT,
        EMessageProperty.REQUEUE_COUNT,
        EMessageProperty.LAST_REQUEUED_AT,
        EMessageProperty.LAST_RETRIED_ATTEMPT_AT,
        EMessageProperty.SCHEDULED_CRON_FIRED,
        EMessageProperty.ATTEMPTS,
        EMessageProperty.SCHEDULED_REPEAT_COUNT,
        EMessageProperty.EXPIRED,
        EMessageProperty.EFFECTIVE_SCHEDULED_DELAY,
        EMessageProperty.SCHEDULED_TIMES,
        EMessageProperty.SCHEDULED_MESSAGE_PARENT_ID,
        EMessageProperty.REQUEUED_MESSAGE_PARENT_ID,
        EMessageProperty.LAST_PROCESSED_AT,
      ];

      async.eachOf(
        messages,
        (msg, index, next) => {
          const messageId = msg.getId();
          this.logger.debug(
            `Processing message ${messageId} (${index + 1}/${messages.length}) ` +
              `for group ${groupId ?? '<point-to-point>'}`,
          );

          const ts = Date.now();
          const scheduledMessageId = msg.getId();
          const messageConsumerGroupId = msg.getConsumerGroupId();
          const { keyMessage: keyScheduledMessage } =
            redisKeys.getMessageKeys(scheduledMessageId);
          const nextScheduleTimestamp = msg.getNextScheduledTimestamp();
          const scheduledMessageState = msg.getMessageState();
          const messagePriority = msg.producibleMessage.getPriority() ?? '';
          const scheduledMessageCronFired = Number(
            scheduledMessageState.isScheduledCronFired(),
          );
          const scheduledMessageEffectiveScheduledDelay = Number(
            scheduledMessageState.getEffectiveScheduledDelay(),
          );
          const scheduledMessageRepeatCount =
            scheduledMessageState.getScheduledRepeatCount();

          let newMessageId = '';
          let newMessageJSON = '';
          let newMessagePublishedAt: string | number = '';
          let newKeyMessage = '';

          if (nextScheduleTimestamp) {
            // Repeating message: a new message is created and the
            // original is rescheduled.
            const newMessage = _fromMessage(msg);
            newMessage.producibleMessage.resetScheduledParams();
            const newMessageState = newMessage
              .getMessageState()
              .setPublishedAt(ts)
              .setScheduledMessageParentId(scheduledMessageId);
            newMessageId = newMessageState.getId();
            newKeyMessage = redisKeys.getMessageKeys(newMessageId).keyMessage;
            newMessageJSON = JSON.stringify(newMessage.toJSON());
            newMessagePublishedAt = ts;

            scheduledMessageState.setLastScheduledAt(ts).incrScheduledTimes();
          } else {
            // Simple scheduled message: the message is moved to the
            // pending queue.
            scheduledMessageState.setPublishedAt(ts);
          }

          const scheduledMessageScheduledTimes =
            scheduledMessageState.getScheduledTimes();
          const scheduledMessageLastScheduledAt =
            scheduledMessageState.getLastScheduledAt() ?? '';
          const scheduledMessagePublishedAt =
            scheduledMessageState.getPublishedAt() ?? '';

          // Dynamic keys for this message.
          keys.push(newKeyMessage, keyScheduledMessage);

          // Dynamic arguments for this message (14 parameters).
          // `consumerGroupId` is the per-message group, which equals
          // the partition key `groupId` for every message in this
          // batch — but we read it from the message itself as the
          // script expects, so the invariant is enforced by
          // construction, not by trust.
          argv.push(
            newMessageId,
            newMessageJSON,
            messagePriority,
            newMessagePublishedAt,
            scheduledMessageId,
            nextScheduleTimestamp,
            scheduledMessageLastScheduledAt,
            scheduledMessageScheduledTimes,
            scheduledMessagePublishedAt,
            scheduledMessageCronFired,
            scheduledMessageRepeatCount,
            scheduledMessageEffectiveScheduledDelay,
            messageConsumerGroupId ?? '',
            ts,
          );
          next();
        },
        (err) => {
          if (err) {
            this.logger.error(
              'Error during message processing for enqueue',
              err,
            );
            return done(err);
          }

          this.logger.debug(
            `Executing PUBLISH_SCHEDULED_MESSAGE script for ${messages.length} ` +
              `message(s) in group ${groupId ?? '<point-to-point>'}`,
          );

          redisClient.runScript(
            ERedisScriptName.PUBLISH_SCHEDULED,
            keys,
            argv,
            (err, reply) => {
              if (err) {
                this.logger.error(
                  'Error executing publish scheduled message script',
                  err,
                );
                return done(err);
              }

              // Script-level error string: no partial results, no
              // events fired.
              if (typeof reply === 'string') {
                if (reply.startsWith('PUBLISH_ERROR:')) {
                  const [, failedMessageId, errorCode] = reply.split(':');
                  this.logger.error(
                    `Failed to publish repeating message ${failedMessageId}: ${errorCode}`,
                  );
                  return done(
                    new PanicError({
                      message: `Failed to publish scheduled message: ${errorCode}`,
                    }),
                  );
                }

                this.logger.error(
                  `Script execution returned an error: ${reply}`,
                );
                return done(
                  new PanicError({
                    message: `PUBLISH_SCHEDULED_MESSAGE script failed: ${reply}`,
                  }),
                );
              }

              // Reply shape: { published_ids, dead_lettered_ids }.
              // ioredis may collapse an empty Lua table to `null` or
              // `[]`; normalize both slots defensively.
              if (!Array.isArray(reply) || reply.length !== 2) {
                this.logger.error(
                  `Script execution returned unexpected response: ${String(reply)}`,
                );
                return done(
                  new UnexpectedScriptReplyError({ metadata: { reply } }),
                );
              }

              const [rawPublished, rawDeadLettered]: unknown[] = reply;
              const publishedIds: string[] = Array.isArray(rawPublished)
                ? rawPublished
                : [];
              const deadLetteredIds: string[] = Array.isArray(rawDeadLettered)
                ? rawDeadLettered
                : [];

              const accounted = publishedIds.length + deadLetteredIds.length;
              if (accounted !== messages.length) {
                this.logger.warn(
                  `Script processed ${accounted}/${messages.length} scheduled messages ` +
                    `for group ${groupId ?? '<point-to-point>'} ` +
                    `(published=${publishedIds.length}, deadLettered=${deadLetteredIds.length}). ` +
                    `Some messages may have been deleted concurrently.`,
                );
              }

              if (deadLetteredIds.length > 0) {
                this.logger.warn(
                  `Dead-lettered ${deadLetteredIds.length} scheduled message(s) ` +
                    `for group ${groupId ?? '<point-to-point>'} because their target ` +
                    `consumer group no longer exists.`,
                );
              }

              if (publishedIds.length > 0) {
                this.logger.info(
                  `Successfully published ${publishedIds.length} scheduled message(s) ` +
                    `for group ${groupId ?? '<point-to-point>'}.`,
                );
              }

              // The per-event queue payload carries the per-group groupId,
              // not the coordinator's `null`. This preserves the payload
              // shape emitted by the old per-group workers.
              const eventQueue = {
                queueParams: this.queueParsedParams.queueParams,
                groupId,
              };

              for (const id of publishedIds) {
                EventMultiplexer.publish(
                  'scheduler.messagePublished',
                  id,
                  eventQueue,
                );
              }
              for (const id of deadLetteredIds) {
                EventMultiplexer.publish(
                  'scheduler.messageDeadLettered',
                  id,
                  eventQueue,
                );
              }

              done();
            },
          );
        },
      );
    }, cb);
  };

  work = (cb: ICallback): void => {
    async.waterfall(
      [this.fetchMessageIds, this.fetchMessages, this.enqueueMessages],
      (err) => {
        if (err) {
          this.logger.error(
            'Error in publish scheduled messages workflow',
            err,
          );
        }
        cb(err);
      },
    );
  };
}

export default PublishScheduledWorker;
