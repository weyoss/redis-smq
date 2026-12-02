/*
 * Copyright (c)
 * Weyoss <weyoss@outlook.com>
 * https://github.com/weyoss
 *
 * This source code is licensed under the MIT license found in the LICENSE file
 * in the root directory of this source tree.
 */

import { v4 as uuid } from 'uuid';
import { async } from '../async/index.js';
import { ICallback } from '../async/index.js';
import { OperationAbortedError } from '../errors/index.js';
import { EventEmitter, TEventEmitterEvent } from '../event/index.js';
import { Lifecycle } from '../lifecycle/index.js';
import { ILogger } from '../logger/index.js';
import { withOptionalCallback } from '../async/with-optional-callback.js';

/**
 * A robust base class for long-running components/services with explicit lifecycle management.
 *
 * Features:
 * - `goingUp()` / `goingDown()` hooks returning callback-based tasks (executed in series)
 * - Safe concurrent `run()` / `shutdown()` / `ensureIsOperational()` calls
 * - Explicit opposite transitions wait for the in-flight transition to commit, then reverse
 *   (last call wins). `handleError` during startup aborts instead of waiting for UP.
 *
 * @template Event - The type of events that the Runnable class can emit.
 *
 * @extends EventEmitter<Event>
 */
export abstract class Runnable<
  Event extends TEventEmitterEvent = TEventEmitterEvent,
