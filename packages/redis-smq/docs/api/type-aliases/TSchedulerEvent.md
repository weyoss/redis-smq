[RedisSMQ](../../../README.md) / [Documentation](../../README.md) / [API Reference](../README.md) / TSchedulerEvent

# Type Alias: TSchedulerEvent

> **TSchedulerEvent** = `object`

Scheduler events.

Emitted by the background scheduler worker (`PublishScheduledWorker`)
that fires due scheduled messages. A scheduled message that is
delivered to a pending queue is a _scheduled-message firing_, not a
producer-driven publish, and subscribers that need to distinguish the
two read this event instead of `producer.messagePublished`.

The scheduler is not a `Producer` — it runs inside the background-job
cluster, not in a caller-created `Producer` instance. Its identity
(`schedulerId`) is the worker's `Runnable` ID, which is stable for
the worker's lifetime.

## Properties

### scheduler.messageDeadLettered

> **scheduler.messageDeadLettered**: (`messageId`, `queue`) => `void`

A scheduled message was dead-lettered instead of delivered.

Fires when the background scheduled-message worker decides not to
move a due scheduled message into a pending queue. Today the only
reason is that the message's target consumer group had been
deleted between produce time and fire time. The message is moved
to the dead-letter list instead of being delivered.

The cause is not currently included in the payload — the
scheduler path does not write a `deadLetterCause` to the message
hash, so there is nothing to carry. A `deadLetterCause` parameter
will be added when the scheduler gains additional dead-letter
reasons and the cause is persisted on the message. Until then, a
subscriber can distinguish scheduler-driven dead-letters from
consumer-driven ones by which event fires: this one has a
`schedulerId`, `consumer.messageDeadLettered` has a `consumerId`,
and the two are never the same string.

#### Parameters

##### messageId

`string`

The dead-lettered message's ID. For a repeating
scheduled message, this is the ID of the still-scheduled
original, not the ID of a clone. A clone is only created for a
successful firing, and there is no successful firing here.

##### queue

[`IQueueParsedParams`](../interfaces/IQueueParsedParams.md)

The destination queue.

#### Returns

`void`

---

### scheduler.messagePublished

> **scheduler.messagePublished**: (`messageId`, `queue`) => `void`

A scheduled message was delivered to a pending queue.

Fires once per message that the scheduled-message worker moved
from the scheduled set into a pending queue. Unlike
`producer.messagePublished`, this event fires only for
scheduled-message firings — a message published through a
`Producer` instance never produces a `scheduler.messagePublished`
event, and a scheduled-message firing never produces a
`producer.messagePublished` event.

#### Parameters

##### messageId

`string`

The fired message's ID. For a repeating
scheduled message, this is the ID of the _clone_ the worker just
created, not the ID of the still-scheduled original. The clone's
`scheduledMessageParentId` points back at the original.

##### queue

[`IQueueParsedParams`](../interfaces/IQueueParsedParams.md)

The destination queue the message was delivered
to, including the effective consumer group ID (a PUB/SUB queue
with multiple groups produces one event per group, each with its
own `messageId`).

#### Returns

`void`
