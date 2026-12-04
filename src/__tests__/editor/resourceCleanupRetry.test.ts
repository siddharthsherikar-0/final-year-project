import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Texture } from 'three';
import { createWorkingScene, type WorkingScene } from '@/editor/workingScene';
import { detachObjects } from '@/editor/history/operations';
import {
  pendingHistoryCleanupCount,
  releaseHistoryEntries,
  type HistoryEntry,
} from '@/editor/history/history';

/**
 * Failed disposal must leave the resource tracked, not silently leak it.
 * A retry - a later release call, a sweep, or a later history cleanup - must be
 * able to finish the job without touching the live scene graph.
 */

const createdScenes: WorkingScene[] = [];

function scene(): WorkingScene {
  const working = createWorkingScene(new Group(), { idPrefix: 'cleanup-retry' });
  createdScenes.push(working);
  return working;
}

afterEach(() => {
  for (const working of createdScenes) working.dispose();
  createdScenes.length = 0;
  vi.restoreAllMocks();
});

describe('retryable resource cleanup', () => {
  it('keeps geometry ownership after dispose throws and releases it on retry', () => {
    const working = scene();
    const geometry = new BoxGeometry();
    working.claimGeometry(geometry);
    const dispose = vi
      .spyOn(geometry, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('geometry dispose failed');
      });

    expect(() => working.releaseGeometryIfUnused(geometry)).toThrow(/geometry dispose failed/);
    expect(working.ownedGeometries.has(geometry)).toBe(true);

    expect(working.releaseGeometryIfUnused(geometry)).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(working.ownedGeometries.has(geometry)).toBe(false);
  });

  it('keeps material ownership after dispose throws and releases it on retry', () => {
    const working = scene();
    const material = new MeshStandardMaterial();
    working.claimMaterial(material);
    const dispose = vi
      .spyOn(material, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('material dispose failed');
      });

    expect(() => working.releaseMaterialIfUnused(material)).toThrow(/material dispose failed/);
    expect(working.ownedMaterials.has(material)).toBe(true);

    expect(working.releaseMaterialIfUnused(material)).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(working.ownedMaterials.has(material)).toBe(false);
  });

  it('keeps texture ownership after dispose throws and releases it on retry', () => {
    const working = scene();
    const texture = new Texture();
    working.claimTexture(texture);
    const dispose = vi
      .spyOn(texture, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('texture dispose failed');
      });

    expect(() => working.releaseTextureIfUnused(texture)).toThrow(/texture dispose failed/);
    expect(working.ownedTextures.has(texture)).toBe(true);
    expect(working.textureRecords.has(texture)).toBe(true);

    expect(working.releaseTextureIfUnused(texture)).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(working.ownedTextures.has(texture)).toBe(false);
    expect(working.textureRecords.has(texture)).toBe(false);
  });

  it('keeps whole-scene disposal resumable after one resource throws', () => {
    const working = scene();
    const parent = new Group();
    parent.add(working.root);

    const texture = new Texture();
    const failingMaterial = new MeshStandardMaterial();
    const survivingMaterial = new MeshStandardMaterial();
    const geometry = new BoxGeometry();
    working.claimTexture(texture);
    working.claimMaterial(failingMaterial);
    working.claimMaterial(survivingMaterial);
    working.claimGeometry(geometry);

    const textureDispose = vi.spyOn(texture, 'dispose');
    const geometryDispose = vi.spyOn(geometry, 'dispose');
    const survivingDispose = vi.spyOn(survivingMaterial, 'dispose');
    const failingDispose = vi
      .spyOn(failingMaterial, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('whole-scene material dispose failed');
      });

    working.dispose();

    // The throw must not abort the rest of the teardown: textures, other
    // materials and geometries all still run exactly once.
    expect(failingDispose).toHaveBeenCalledTimes(1);
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(survivingDispose).toHaveBeenCalledTimes(1);
    expect(geometryDispose).toHaveBeenCalledTimes(1);

    // The failed resource remains owned; successful ones are no longer owned,
    // so a retry cannot dispose them twice.
    expect(working.ownedMaterials.has(failingMaterial)).toBe(true);
    expect(working.ownedMaterials.has(survivingMaterial)).toBe(false);
    expect(working.ownedTextures.has(texture)).toBe(false);
    expect(working.ownedGeometries.has(geometry)).toBe(false);
    expect(working.disposed).toBe(false);

    // A partial failure must not clear scene identity or detach the root.
    expect(working.registry.size).toBeGreaterThan(0);
    expect(working.root.parent).toBe(parent);

    working.dispose();

    expect(failingDispose).toHaveBeenCalledTimes(2);
    expect(textureDispose).toHaveBeenCalledTimes(1);
    expect(survivingDispose).toHaveBeenCalledTimes(1);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(working.ownedMaterials.size).toBe(0);
    expect(working.ownedTextures.size).toBe(0);
    expect(working.ownedGeometries.size).toBe(0);
    expect(working.disposed).toBe(true);
    expect(working.registry.size).toBe(0);
    expect(working.root.parent).toBeNull();

    // A completed teardown stays idempotent.
    working.dispose();
    expect(failingDispose).toHaveBeenCalledTimes(2);
  });

  it('keeps failed history cleanup queued and succeeds on a later cleanup attempt', () => {
    const root = new Group();
    const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    mesh.name = 'Parked';
    root.add(mesh);
    const working = createWorkingScene(root, { idPrefix: 'history-retry' });
    createdScenes.push(working);

    const workingMesh = working.root.children[0] as Mesh;
    const custom = new MeshStandardMaterial();
    working.claimMaterial(custom);
    workingMesh.material = custom;

    const id = working.registry.idOf(workingMesh);
    expect(id).toBeTruthy();
    const outcome = detachObjects(working, [id!]);
    expect(outcome.detached).toHaveLength(1);

    const entry: HistoryEntry = {
      id: 'cleanup-entry',
      label: 'Delete',
      op: { kind: 'delete', objectIds: [id!] },
      coalesceKey: null,
      parkedId: outcome.parkedId,
      at: Date.now(),
    };

    const dispose = vi
      .spyOn(custom, 'dispose')
      .mockImplementationOnce(() => {
        throw new Error('history material dispose failed');
      });

    releaseHistoryEntries([entry]);

    // The failure is swallowed at the committed-scene boundary, but the entry
    // and the material remain tracked rather than being dropped.
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(pendingHistoryCleanupCount()).toBe(1);
    expect(working.ownedMaterials.has(custom)).toBe(true);
    expect(working.root.children).toHaveLength(0);

    releaseHistoryEntries([]);

    expect(dispose).toHaveBeenCalledTimes(2);
    expect(pendingHistoryCleanupCount()).toBe(0);
    expect(working.ownedMaterials.has(custom)).toBe(false);
  });
});
