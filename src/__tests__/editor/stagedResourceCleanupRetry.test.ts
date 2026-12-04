import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  BufferGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Texture,
} from 'three';
import { createWorkingScene, type WorkingScene } from '@/editor/workingScene';
import { setEditorWorkingScene } from '@/editor/editorRuntime';
import { useEditorStore } from '@/stores/useEditorStore';
import { clearHistory, historyLength, recordHistory } from '@/editor/history/history';
import { buildSceneTree } from '@/editor/sceneTree';
import { defaultParams } from '@/editor/primitives';
import {
  emptyProjectDocument,
  type ProjectDocument,
  type ProjectMaterial,
  type ProjectNode,
} from '@/editor/projects/projectFormat';
import {
  applyProject,
  pendingStagedCleanupCount,
  retryPendingStagedCleanup,
} from '@/editor/projects/projectService';

/**
 * A failed restore must not orphan the resources it staged off-scene.
 *
 * `cleanupStaging` deliberately swallows disposal failures so the restore error
 * is still reported. These tests prove the failed resources are retained by the
 * deferred cleanup queue, can be retried later, and cannot cause successful
 * peers to be disposed twice.
 */

const createdScenes: WorkingScene[] = [];

function installSourceScene(root: Group, prefix: string): WorkingScene {
  const working = createWorkingScene(root, { idPrefix: prefix });
  createdScenes.push(working);
  setEditorWorkingScene(working);
  return working;
}

function makeSource(): { root: Group; mesh: Mesh } {
  const root = new Group();
  const mesh = new Mesh(new BoxGeometry(), new MeshPhysicalMaterial());
  mesh.name = 'Live mesh';
  root.add(mesh);
  return { root, mesh };
}

function node(overrides: Partial<ProjectNode>): ProjectNode {
  return {
    id: 'node',
    kind: 'mesh',
    name: 'Node',
    visible: true,
    position: [0, 0, 0],
    quaternion: [0, 0, 0, 1],
    scale: [1, 1, 1],
    index: 0,
    children: [],
    ...overrides,
  };
}

function materialRecord(overrides: Partial<ProjectMaterial> = {}): ProjectMaterial {
  return {
    key: 'mat-1',
    name: 'Material',
    type: 'MeshStandardMaterial',
    origin: 'editor',
    color: '#ffffff',
    roughness: 0.5,
    metalness: 0,
    opacity: 1,
    transparent: false,
    depthWrite: true,
    ...overrides,
  };
}

/** Builds a document that stages a primitive, material and texture, then fails preflight. */
function stagedFailureDocument(id: string): ProjectDocument {
  const record = materialRecord({ textures: { map: 'tex-1' } });
  const document = emptyProjectDocument(id, 'Staged failure');
  document.materials = { 'mat-1': record };
  document.textures = {
    'tex-1': {
      key: 'tex-1',
      name: 'texture.png',
      width: 2,
      height: 2,
      colorSpace: 'srgb',
      data: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    },
  };
  document.nodes = [
    node({
      id: 'staged-box',
      stableId: 'u:staged-box',
      name: 'Staged box',
      primitive: { kind: 'box', params: defaultParams('box') },
      materials: [record],
    }),
    node({
      id: 'missing-node',
      stableId: 'u:missing-staged-node',
      name: 'Missing staged node',
      index: 1,
      materials: [record],
    }),
  ];
  return document;
}

function liveEditorSnapshot(prefix: string) {
  const source = makeSource();
  const working = installSourceScene(source.root, prefix);
  // createWorkingScene clones the source hierarchy; the live mesh is the clone
  // under the working root, not the mesh from the source fixture.
  const mesh = working.root.children[0] as Mesh;
  const objectId = working.registry.idOf(mesh)!;
  const tree = buildSceneTree(working.root, working.registry);
  useEditorStore.getState().setTree(tree);
  useEditorStore.getState().setDirty(true);
  useEditorStore.getState().setModified(true);
  recordHistory(
    { kind: 'rename', objectId, before: mesh.name, after: `${mesh.name} edited` },
    'Rename',
  );

  return {
    working,
    mesh,
    rootChildren: [...working.root.children],
    registryIds: working.registry.ids(),
    tree,
    history: historyLength(),
  };
}

function expectLiveEditorSnapshotUnchanged(snapshot: ReturnType<typeof liveEditorSnapshot>): void {
  expect(snapshot.working.root.children).toEqual(snapshot.rootChildren);
  expect(snapshot.mesh.parent).toBe(snapshot.working.root);
  expect(snapshot.working.registry.ids()).toEqual(snapshot.registryIds);
  expect(snapshot.working.registry.idOf(snapshot.mesh)).toBeTruthy();
  expect(useEditorStore.getState().tree).toBe(snapshot.tree);
  expect(useEditorStore.getState().isDirty).toBe(true);
  expect(useEditorStore.getState().isModified).toBe(true);
  expect(historyLength()).toBe(snapshot.history);
}

