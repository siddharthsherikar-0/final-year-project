import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  Group,
  LinearMipmapLinearFilter,
  Mesh,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  NearestFilter,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
} from 'three';
import { createWorkingScene, type WorkingScene } from '@/editor/workingScene';
import { setEditorWorkingScene } from '@/editor/editorRuntime';
import { useEditorStore } from '@/stores/useEditorStore';
import { clearHistory } from '@/editor/history/history';
import { applyProject, captureProject } from '@/editor/projects/projectService';
import type { ProjectNode } from '@/editor/projects/projectFormat';

/**
 * Texture persistence, end to end.
 *
 * These tests save from one REAL working scene and restore into a second REAL
 * working scene with a different registry prefix. jsdom cannot rasterise, so the
 * canvas encoder and image decoder are stubbed at the browser seams only; the
 * material/texture ownership and serialisation code is the production path.
 */

function makeSource(options: {
  shared?: boolean;
  material?: MeshStandardMaterial;
} = {}) {
  const root = new Group();
  root.name = 'Source';
  const group = new Group();
  group.name = 'Rig';

  const material = options.material ?? new MeshStandardMaterial({ color: 0x445566 });
  const body = new Mesh(new BoxGeometry(1, 1, 1), material);
  body.name = 'Body';
  group.add(body);

  const second = options.shared
    ? new Mesh(new BoxGeometry(1, 1, 1), material)
    : null;
  if (second) {
    second.name = 'Second';
    group.add(second);
  }

  root.add(group);
  return { root, group, body, second, material };
}

function textureWithSize(name: string): Texture {
  const texture = new Texture({ width: 2, height: 2 } as unknown as HTMLImageElement);
  texture.name = name;
  return texture;
}

function stubCanvasEncoder(): void {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() =>
      ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D) as unknown as typeof HTMLCanvasElement.prototype.getContext,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
    (callback: BlobCallback) => {
      callback(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    },
  );
}

