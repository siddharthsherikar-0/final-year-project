import type { ProjectDocument } from './projectFormat';

/**
 * Browser-local project storage.
 *
 * ================================ WHY INDEXEDDB, NOT localStorage ================================
 * `localStorage` is a string store with a ~5 MB budget shared across the whole
 * origin. A single 4K PNG exceeds that before any of the other projects in this
 * origin are counted, and base64 would inflate every texture by a third on top.
 * IndexedDB stores structured data AND binary Blobs natively, so a texture is
 * written as decoded-image bytes and read back without any encoding round trip.
 *
 * The database is scoped to this origin only. It is deliberately NOT the server:
 * the studio's asset library is authenticated and server-owned, while these are
 * the user's unsaved working documents, which have no reason to leave the
 * machine that made them.
 * ===============================================================================================
 *
 * ================================ WRITE ORDERING ================================
 * A save must never replace a newer record with an older scene snapshot. The
 * revision check therefore happens in the SAME `readwrite` transaction as the
 * put: IndexedDB serializes overlapping read/write transactions across tabs, so
 * two tabs cannot both read the old revision and then both commit.
 *
 * The document shape is deliberately unchanged. Ordering metadata lives in a
 * private top-level field and is stripped before a document is handed to the
 * rest of the app. No database version bump or record migration is needed:
 * records written by an older build are treated as revision 0 and upgraded in
 * place by their next save. Older builds ignore the extra field because the
 * project document itself is still stored as a normal object.
 *
 * A monotonically increasing per-writer `attempt` lets a newer save from the
 * SAME tab replace an older save that happened to commit first, including after
 * the live scene was replaced. Attempts from different tabs are never allowed
 * to leapfrog each other; they must be based on the stored revision.
 * =================================================================================
 */

const DB_NAME = 'studio-projects';
const DB_VERSION = 1;
const STORE = 'projects';
const STORAGE_META_KEY = '__studioProjectStorageV1';

interface ProjectStorageMeta {
  /** Monotonic revision of the stored document. Legacy records have revision 0. */
  revision: number;
  /**
   * Identity of the tab/editor writer that committed the record. Saves from the
   * same writer are ordered by `attempt`; other writers must match `revision`.
   */
  writerId: string | null;
  /** Monotonic save attempt within that writer. */
  attempt: number;
}

type StoredProjectDocument = ProjectDocument & {
  [STORAGE_META_KEY]?: ProjectStorageMeta;
};

interface StoredProjectState {
  revision: number;
  writerId: string | null;
  attempt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

/** True when this environment can persist projects at all. */
export function isProjectStorageAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        // Projects are listed newest-first, which is how the picker reads them.
        store.createIndex('updatedAt', 'updatedAt');
      }
    };

    request.onsuccess = () => resolve(request.result);
    // A blocked or failed open must not leave a rejected promise cached, or
    // every later call would fail for the life of the page.
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Could not open project storage'));
    };
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('Project storage is blocked by another tab'));
    };
  });

  return dbPromise;
}

function asError(error: unknown, fallback = 'Project storage failed'): Error {
  return error instanceof Error ? error : new Error(fallback);
}

interface TransactionControl<T> {
  store: IDBObjectStore;
  setResult: (result: T) => void;
  fail: (error: Error) => void;
}

/**
 * Runs one IndexedDB transaction and resolves only after `tx.oncomplete`.
 *
 * A request's `onsuccess` means the request result is available, not that the
 * transaction committed. Resolving there would report a save as durable while
 * the transaction could still abort (quota, disk failure, another request in
 * the same transaction). Aborts and errors therefore reject the promise.
 */
function transaction<T>(
  mode: IDBTransactionMode,
  run: (control: TransactionControl<T>) => void,
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction(STORE, mode);
        } catch (error) {
          reject(asError(error));
          return;
        }

        let result: T | undefined;
        let resultSet = false;
        let failure: Error | null = null;
        let settled = false;

        const fail = (error: Error): void => {
          if (failure || settled) return;
          failure = error;
          try {
            tx.abort();
          } catch {
            // The transaction may already have completed or aborted. The
            // completion handlers below still observe `failure`.
          }
        };

        const rejectOnce = (error: Error): void => {
          if (settled) return;
          settled = true;
          reject(error);
        };

        tx.oncomplete = () => {
          if (settled) return;
          settled = true;
          if (failure) reject(failure);
          else if (!resultSet) {
            reject(new Error('Project storage transaction completed without a result'));
          } else {
            resolve(result as T);
          }
        };
        tx.onabort = () => {
          rejectOnce(
            failure ?? asError(tx.error, 'Project storage transaction was aborted'),
          );
        };
        tx.onerror = () => {
          if (!failure) {
            failure = asError(tx.error, 'Project storage transaction failed');
          }
        };

        try {
          run({
            store: tx.objectStore(STORE),
            setResult: (value) => {
              result = value;
              resultSet = true;
            },
            fail,
          });
        } catch (error) {
          fail(asError(error));
        }
      }),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function storageStateOf(value: unknown): StoredProjectState {
  if (!isRecord(value)) {
    return { revision: 0, writerId: null, attempt: -1 };
  }

  const meta = value[STORAGE_META_KEY];
  if (!isRecord(meta)) {
    // A record written before write-ordering metadata existed.
    return { revision: 0, writerId: null, attempt: -1 };
  }

  return {
    revision: isNonNegativeInteger(meta.revision) ? meta.revision : 0,
    writerId:
      typeof meta.writerId === 'string' && meta.writerId.length > 0 ? meta.writerId : null,
    attempt: isNonNegativeInteger(meta.attempt) ? meta.attempt : -1,
  };
}

