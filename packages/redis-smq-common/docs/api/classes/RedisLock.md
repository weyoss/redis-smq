[RedisSMQ Common Library](../../../README.md) / [Docs](../../README.md) / [API Reference](../README.md) / RedisLock

# Class: RedisLock

Distributed lock backed by Redis, implemented as a `Runnable`.

## Two-phase lifecycle

`acquireLock()` / `releaseLock()` drive the underlying `Runnable`
lifecycle (`DOWN → GOING_UP → UP → GOING_DOWN → DOWN`). `GOING_UP`
loads Lua scripts, runs the backoff (if enabled), and executes the
lock-acquisition `SET NX PX`. `GOING_DOWN` shuts down the backoff and
timer, releases the lock via Lua, then lets `Runnable` complete the
state transition.

## Rollback semantics

`Runnable`'s lifecycle rollback (on failure in `GOING_UP`) is one-way
— the state returns to `DOWN`, and a subsequent `run()` can retry.
Same asymmetry as `Lifecycle` itself: shutdown is not rollback-able.

## Listener ownership

The constructor registers a Redis `'error'` listener on the shared
`redisClient` — this is per-instance state that must be released
when the lock shuts down. `goingDown` removes it before `release`
runs, so late Redis errors during release-teardown don't re-enter
`handleError` on a half-torn-down lock.

## Extends

- [`Runnable`](Runnable.md)\<[`TLockerEvent`](../type-aliases/TLockerEvent.md)\>

## Constructors

### Constructor

> **new RedisLock**(`redisClient`, `logger`, `lockKey`, `ttl`, `retryOnFail?`, `autoExtend?`, `autoExtendInterval?`): `RedisLock`

#### Parameters

##### redisClient

[`IRedisClient`](../interfaces/IRedisClient.md)

##### logger

[`ILogger`](../interfaces/ILogger.md)

##### lockKey

`string`

##### ttl

`number`

##### retryOnFail?

`boolean` = `false`

##### autoExtend?

`boolean` = `false`

##### autoExtendInterval?

`number`

#### Returns

`RedisLock`

#### Overrides

`Runnable<TLockerEvent>.constructor`

## Methods

### acquireLock()

> **acquireLock**(`cb`): `void`

#### Parameters

##### cb

[`ICallback`](../interfaces/ICallback.md)

#### Returns

`void`

---

### emit()

> **emit**\<`E`\>(`event`, ...`args`): `boolean`

#### Type Parameters

##### E

`E` _extends_ keyof [`TLockerEvent`](../type-aliases/TLockerEvent.md)

#### Parameters

##### event

`E`

##### args

...`Parameters`\<[`TLockerEvent`](../type-aliases/TLockerEvent.md)\[`E`\]\>

#### Returns

`boolean`

#### Inherited from

