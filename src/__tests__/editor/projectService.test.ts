import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Group,
  Mesh,
  BoxGeometry,
  MeshStandardMaterial,
  ShaderMaterial,
  Texture,
} from 'three';
import { createWorkingScene } from '@/editor/workingScene';
import { getEditorWorkingScene, setEditorWorkingScene } from '@/editor/editorRuntime';
import { useEditorStore } from '@/stores/useEditorStore';
import {
  emptyProjectDocument,
  type ProjectDocument,
} from '@/editor/projects/projectFormat';

const storage = vi.hoisted(() => ({
  saveProject: vi.fn(),
  loadProject: vi.fn(),
  loadProjectRecord: vi.fn(),
  listProjects: vi.fn(),
}));

vi.mock('@/editor/projects/projectStore', () => ({
  saveProject: storage.saveProject,
  loadProject: storage.loadProject,
  loadProjectRecord: storage.loadProjectRecord,
  listProjects: storage.listProjects,
  isProjectStorageAvailable: () => true,
  deleteProject: vi.fn(),
}));

import { applyProject, openProjectAction, saveProjectAction } from '@/editor/projects/projectService';

function makeWorkingScene() {
  const root = new Group();
  const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  mesh.name = 'Imported mesh';
  root.add(mesh);
  return createWorkingScene(root, { idPrefix: 'service' });
}

beforeEach(() => {
  vi.clearAllMocks();
  storage.loadProjectRecord.mockResolvedValue(null);
  setEditorWorkingScene(makeWorkingScene());
  useEditorStore.getState().resetEditor();
});

afterEach(() => {
  vi.restoreAllMocks();
  setEditorWorkingScene(null);
});