describe('project texture persistence', () => {
  const created: WorkingScene[] = [];

  function useSource(source: Group, prefix: string): WorkingScene {
    const working = createWorkingScene(source, { idPrefix: prefix });
    created.push(working);
    setEditorWorkingScene(working);
    return working;
  }

  function named(working: WorkingScene, name: string): Mesh {
    const object = working.root.getObjectByName(name);
    if (!(object as Mesh | undefined)?.isMesh) throw new Error(`${name} mesh not found`);
    return object as Mesh;
  }

  beforeEach(() => {
    clearHistory();
    setEditorWorkingScene(null);
    useEditorStore.getState().resetEditor();
  });

  afterEach(() => {
    for (const working of created) working.dispose();
    created.length = 0;
    clearHistory();
    setEditorWorkingScene(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useEditorStore.getState().resetEditor();
  });

  it('round-trips every sampling field and preserves texture identity', async () => {
    stubCanvasEncoder();

    const workingA = useSource(makeSource({ shared: true }).root, 'texture-fields-a');
    const bodyA = named(workingA, 'Body');
    const secondA = named(workingA, 'Second');

    const texture = textureWithSize('paint.png');
    texture.colorSpace = SRGBColorSpace;
    texture.flipY = false;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = MirroredRepeatWrapping;
    texture.repeat.set(2.5, 3.5);
    texture.offset.set(0.25, 0.75);
    texture.rotation = 0.35;
    texture.center.set(0.1, 0.9);
    texture.magFilter = NearestFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = false;
    texture.anisotropy = 8;
    workingA.claimTexture(texture);

    const materialA = new MeshStandardMaterial();
    materialA.name = 'Textured A';
    materialA.map = texture;
    workingA.claimMaterial(materialA);

    const materialB = new MeshStandardMaterial();
    materialB.name = 'Textured B';
    materialB.map = texture;
    workingA.claimMaterial(materialB);

    bodyA.material = materialA;
    secondA.material = materialB;

    const document = await captureProject('texture-fields', 'Texture fields', null);
    expect(Object.keys(document.textures)).toHaveLength(1);

    const saved = Object.values(document.textures)[0]!;
    expect(saved.flipY).toBe(false);
    expect(saved.wrapS).toBe(RepeatWrapping);
    expect(saved.wrapT).toBe(MirroredRepeatWrapping);
    expect(saved.repeat).toEqual([2.5, 3.5]);
    expect(saved.offset).toEqual([0.25, 0.75]);
    expect(saved.rotation).toBeCloseTo(0.35);
    expect(saved.center).toEqual([0.1, 0.9]);
    expect(saved.magFilter).toBe(NearestFilter);
    expect(saved.minFilter).toBe(LinearMipmapLinearFilter);
    expect(saved.generateMipmaps).toBe(false);
    expect(saved.anisotropy).toBe(8);
    expect(saved.colorSpace).toBe(SRGBColorSpace);

    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 2, height: 2, close: vi.fn() })),
    );

    const workingB = useSource(makeSource({ shared: true }).root, 'texture-fields-b');
    const result = await applyProject(document);

    expect(result.ok).toBe(true);
    const bodyMaterial = named(workingB, 'Body').material as MeshStandardMaterial;
    const secondMaterial = named(workingB, 'Second').material as MeshStandardMaterial;
    expect(bodyMaterial).not.toBe(secondMaterial);

    const restored = bodyMaterial.map;
    expect(restored).not.toBeNull();
    expect(restored).not.toBe(texture);
    expect(secondMaterial.map).toBe(restored);
    expect(restored!.flipY).toBe(false);
    expect(restored!.wrapS).toBe(RepeatWrapping);
    expect(restored!.wrapT).toBe(MirroredRepeatWrapping);
    expect(restored!.repeat.toArray()).toEqual([2.5, 3.5]);
    expect(restored!.offset.toArray()).toEqual([0.25, 0.75]);
    expect(restored!.rotation).toBeCloseTo(0.35);
    expect(restored!.center.toArray()).toEqual([0.1, 0.9]);
    expect(restored!.magFilter).toBe(NearestFilter);
    expect(restored!.minFilter).toBe(LinearMipmapLinearFilter);
    expect(restored!.generateMipmaps).toBe(false);
    expect(restored!.anisotropy).toBe(8);
    expect(restored!.colorSpace).toBe(SRGBColorSpace);
    expect(workingB.ownsTexture(restored)).toBe(true);
  });

  it('round-trips a copy-on-write texture replacement without touching the source', async () => {
    stubCanvasEncoder();

    const sourceTextureA = textureWithSize('source-a.png');
    sourceTextureA.flipY = false;
    const sourceMaterialA = new MeshStandardMaterial({ map: sourceTextureA });
    const sourceA = makeSource({ shared: true, material: sourceMaterialA });
    const workingA = useSource(sourceA.root, 'texture-cow-a');
    const bodyA = named(workingA, 'Body');
    const secondA = named(workingA, 'Second');

    const editorTexture = textureWithSize('editor.png');
    editorTexture.wrapS = RepeatWrapping;
    workingA.claimTexture(editorTexture);

    const bodyMaterialA = workingA.takeOwnershipOfMaterial(bodyA, 0) as MeshStandardMaterial;
    expect(bodyMaterialA).not.toBe(sourceA.material);
    bodyMaterialA.map = editorTexture;

    const document = await captureProject('texture-cow', 'Texture COW', null);
    const groupNode = document.nodes[0] as ProjectNode;
    const savedBody = groupNode.children[0];
    const savedSecond = groupNode.children[1];
    expect(savedBody?.materials?.[0]?.textures?.map).toBeTruthy();
    expect(savedSecond?.materials?.[0]?.textures?.map).toBeUndefined();

    const sourceTextureB = textureWithSize('source-b.png');
    const sourceMaterialB = new MeshStandardMaterial({ map: sourceTextureB });
    const sourceB = makeSource({ shared: true, material: sourceMaterialB });
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 2, height: 2, close: vi.fn() })),
    );

    const workingB = useSource(sourceB.root, 'texture-cow-b');
    const result = await applyProject(document);

    expect(result.ok).toBe(true);
    const bodyMaterialB = named(workingB, 'Body').material as MeshStandardMaterial;
    const secondMaterialB = named(workingB, 'Second').material as MeshStandardMaterial;

    expect(bodyMaterialB.map).not.toBe(sourceTextureB);
    expect(bodyMaterialB.map?.wrapS).toBe(RepeatWrapping);
    expect(secondMaterialB.map).toBe(sourceTextureB);
    expect((workingB.sourceMaterial('sm-1') as MeshStandardMaterial).map).toBe(
      sourceTextureB,
    );

    // The SAVE is read-only, and restoring into another working scene never
    // mutates either the imported source or its baseline. The working baseline
    // is a material clone that deliberately shares the immutable source texture.
    expect(sourceA.material.map).toBe(sourceTextureA);
    expect(sourceB.material.map).toBe(sourceTextureB);
    expect(secondA.material).not.toBe(sourceA.material);
    expect((secondA.material as MeshStandardMaterial).map).toBe(sourceTextureA);
  });

  it('round-trips a cleared texture slot without mutating the source', async () => {
    const sourceTextureA = textureWithSize('source-a.png');
    const sourceMaterialA = new MeshStandardMaterial({ map: sourceTextureA });
    const sourceA = makeSource({ material: sourceMaterialA });
    const workingA = useSource(sourceA.root, 'texture-clear-a');
    const bodyA = named(workingA, 'Body');

    const bodyMaterialA = workingA.takeOwnershipOfMaterial(bodyA, 0) as MeshStandardMaterial;
    bodyMaterialA.map = null;

    const document = await captureProject('texture-clear', 'Texture clear', null);
    const savedBody = document.nodes[0]?.children[0];
    expect(savedBody?.materials?.[0]?.textures).toEqual({ map: null });

    const sourceTextureB = textureWithSize('source-b.png');
    const sourceMaterialB = new MeshStandardMaterial({ map: sourceTextureB });
    const sourceB = makeSource({ material: sourceMaterialB });
    const workingB = useSource(sourceB.root, 'texture-clear-b');
    const result = await applyProject(document);

    expect(result.ok).toBe(true);
    const restored = named(workingB, 'Body').material as MeshStandardMaterial;
    expect(restored.map).toBeNull();
    expect((workingB.sourceMaterial('sm-1') as MeshStandardMaterial).map).toBe(
      sourceTextureB,
    );
    expect(sourceB.material.map).toBe(sourceTextureB);
    expect(sourceA.material.map).toBe(sourceTextureA);
  });
});
