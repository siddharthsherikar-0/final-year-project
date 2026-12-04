/**
 * Minimal, deterministic IndexedDB fake for project-storage tests.
 *
 * It implements only the surface `projectStore` uses (open/upgrade, one object
 * store, get/put/delete/clear/getAll, transaction completion/abort). Transactions
 * on the same database are serialized in creation order, matching the ordering
 * guarantee that makes the atomic revision check meaningful in a real browser.
 */

function toError(error: unknown, fallback: string): Error {
  return error instanceof Error ? error : new Error(fallback);
}

function cloneValue<T>(value: T): T {
  if (value === undefined) return value;
  return structuredClone(value);
}

const DELETED = Symbol('deleted');

class FakeRequest<T> {
  result: T | undefined;
  error: Error | null = null;
  onsuccess: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  succeed(value: T): void {
    this.result = value;
    this.onsuccess?.(new Event('success'));
  }

  fail(error: unknown): void {
    this.error = toError(error, 'Request failed');
    this.onerror?.(new Event('error'));
  }
}

interface FakeOperation {
  request: FakeRequest<unknown>;
  run: () => unknown;
}

class FakeObjectStore {
  constructor(private readonly transaction: FakeTransaction) {}

  get(key: IDBValidKey): FakeRequest<unknown> {
    return this.transaction.enqueue(() => this.transaction.read(String(key)));
  }

  put(value: unknown): FakeRequest<string> {
    return this.transaction.enqueue(() => {
      const key = String((value as { id?: unknown }).id ?? '');
      this.transaction.write(key, value);
      return key;
    });
  }

  delete(key: IDBValidKey): FakeRequest<undefined> {
    return this.transaction.enqueue(() => {
      this.transaction.remove(String(key));
      return undefined;
    });
  }

  clear(): FakeRequest<undefined> {
    return this.transaction.enqueue(() => {
      this.transaction.clearAll();
      return undefined;
    });
  }

  getAll(): FakeRequest<unknown[]> {
    return this.transaction.enqueue(() => this.transaction.readAll());
  }
}

class FakeTransaction {
  oncomplete: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onerror: (() => void) | null = null;
  error: Error | null = null;

  private active = false;
  private readonly operations: FakeOperation[] = [];
  private readonly writes = new Map<string, unknown>();
  private cleared = false;
  private done: (() => void) | null = null;

  constructor(
    private readonly database: FakeDatabase,
    private readonly data: Map<string, unknown>,
    private readonly mode: IDBTransactionMode,
  ) {}

  objectStore(name: string): IDBObjectStore {
    if (!this.database.stores.has(name)) {
      throw new Error(`Unknown object store "${name}"`);
    }
    return new FakeObjectStore(this) as unknown as IDBObjectStore;
  }

  read(key: string): unknown {
    if (this.writes.has(key)) {
      const value = this.writes.get(key);
      return value === DELETED ? undefined : cloneValue(value);
    }
    return this.cleared ? undefined : cloneValue(this.data.get(key));
  }

  write(key: string, value: unknown): void {
    this.writes.set(key, cloneValue(value));
  }

  remove(key: string): void {
    this.writes.set(key, DELETED);
  }

  clearAll(): void {
    this.cleared = true;
    this.writes.clear();
  }

  readAll(): unknown[] {
    const visible = new Map<string, unknown>();
    if (!this.cleared) {
      for (const [key, value] of this.data) visible.set(key, value);
    }
    for (const [key, value] of this.writes) {
      if (value === DELETED) visible.delete(key);
      else visible.set(key, value);
    }
    return [...visible.values()].map((value) => cloneValue(value));
  }

  enqueue<T>(run: () => T): FakeRequest<T> {
    const request = new FakeRequest<T>();
    this.operations.push({
      request: request as FakeRequest<unknown>,
      run,
    });
    return request;
  }

  start(done: () => void): void {
    this.done = done;
    this.active = true;
    queueMicrotask(() => this.step());
  }

  abort(error?: unknown): void {
    if (!this.active) return;
    this.active = false;
    if (error !== undefined) {
      this.error = toError(error, 'Transaction aborted');
    }
    const notifyError = error !== undefined;
    queueMicrotask(() => {
      if (notifyError) this.onerror?.();
      this.onabort?.();
      this.finishRun();
    });
  }