> extends EventEmitter<Event> {
  protected readonly id: string;
  protected readonly lifecycle: Lifecycle;
  protected readonly forceShutdownOnError: boolean;

  protected abstract readonly logger: ILogger;

  /** Callbacks waiting for the Runnable to become fully up */
  private waitingForUpCallbacks: ICallback<void>[] = [];
  /** Callbacks waiting for the Runnable to finish shutting down */
  private waitingForDownCallbacks: ICallback<void>[] = [];

  /** shutdown() arrived while going up — run it after UP is committed */
  private pendingShutdown = false;
  /** run() arrived while going down — run it after DOWN is committed */
  private pendingRun = false;

  protected constructor(forceShutdownOnError = true) {
    super();
    this.id = uuid();
    this.lifecycle = new Lifecycle();
    this.forceShutdownOnError = forceShutdownOnError;
  }

  /**
   * Returns an array of tasks to be executed when the Runnable instance is going up.
   *
   * @returns {Array<(cb: ICallback<void>) => void>} - An array of tasks. Each task is a function that takes a callback function as a parameter.
   * The callback function should be called when the task is completed.
   * If an error occurs during the task execution, the callback function should be called with the error as the first parameter.
   * If the task execution is successful, the callback function should be called with no arguments.
   *
   * By default, this method returns an empty array. Subclasses can override this method to define their own tasks.
   */
  protected goingUp(): Array<(cb: ICallback<void>) => void> {
    this.logger.debug(`Going up`);
    return [];
  }

  /**
   * Returns an array of tasks to be executed when the Runnable instance is going down.
   *
   * @returns {Array<(cb: ICallback<void>) => void>} - An array of tasks. Each task is a function that takes a callback function as a parameter.
   * The callback function should be called when the task is completed.
   * If an error occurs during the task execution, the callback function should be called with the error as the first parameter.
   * If the task execution is successful, the callback function should be called with no arguments.
   *
   * By default, this method returns an empty array. Subclasses can override this method to define their own tasks.
   */
  protected goingDown(): Array<(cb: ICallback<void>) => void> {
    this.logger.debug(`Going down`);
    return [];
  }

  /**
   * Marks the Runnable instance as up
   */
  protected finalizeUp(): void {
    if (!this.lifecycle.commit()) {
      const err = new Error('Failed to commit "up" state');
      this.pendingRun = false;
      this.lifecycle.rollback();
      this.flushWaitingForUp(err);
      this.pendingShutdown = false;
      this.executeGoingDownTasks();
      return;
    }

    this.pendingRun = false;

    if (this.pendingShutdown) {
      this.pendingShutdown = false;
      this.flushWaitingForUp();
      this.logger.debug(`Up and running`);

      if (!this.lifecycle.goingDown()) {
        this.flushWaitingForDown(
          new Error('Cannot initiate shutdown – invalid state transition'),
        );
        return;
      }
      this.executeGoingDownTasks();
      return;
    }

    this.flushWaitingForUp();
    this.logger.debug(`Up and running`);
  }

  /**
   * Marks the Runnable instance as down.
   */
  protected finalizeDown(): void {
    this.lifecycle.commit(); // safe / idempotent
    this.pendingShutdown = false;
    this.flushWaitingForDown();
    this.logger.debug(`Completely shut down`);

    if (this.pendingRun) {
      this.pendingRun = false;
      if (!this.lifecycle.goingUp()) {
        this.flushWaitingForUp(
          new Error('Cannot initiate startup – invalid state transition'),
        );
        return;
      }
      this.executeGoingUpTasks();
      return;
    }

    this.flushWaitingForUp(new Error('Runnable has been shut down'));
  }

  /**
   * Handles errors that occur within the Runnable instance.
   *
   * - Going up: abort startup (rollback). Do not wait for UP. Fail pending
   *   `run()` callbacks with `OperationAbortedError`, then run going-down
   *   hooks once. Do not call `shutdown()` — that would wait-for-UP.
   * - Up and running: request shutdown.
   * - Going down / down: ignore.
   */
  protected handleError(err: unknown): void {
    if (!this.isOperational()) return;

    this.logger.error(err);

    if (this.isGoingUp()) {
      this.pendingShutdown = false;
      this.pendingRun = false;
      this.lifecycle.rollback();
      const abort =
        err instanceof Error
          ? new OperationAbortedError({ message: err.message })
          : new OperationAbortedError({ message: 'Startup aborted' });
      this.flushWaitingForUp(abort);
      this.executeGoingDownTasks();
      return;
    }

    this.shutdown(() => void 0);
  }

  private flushWaitingForUp(error?: Error | null): void {
    const callbacks = this.waitingForUpCallbacks;
    this.waitingForUpCallbacks = [];

    for (const cb of callbacks) {
      try {
        cb(error ?? null);
      } catch (e) {
        this.logger.error('Error in waitingForUp callback:', e);
      }
    }
  }

  private flushWaitingForDown(error?: Error | null): void {
    const callbacks = this.waitingForDownCallbacks;
    this.waitingForDownCallbacks = [];

    for (const cb of callbacks) {
      try {
        cb(error ?? null);
      } catch (e) {
        this.logger.error('Error in waitingForDown callback:', e);
      }
    }
  }

  protected executeGoingUpTasks(): void {
    const tasks = this.goingUp().map((task) => (taskCb: ICallback<void>) => {
      if (!this.isGoingUp()) {
        return taskCb(
          new OperationAbortedError({ message: 'Startup aborted' }),
        );
      }

      task((err) => {
        if (!this.isGoingUp()) {
          taskCb(
            new OperationAbortedError({
              message: 'Startup aborted by shutdown',
            }),
          );
        } else {
          taskCb(err);
        }
      });
    });

    async.series(tasks, (err) => {
      // Rollback / handleError already settled run callbacks and started
      // teardown. Do not flush or executeGoingDownTasks a second time.
      if (!this.isGoingUp()) return;

      if (err) {
        this.lifecycle.rollback();
        this.pendingRun = false;
        this.flushWaitingForUp(err);
        if (this.forceShutdownOnError || this.pendingShutdown) {
          this.pendingShutdown = false;
          this.executeGoingDownTasks();
        }
        return;
      }

      this.finalizeUp();
    });
  }

  protected executeGoingDownTasks(): void {
    async.series(this.goingDown(), (taskErr) => {
      if (taskErr) {
        this.logger.error('Error in goingDown tasks:', taskErr);
      }
      this.finalizeDown();
    });
  }

  /**
   * Checks if the Runnable is in an operational state where it can process work or start up.
   * Operational states:
   * - DOWN and GOING_UP (starting up)
   * - UP and not GOING_DOWN (fully operational)
   *
   * Non-operational states:
   * - UP and GOING_DOWN (shutting down)
   * - DOWN and not GOING_UP (fully stopped)
   */
  isOperational(): boolean {
    return this.isGoingUp() || (this.isUp() && !this.isGoingDown());
  }

  /**
   * Checks if the Runnable instance is currently running (fully up with no pending transitions).
   *
   * @returns {boolean} - Returns `true` if the Runnable instance is fully up and running.
   */
  isRunning(): boolean {
    return this.lifecycle.isRunning();
  }

  /**
   * Checks if the Runnable instance is currently going up.
   *
   * @returns {boolean} - Returns `true` if the Runnable instance is going up, `false` otherwise.
   */
  isGoingUp(): boolean {
    return this.lifecycle.isGoingUp();
  }

  /**
   * Checks if the Runnable instance is currently going down.
   *
   * @returns {boolean} - Returns `true` if the Runnable instance is going down, `false` otherwise.
   */
  isGoingDown(): boolean {
    return this.lifecycle.isGoingDown();
  }

  /**
   * Checks if the Runnable instance is currently up.
   *
   * @returns {boolean} - Returns `true` if the Runnable instance is up, `false` otherwise.
   */
  isUp(): boolean {
    return this.lifecycle.isUp();
  }

  /**
   * Checks if the Runnable instance is currently down.
   *
   * @returns {boolean} - Returns `true` if the Runnable instance is down, `false` otherwise.
   */
  isDown(): boolean {
    return this.lifecycle.isDown();
  }

  /**
   * Initiates the Runnable instance's execution.
   *
   * This method starts the Runnable instance by executing all tasks defined in the `goingUp()` hook.
   * The startup sequence is executed in series, and each task's completion is awaited before proceeding.
   *
   * **State Transitions:**
   * - If the instance is already running and shutdown is not pending, the callback is called immediately.
   * - If the instance is going up, the callback is queued. A pending shutdown is cancelled (last call wins).
   * - If the instance is going down, the callback is queued and startup begins after shutdown commits to DOWN.
   * - If the instance is down, the startup process begins.
   *
   * **Error Handling:**
   * - If any task in the startup sequence fails, the startup is aborted and the error is propagated.
   * - If `forceShutdownOnError` is `true` (default), the instance will automatically begin shutdown after a startup error.
   * - `handleError` during startup rollbacks immediately; it does not wait for UP.
   *
   * @param {ICallback<void>} [cb] - Optional callback function to be called when the startup process completes.
   * @returns {Promise<void> | void} - Returns a Promise if no callback is provided, otherwise returns void.
   */
  run(): Promise<void>;
  run(cb: ICallback): void;
  run(cb?: ICallback): Promise<void> | void {
    return withOptionalCallback(cb, (callback) => {
      if (this.isRunning()) {
        this.pendingShutdown = false;
        return callback(null);
      }

      if (this.isGoingUp()) {
        this.pendingShutdown = false;
        this.waitingForUpCallbacks.push(callback);
        return;
      }

      if (this.isGoingDown()) {
        this.pendingRun = true;
        this.waitingForUpCallbacks.push(callback);
        return;
      }

      if (!this.lifecycle.goingUp()) {
        return callback(
          new Error('Cannot initiate startup – invalid state transition'),
        );
      }

      this.waitingForUpCallbacks.push(callback);
      this.executeGoingUpTasks();
    });
  }

  /**
   * Performs a graceful shutdown of the Runnable instance.
   *
   * **State Transitions:**
   * - **If starting up (`isGoingUp()`)**: startup is allowed to finish (commit to UP),
   *   then shutdown starts. Pending `run()` callbacks resolve once UP is reached.
   *   A later `run()` while still going up cancels this pending shutdown (last call wins).
   * - **If fully running**: transition to going down and execute shutdown tasks.
   * - **If already going down**: callbacks are queued; a pending restart is cancelled.
   * - **If not operational**: success immediately (already down).
   *
   * Errors in shutdown tasks are logged; the instance still commits to down.
   */
  shutdown(): Promise<void>;
  shutdown(cb: ICallback): void;
  shutdown(cb?: ICallback): Promise<void> | void {
    return withOptionalCallback(cb, (callback) => {
      this.waitingForDownCallbacks.push(callback);

      if (this.isGoingDown()) {
        this.pendingRun = false;
        return;
      }

      if (this.isGoingUp()) {
        this.pendingShutdown = true;
        return;
      }

      if (!this.isOperational()) {
        this.flushWaitingForDown();
        return;
      }

      if (!this.lifecycle.goingDown()) {
        this.flushWaitingForDown(
          new Error('Cannot initiate shutdown – invalid state transition'),
        );
        return;
      }

      this.executeGoingDownTasks();
    });
  }

  /**
   * Ensures the Runnable instance is operational (starting up or fully running,
   * with no pending shutdown).
   *
   * Same last-writer-wins rules as `run()`: a shutdown in progress queues this
   * callback until DOWN, then starts; a pending shutdown while going up is cancelled.
   */
  ensureIsOperational(): Promise<void>;
  ensureIsOperational(cb: ICallback): void;
  ensureIsOperational(cb?: ICallback): Promise<void> | void {
    return withOptionalCallback(cb, (callback) => {
      if (this.isRunning() && !this.pendingShutdown) {
        return callback(null);
      }
      this.run(callback);
    });
  }

  /**
   * Retrieves the unique identifier of the Runnable instance.
   *
   * @returns {string} - The unique identifier of the Runnable instance.
   */
  getId(): string {
    return this.id;
  }
}