describe('project service dirty state and references', () => {
  it('saves the imported source reference and marks the saved document clean', async () => {
    const source = { modelId: 'model-7', modelName: 'Robot', fileUrl: '/models/robot.glb' };
    useEditorStore.getState().setDirty(true);

    const result = await saveProjectAction('Robot edits', null, source);

    expect(result.ok).toBe(true);
    expect(storage.saveProject).toHaveBeenCalledWith(
      expect.objectContaining({ source }),
      expect.objectContaining({ expectedRevision: null }),
    );
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it('marks a successfully opened project clean', async () => {
    const document = emptyProjectDocument('opened', 'Opened');
    storage.loadProjectRecord.mockResolvedValue({
      document,
      revision: 1,
      writerId: null,
      attempt: 0,
    });
    useEditorStore.getState().setDirty(true);

    const result = await openProjectAction('opened');

    expect(result.ok).toBe(true);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it('restores empty material slots at their original indices', async () => {
    const working = makeWorkingScene();
    setEditorWorkingScene(working);
    const mesh = working.root.children[0] as Mesh;
    mesh.material = [new MeshStandardMaterial(), new MeshStandardMaterial(), new MeshStandardMaterial()];
    const id = working.registry.idOf(mesh)!;
    const document = emptyProjectDocument('slots', 'Slots');
    document.materials = {
      first: { key: 'first', name: 'First', type: 'MeshStandardMaterial', color: '#ff0000' },
      third: { key: 'third', name: 'Third', type: 'MeshStandardMaterial', color: '#0000ff' },
    };
    document.nodes = [{
      id,
      stableId: working.stableIdOf(mesh)!,
      name: mesh.name,
      visible: true,
      position: [0, 0, 0],
      quaternion: [0, 0, 0, 1],
      scale: [1, 1, 1],
      index: 0,
      materials: [document.materials.first!, null, document.materials.third!],
      children: [],
    }];

    const result = await applyProject(document);

    expect(result.ok).toBe(true);
    expect(Array.isArray(mesh.material)).toBe(true);
    const slots = mesh.material as MeshStandardMaterial[];
    expect(slots).toHaveLength(3);
    expect(slots[0]?.color.getHexString()).toBe('ff0000');
    expect(slots[1]).toBeNull();
    expect(slots[2]?.color.getHexString()).toBe('0000ff');
  });

  it('keeps the scene dirty when serialisation refuses an unsupported material', async () => {
    const working = makeWorkingScene();
    setEditorWorkingScene(working);
    const mesh = working.root.children[0] as Mesh;
    const shader = new ShaderMaterial({
      vertexShader: 'void main() {}',
      fragmentShader: 'void main() {}',
    });
    working.claimMaterial(shader);
    mesh.material = shader;
    useEditorStore.getState().setDirty(true);
    useEditorStore.getState().setModified(true);

    const result = await saveProjectAction('Unsupported', null, null);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/cannot be saved/i);
    expect(storage.saveProject).not.toHaveBeenCalled();
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().isModified).toBe(true);
  });

  it('keeps the scene dirty when an edit lands while the save is pending', async () => {
    useEditorStore.getState().setDirty(true);
    useEditorStore.getState().setModified(true);

    let release!: () => void;
    storage.saveProject.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        release = resolve;
      }),
    );

    const pending = saveProjectAction('Race', null, null);
    await vi.waitFor(() => expect(storage.saveProject).toHaveBeenCalledTimes(1));

    // Simulate a user edit while the write is in flight.
    useEditorStore.getState().setDirty(true);
    release();

    const result = await pending;

    expect(result.ok).toBe(true);
    expect(useEditorStore.getState().projectId).toBeTruthy();
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().isModified).toBe(true);
  });

  it('keeps dirty state when the storage transaction aborts after its request succeeds', async () => {
    useEditorStore.getState().setDirty(true);
    useEditorStore.getState().setModified(true);
    storage.saveProject.mockRejectedValueOnce(
      new Error('Project storage transaction was aborted'),
    );

    const result = await saveProjectAction('Aborted', null, null);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/transaction was aborted/i);
    expect(useEditorStore.getState().projectId).toBeNull();
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().isModified).toBe(true);
  });

  it('does not let a save that finishes after a scene reset repopulate project state', async () => {
    useEditorStore.getState().setDirty(true);

    let release!: () => void;
    storage.saveProject.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        release = resolve;
      }),
    );

    const pending = saveProjectAction('Stale', null, null);
    await vi.waitFor(() => expect(storage.saveProject).toHaveBeenCalledTimes(1));

    useEditorStore.getState().resetEditor();
    release();

    const result = await pending;

    expect(result.ok).toBe(true);
    expect(useEditorStore.getState().projectId).toBeNull();
    expect(useEditorStore.getState().projectName).toBeNull();
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it('cancels an open whose scene changes while the stored record loads', async () => {
    let finishLoading!: (record: unknown) => void;
    storage.loadProjectRecord.mockReturnValueOnce(
      new Promise<unknown>((resolve) => {
        finishLoading = resolve;
      }),
    );

    const pending = openProjectAction('slow-load');
    await vi.waitFor(() => expect(storage.loadProjectRecord).toHaveBeenCalledTimes(1));

    useEditorStore.getState().resetEditor();
    const replacement = makeWorkingScene();
    setEditorWorkingScene(replacement);
    useEditorStore.getState().setProjectId('replacement-project');
    useEditorStore.getState().setDirty(true);

    finishLoading({
      document: emptyProjectDocument('slow-load', 'Slow load'),
      revision: 1,
      writerId: null,
      attempt: 0,
    });
    const result = await pending;

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/cancelled because the active scene changed/i);
    expect(getEditorWorkingScene()).toBe(replacement);
    expect(useEditorStore.getState().projectId).toBe('replacement-project');
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it('does not write a document whose scene changed during texture encoding', async () => {
    const working = makeWorkingScene();
    setEditorWorkingScene(working);
    const mesh = working.root.children[0] as Mesh;

    const texture = new Texture({ width: 2, height: 2 } as unknown as HTMLImageElement);
    texture.name = 'paint.png';
    const custom = new MeshStandardMaterial();
    custom.name = 'Textured';
    custom.map = texture;
    working.claimMaterial(custom);
    working.claimTexture(texture);
    mesh.material = custom;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() =>
        ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    let finishEncoding: BlobCallback = () => undefined;
    const toBlob = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((callback: BlobCallback) => {
        finishEncoding = callback;
      });

    const existing = emptyProjectDocument('existing', 'Existing');
    let stored: ProjectDocument = existing;
    storage.saveProject.mockImplementation(async (document: ProjectDocument) => {
      stored = document;
    });

    const pending = saveProjectAction('Existing', existing.id, null);
    await vi.waitFor(() => expect(toBlob).toHaveBeenCalledTimes(1));

    // Replace the scene before the deferred PNG encoder resolves. The captured
    // document belongs to the previous scene and must never reach storage.
    useEditorStore.getState().resetEditor();
    setEditorWorkingScene(makeWorkingScene());
    finishEncoding(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));

    const result = await pending;

    expect(result.ok).toBe(false);
    expect(storage.saveProject).not.toHaveBeenCalled();
    expect(stored).toBe(existing);
  });

  it('keeps a failed restore from becoming the next saved project', async () => {
    const working = makeWorkingScene();
    setEditorWorkingScene(working);
    const mesh = working.root.children[0] as Mesh;
    mesh.position.set(4, 5, 6);

    const validStored = emptyProjectDocument('stored', 'Stored');
    const malformed = {
      ...validStored,
      nodes: [null],
    } as unknown as ProjectDocument;
    storage.loadProjectRecord.mockResolvedValueOnce({
      document: malformed,
      revision: 1,
      writerId: null,
      attempt: 0,
    });

    const opened = await openProjectAction(validStored.id);

    expect(opened.ok).toBe(false);
    expect(storage.saveProject).not.toHaveBeenCalled();
    expect(mesh.position.toArray()).toEqual([4, 5, 6]);
    expect(validStored.nodes).toEqual([]);

    let written: ProjectDocument | undefined;
    storage.saveProject.mockImplementation(async (document: ProjectDocument) => {
      written = document;
    });

    const saved = await saveProjectAction('Stored', validStored.id, null);

    expect(saved.ok).toBe(true);
    expect(written).toBeDefined();
    expect(written!.nodes).toHaveLength(1);
    expect(written!.nodes[0]?.stableId).toBe(working.stableIdOf(mesh));
    expect(mesh.position.toArray()).toEqual([4, 5, 6]);
  });
});