  private step(): void {
    if (!this.active) return;

    const operation = this.operations.shift();
    if (!operation) {
      queueMicrotask(() => this.complete());
      return;
    }

    queueMicrotask(() => {
      if (!this.active) return;

      try {
        operation.request.succeed(operation.run());
      } catch (error) {
        operation.request.fail(error);
        this.abort(error);
        return;
      }

      if (!this.active) return;
      if (this.operations.length > 0) this.step();
      else queueMicrotask(() => this.complete());
    });
  }

  private complete(): void {
    if (!this.active) return;

    if (
      this.mode === 'readwrite' &&
      this.database.abortNextWriteAfterRequest
    ) {
      this.database.abortNextWriteAfterRequest = false;
      this.abort(new Error('Transaction aborted after request success'));
      return;
    }

    this.applyWrites();
    this.active = false;
    queueMicrotask(() => {
      this.oncomplete?.();
      this.finishRun();
    });
  }

  /** Applies staged writes only when the transaction actually completes. */
  private applyWrites(): void {
    if (this.mode !== 'readwrite') return;
    if (this.cleared) this.data.clear();
    for (const [key, value] of this.writes) {
      if (value === DELETED) this.data.delete(key);
      else this.data.set(key, cloneValue(value));
    }
  }

  private finishRun(): void {
    const done = this.done;
    this.done = null;
    done?.();
  }
}

class FakeOpenRequest {
  result!: FakeDatabase;
  error: Error | null = null;
  onupgradeneeded: ((event: Event) => void) | null = null;
  onsuccess: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onblocked: ((event: Event) => void) | null = null;
}

export class FakeDatabase {
  readonly stores = new Map<string, Map<string, unknown>>();

  readonly objectStoreNames = {
    contains: (name: string): boolean => this.stores.has(name),
  };

  /** When true, the next read/write transaction is not started until released. */
  holdNextWrite = false;
  /** Set by holdNextWrite; the test can inspect it before release. */
  heldTransaction: FakeTransaction | null = null;
  /** Aborts the next write after every request succeeds but before completion. */
  abortNextWriteAfterRequest = false;

  private queue: FakeTransaction[] = [];
  private running: FakeTransaction | null = null;

  createObjectStore(name: string): IDBObjectStore {
    this.stores.set(name, new Map());
    const index = {
      name: '',
      keyPath: '',
      unique: false,
      multiEntry: false,
    } as unknown as IDBIndex;
    return {
      createIndex: () => index,
    } as unknown as IDBObjectStore;
  }

  transaction(storeNames: string | string[], mode: IDBTransactionMode): IDBTransaction {
    const name = Array.isArray(storeNames) ? storeNames[0] : storeNames;
    const data = this.stores.get(name ?? '');
    if (!data) throw new Error(`Unknown object store "${name ?? ''}"`);

    const transaction = new FakeTransaction(this, data, mode);
    if (mode === 'readwrite' && this.holdNextWrite) {
      this.holdNextWrite = false;
      this.heldTransaction = transaction;
      return transaction as unknown as IDBTransaction;
    }

    this.queue.push(transaction);
    this.pump();
    return transaction as unknown as IDBTransaction;
  }

  releaseHeld(): void {
    const transaction = this.heldTransaction;
    if (!transaction) return;
    this.heldTransaction = null;
    this.queue.unshift(transaction);
    this.pump();
  }

  reset(): void {
    for (const data of this.stores.values()) data.clear();
    this.queue = [];
    this.running = null;
    this.heldTransaction = null;
    this.holdNextWrite = false;
    this.abortNextWriteAfterRequest = false;
  }

  private pump(): void {
    if (this.running) return;
    const transaction = this.queue.shift();
    if (!transaction) return;

    this.running = transaction;
    transaction.start(() => {
      if (this.running === transaction) this.running = null;
      this.pump();
    });
  }
}

export class FakeIndexedDB {
  private readonly databases = new Map<string, FakeDatabase>();
  private lastDatabase: FakeDatabase | null = null;

  get database(): FakeDatabase {
    if (!this.lastDatabase) throw new Error('Database has not been opened yet');
    return this.lastDatabase;
  }

  open(name: string): IDBOpenDBRequest {
    const request = new FakeOpenRequest();

    queueMicrotask(() => {
      let database = this.databases.get(name);
      const isNew = !database;
      if (!database) {
        database = new FakeDatabase();
        this.databases.set(name, database);
      }
      this.lastDatabase = database;
      request.result = database;

      if (isNew) request.onupgradeneeded?.(new Event('upgradeneeded'));
      request.onsuccess?.(new Event('success'));
    });

    return request as unknown as IDBOpenDBRequest;
  }

  reset(): void {
    for (const database of this.databases.values()) database.reset();
    this.lastDatabase?.reset();
  }
}
