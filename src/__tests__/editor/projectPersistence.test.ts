import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  Texture,
} from 'three';
import { createWorkingScene, type WorkingScene } from '@/editor/workingScene';
import { setEditorWorkingScene } from '@/editor/editorRuntime';
import { useEditorStore } from '@/stores/useEditorStore';
import {
  clearHistory,
  getHistoryState,
  historyLength,
  recordHistory,
  undo,
} from '@/editor/history/history';
import { buildSceneTree } from '@/editor/sceneTree';
import { defaultParams } from '@/editor/primitives';
import {
  emptyProjectDocument,
  validateProjectDocument,
  type ProjectMaterial,
  type ProjectNode,
} from '@/editor/projects/projectFormat';
import { applyProject, captureProject } from '@/editor/projects/projectService';
import { serialiseWorkingScene } from '@/editor/projects/projectSerializer';

/**
 * Persistence regressions.
 *
 * These tests deliberately use a REAL working scene and a REAL second source
 * clone, because the four original defects all came from confusing "same
 * session" with "same asset": registry prefixes, restored ownership, save races
 * and lossy material copies cannot be tested meaningfully with mocks.
 */

function makeSource(options: { shared?: boolean } = {}) {
  const root = new Group();
  root.name = 'Source';

  const group = new Group();
  group.name = 'Rig';

  const material = new MeshPhysicalMaterial({
    color: 0x223344,
    roughness: 0.5,
    metalness: 0.2,
  });
  material.name = 'Imported Paint';
  material.clearcoat = 0.7;
  material.ior = 1.6;
  material.side = DoubleSide;

  const mesh: Mesh = new Mesh(new BoxGeometry(1, 1, 1), material);
  mesh.name = 'Body';
  group.add(mesh);

  if (options.shared) {
    const second: Mesh = new Mesh(new BoxGeometry(1, 1, 1), material);
    second.name = 'Second';
    group.add(second);
  }

  root.add(group);
  return { root, group, mesh, material };
}

function meshNode(overrides: Partial<ProjectNode> = {}): ProjectNode {
  return {
    id: 'legacy-node',
    kind: 'mesh',
    name: 'Node',
    visible: true,
    position: [0, 0, 0],
    quaternion: [0, 0, 0, 1],
    scale: [1, 1, 1],
    index: 0,
    materials: [],
    children: [],
    ...overrides,
  };
}

