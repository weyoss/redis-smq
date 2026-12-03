[RedisSMQ Common Library](../../../README.md) / [Docs](../../README.md) / [API Reference](../README.md) / Runnable

# Abstract Class: Runnable\<Event\>

A robust base class for long-running components/services with explicit lifecycle management.

Features:

- `goingUp()` / `goingDown()` hooks returning callback-based tasks (executed in series)
- Safe concurrent `run()` / `shutdown()` / `ensureIsOperational()` calls
- Explicit opposite transitions wait for the in-flight transition to commit, then reverse
  (last call wins). `handleError` during startup aborts instead of waiting for UP.

## Extends

- [`EventEmitter`](EventEmitter.md)\<`Event`\>

## Extended by

- [`EventBus`](EventBus.md)
- [`RedisLock`](RedisLock.md)
- [`Timer`](Timer.md)
- [`WorkerCluster`](WorkerCluster.md)
- [`Heartbeat`](Heartbeat.md)

## Type Parameters

### Event

`Event` _extends_ [`TEventEmitterEvent`](../type-aliases/TEventEmitterEvent.md) = [`TEventEmitterEvent`](../type-aliases/TEventEmitterEvent.md)

The type of events that the Runnable class can emit.

## Methods

### emit()

> **emit**\<`E`\>(`event`, ...`args`): `boolean`

#### Type Parameters

##### E

`E` _extends_ `string` \| `number` \| `symbol`

#### Parameters

##### event

`E`

##### args

...`Parameters`\<`Event`\[`E`\]\>

#### Returns

`boolean`

#### Inherited from

[`EventEmitter`](EventEmitter.md).[`emit`](EventEmitter.md#emit)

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

---

### getId()

> **getId**(): `string`

Retrieves the unique identifier of the Runnable instance.

#### Returns

`string`

- The unique identifier of the Runnable instance.

---

### isDown()

> **isDown**(): `boolean`

Checks if the Runnable instance is currently down.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is down, `false` otherwise.

---

### isGoingDown()

> **isGoingDown**(): `boolean`

Checks if the Runnable instance is currently going down.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is going down, `false` otherwise.

---

### isGoingUp()

> **isGoingUp**(): `boolean`

Checks if the Runnable instance is currently going up.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is going up, `false` otherwise.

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

---

### isRunning()

> **isRunning**(): `boolean`

Checks if the Runnable instance is currently running (fully up with no pending transitions).

#### Returns

`boolean`

- Returns `true` if the Runnable instance is fully up and running.

---

### isUp()

> **isUp**(): `boolean`

Checks if the Runnable instance is currently up.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is up, `false` otherwise.

---

### listenerCount()

> **listenerCount**\<`E`\>(`event`): `number`

#### Type Parameters

##### E

`E` _extends_ `string` \| `number` \| `symbol`

#### Parameters

##### event

`E`

#### Returns

`number`

#### Inherited from

[`EventEmitter`](EventEmitter.md).[`listenerCount`](EventEmitter.md#listenercount)

---

### on()

> **on**\<`E`\>(`event`, `listener`): `this`

#### Type Parameters

##### E

`E` _extends_ `string` \| `number` \| `symbol`

#### Parameters

##### event

`E`

##### listener

`Event`\[`E`\]

#### Returns

`this`

#### Inherited from

[`EventEmitter`](EventEmitter.md).[`on`](EventEmitter.md#on)

---

### once()

> **once**\<`E`\>(`event`, `listener`): `this`

#### Type Parameters

##### E

`E` _extends_ `string` \| `number` \| `symbol`

#### Parameters

##### event

`E`

##### listener

`Event`\[`E`\]

#### Returns

`this`

#### Inherited from

[`EventEmitter`](EventEmitter.md).[`once`](EventEmitter.md#once)

---

### removeAllListeners()

> **removeAllListeners**\<`E`\>(`event?`): `this`

#### Type Parameters

##### E

`E` _extends_ `string` \| `number` \| `symbol`

#### Parameters

##### event?

`Extract`\<`E`, `string`\>

#### Returns

`this`

#### Inherited from

[`EventEmitter`](EventEmitter.md).[`removeAllListeners`](EventEmitter.md#removealllisteners)

---

### removeListener()

> **removeListener**\<`E`\>(`event`, `listener`): `this`

#### Type Parameters

##### E

`E` _extends_ `string` \| `number` \| `symbol`

#### Parameters

##### event

`E`

##### listener

`Event`\[`E`\]

#### Returns

`this`

#### Inherited from

[`EventEmitter`](EventEmitter.md).[`removeListener`](EventEmitter.md#removelistener)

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