/** Returns the user document without storage-only ordering metadata. */
function documentOf(stored: StoredProjectDocument): ProjectDocument {
  const clone: Record<string, unknown> = { ...stored };
  delete clone[STORAGE_META_KEY];
  return clone as unknown as ProjectDocument;
}

/** Lightweight summary for the project picker; omits the heavy payload. */
export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: number;
  createdAt: number;
  nodeCount: number;
  textureCount: number;
}

/** A document plus the revision/writer ordering metadata the service needs. */
export interface ProjectRecord {
  document: ProjectDocument;
  revision: number;
  writerId: string | null;
  attempt: number;
}

export interface SaveProjectOptions {
  /**
   * Revision the captured scene was based on, or null when the project id is
   * expected to be new. `undefined` (no options) is an unconditional legacy
   * write used outside the editor flow.
   */
  expectedRevision: number | null;
  /** Identity of this tab/editor writer. */
  writerId: string;
  /** Monotonic save attempt within that writer. */
  attempt: number;
  /**
   * Rechecked inside the storage transaction immediately before the put. This
   * closes the window between the service's pre-write check and the commit; it
   * is not a post-write rollback.
   */
  isStillCurrent?: () => boolean;
}

export interface SaveProjectResult {
  revision: number;
}

/**
 * Writes (or overwrites) a project.
 *
 * With options, the write is accepted only when the stored revision is the one
 * this scene started from, or when this is a newer attempt from the same tab.
 * The check and the put share one transaction, so concurrent writes cannot both
 * pass it.
 */
export async function saveProject(
  document: ProjectDocument,
  options?: SaveProjectOptions,
): Promise<SaveProjectResult> {
  if (!isProjectStorageAvailable()) {
    throw new Error('This browser cannot store projects locally');
  }

  const writerId = options?.writerId ?? null;
  const attempt = options?.attempt ?? -1;

  return transaction<SaveProjectResult>('readwrite', ({ store, setResult, fail }) => {
    const read = store.get(document.id) as IDBRequest<StoredProjectDocument | undefined>;
    read.onsuccess = () => {
      try {
        const existing = read.result;
        const storedState = storageStateOf(existing);

        // First test the live-scene guard, so a reset during a pending write
        // reports the cancellation rather than a generic conflict.
        if (options?.isStillCurrent && !options.isStillCurrent()) {
          fail(
            new Error(
              'Save was cancelled because the scene changed before it could be written.',
            ),
          );
          return;
        }

        if (options) {
          const sameWriter =
            writerId !== null && storedState.writerId !== null && storedState.writerId === writerId;
          const newerAttempt = sameWriter && attempt > storedState.attempt;
          const basedOnStoredRevision =
            options.expectedRevision === null
              ? existing === undefined || newerAttempt
              : existing !== undefined &&
                (storedState.revision === options.expectedRevision || newerAttempt);

          if (!basedOnStoredRevision) {
            fail(
              new Error(
                existing === undefined
                  ? 'This project no longer exists. Reopen it before saving again.'
                  : 'A newer version of this project was saved elsewhere. Reopen the project before saving again.',
              ),
            );
            return;
          }
        }

        const revision = storedState.revision + 1;
        const stored: StoredProjectDocument = {
          ...document,
          [STORAGE_META_KEY]: { revision, writerId, attempt },
        };
        const write = store.put(stored) as IDBRequest<IDBValidKey>;
        write.onsuccess = () => setResult({ revision });
      } catch (error) {
        fail(asError(error));
      }
    };
  });
}

/** Reads one project and its ordering metadata, or null when it no longer exists. */
export async function loadProjectRecord(id: string): Promise<ProjectRecord | null> {
  if (!isProjectStorageAvailable()) return null;

  const stored = await transaction<StoredProjectDocument | undefined>(
    'readonly',
    ({ store, setResult }) => {
      const read = store.get(id) as IDBRequest<StoredProjectDocument | undefined>;
      read.onsuccess = () => setResult(read.result);
    },
  );
  if (!stored) return null;

  const state = storageStateOf(stored);
  return {
    document: documentOf(stored),
    revision: state.revision,
    writerId: state.writerId,
    attempt: state.attempt,
  };
}

/** Reads one project, or null when it no longer exists. */
export async function loadProject(id: string): Promise<ProjectDocument | null> {
  const record = await loadProjectRecord(id);
  return record?.document ?? null;
}

/** Lists stored projects, newest first, without loading their payloads. */
export async function listProjects(): Promise<ProjectSummary[]> {
  if (!isProjectStorageAvailable()) return [];

  const all = await transaction<StoredProjectDocument[]>(
    'readonly',
    ({ store, setResult }) => {
      const read = store.getAll() as IDBRequest<StoredProjectDocument[]>;
      read.onsuccess = () => setResult(read.result);
    },
  );

  return all
    .map(documentOf)
    .map((document) => ({
      id: document.id,
      name: document.name,
      updatedAt: document.updatedAt,
      createdAt: document.createdAt,
      nodeCount: document.nodes?.length ?? 0,
      textureCount: Object.keys(document.textures ?? {}).length,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Deletes one project. Missing ids are not an error. */
export async function deleteProject(id: string): Promise<void> {
  if (!isProjectStorageAvailable()) return;
  await transaction<undefined>('readwrite', ({ store, setResult }) => {
    const request = store.delete(id) as IDBRequest<undefined>;
    request.onsuccess = () => setResult(undefined);
  });
}

/** Test seam: forgets every stored project. */
export async function clearAllProjects(): Promise<void> {
  if (!isProjectStorageAvailable()) return;
  await transaction<undefined>('readwrite', ({ store, setResult }) => {
    const request = store.clear() as IDBRequest<undefined>;
    request.onsuccess = () => setResult(undefined);
  });
}