function groupNode(overrides: Partial<ProjectNode> = {}): ProjectNode {
  return {
    id: 'legacy-group',
    kind: 'group',
    name: 'Group',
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

function bodyMesh(working: WorkingScene): Mesh {
  const mesh = working.root.getObjectByName('Body');
  if (!(mesh as Mesh | undefined)?.isMesh) throw new Error('Body mesh not found');
  return mesh as Mesh;
}

describe('project persistence', () => {
  const created: WorkingScene[] = [];

  function useSource(source: Group, prefix: string): WorkingScene {
    const working = createWorkingScene(source, { idPrefix: prefix });
    created.push(working);
    setEditorWorkingScene(working);
    return working;
  }

  beforeEach(() => {
    clearHistory();
    setEditorWorkingScene(null);
    useEditorStore.getState().resetEditor();
  });

  afterEach(() => {
    for (const working of created) working.dispose();
    created.length = 0;
    setEditorWorkingScene(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useEditorStore.getState().resetEditor();
  });

  it('reopens in a new working scene with a different registry prefix', async () => {
    const sourceA = makeSource();
    const workingA = useSource(sourceA.root, 'A');
    const meshA = bodyMesh(workingA);
    const sessionIdA = workingA.registry.idOf(meshA);

    expect(workingA.stableIdOf(meshA)).toBe('s:0.0');
    meshA.position.set(4, 5, 6);
    const materialA = meshA.material as MeshPhysicalMaterial;
    materialA.color.set('#ff8800');
    materialA.roughness = 0.2;

    const sourceRef = { modelId: 'model-a', modelName: 'Model A', fileUrl: '/a.glb' };
    const document = await captureProject('persisted', 'Persisted', sourceRef);

    const savedBody = document.nodes[0]?.children[0];
    expect(savedBody?.stableId).toBe('s:0.0');
    const savedMaterial = savedBody?.materials?.[0];
    expect(savedMaterial?.sourceKey).toBeTruthy();
    expect(savedMaterial?.color).toBe('#ff8800');
    expect(savedMaterial?.roughness).toBeCloseTo(0.2);

    const sourceB = makeSource();
    const workingB = useSource(sourceB.root, 'B');
    const meshB = bodyMesh(workingB);
    expect(workingB.registry.idOf(meshB)).not.toBe(sessionIdA);

    const result = await applyProject(document, sourceRef);

    expect(result.ok).toBe(true);
    // The SAME live source node is reused, despite the different registry id.
    expect(workingB.resolveStable('s:0.0')).toBe(meshB);
    expect(meshB.position.toArray()).toEqual([4, 5, 6]);

    const materialB = meshB.material as MeshPhysicalMaterial;
    expect(materialB).not.toBe(materialA);
    expect(materialB.color.getHexString('srgb')).toBe('ff8800');
    expect(materialB.roughness).toBeCloseTo(0.2);
    // Class-specific state the inspector never exposed survives.
    expect(materialB.clearcoat).toBeCloseTo(0.7);
    expect(materialB.ior).toBeCloseTo(1.6);
    expect(materialB.side).toBe(DoubleSide);
  });

  it('leaves the scene, dirty flag and undo history untouched when restore fails', async () => {
    const working = useSource(makeSource().root, 'keep');
    const mesh = bodyMesh(working);
    mesh.position.set(1, 2, 3);

    const tree = buildSceneTree(working.root, working.registry);
    useEditorStore.getState().setTree(tree);
    useEditorStore.getState().setDirty(true);
    useEditorStore.getState().setModified(true);

    const objectId = working.registry.idOf(mesh)!;
    recordHistory({ kind: 'rename', objectId, before: mesh.name, after: 'Changed' }, 'Rename');
    const historyBefore = historyLength();
    const undoBefore = getHistoryState().undoLabel;

    const record = materialRecord();
    const good = meshNode({
      stableId: working.stableIdOf(mesh)!,
      name: mesh.name,
      position: [9, 9, 9],
      materials: [record],
    });
    const bad = meshNode({
      stableId: 'u:missing-source-node',
      name: 'Missing',
      materials: [record],
    });

    const document = emptyProjectDocument('bad', 'Bad');
    document.materials = { 'mat-1': record };
    document.nodes = [good, bad];

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Cannot restore/);
    // The valid first node was NOT partially applied.
    expect(mesh.position.toArray()).toEqual([1, 2, 3]);
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().isModified).toBe(true);
    expect(useEditorStore.getState().tree).toBe(tree);
    expect(historyLength()).toBe(historyBefore);
    expect(getHistoryState().undoLabel).toBe(undoBefore);
  });

  it('rejects a null node before touching the live scene', async () => {
    const working = useSource(makeSource().root, 'null-node');
    const mesh = bodyMesh(working);
    mesh.position.set(1, 2, 3);

    const tree = buildSceneTree(working.root, working.registry);
    useEditorStore.getState().setTree(tree);
    useEditorStore.getState().setDirty(true);
    useEditorStore.getState().setModified(true);

    const objectId = working.registry.idOf(mesh)!;
    recordHistory(
      { kind: 'rename', objectId, before: mesh.name, after: 'Changed' },
      'Rename',
    );
    const historyBefore = historyLength();
    const undoBefore = getHistoryState().undoLabel;

    const document = emptyProjectDocument('null-node', 'Null node');
    (document as unknown as { nodes: unknown[] }).nodes = [null];

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/nodes\[0\].*node object/i);
    expect(mesh.position.toArray()).toEqual([1, 2, 3]);
    expect(useEditorStore.getState().tree).toBe(tree);
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().isModified).toBe(true);
    expect(historyLength()).toBe(historyBefore);
    expect(getHistoryState().undoLabel).toBe(undoBefore);
  });

  it('rejects a v2 node without stableId even when a live source node is at that path', async () => {
    const working = useSource(makeSource().root, 'missing-stable');
    const mesh = bodyMesh(working);
    mesh.position.set(1, 2, 3);

    const tree = buildSceneTree(working.root, working.registry);
    useEditorStore.getState().setTree(tree);
    useEditorStore.getState().setDirty(true);

    const document = emptyProjectDocument('missing-stable', 'Missing stable id');
    document.nodes = [
      meshNode({
        name: mesh.name,
        position: [9, 9, 9],
      }),
    ];

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/nodes\[0\].*stableId is required/i);
    // Path fallback is v1-only: the live `s:0.0` node must not be touched.
    expect(mesh.position.toArray()).toEqual([1, 2, 3]);
    expect(useEditorStore.getState().tree).toBe(tree);
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it('rejects legacy v1 identities in v2 before mutating scene, registry, history, or dirty state', async () => {
    const working = useSource(makeSource().root, 'legacy-identity');
    const mesh = bodyMesh(working);
    const rootChildren = [...working.root.children];
    const registryIds = working.registry.ids();
    const meshStableId = working.stableIdOf(mesh);

    const objectId = working.registry.idOf(mesh)!;
    recordHistory(
      { kind: 'rename', objectId, before: mesh.name, after: 'Renamed' },
      'Rename',
    );
    const tree = buildSceneTree(working.root, working.registry);
    useEditorStore.getState().setTree(tree);
    useEditorStore.getState().setDirty(true);
    useEditorStore.getState().setModified(true);
    const historyBefore = historyLength();
    const undoBefore = getHistoryState().undoLabel;

    const document = emptyProjectDocument('legacy-identity', 'Legacy identity');
    document.nodes = [
      groupNode({ stableId: 'v1:legacy-container', name: 'Legacy container' }),
    ];

    const validation = validateProjectDocument(document);
    expect(validation.ok).toBe(false);
    if (!validation.ok) {
      expect(validation.error).toMatch(/stableId must start with "s:" or "u:"/i);
    }

    // The same legacy namespace remains readable while restoring a v1 document.
    const v1 = { ...document, formatVersion: 1 };
    expect(validateProjectDocument(v1).ok).toBe(true);

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/stableId must start with "s:" or "u:"/i);
    expect(working.root.children).toEqual(rootChildren);
    expect(working.registry.ids()).toEqual(registryIds);
    expect(working.stableIdOf(mesh)).toBe(meshStableId);
    expect(useEditorStore.getState().tree).toBe(tree);
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().isModified).toBe(true);
    expect(historyLength()).toBe(historyBefore);
    expect(getHistoryState().undoLabel).toBe(undoBefore);
  });

  it('gives migrated v1 editor nodes current-format identities before saving v2', async () => {
    const working = useSource(new Group(), 'v1-migration');
    const document = emptyProjectDocument('v1-migration', 'Migrated v1');
    document.formatVersion = 1;
    document.nodes = [groupNode({ name: 'Legacy editor group' })];

    const result = await applyProject(document);

    expect(result.ok).toBe(true);
    const restored = working.root.children[0];
    expect(restored).toBeInstanceOf(Group);
    expect(working.stableIdOf(restored)).toMatch(/^u:/);

    const saved = serialiseWorkingScene(working);
    const next = emptyProjectDocument('v1-migration-v2', 'Migrated v1');
    next.nodes = saved.nodes;
    next.materials = saved.materials;
    next.textures = saved.textures;

    expect(validateProjectDocument(next).ok).toBe(true);
  });

  it('rejects malformed nested children before touching the live scene', async () => {
    const working = useSource(makeSource().root, 'bad-child');
    const rootChildren = [...working.root.children];
    const record = materialRecord();
    const child = meshNode({ stableId: 'u:bad-child', materials: [record] });
    child.position = ['left', 0, 0] as unknown as ProjectNode['position'];
    const parent = groupNode({ stableId: 'u:bad-parent', children: [child] });

    const document = emptyProjectDocument('bad-child', 'Bad child');
    document.materials = { 'mat-1': record };
    document.nodes = [parent];

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/position/i);
    expect(working.root.children).toEqual(rootChildren);
  });

  it('fails preflight for missing imported groups and objects, but rebuilds editor groups', async () => {
    const working = useSource(new Group(), 'missing-imported');

    const missingGroupDoc = emptyProjectDocument('missing-group', 'Missing group');
    missingGroupDoc.nodes = [
      groupNode({ stableId: 's:0', name: 'Missing imported group' }),
    ];

    const missingGroup = await applyProject(missingGroupDoc);

    expect(missingGroup.ok).toBe(false);
    expect(missingGroup.error).toMatch(/source group is not present/i);
    expect(working.root.children).toHaveLength(0);

    const missingObjectDoc = emptyProjectDocument('missing-object', 'Missing object');
    missingObjectDoc.nodes = [
      groupNode({
        stableId: 's:0',
        kind: 'object',
        name: 'Missing imported object',
      }),
    ];

    const missingObject = await applyProject(missingObjectDoc);

    expect(missingObject.ok).toBe(false);
    expect(missingObject.error).toMatch(/source object is not present/i);
    expect(working.root.children).toHaveLength(0);

    const editorGroupDoc = emptyProjectDocument('editor-group', 'Editor group');
    editorGroupDoc.nodes = [
      groupNode({ stableId: 'u:editor-container', name: 'Editor container' }),
    ];

    const editorGroup = await applyProject(editorGroupDoc);

    expect(editorGroup.ok).toBe(true);
    const restored = working.resolveStable('u:editor-container');
    expect(restored).toBeInstanceOf(Group);
    expect(working.root.children).toContain(restored);
  });

  it('keeps the old scene and undo history usable when cleanup fails at the commit boundary', async () => {
    const working = useSource(makeSource().root, 'cleanup-boundary');
    const mesh = bodyMesh(working);
    const parentBefore = mesh.parent;
    const originalName = mesh.name;
    mesh.position.set(1, 2, 3);

    const objectId = working.registry.idOf(mesh)!;
    recordHistory(
      { kind: 'rename', objectId, before: originalName, after: 'Renamed' },
      'Rename',
    );
    mesh.name = 'Renamed';

    const tree = buildSceneTree(working.root, working.registry);
    useEditorStore.getState().setTree(tree);
    useEditorStore.getState().setDirty(true);
    useEditorStore.getState().setModified(true);
    const historyBefore = historyLength();
    const undoBefore = getHistoryState().undoLabel;

    // `detachHistoryEntries` empties the serialisable stack and then publishes.
    // Publishing is the last fallible, still-reversible step of the commit; the
    // old resources have deliberately NOT been released yet.
    const setHistoryState = vi
      .spyOn(useEditorStore.getState(), 'setHistoryState')
      .mockImplementationOnce(() => {
        throw new Error('history cleanup failed');
      });

    const result = await applyProject(emptyProjectDocument('cleanup', 'Cleanup'));

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/history cleanup failed/i);
    expect(mesh.parent).toBe(parentBefore);
    expect(working.resolve(objectId)).toBe(mesh);
    expect(working.registry.idOf(mesh)).toBe(objectId);
    expect(mesh.name).toBe('Renamed');
    expect(mesh.position.toArray()).toEqual([1, 2, 3]);
    expect(useEditorStore.getState().tree).toBe(tree);
    expect(useEditorStore.getState().isDirty).toBe(true);
    expect(useEditorStore.getState().isModified).toBe(true);
    expect(historyLength()).toBe(historyBefore);
    expect(getHistoryState().undoLabel).toBe(undoBefore);

    // Proving the old history is actually usable, not just present.
    setHistoryState.mockRestore();
    const undone = undo();
    expect(undone.ok).toBe(true);
    expect(mesh.name).toBe(originalName);
  });

  it('keeps the committed scene when post-commit resource cleanup fails', async () => {
    const working = useSource(makeSource().root, 'cleanup-after-commit');
    const mesh = bodyMesh(working);
    const custom = new MeshStandardMaterial();
    working.claimMaterial(custom);
    mesh.material = custom;

    // The final sweep tries to dispose the now-unreferenced material. Its
    // failure happens AFTER the new scene is committed, so it must not roll back
    // against resources that may already be half-disposed.
    vi.spyOn(MeshStandardMaterial.prototype, 'dispose').mockImplementationOnce(() => {
      throw new Error('dispose failed');
    });

    const result = await applyProject(emptyProjectDocument('cleanup-after', 'Cleanup after'));

    expect(result.ok).toBe(true);
    expect(working.root.children).toHaveLength(0);
    expect(useEditorStore.getState().tree).toEqual([]);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it('disposes staged materials and textures when node preflight fails', async () => {
    const working = useSource(new Group(), 'staged');
    const bitmap = { width: 2, height: 2, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    const materialDispose = vi.spyOn(MeshStandardMaterial.prototype, 'dispose');
    const textureDispose = vi.spyOn(Texture.prototype, 'dispose');

    const record = materialRecord({ textures: { map: 'tex-1' } });
    const document = emptyProjectDocument('staged', 'Staged');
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
    document.nodes = [meshNode({ stableId: 'u:missing-source-node', materials: [record] })];

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(materialDispose).toHaveBeenCalled();
    expect(textureDispose).toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalled();
    expect(working.ownedMaterials.size).toBe(0);
    expect(working.ownedTextures.size).toBe(0);
  });

  it('refuses a project saved from a different source model before mutating', async () => {
    const working = useSource(makeSource().root, 'source-check');
    const mesh = bodyMesh(working);
    mesh.position.set(2, 2, 2);
    useEditorStore.getState().setDirty(true);

    const document = emptyProjectDocument('mismatch', 'Mismatch');
    document.source = { modelId: 'model-a', modelName: 'Model A', fileUrl: '/a.glb' };
    document.nodes = [meshNode({ stableId: 's:0.0', position: [9, 9, 9], materials: [materialRecord()] })];
    document.materials = { 'mat-1': materialRecord() };

    const wrongModel = await applyProject(document, {
      modelId: 'model-b',
      modelName: 'Model B',
      fileUrl: '/b.glb',
    });
    expect(wrongModel.ok).toBe(false);
    expect(wrongModel.error).toMatch(/belongs to|different model/);

    const noModel = await applyProject(document);
    expect(noModel.ok).toBe(false);
    expect(noModel.error).toMatch(/Open that model/);

    expect(mesh.position.toArray()).toEqual([2, 2, 2]);
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it('refuses a project whose required texture is missing', async () => {
    const working = useSource(new Group(), 'missing-texture');
    useEditorStore.getState().setDirty(true);

    const record = materialRecord({ textures: { map: 'tex-missing' } });
    const document = emptyProjectDocument('missing-texture', 'Missing texture');
    document.materials = { 'mat-1': record };
    document.nodes = [meshNode({ stableId: 'u:missing-source-node', materials: [record] })];

    const result = await applyProject(document);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/tex-missing/);
    expect(working.root.children).toHaveLength(0);
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it('inherits the source key on copy-on-write and retains class-specific state', async () => {
    const sourceA = makeSource({ shared: true });
    const workingA = useSource(sourceA.root, 'cow-a');
    const meshA = bodyMesh(workingA);
    const original = meshA.material as MeshPhysicalMaterial;

    // Two live users force a copy-on-write clone for Body only.
    const clone = workingA.takeOwnershipOfMaterial(meshA, 0) as MeshPhysicalMaterial;
    expect(clone).not.toBe(original);
    expect(workingA.materialSourceKey(clone)).toBe(workingA.materialSourceKey(original));
    clone.color.set('#00ff00');
    clone.roughness = 0.15;

    const document = await captureProject('cow', 'Copy on write', null);
    const sourceB = makeSource({ shared: true });
    const workingB = useSource(sourceB.root, 'cow-b');

    const result = await applyProject(document);

    expect(result.ok).toBe(true);
    const restored = bodyMesh(workingB).material as MeshPhysicalMaterial;
    expect(restored.color.getHexString('srgb')).toBe('00ff00');
    expect(restored.roughness).toBeCloseTo(0.15);
    expect(restored.clearcoat).toBeCloseTo(0.7);
    expect(restored.ior).toBeCloseTo(1.6);
    expect(restored.side).toBe(DoubleSide);
  });

  it('round-trips every editor-supported property on an editor-created material', async () => {
    const sourceA = makeSource();
    const workingA = useSource(sourceA.root, 'editor-a');
    const meshA = bodyMesh(workingA);

    const custom = new MeshStandardMaterial({
      color: 0x123456,
      roughness: 0.25,
      metalness: 0.75,
      emissive: 0x102030,
      emissiveIntensity: 2,
      opacity: 0.6,
      transparent: true,
      depthWrite: false,
    });
    custom.name = 'Custom paint';
    workingA.claimMaterial(custom);
    meshA.material = custom;

    const document = await captureProject('editor-material', 'Editor material', null);
    const saved = document.nodes[0]?.children[0]?.materials?.[0];
    expect(saved?.origin).toBe('editor');
    expect(saved?.sourceKey).toBeUndefined();

    const sourceB = makeSource();
    const workingB = useSource(sourceB.root, 'editor-b');
    const result = await applyProject(document);

    expect(result.ok).toBe(true);
    const restored = bodyMesh(workingB).material as MeshStandardMaterial;
    expect(restored.name).toBe('Custom paint');
    expect(restored.color.getHexString('srgb')).toBe('123456');
    expect(restored.roughness).toBeCloseTo(0.25);
    expect(restored.metalness).toBeCloseTo(0.75);
    expect(restored.emissive.getHexString('srgb')).toBe('102030');
    expect(restored.emissiveIntensity).toBeCloseTo(2);
    expect(restored.opacity).toBeCloseTo(0.6);
    expect(restored.transparent).toBe(true);
    expect(restored.depthWrite).toBe(false);
  });

  it('refuses to save an unsupported editor-created material rather than changing it', () => {
    const working = useSource(makeSource().root, 'unsupported');
    const mesh = bodyMesh(working);
    const shader = new ShaderMaterial({
      vertexShader: 'void main() {}',
      fragmentShader: 'void main() {}',
    });
    shader.name = 'Custom shader';
    working.claimMaterial(shader);
    mesh.material = shader;

    expect(() => serialiseWorkingScene(working)).toThrow(/cannot be saved/i);
  });

  it('restores a source-backed unsupported material by reference', async () => {
    const sourceA = makeSource();
    const shaderA = new ShaderMaterial({
      vertexShader: 'void main() {}',
      fragmentShader: 'void main() {}',
    });
    shaderA.name = 'Imported shader';
    sourceA.mesh.material = shaderA;
    useSource(sourceA.root, 'shader-a');
    const document = await captureProject('shader-project', 'Shader project', null);
    const saved = document.nodes[0]?.children[0]?.materials?.[0];
    expect(saved?.sourceKey).toBeTruthy();
    expect(saved?.type).toBe('ShaderMaterial');
    expect(saved?.color).toBeUndefined();

    const sourceB = makeSource();
    const shaderB = new ShaderMaterial({
      vertexShader: 'void main() {}',
      fragmentShader: 'void main() {}',
    });
    shaderB.name = 'Imported shader';
    sourceB.mesh.material = shaderB;
    const workingB = useSource(sourceB.root, 'shader-b');

    const result = await applyProject(document);

    expect(result.ok).toBe(true);
    const restored = bodyMesh(workingB).material as ShaderMaterial;
    expect(restored.type).toBe('ShaderMaterial');
    expect(restored.name).toBe('Imported shader');
    expect(restored).not.toBe(shaderB);
  });

  it('claims restored textures and disposes them after a later project removes their mesh', async () => {
    const working = useSource(new Group(), 'texture-owner');
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 2, height: 2, close: vi.fn() })),
    );

    const record = materialRecord({ textures: { map: 'tex-1' } });
    const document = emptyProjectDocument('texture-owner', 'Texture owner');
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
      meshNode({
        stableId: 'u:restored-box',
        name: 'Restored box',
        primitive: { kind: 'box', params: defaultParams('box') },
        materials: [record],
      }),
    ];

    const first = await applyProject(document);
    expect(first.ok).toBe(true);

    const restoredMesh = working.resolveStable('u:restored-box') as Mesh | null;
    expect(restoredMesh).not.toBeNull();
    const restoredMaterial = restoredMesh!.material as MeshStandardMaterial;
    const restoredTexture = restoredMaterial.map;
    expect(restoredTexture).not.toBeNull();
    expect(working.ownsTexture(restoredTexture)).toBe(true);

    const materialDispose = vi.spyOn(restoredMaterial, 'dispose');
    const textureDispose = vi.spyOn(restoredTexture!, 'dispose');

    const second = await applyProject(emptyProjectDocument('empty', 'Empty'));

    expect(second.ok).toBe(true);
    expect(working.resolveStable('u:restored-box')).toBeNull();
    expect(working.ownedMaterials.has(restoredMaterial)).toBe(false);
    expect(working.ownedTextures.has(restoredTexture!)).toBe(false);
    expect(materialDispose).toHaveBeenCalled();
    expect(textureDispose).toHaveBeenCalled();

    // Reopening the first project must be able to recreate the detached
    // primitive with the same stable id, rather than failing on a stale binding.
    const third = await applyProject(document);
    expect(third.ok).toBe(true);
    const recreated = working.resolveStable('u:restored-box') as Mesh | null;
    expect(recreated).not.toBeNull();
    const recreatedMaterial = recreated!.material as MeshStandardMaterial;
    expect(working.ownsTexture(recreatedMaterial.map)).toBe(true);
  });

  it('keeps source baselines available for later project restores', async () => {
    const sourceA = makeSource();
    useSource(sourceA.root, 'baseline-a');
    const document = await captureProject('baseline', 'Baseline', null);

    const sourceB = makeSource();
    const workingB = useSource(sourceB.root, 'baseline-b');
    const baseline = workingB.sourceMaterial('sm-1');
    expect(baseline).not.toBeNull();

    const first = await applyProject(document);
    expect(first.ok).toBe(true);
    expect(workingB.sourceMaterial('sm-1')).toBe(baseline);
    expect(workingB.ownedMaterials.has(baseline!)).toBe(true);
    // The scene uses a restored clone, not the template itself.
    expect(bodyMesh(workingB).material).not.toBe(baseline);

    const second = await applyProject(emptyProjectDocument('empty', 'Empty'));

    expect(second.ok).toBe(true);
    // The empty project removed the restored clone, but the imported material
    // template is still there for the next project that needs it.
    expect(workingB.sourceMaterial('sm-1')).toBe(baseline);
    expect(workingB.ownedMaterials.has(baseline!)).toBe(true);
  });

  it('resolves stable identities independently of the registry id prefix', () => {
    const source = makeSource();
    const working = createWorkingScene(source.root, { idPrefix: 'one' });
    created.push(working);
    const mesh = bodyMesh(working);

    expect(working.stableIdOf(mesh)).toBe('s:0.0');
    expect(working.registry.idOf(mesh)).toMatch(/^one-/);

    // Renaming and reparenting must not change persistent identity.
    mesh.name = 'Renamed body';
    working.root.add(mesh);
    expect(working.stableIdOf(mesh)).toBe('s:0.0');
    expect(working.resolveStable('s:0.0')).toBe(mesh);

    // Editor-created identity is minted once and is idempotent.
    const editor = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    const stable = working.ensureStableId(editor);
    expect(stable).toMatch(/^u:/);
    expect(working.ensureStableId(editor)).toBe(stable);
  });
});
