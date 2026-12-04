import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Group } from 'three';
import { FakeIndexedDB } from '../helpers/fakeIndexedDb';
import {
  clearAllProjects,
  listProjects,
  loadProject,
  loadProjectRecord,
  saveProject,
  type SaveProjectOptions,
} from '@/editor/projects/projectStore';
import { emptyProjectDocument, type ProjectDocument } from '@/editor/projects/projectFormat';
import { saveProjectAction } from '@/editor/projects/projectService';
import { createWorkingScene, type WorkingScene } from '@/editor/workingScene';
import { setEditorWorkingScene } from '@/editor/editorRuntime';
import { useEditorStore } from '@/stores/useEditorStore';

/**
 * IndexedDB ordering/transaction regressions.
 *
 * These use the real projectStore against a small serialized-IDB fake. The
 * point is to exercise the transaction shape, not to emulate every browser API.
 */

const fake = new FakeIndexedDB();
const createdScenes: WorkingScene[] = [];

function project(id: string, name: string): ProjectDocument {
  return emptyProjectDocument(id, name);
}

function scene(prefix: string): WorkingScene {
  const working = createWorkingScene(new Group(), { idPrefix: prefix });
  createdScenes.push(working);
  return working;
}

function saveOptions(
  expectedRevision: number | null,
  writerId: string,
  attempt: number,
  isStillCurrent?: () => boolean,
): SaveProjectOptions {
  return { expectedRevision, writerId, attempt, isStillCurrent };
}

async function seedProject(id: string, name = 'Seed'): Promise<number> {
  const saved = await saveProject(
    project(id, name),
    saveOptions(null, 'seed-writer', 1),
  );
  return saved.revision;
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', fake as unknown as IDBFactory);
  fake.reset();
  await clearAllProjects();
  useEditorStore.getState().resetEditor();
  setEditorWorkingScene(null);
});

afterEach(() => {
  for (const working of createdScenes) working.dispose();
  createdScenes.length = 0;
  setEditorWorkingScene(null);
  useEditorStore.getState().resetEditor();
  vi.unstubAllGlobals();
});

describe('project storage concurrency', () => {
  it('rejects a stale save from another tab and keeps the newest revision', async () => {
    const seedRevision = await seedProject('race', 'Seed');
    const newest = await saveProject(
      project('race', 'Newest'),
      saveOptions(seedRevision, 'tab-b', 1),
    );

    await expect(
      saveProject(
        project('race', 'Stale'),
        saveOptions(seedRevision, 'tab-a', 99),
      ),
    ).rejects.toThrow(/newer version/i);

    const record = await loadProjectRecord('race');
    expect(record?.document.name).toBe('Newest');
    expect(record?.revision).toBe(newest.revision);
    expect((await loadProject('race'))?.name).toBe('Newest');
    expect(record?.document).not.toHaveProperty('__studioProjectStorageV1');
  });

  it('does not let an older same-tab attempt overwrite a newer committed attempt', async () => {
    const seedRevision = await seedProject('same-writer', 'Seed');
    const newest = await saveProject(
      project('same-writer', 'Newest attempt'),
      saveOptions(seedRevision, 'live-writer', 2),
    );

    // The older attempt finishes last. It must not replace the newer snapshot
    // even though both were captured from the same stored revision.
    await expect(
      saveProject(
        project('same-writer', 'Older attempt'),
        saveOptions(seedRevision, 'live-writer', 1),
      ),
    ).rejects.toThrow(/newer version/i);

    const record = await loadProjectRecord('same-writer');
    expect(record?.document.name).toBe('Newest attempt');
    expect(record?.revision).toBe(newest.revision);
  });

  it('lets a newer same-tab attempt follow an older commit and persists it last', async () => {
    const seedRevision = await seedProject('pending-order', 'Seed');

    const first = saveProject(
      project('pending-order', 'First save'),
      saveOptions(seedRevision, 'live-writer', 1),
    );
    const second = saveProject(
      project('pending-order', 'Second save'),
      saveOptions(seedRevision, 'live-writer', 2),
    );

    await Promise.all([first, second]);

    const record = await loadProjectRecord('pending-order');
    expect(record?.document.name).toBe('Second save');
    expect(record?.revision).toBe(seedRevision + 2);
  });

  it('cancels a held write when the live scene is replaced before it commits', async () => {
    const first = scene('held-first');
    setEditorWorkingScene(first);
    useEditorStore.getState().setDirty(true);

    fake.database.holdNextWrite = true;
    const pending = saveProjectAction('Held save', null, null);
    await vi.waitFor(() => expect(fake.database.heldTransaction).not.toBeNull());

    // The storage transaction exists but has not read/committed yet. Replacing
    // the scene here is the race the in-transaction guard must catch.
    useEditorStore.getState().resetEditor();
    setEditorWorkingScene(scene('held-second'));
    useEditorStore.getState().setDirty(true);

    fake.database.releaseHeld();
    const result = await pending;

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/scene changed/i);
    expect(await listProjects()).toEqual([]);
    expect(useEditorStore.getState().projectId).toBeNull();
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it('fails the save and keeps dirty state when the transaction aborts after request success', async () => {
    setEditorWorkingScene(scene('abort-after-request'));
    useEditorStore.getState().setDirty(true);
    useEditorStore.getState().setModified(true);

    fake.database.abortNextWriteAfterRequest = true;
    const result = await saveProjectAction('Abort test', null, null);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/aborted/i);
    expect(await listProjects()).toEqual([]);
    expect(useEditorStore.getState().projectId).toBeNull();
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().isModified).toBe(true);
  });
});
