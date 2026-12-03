[RedisSMQ Common Library](../../../README.md) / [Docs](../../README.md) / [API Reference](../README.md) / ExponentialBackoff

# Class: ExponentialBackoff

## Extends

- `Backoff`

## Constructors

### Constructor

> **new ExponentialBackoff**(`logger`, `config?`): `ExponentialBackoff`

#### Parameters

##### logger

[`ILogger`](../interfaces/ILogger.md)

##### config?

[`IExponentialBackoffConfig`](../interfaces/IExponentialBackoffConfig.md) = `{}`

#### Returns

`ExponentialBackoff`

#### Overrides

`Backoff.constructor`

## Methods

### emit()

> **emit**\<`E`\>(`event`, ...`args`): `boolean`

#### Type Parameters

##### E

`E` _extends_ `string`

#### Parameters

##### event

`E`

##### args

...`any`[]

#### Returns

`boolean`

#### Inherited from

`Backoff.emit`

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

`Backoff.ensureIsOperational`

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

`Backoff.ensureIsOperational`

---

### execute()

> **execute**\<`TResult`\>(`task`, `callback`): `void`

Execute a task with backoff retry

#### Type Parameters

##### TResult

`TResult`

#### Parameters

##### task

(`cb`) => `void`

##### callback

[`ICallback`](../interfaces/ICallback.md)\<`TResult`\>

#### Returns

`void`

#### Inherited from

`Backoff.execute`

---

### getAttempts()

> **getAttempts**(): `number`

#### Returns

`number`

#### Inherited from

`Backoff.getAttempts`

---

### getConfig()

> **getConfig**(): [`IBackoffParsedConfig`](../type-aliases/IBackoffParsedConfig.md)

#### Returns

[`IBackoffParsedConfig`](../type-aliases/IBackoffParsedConfig.md)

#### Inherited from

`Backoff.getConfig`

---

### getId()

> **getId**(): `string`

Retrieves the unique identifier of the Runnable instance.

#### Returns

`string`

- The unique identifier of the Runnable instance.

#### Inherited from

`Backoff.getId`

---

### isDown()

> **isDown**(): `boolean`

Checks if the Runnable instance is currently down.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is down, `false` otherwise.

#### Inherited from

`Backoff.isDown`

---

### isGoingDown()

> **isGoingDown**(): `boolean`

Checks if the Runnable instance is currently going down.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is going down, `false` otherwise.

#### Inherited from

`Backoff.isGoingDown`

---

### isGoingUp()

> **isGoingUp**(): `boolean`

Checks if the Runnable instance is currently going up.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is going up, `false` otherwise.

#### Inherited from

`Backoff.isGoingUp`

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

`Backoff.isOperational`

---

### isRunning()

> **isRunning**(): `boolean`

Checks if the Runnable instance is currently running (fully up with no pending transitions).

#### Returns

`boolean`

- Returns `true` if the Runnable instance is fully up and running.

#### Inherited from

`Backoff.isRunning`

---

### isUp()

> **isUp**(): `boolean`

Checks if the Runnable instance is currently up.

#### Returns

`boolean`

- Returns `true` if the Runnable instance is up, `false` otherwise.

#### Inherited from

`Backoff.isUp`

---

### listenerCount()

> **listenerCount**\<`E`\>(`event`): `number`

#### Type Parameters

##### E

`E` _extends_ `string`

#### Parameters

##### event

`E`

#### Returns

`number`

#### Inherited from

`Backoff.listenerCount`

---

### on()

> **on**\<`E`\>(`event`, `listener`): `this`

#### Type Parameters

##### E

`E` _extends_ `string`

#### Parameters

##### event

`E`

##### listener

(...`args`) => `void`

#### Returns

`this`

#### Inherited from

`Backoff.on`

---

### once()

> **once**\<`E`\>(`event`, `listener`): `this`

#### Type Parameters

##### E

`E` _extends_ `string`

#### Parameters

##### event

`E`

##### listener

(...`args`) => `void`

#### Returns

`this`

#### Inherited from

`Backoff.once`

---

### removeAllListeners()

> **removeAllListeners**\<`E`\>(`event?`): `this`

#### Type Parameters

##### E

`E` _extends_ `string`

#### Parameters

##### event?

`Extract`\<`E`, `string`\>

#### Returns

`this`

#### Inherited from

`Backoff.removeAllListeners`

---

### removeListener()

> **removeListener**\<`E`\>(`event`, `listener`): `this`

#### Type Parameters

##### E

`E` _extends_ `string`

#### Parameters

##### event

`E`

##### listener

(...`args`) => `void`

#### Returns

`this`

#### Inherited from

`Backoff.removeListener`

---

### reset()

> **reset**(): `void`

Reset backoff state

#### Returns

`void`

#### Inherited from

`Backoff.reset`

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

##### Inherited from

`Backoff.run`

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

##### Inherited from

`Backoff.run`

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

`Backoff.shutdown`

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

`Backoff.shutdown`