[`Runnable`](Runnable.md).[`emit`](Runnable.md#emit)

---

### ensureIsOperational()

#### Call Signature

> **ensureIsOperational**(): `Promise`\<`void`\>

Ensures the Runnable instance is operational (starting up or fully running,
with no pending shutdown).

Same last-writer-wins rules as `run()`: a shutdown in progress queues this
callback until DOWN, then starts; a pending shutdown while going up is cancelled.

##### Returns

`Promise`\<`void`\>

##### Inherited from

[`Runnable`](Runnable.md).[`ensureIsOperational`](Runnable.md#ensureisoperational)

#### Call Signature

> **ensureIsOperational**(`cb`): `void`

Ensures the Runnable instance is operational (starting up or fully running,
with no pending shutdown).

Same last-writer-wins rules as `run()`: a shutdown in progress queues this
callback until DOWN, then starts; a pending shutdown while going up is cancelled.

##### Parameters

###### cb

[`ICallback`](../interfaces/ICallback.md)

##### Returns

`void`

##### Inherited from

[`Runnable`](Runnable.md).[`ensureIsOperational`](Runnable.md#ensureisoperational)

---

### extendLock()

> **extendLock**(`cb`): `void`

#### Parameters

##### cb

[`ICallback`](../interfaces/ICallback.md)

#### Returns

`void`

---

### getAutoExtendInterval()

> **getAutoExtendInterval**(): `number`

#### Returns

`number`

---

### getId()

> **getId**(): `string`

Retrieves the unique identifier of the Runnable instance.

#### Returns

`string`

- The unique identifier of the Runnable instance.

#### Inherited from

[`Runnable`](Runnable.md).[`getId`](Runnable.md#getid)

---

### getRetryAttempts()

> **getRetryAttempts**(): `number`

#### Returns

`number`

---

### isDown()

> **isDown**(): `boolean`

Checks if the Runnable instance is currently down.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is down, `false` otherwise.

#### Inherited from

[`Runnable`](Runnable.md).[`isDown`](Runnable.md#isdown)

---

### isGoingDown()

> **isGoingDown**(): `boolean`

Checks if the Runnable instance is currently going down.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is going down, `false` otherwise.

#### Inherited from

[`Runnable`](Runnable.md).[`isGoingDown`](Runnable.md#isgoingdown)

---

### isGoingUp()

> **isGoingUp**(): `boolean`

Checks if the Runnable instance is currently going up.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is going up, `false` otherwise.

#### Inherited from

[`Runnable`](Runnable.md).[`isGoingUp`](Runnable.md#isgoingup)

---

### isLocked()

> **isLocked**(): `boolean`

#### Returns

`boolean`

---

### isOperational()

> **isOperational**(): `boolean`

Checks if the Runnable is in an operational state where it can process work or start up.
Operational states:

- DOWN and GOING_UP (starting up)
- UP and not GOING_DOWN (fully operational)

Non-operational states:

- UP and GOING_DOWN (shutting down)
- DOWN and not GOING_UP (fully stopped)

#### Returns

`boolean`

#### Inherited from

[`Runnable`](Runnable.md).[`isOperational`](Runnable.md#isoperational)

---

### isReleased()

> **isReleased**(): `boolean`

#### Returns

`boolean`

---

### isRunning()

> **isRunning**(): `boolean`

Checks if the Runnable instance is currently running (fully up with no pending transitions).

#### Returns

`boolean`

- Returns `true` if the Runnable instance is fully up and running.

#### Inherited from

[`Runnable`](Runnable.md).[`isRunning`](Runnable.md#isrunning)

---

### isUp()

> **isUp**(): `boolean`

Checks if the Runnable instance is currently up.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is up, `false` otherwise.

#### Inherited from

[`Runnable`](Runnable.md).[`isUp`](Runnable.md#isup)

---

### listenerCount()

> **listenerCount**\<`E`\>(`event`): `number`

#### Type Parameters

##### E

`E` _extends_ keyof [`TLockerEvent`](../type-aliases/TLockerEvent.md)

#### Parameters

##### event

`E`

#### Returns

`number`

#### Inherited from

[`Runnable`](Runnable.md).[`listenerCount`](Runnable.md#listenercount)

---

### on()

> **on**\<`E`\>(`event`, `listener`): `this`

#### Type Parameters

##### E

`E` _extends_ keyof [`TLockerEvent`](../type-aliases/TLockerEvent.md)

#### Parameters

##### event

`E`

##### listener

[`TLockerEvent`](../type-aliases/TLockerEvent.md)\[`E`\]

#### Returns

`this`

#### Inherited from

[`Runnable`](Runnable.md).[`on`](Runnable.md#on)

---

### once()

> **once**\<`E`\>(`event`, `listener`): `this`

#### Type Parameters

##### E

`E` _extends_ keyof [`TLockerEvent`](../type-aliases/TLockerEvent.md)

#### Parameters

##### event

`E`

##### listener

[`TLockerEvent`](../type-aliases/TLockerEvent.md)\[`E`\]

#### Returns

`this`

#### Inherited from

[`Runnable`](Runnable.md).[`once`](Runnable.md#once)

---

### releaseLock()

> **releaseLock**(`cb`): `void`

#### Parameters

##### cb

[`ICallback`](../interfaces/ICallback.md)

#### Returns

`void`

---

### removeAllListeners()

> **removeAllListeners**\<`E`\>(`event?`): `this`

#### Type Parameters

##### E

`E` _extends_ keyof [`TLockerEvent`](../type-aliases/TLockerEvent.md)

#### Parameters

##### event?

`Extract`\<`E`, `string`\>

#### Returns

`this`

#### Inherited from

[`Runnable`](Runnable.md).[`removeAllListeners`](Runnable.md#removealllisteners)

---

### removeListener()

> **removeListener**\<`E`\>(`event`, `listener`): `this`

#### Type Parameters

##### E

`E` _extends_ keyof [`TLockerEvent`](../type-aliases/TLockerEvent.md)

#### Parameters

##### event

`E`

##### listener

[`TLockerEvent`](../type-aliases/TLockerEvent.md)\[`E`\]

#### Returns

`this`

#### Inherited from

[`Runnable`](Runnable.md).[`removeListener`](Runnable.md#removelistener)

---

### run()

#### Call Signature

> **run**(): `Promise`\<`void`\>

Initiates the Runnable instance's execution.

This method starts the Runnable instance by executing all tasks defined in the `goingUp()` hook.
The startup sequence is executed in series, and each task's completion is awaited before proceeding.

**State Transitions:**

- If the instance is already running and shutdown is not pending, the callback is called immediately.
- If the instance is going up, the callback is queued. A pending shutdown is cancelled (last call wins).
- If the instance is going down, the callback is queued and startup begins after shutdown commits to DOWN.
- If the instance is down, the startup process begins.

**Error Handling:**

- If any task in the startup sequence fails, the startup is aborted and the error is propagated.
- If `forceShutdownOnError` is `true` (default), the instance will automatically begin shutdown after a startup error.
- `handleError` during startup rollbacks immediately; it does not wait for UP.

##### Returns

`Promise`\<`void`\>

- Returns a Promise if no callback is provided, otherwise returns void.

##### Overrides

[`Runnable`](Runnable.md).[`run`](Runnable.md#run)

#### Call Signature

> **run**(`cb`): `void`

Initiates the Runnable instance's execution.

This method starts the Runnable instance by executing all tasks defined in the `goingUp()` hook.
The startup sequence is executed in series, and each task's completion is awaited before proceeding.

**State Transitions:**

- If the instance is already running and shutdown is not pending, the callback is called immediately.
- If the instance is going up, the callback is queued. A pending shutdown is cancelled (last call wins).
- If the instance is going down, the callback is queued and startup begins after shutdown commits to DOWN.
- If the instance is down, the startup process begins.

**Error Handling:**

- If any task in the startup sequence fails, the startup is aborted and the error is propagated.
- If `forceShutdownOnError` is `true` (default), the instance will automatically begin shutdown after a startup error.
- `handleError` during startup rollbacks immediately; it does not wait for UP.

##### Parameters

###### cb

[`ICallback`](../interfaces/ICallback.md)

Optional callback function to be called when the startup process completes.

##### Returns

`void`

- Returns a Promise if no callback is provided, otherwise returns void.

##### Overrides

[`Runnable`](Runnable.md).[`run`](Runnable.md#run)

---

### shutdown()

#### Call Signature

> **shutdown**(): `Promise`\<`void`\>

Performs a graceful shutdown of the Runnable instance.

**State Transitions:**

- **If starting up (`isGoingUp()`)**: startup is allowed to finish (commit to UP),
  then shutdown starts. Pending `run()` callbacks resolve once UP is reached.
  A later `run()` while still going up cancels this pending shutdown (last call wins).
- **If fully running**: transition to going down and execute shutdown tasks.
- **If already going down**: callbacks are queued; a pending restart is cancelled.
- **If not operational**: success immediately (already down).

Errors in shutdown tasks are logged; the instance still commits to down.

##### Returns

`Promise`\<`void`\>

##### Inherited from

[`Runnable`](Runnable.md).[`shutdown`](Runnable.md#shutdown)

#### Call Signature

> **shutdown**(`cb`): `void`

Performs a graceful shutdown of the Runnable instance.

**State Transitions:**

- **If starting up (`isGoingUp()`)**: startup is allowed to finish (commit to UP),
  then shutdown starts. Pending `run()` callbacks resolve once UP is reached.
  A later `run()` while still going up cancels this pending shutdown (last call wins).
- **If fully running**: transition to going down and execute shutdown tasks.
- **If already going down**: callbacks are queued; a pending restart is cancelled.
- **If not operational**: success immediately (already down).

Errors in shutdown tasks are logged; the instance still commits to down.

##### Parameters

###### cb

[`ICallback`](../interfaces/ICallback.md)

##### Returns

`void`

##### Inherited from

[`Runnable`](Runnable.md).[`shutdown`](Runnable.md#shutdown)