beforeEach(() => {
  clearHistory();
  setEditorWorkingScene(null);
  useEditorStore.getState().resetEditor();
});

afterEach(() => {
  for (const working of createdScenes) working.dispose();
  createdScenes.length = 0;
  setEditorWorkingScene(null);
  vi.restoreAllMocks();
  // Clear anything a failed assertion left behind, now that throwing mocks are
  // gone. The production retry path is otherwise exercised by the tests below.
  retryPendingStagedCleanup();
  vi.unstubAllGlobals();
  useEditorStore.getState().resetEditor();
});

describe('staged resource cleanup retry', () => {
  it('keeps a failed staged material retryable without mutating the live scene', async () => {
    const source = makeSource();
    const working = installSourceScene(source.root, 'staged-material-retry');
    const mesh = source.mesh;
    const objectId = working.registry.idOf(mesh)!;
    const parentBefore = mesh.parent;
    const rootBefore = [...working.root.children];
    const bitmap = { width: 2, height: 2, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));

    const tree = buildSceneTree(working.root, working.registry);
    useEditorStore.getState().setTree(tree);
    useEditorStore.getState().setDirty(true);
    useEditorStore.getState().setModified(true);
    recordHistory(
      { kind: 'rename', objectId, before: mesh.name, after: 'Renamed live mesh' },
      'Rename',
    );
    const historyBefore = historyLength();

    const materialDispose = vi
      .spyOn(MeshStandardMaterial.prototype, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('staged material dispose failed');
      });
    const textureDispose = vi.spyOn(Texture.prototype, 'dispose');
    const geometryDispose = vi.spyOn(BufferGeometry.prototype, 'dispose');

    expect(pendingStagedCleanupCount()).toBe(0);

    const result = await applyProject(stagedFailureDocument('staged-material-retry-doc'));

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/source mesh is not present/i);
    expect(working.root.children).toEqual(rootBefore);
    expect(mesh.parent).toBe(parentBefore);
    expect(working.registry.idOf(mesh)).toBe(objectId);
    expect(working.resolveStable('u:staged-box')).toBeNull();
    expect(useEditorStore.getState().tree).toBe(tree);
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().isModified).toBe(true);
    expect(historyLength()).toBe(historyBefore);

    // The material failed, but the texture and geometry were successfully
    // disposed during the same cleanup pass.
    expect(materialDispose).toHaveBeenCalledTimes(1);
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(pendingStagedCleanupCount()).toBe(1);

    retryPendingStagedCleanup();

    expect(materialDispose).toHaveBeenCalledTimes(2);
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(pendingStagedCleanupCount()).toBe(0);

    // Once drained, another retry must not dispose anything again.
    retryPendingStagedCleanup();
    expect(materialDispose).toHaveBeenCalledTimes(2);
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
  });

  it('retries multiple failed staged resource types and stays idempotent', async () => {
    const working = installSourceScene(new Group(), 'staged-multi-retry');
    const bitmap = { width: 2, height: 2, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));

    const materialDispose = vi
      .spyOn(MeshStandardMaterial.prototype, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('staged material dispose failed');
      });
    const textureDispose = vi
      .spyOn(Texture.prototype, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('staged texture dispose failed');
      });
    const geometryDispose = vi
      .spyOn(BufferGeometry.prototype, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('staged geometry dispose failed');
      });

    expect(pendingStagedCleanupCount()).toBe(0);

    const result = await applyProject(stagedFailureDocument('staged-multi-retry-doc'));

    expect(result.ok).toBe(false);
    expect(working.root.children).toHaveLength(0);
    expect(materialDispose).toHaveBeenCalledTimes(1);
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(bitmap.close).not.toHaveBeenCalled();
    expect(pendingStagedCleanupCount()).toBe(3);

    retryPendingStagedCleanup();

    expect(materialDispose).toHaveBeenCalledTimes(2);
    expect(textureDispose).toHaveBeenCalledTimes(2);
    expect(geometryDispose).toHaveBeenCalledTimes(2);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(pendingStagedCleanupCount()).toBe(0);

    retryPendingStagedCleanup();

    expect(materialDispose).toHaveBeenCalledTimes(2);
    expect(textureDispose).toHaveBeenCalledTimes(2);
    expect(geometryDispose).toHaveBeenCalledTimes(2);
  });

  it('queues a decoded texture when a later required texture cannot be decoded', async () => {
    const snapshot = liveEditorSnapshot('texture-decode-cleanup');
    const firstBitmap = { width: 2, height: 2, close: vi.fn() };
    const firstData = new Blob([new Uint8Array([1])], { type: 'image/png' });
    const secondData = new Blob([new Uint8Array([2])], { type: 'image/png' });
    const document = emptyProjectDocument('texture-decode-cleanup', 'Texture decode cleanup');
    const record = materialRecord({ textures: { map: 'tex-1', normalMap: 'tex-2' } });
    document.materials = { 'mat-1': record };
    document.textures = {
      'tex-1': {
        key: 'tex-1',
        name: 'first.png',
        width: 2,
        height: 2,
        colorSpace: 'srgb',
        data: firstData,
      },
      'tex-2': {
        key: 'tex-2',
        name: 'second.png',
        width: 2,
        height: 2,
        colorSpace: 'srgb',
        data: secondData,
      },
    };
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async (data: Blob) => {
        if (data === secondData) throw new Error('second texture decode failed');
        return firstBitmap;
      }),
    );
    const textureDispose = vi
      .spyOn(Texture.prototype, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('first staged texture dispose failed');
      });

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/second\.png.*could not be decoded/i);
    expectLiveEditorSnapshotUnchanged(snapshot);
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(firstBitmap.close).not.toHaveBeenCalled();
    expect(pendingStagedCleanupCount()).toBe(1);

    retryPendingStagedCleanup();

    expect(textureDispose).toHaveBeenCalledTimes(2);
    expect(firstBitmap.close).toHaveBeenCalledTimes(1);
    expect(pendingStagedCleanupCount()).toBe(0);
    retryPendingStagedCleanup();
    expect(textureDispose).toHaveBeenCalledTimes(2);
    expect(firstBitmap.close).toHaveBeenCalledTimes(1);
  });

  it('queues failed texture cleanup after staged material restoration fails', async () => {
    const snapshot = liveEditorSnapshot('material-restore-cleanup');
    const firstBitmap = { width: 2, height: 2, close: vi.fn() };
    const secondBitmap = { width: 2, height: 2, close: vi.fn() };
    const firstData = new Blob([new Uint8Array([1])], { type: 'image/png' });
    const secondData = new Blob([new Uint8Array([2])], { type: 'image/png' });
    const document = emptyProjectDocument('material-restore-cleanup', 'Material restore cleanup');
    const validMaterial = materialRecord({ textures: { map: 'tex-1', normalMap: 'tex-2' } });
    const missingSourceMaterial = materialRecord({
      key: 'mat-2',
      name: 'Missing source material',
      origin: 'source',
      sourceKey: 'missing-source-material',
    });
    document.materials = { 'mat-1': validMaterial, 'mat-2': missingSourceMaterial };
    document.textures = {
      'tex-1': {
        key: 'tex-1',
        name: 'first.png',
        width: 2,
        height: 2,
        colorSpace: 'srgb',
        data: firstData,
      },
      'tex-2': {
        key: 'tex-2',
        name: 'second.png',
        width: 2,
        height: 2,
        colorSpace: 'srgb',
        data: secondData,
      },
    };
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async (data: Blob) => (data === firstData ? firstBitmap : secondBitmap)),
    );
    const materialDispose = vi.spyOn(MeshStandardMaterial.prototype, 'dispose');
    const textureDispose = vi
      .spyOn(Texture.prototype, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('first staged texture dispose failed');
      });

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/missing-source-material.*not present/i);
    expectLiveEditorSnapshotUnchanged(snapshot);
    // The one valid material was disposed once by restoreMaterials' failure path.
    expect(materialDispose).toHaveBeenCalledTimes(1);
    // The first texture failed and was queued; the second completed cleanup.
    expect(textureDispose).toHaveBeenCalledTimes(2);
    expect(firstBitmap.close).not.toHaveBeenCalled();
    expect(secondBitmap.close).toHaveBeenCalledTimes(1);
    expect(pendingStagedCleanupCount()).toBe(1);

    retryPendingStagedCleanup();

    expect(textureDispose).toHaveBeenCalledTimes(3);
    expect(firstBitmap.close).toHaveBeenCalledTimes(1);
    expect(secondBitmap.close).toHaveBeenCalledTimes(1);
    expect(materialDispose).toHaveBeenCalledTimes(1);
    expect(pendingStagedCleanupCount()).toBe(0);
    retryPendingStagedCleanup();
    expect(textureDispose).toHaveBeenCalledTimes(3);
    expect(materialDispose).toHaveBeenCalledTimes(1);
  });

  it('queues primitive geometry when its material slot has no usable material', async () => {
    const snapshot = liveEditorSnapshot('primitive-geometry-cleanup');
    const document = emptyProjectDocument('primitive-geometry-cleanup', 'Primitive cleanup');
    document.nodes = [
      node({
        id: 'unmaterialed-primitive',
        stableId: 'u:unmaterialed-primitive',
        name: 'Unmaterialed primitive',
        primitive: { kind: 'box', params: defaultParams('box') },
        materials: [null],
      }),
    ];
    const geometryDispose = vi
      .spyOn(BufferGeometry.prototype, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('staged primitive geometry dispose failed');
      });

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/has no material to restore/i);
    expectLiveEditorSnapshotUnchanged(snapshot);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(pendingStagedCleanupCount()).toBe(1);

    retryPendingStagedCleanup();

    expect(geometryDispose).toHaveBeenCalledTimes(2);
    expect(pendingStagedCleanupCount()).toBe(0);
    retryPendingStagedCleanup();
    expect(geometryDispose).toHaveBeenCalledTimes(2);
  });
});
