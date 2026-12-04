import { Group, Mesh, Texture } from 'three';
import type { BufferGeometry, Material, Object3D } from 'three';
import { useEditorStore } from '@/stores/useEditorStore';
import { getEditorWorkingScene } from '../editorRuntime';
import type { WorkingScene } from '../workingScene';
import { buildSceneTree } from '../sceneTree';
import {
  captureHistoryCheckpoint,
  detachHistoryEntries,
  releaseHistoryEntries,
  restoreHistoryCheckpoint,
  type HistoryEntry,
} from '../history/history';
import { restoreMaterials, serialiseWorkingScene } from './projectSerializer';
import {
  PROJECT_FORMAT_VERSION,
  validateProjectDocument,
  type ProjectDocument,
  type ProjectMaterial,
  type ProjectNode,
  type ProjectTexture,
} from './projectFormat';
import {
  listProjects,
  loadProjectRecord,
  saveProject,
  type ProjectSummary,
} from './projectStore';
import { buildPrimitiveGeometry, writePrimitiveMeta } from '../primitives';

/**
 * Project save / load.
 *
 * Saving serialises the LIVE scene rather than editor state, so what is restored
 * is what the user sees. Loading rebuilds the editable layer on top of the
 * source asset - the imported geometry, bones and original textures come from
 * the shared loader cache, and only the user's changes are reapplied. The
 * original uploaded asset is never overwritten or mutated.
 *
 * ================================ TRANSACTIONAL LOAD ================================
 * Opening a project is a transaction:
 *
 *   1. source check   - a project saved from model A cannot be applied to model B.
 *   2. decode         - every texture the document NEEDS is decoded first.
 *   3. stage          - materials and primitive geometries are built off-scene.
 *   4. preflight      - every node must resolve, or the whole load is refused.
 *   5. commit         - wire the graph and store state, then detach history.
 *   6. finalise       - release parked history/resources only after commit.
 *
 * Any failure before step 5 (or while detaching history at the end of step 5)
 * leaves the live scene, its resources, dirty flag and undo history exactly as
 * they were. Resource cleanup never runs before the commit point.
 * ====================================================================================
 */

export interface SaveResult {
  ok: boolean;
  error?: string;
  projectId?: string;
}

const RESTORE_CANCELLED_ERROR =
  'Project open was cancelled because the active scene changed.';

/**
 * Last revision this tab knows for each project.
 *
 * A save must be based on the revision the live scene was opened from, not the
 * revision at write time - otherwise a long-lived stale tab could silently
 * replace another tab's newer record. The map is updated only by a successful
 * load or save; the storage transaction still performs the authoritative check.
 */
const projectRevisions = new Map<string, number>();

/**
 * Identity of this tab's editor writer. It deliberately survives scene
 * replacement: a newer save after a reset must be able to replace an older
 * save from the same tab that happened to commit first.
 */
const writerIdentity = `writer:${Date.now().toString(36)}-${Math.random()
  .toString(36)
  .slice(2, 10)}`;
let saveAttemptCounter = 0;

function nextSaveAttempt(): number {
  saveAttemptCounter += 1;
  return saveAttemptCounter;
}

/**
 * Revision the scene is based on. A project known to this tab uses the revision
 * recorded when it was opened/saved; an unknown id falls back to a one-time
 * read, which is the best baseline available before the scene's first save.
 */
async function storedRevisionFor(id: string | null): Promise<number | null> {
  if (!id) return null;
  const known = projectRevisions.get(id);
  if (known !== undefined) return known;
  const record = await loadProjectRecord(id);
  return record?.revision ?? null;
}

interface StagedNode {
  node: ProjectNode;
  object: Object3D;
  stableId: string;
  created: boolean;
  geometry: BufferGeometry | null;
  parent: Object3D;
  previous: PreviousNodeState | null;
}

interface PreviousNodeState {
  name: string;
  visible: boolean;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
  material: Material | Material[] | null;
}

/** Re-encodes a decoded texture into bytes that can be stored and reloaded. */
async function encodeTexture(texture: Texture): Promise<Blob | null> {
  const source = texture.image as
    | ImageBitmap
    | HTMLImageElement
    | HTMLCanvasElement
    | { width?: number; height?: number }
    | undefined;
  if (!source) return null;

  const width = (source as { width?: number }).width ?? 0;
  const height = (source as { height?: number }).height ?? 0;
  if (width === 0 || height === 0) return null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(source as CanvasImageSource, 0, 0);

    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
  } catch {
    // A texture whose pixels cannot be read back (a GPU-only framebuffer, say)
    // must fail the save. Silently dropping it would write a document that looks
    // valid but reopens with missing images.
    return null;
  }
}

/** Builds the document for the current working scene. */
export async function captureProject(
  id: string,
  name: string,
  source: ProjectDocument['source'],
): Promise<ProjectDocument> {
  const working = getEditorWorkingScene();
  const now = Date.now();

  const base: ProjectDocument = {
    formatVersion: PROJECT_FORMAT_VERSION,
    id,
    name: name.trim() || 'Untitled project',
    createdAt: now,
    updatedAt: now,
    source,
    materials: {},
    textures: {},
    nodes: [],
  };

  if (!working) return base;

  // Texture encoding is asynchronous, so the walker is given a synchroniser it
  // can call per texture; the keys it returns are what the document references.
  const pending: Promise<void>[] = [];
  const textures: Record<string, ProjectTexture> = {};
  const failed: string[] = [];

  const serialised = serialiseWorkingScene(working, (key, texture) => {
    pending.push(
      encodeTexture(texture).then((blob) => {
        if (!blob) {
          failed.push(texture.name || key);
          return;
        }
        const image = texture.image as { width?: number; height?: number } | undefined;
        textures[key] = {
          key,
          name: texture.name || `${key}.png`,
          width: image?.width ?? 0,
          height: image?.height ?? 0,
          colorSpace: texture.colorSpace,
          flipY: texture.flipY,
          wrapS: texture.wrapS,
          wrapT: texture.wrapT,
          repeat: [texture.repeat.x, texture.repeat.y],
          offset: [texture.offset.x, texture.offset.y],
          rotation: texture.rotation,
          center: [texture.center.x, texture.center.y],
          magFilter: texture.magFilter,
          minFilter: texture.minFilter,
          generateMipmaps: texture.generateMipmaps,
          anisotropy: texture.anisotropy,
          data: blob,
        };
      }),
    );
  });

  await Promise.all(pending);

  if (failed.length > 0) {
    throw new Error(
      `Could not encode texture${failed.length === 1 ? '' : 's'} ${failed.join(', ')}. The project was not saved.`,
    );
  }

  return {
    ...base,
    materials: serialised.materials,
    textures,
    nodes: serialised.nodes,
  };
}

function disposeTexture(texture: Texture): void {
  const image = texture.image as { close?: () => void } | undefined;
  texture.dispose();
  try {
    image?.close?.();
  } catch {
    // A closed/GC'd bitmap is not an error worth surfacing.
  }
}

/**
 * Staged resources that could not be disposed while a restore was rolling back.
 *
 * They never reached working-scene ownership, so after `cleanupStaging` returns
 * these sets are the only remaining references. Entries are removed only after
 * disposal succeeds, which makes retries safe and idempotent.
 */
const pendingStagedMaterials = new Set<Material>();
const pendingStagedTextures = new Set<Texture>();
const pendingStagedGeometries = new Set<BufferGeometry>();

/**
 * Disposes a resource that has not been transferred to working-scene ownership.
 * A resource that became scene-owned is left to that owner; disposal failures
 * stay in the corresponding set for a later retry.
 */
function disposeStagedResource<T>(
  resource: T,
  pending: Set<T>,
  dispose: (resource: T) => void,
  isOwned: (resource: T) => boolean,
): void {
  if (isOwned(resource)) {
    pending.delete(resource);
    return;
  }

  try {
    dispose(resource);
    pending.delete(resource);
  } catch {
    // Do not replace the restore failure. Keep the unowned resource reachable.
    if (!isOwned(resource)) pending.add(resource);
  }
}

function disposeStagedMaterial(material: Material, working = getEditorWorkingScene()): void {
  disposeStagedResource(
    material,
    pendingStagedMaterials,
    (resource) => resource.dispose(),
    (resource) => !!working?.ownedMaterials.has(resource),
  );
}

function disposeStagedTexture(texture: Texture, working = getEditorWorkingScene()): void {
  disposeStagedResource(
    texture,
    pendingStagedTextures,
    disposeTexture,
    (resource) => !!working?.ownedTextures.has(resource),
  );
}

function disposeStagedGeometry(
  geometry: BufferGeometry,
  working = getEditorWorkingScene(),
): void {
  disposeStagedResource(
    geometry,
    pendingStagedGeometries,
    (resource) => resource.dispose(),
    (resource) => !!working?.ownedGeometries.has(resource),
  );
}

/** Retries resources left behind by an earlier failed staging cleanup. */
export function retryPendingStagedCleanup(): void {
  for (const material of [...pendingStagedMaterials]) {
    disposeStagedMaterial(material);
  }
  for (const texture of [...pendingStagedTextures]) {
    disposeStagedTexture(texture);
  }
  for (const geometry of [...pendingStagedGeometries]) {
    disposeStagedGeometry(geometry);
  }
}

/** Test seam: number of staged resources still awaiting successful cleanup. */
export function pendingStagedCleanupCount(): number {
  return (
    pendingStagedMaterials.size +
    pendingStagedTextures.size +
    pendingStagedGeometries.size
  );
}

/** Every texture key a material record actually references. */
function requiredTextureKeys(document: ProjectDocument): Set<string> {
  const required = new Set<string>();
  for (const material of Object.values(document.materials ?? {})) {
    for (const key of Object.values(material.textures ?? {})) {
      if (typeof key === 'string') required.add(key);
    }
  }
  return required;
}

type RestoreTexturesResult =
  | { ok: true; textures: Map<string, Texture> }
  | { ok: false; error: string };

/**
 * Decodes the textures the document needs.
 *
 * This happens before ANY scene mutation. A missing or unreadable texture is a
 * hard failure: silently leaving the slot empty would change the model's
 * appearance without telling the user.
 */
async function restoreTextures(
  document: ProjectDocument,
  working: WorkingScene,
  isCurrent: () => boolean,
): Promise<RestoreTexturesResult> {
  const textures = new Map<string, Texture>();
  const required = requiredTextureKeys(document);
  const records = document.textures ?? {};

  const fail = (error: string): RestoreTexturesResult => {
    for (const texture of textures.values()) disposeStagedTexture(texture, working);
    textures.clear();
    return { ok: false, error };
  };
  const cancel = (): RestoreTexturesResult => fail(RESTORE_CANCELLED_ERROR);

  for (const key of required) {
    const record = records[key];
    if (!record) {
      return fail(`This project needs texture "${key}", but its image data is missing.`);
    }
    if (typeof createImageBitmap !== 'function') {
      return fail('This browser cannot restore project textures.');
    }

    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(record.data);
    } catch {
      // A scene replacement during decoding takes precedence over the decode
      // failure: the stale restore must report cancellation, never success.
      if (!isCurrent()) return cancel();
      return fail(`Texture "${record.name || key}" could not be decoded.`);
    }

    const texture = new Texture(bitmap);
    texture.name = record.name;
    texture.colorSpace = record.colorSpace as Texture['colorSpace'];
    texture.flipY = record.flipY ?? true;
    if (typeof record.wrapS === 'number') texture.wrapS = record.wrapS as Texture['wrapS'];
    if (typeof record.wrapT === 'number') texture.wrapT = record.wrapT as Texture['wrapT'];
    if (Array.isArray(record.repeat)) texture.repeat.set(record.repeat[0], record.repeat[1]);
    if (Array.isArray(record.offset)) texture.offset.set(record.offset[0], record.offset[1]);
    if (typeof record.rotation === 'number') texture.rotation = record.rotation;
    if (Array.isArray(record.center)) texture.center.set(record.center[0], record.center[1]);
    if (typeof record.magFilter === 'number') {
      texture.magFilter = record.magFilter as Texture['magFilter'];
    }
    if (typeof record.minFilter === 'number') {
      texture.minFilter = record.minFilter as Texture['minFilter'];
    }
    if (typeof record.generateMipmaps === 'boolean') {
      texture.generateMipmaps = record.generateMipmaps;
    }
    if (typeof record.anisotropy === 'number') texture.anisotropy = record.anisotropy;
    texture.needsUpdate = true;
    textures.set(key, texture);

    // This is the only asynchronous boundary in the restore. A navigation or
    // model swap can replace the active scene while the bitmap decodes, so the
    // staged texture is abandoned and cleaned up before any scene mutation.
    if (!isCurrent()) return cancel();
  }

  return { ok: true, textures };
}

/** Rejects a project that was saved from a different source asset. */
function sourceMismatch(
  saved: ProjectDocument['source'],
  current: ProjectDocument['source'] | undefined,
): string | null {
  if (!saved) return null;

  if (saved.modelId) {
    const currentModelId = current?.modelId ?? null;
    if (!currentModelId) {
      return `This project was saved from "${saved.modelName ?? saved.modelId}". Open that model before opening the project.`;
    }
    if (currentModelId !== saved.modelId) {
      return `This project belongs to "${saved.modelName ?? saved.modelId}", not the model currently open.`;
    }
    return null;
  }

  if (saved.fileUrl) {
    const currentUrl = current?.fileUrl ?? null;
    if (currentUrl && currentUrl !== saved.fileUrl) {
      return 'This project belongs to a different model file.';
    }
    if (!currentUrl) {
      return 'This project belongs to a different model file. Open that model before opening the project.';
    }
  }

  return null;
}

function hasMeshFlag(object: Object3D): boolean {
  return (object as Mesh).isMesh === true;
}

/**
 * Applies a restored document onto the current working scene.
 *
 * The current source is passed so a project saved from another model can be
 * rejected before stable path ids (`s:0.2`) resolve against the wrong asset.
 */
export async function applyProject(
  document: ProjectDocument,
  currentSource?: ProjectDocument['source'],
): Promise<SaveResult> {
  const valid = validateProjectDocument(document);
  if (!valid.ok) return { ok: false, error: valid.error };

  const working = getEditorWorkingScene();
  if (!working) return { ok: false, error: 'Scene is not ready' };

  // Both identities must survive every asynchronous boundary in the restore.
  // `working` catches model/scene replacement; `sceneSession` catches resets and
  // project commits that replace the editor state without changing the scene.
  const sessionAtStart = useEditorStore.getState().sceneSession;
  const isCurrent = (): boolean =>
    getEditorWorkingScene() === working &&
    useEditorStore.getState().sceneSession === sessionAtStart;

  // A previous restore may have left staged resources behind when their
  // dispose() failed. They are independent of the live scene, so retry them
  // before validating the next document or creating another staging batch.
  retryPendingStagedCleanup();

  const mismatch = sourceMismatch(document.source, currentSource);
  if (mismatch) return { ok: false, error: mismatch };

  const restoredTextures = await restoreTextures(document, working, isCurrent);
  if (!restoredTextures.ok) return { ok: false, error: restoredTextures.error };

  const textureMap = restoredTextures.textures;
  if (!isCurrent()) {
    for (const texture of textureMap.values()) disposeStagedTexture(texture, working);
    return { ok: false, error: RESTORE_CANCELLED_ERROR };
  }

  const stagedTextures = [...textureMap.values()];
  const stagedMaterials = restoreMaterials(document.materials ?? {}, {
    working,
    resolveTexture: (key) => textureMap.get(key) ?? null,
    disposeMaterial: (material) => disposeStagedMaterial(material, working),
  });

  if (!stagedMaterials.ok) {
    for (const texture of stagedTextures) disposeStagedTexture(texture, working);
    return {
      ok: false,
      error: isCurrent() ? stagedMaterials.error : RESTORE_CANCELLED_ERROR,
    };
  }

  const materialByKey = new Map<string, Material>();
  const materialEntries = [...stagedMaterials.materials.values()];
  for (const [key, entry] of stagedMaterials.materials) materialByKey.set(key, entry.material);

  const plans: StagedNode[] = [];
  const planByStableId = new Map<string, StagedNode>();
  const geometryStaging: BufferGeometry[] = [];
  let plannedError: string | null = null;

  const fail = (message: string): void => {
    if (!plannedError) plannedError = message;
  };

  const resolveNode = (
    node: ProjectNode,
    path: string,
    parent: Object3D,
  ): StagedNode | null => {
    if (plannedError) return null;

    const explicitStableId = node.stableId ?? null;
    // Source paths (`s:`) are the document's strongest provenance statement:
    // the node came from the loaded asset, not from the editor. If that exact
    // source node is missing, inventing an empty Group would silently change the
    // model, so it is a hard preflight failure.
    const importedSourceNode = explicitStableId?.startsWith('s:') === true;
    // A missing container may only be rebuilt when the document says the editor
    // created it. v1 documents predate stable ids, so their containers retain
    // the legacy path-based behaviour. Current v2 editor nodes carry `u:`;
    // `v1:` remains readable only while restoring a v1 document.
    const legacyDocument = document.formatVersion < PROJECT_FORMAT_VERSION;
    const editorOriginContainer = explicitStableId
      ? explicitStableId.startsWith('u:') ||
        (legacyDocument && explicitStableId.startsWith('v1:'))
      : legacyDocument;
    let object: Object3D | null = null;
    let stableId: string | null = explicitStableId;

    if (explicitStableId) {
      object = working.resolveStable(explicitStableId);
    }

    // v1 compatibility in the SAME session: registry ids still match. A fresh
    // session fails this lookup and falls through to the deterministic path.
    // v2 validation requires a stable id, so these legacy fallbacks are
    // deliberately unreachable for current documents.
    if (!object && !explicitStableId && document.formatVersion < PROJECT_FORMAT_VERSION && node.id) {
      const legacy = working.resolve(node.id);
      if (legacy) {
        object = legacy;
        stableId = working.stableIdOf(legacy) ?? working.ensureStableId(legacy);
      }
    }

    // v1 compatibility across sessions: the saved tree path matches the source
    // path as long as the node was not moved before the project was saved.
    // Primitives are never matched by path: a primitive saved at root slot 0
    // must not silently resolve to an unrelated imported mesh at source path 0.
    if (
      !object &&
      !explicitStableId &&
      document.formatVersion < PROJECT_FORMAT_VERSION &&
      !node.primitive
    ) {
      const fallback = `s:${path}`;
      const candidate = working.resolveStable(fallback);
      if (candidate) {
        object = candidate;
        stableId = fallback;
      }
    }

    let created = false;
    let geometry: BufferGeometry | null = null;

    if (!object) {
      if (importedSourceNode) {
        fail(
          `Cannot restore "${node.name || explicitStableId || path}": its source ${node.kind ?? 'node'} is not present. Open the model this project was saved from.`,
        );
        return null;
      }

      if (node.primitive) {
        try {
          geometry = buildPrimitiveGeometry(node.primitive.kind, node.primitive.params);
        } catch {
          fail(`Could not rebuild the primitive "${node.name || explicitStableId || path}".`);
          return null;
        }

        const slots = node.materials ?? [];
        const firstRecord = slots.find((record): record is ProjectMaterial => record !== null);
        const firstMaterial = firstRecord ? materialByKey.get(firstRecord.key) ?? null : null;
        if (!firstMaterial) {
          disposeStagedGeometry(geometry, working);
          fail(`The primitive "${node.name || path}" has no material to restore.`);
          return null;
        }

        const mesh = new Mesh(geometry, firstMaterial);
        writePrimitiveMeta(mesh, node.primitive.kind, node.primitive.params);
        object = mesh;
        geometryStaging.push(geometry);
        created = true;
      } else {
        const kind = node.kind ?? (node.materials ? 'mesh' : 'group');
        if ((kind === 'group' || kind === 'object') && editorOriginContainer) {
          object = new Group();
          created = true;
        } else {
          fail(
            `Cannot restore "${node.name || explicitStableId || path}": its source ${kind} is not present. Open the model this project was saved from.`,
          );
          return null;
        }
      }
    }

    if (node.materials) {
      if (!hasMeshFlag(object)) {
        fail(`Cannot restore "${node.name || path}": the document says it is a mesh, but the live object is not.`);
        return null;
      }
      if (node.materials.length === 0) {
        fail(`Cannot restore "${node.name || path}": it has no material slots.`);
        return null;
      }
      for (const record of node.materials) {
        if (!record) continue;
        if (!materialByKey.has(record.key)) {
          fail(`Cannot restore "${node.name || path}": material "${record.key}" is missing from the document.`);
          return null;
        }
      }
    }

    // A v1 node has no persisted identity. Give migrated editor-created nodes a
    // current `u:` identity rather than the retired `v1:` namespace, so opening
    // a v1 project and saving it produces a valid v2 document.
    const assignedStableId = stableId ?? working.ensureStableId(object);
    if (planByStableId.has(assignedStableId)) {
      fail(`Cannot restore "${node.name || path}": two nodes claim the same identity.`);
      return null;
    }

    const mesh = hasMeshFlag(object) ? (object as Mesh) : null;
    const previous: PreviousNodeState | null = created
      ? null
      : {
          name: object.name,
          visible: object.visible,
          position: [object.position.x, object.position.y, object.position.z],
          quaternion: [
            object.quaternion.x,
            object.quaternion.y,
            object.quaternion.z,
            object.quaternion.w,
          ],
          scale: [object.scale.x, object.scale.y, object.scale.z],
          material: mesh
            ? Array.isArray(mesh.material)
              ? [...mesh.material]
              : mesh.material ?? null
            : null,
        };

    const plan: StagedNode = {
      node,
      object,
      stableId: assignedStableId,
      created,
      geometry,
      parent,
      previous,
    };
    plans.push(plan);
    planByStableId.set(assignedStableId, plan);

    for (let index = 0; index < node.children.length; index += 1) {
      const child = node.children[index];
      if (!child) {
        fail(`Cannot restore "${node.name || path}": a child node is missing.`);
        return null;
      }
      resolveNode(child, `${path}.${index}`, object);
    }

    return plan;
  };

  for (let index = 0; index < document.nodes.length; index += 1) {
    const node = document.nodes[index];
    if (!node) {
      fail(`Cannot restore: node ${index} is missing.`);
      break;
    }
    resolveNode(node, String(index), working.root);
    if (plannedError) break;
  }

  const claimedMaterials: Material[] = [];
  const claimedTextures: Texture[] = [];
  const claimedGeometries: BufferGeometry[] = [];

  const cleanupStaging = (): void => {
    // A failed commit may already have released some claimed resources. Those
    // were disposed by release*IfUnused and must not be disposed a second time.
    const claimed = new Set<Material | Texture | BufferGeometry>([
      ...claimedMaterials,
      ...claimedTextures,
      ...claimedGeometries,
    ]);

    for (const entry of materialEntries) {
      if (claimed.has(entry.material)) continue;
      if (!working.ownedMaterials.has(entry.material)) {
        disposeStagedMaterial(entry.material, working);
      }
    }
    for (const texture of stagedTextures) {
      if (claimed.has(texture)) continue;
      if (!working.ownedTextures.has(texture)) {
        disposeStagedTexture(texture, working);
      }
    }
    for (const geometry of geometryStaging) {
      if (claimed.has(geometry)) continue;
      if (!working.ownsGeometry(geometry)) {
        disposeStagedGeometry(geometry, working);
      }
    }
  };

  // Staging is synchronous today, but this is the final pre-commit guard. If a
  // scene/session replacement happened after the decode boundary, every staged
  // resource is still unclaimed and must be cleaned up before returning.
  if (!isCurrent()) {
    cleanupStaging();
    return { ok: false, error: RESTORE_CANCELLED_ERROR };
  }

  if (plannedError) {
    cleanupStaging();
    return { ok: false, error: plannedError };
  }

  // Snapshot every parent ordering before any mutation, so an unexpected commit
  // error can put the old graph back exactly - including nested subtrees whose
  // parent container is also removed by the document.
  const parentOrders = new Map<Object3D, Object3D[]>();
  working.root.traverse((object) => {
    parentOrders.set(object, [...object.children]);
  });

  const registryIds: Array<[Object3D, string]> = [];
  for (const id of working.registry.ids()) {
    const object = working.registry.resolve(id);
    if (object) registryIds.push([object, id]);
  }

  const historyBefore = captureHistoryCheckpoint();
  const storeBefore = useEditorStore.getState();

  let detachedHistory: HistoryEntry[] | undefined;
  let committed = false;

  try {
    // Detach everything the document does not mention, so a load shows exactly
    // what was saved rather than merging with the previous session's scene.
    const keep = new Set(plans.map((plan) => plan.stableId));
    const doomed: Object3D[] = [];
    working.root.traverse((object) => {
      if (object === working.root) return;
      const stableId = working.stableIdOf(object);
      if (!stableId) return; // editor helper / runtime-only child
      if (!keep.has(stableId)) doomed.push(object);
    });
    for (const object of doomed) object.removeFromParent();

    // Apply in pre-order: a parent is attached before its children.
    for (const plan of plans) {
      plan.parent.add(plan.object);
      plan.object.name = plan.node.name;
      plan.object.visible = plan.node.visible;
      plan.object.position.set(...plan.node.position);
      plan.object.quaternion.set(...plan.node.quaternion);
      plan.object.scale.set(...plan.node.scale);

      if (plan.created) {
        if (plan.geometry) {
          working.claimGeometry(plan.geometry);
          claimedGeometries.push(plan.geometry);
        }
        working.registerObject(plan.object, plan.stableId);
      }

      if (plan.node.materials && hasMeshFlag(plan.object)) {
        const mesh = plan.object as Mesh;
        const slots = plan.node.materials.map((record) =>
          record ? materialByKey.get(record.key) ?? null : null,
        );
        // Keep null placeholders in their slot positions: geometry groups refer
        // to material indices, so collapsing the array would shift them.
        mesh.material = slots.length === 1 ? (slots[0] as Material) : (slots as Material[]);
      }
    }

    working.registry.prune(working.root);

    // Build the serialisable tree before committing store state.
    const tree = buildSceneTree(working.root, working.registry);

    // Claim only now. From here on, disposal is governed by real scene usage.
    for (const entry of materialEntries) {
      working.claimRestoredMaterial(entry.material, entry.sourceKey);
      claimedMaterials.push(entry.material);
    }
    for (const texture of stagedTextures) {
      working.claimTexture(texture);
      claimedTextures.push(texture);
    }

    // Commit the editor view. These setters do not destroy the old scene.
    const store = useEditorStore.getState();
    store.setTree(tree);
    store.clearSelection();
    store.bumpGeometryEpoch();
    store.bumpMaterialEpoch();
    store.bumpTransformEpoch();
    // Invalidate any save that was already in flight when the project opened.
    store.beginSceneSession();
    store.setModified(false);
    store.setDirty(false);

    // Last reversible commit step. Detaching empties the undo stack but does NOT
    // unpark or dispose anything, so a failure here can still restore the old
    // scene, resources and history. Resource cleanup starts only after this
    // point, once the new scene is committed.
    detachedHistory = detachHistoryEntries();
    committed = true;
  } catch (error) {
    if (committed) {
      // Cleanup below is deliberately outside this catch; reaching here after
      // the commit point would mean a programming error, not a load failure.
      throw error;
    }

    // Restore the graph first: remove staged objects, then replay the captured
    // child ordering and node state.
    for (const plan of [...plans].reverse()) {
      if (plan.created) plan.object.removeFromParent();
    }
    for (const [parent, children] of parentOrders) {
      for (const child of [...parent.children]) parent.remove(child);
      for (const child of children) parent.add(child);
    }
    for (const plan of plans) {
      if (plan.created || !plan.previous) continue;
      const previous = plan.previous;
      plan.object.name = previous.name;
      plan.object.visible = previous.visible;
      plan.object.position.set(...previous.position);
      plan.object.quaternion.set(...previous.quaternion);
      plan.object.scale.set(...previous.scale);
      if (hasMeshFlag(plan.object)) {
        (plan.object as Mesh).material = previous.material as Material | Material[];
      }
    }

    // `prune` dropped the old subtree's registrations during the attempted
    // commit. Restore every original id so history, selection and the scene tree
    // keep resolving the SAME objects after rollback.
    working.registry.clear();
    for (const [object, id] of registryIds) working.registry.registerAs(object, id);

    // Only resources created by this attempt are released here. Old scene
    // resources were never disposed before the commit point.
    for (const material of claimedMaterials) {
      try {
        working.releaseMaterialIfUnused(material);
      } catch {
        // Keep rolling back even if a staged resource refuses to dispose.
      }
    }
    for (const texture of claimedTextures) {
      try {
        working.releaseTextureIfUnused(texture);
      } catch {
        // See above.
      }
    }
    for (const geometry of claimedGeometries) {
      try {
        working.releaseGeometryIfUnused(geometry);
      } catch {
        // See above.
      }
    }
    cleanupStaging();

    // If `detachHistoryEntries` had already emptied the runtime stack before its
    // publish failed, put every entry back. Its resources were never released.
    try {
      restoreHistoryCheckpoint(historyBefore);
    } catch {
      // The store snapshot below still restores the visible history state.
    }

    useEditorStore.setState({
      tree: storeBefore.tree,
      selectedIds: storeBefore.selectedIds,
      hoveredId: storeBefore.hoveredId,
      transformEpoch: storeBefore.transformEpoch,
      geometryEpoch: storeBefore.geometryEpoch,
      materialEpoch: storeBefore.materialEpoch,
      activeMaterialSlot: storeBefore.activeMaterialSlot,
      isModified: storeBefore.isModified,
      isDirty: storeBefore.isDirty,
      contentRevision: storeBefore.contentRevision,
      sceneSession: storeBefore.sceneSession,
      history: storeBefore.history,
    });

    return {
      ok: false,
      error:
        error instanceof Error
          ? `Could not open the project: ${error.message}`
          : 'Could not open the project',
    };
  }

  // The new scene is committed. Cleanup is best-effort and MUST NOT trigger a
  // rollback: history entries are detached, and a partially disposed old
  // resource could not be restored. Failures here only leave a resource for the
  // next sweep; they never corrupt the live scene.
  releaseHistoryEntries(detachedHistory ?? []);
  for (const material of [...working.ownedMaterials]) {
    try {
      working.releaseMaterialIfUnused(material);
    } catch {
      // See comment above.
    }
  }
  for (const geometry of [...working.ownedGeometries]) {
    try {
      working.releaseGeometryIfUnused(geometry);
    } catch {
      // See comment above.
    }
  }
  for (const texture of [...working.ownedTextures]) {
    try {
      working.releaseTextureIfUnused(texture);
    } catch {
      // See comment above.
    }
  }

  return { ok: true };
}

/** Saves the current scene, reusing `existingId` for Save and minting one for Save As. */
export async function saveProjectAction(
  name: string,
  existingId: string | null,
  source: ProjectDocument['source'],
): Promise<SaveResult> {
  const before = useEditorStore.getState();
  const revisionAtStart = before.contentRevision;
  const sessionAtStart = before.sceneSession;
  const workingAtStart = getEditorWorkingScene();
  const attempt = nextSaveAttempt();

  try {
    const id = existingId ?? `project-${Date.now().toString(36)}`;
    const expectedRevision = await storedRevisionFor(existingId);
    const document = await captureProject(id, name, source);

    // Texture encoding is asynchronous. A reset, model replacement or project
    // open during that window means this document belongs to a scene that no
    // longer exists; writing it would silently replace the new scene's project
    // record with stale content.
    const beforeWrite = useEditorStore.getState();
    if (
      getEditorWorkingScene() !== workingAtStart ||
      beforeWrite.sceneSession !== sessionAtStart
    ) {
      return {
        ok: false,
        error: 'Save was cancelled because the scene changed before it could be written.',
      };
    }

    // A revision change on the SAME scene is an edit made while encoding. The
    // captured document is still a coherent earlier snapshot, so it may be
    // written - but the scene must stay dirty because the edit is not on disk.
    const revisionChangedBeforeWrite = beforeWrite.contentRevision !== revisionAtStart;

    const saved = await saveProject(document, {
      expectedRevision,
      writerId: writerIdentity,
      attempt,
      // Rechecked by storage inside the read/write transaction. A scene reset
      // after this closure runs cannot be undone by checking again after the
      // write, so the guard is intentionally evaluated immediately before the
      // put.
      isStillCurrent: () => {
        const current = useEditorStore.getState();
        return (
          getEditorWorkingScene() === workingAtStart &&
          current.sceneSession === sessionAtStart
        );
      },
    });
    if (saved && typeof saved.revision === 'number') {
      projectRevisions.set(id, saved.revision);
    }

    const state = useEditorStore.getState();

    // The scene was replaced while the write was in flight (project open or
    // editor reset). This save belongs to the previous scene; it must not touch
    // the new one's project id, name or dirty flag.
    if (
      state.sceneSession !== sessionAtStart ||
      getEditorWorkingScene() !== workingAtStart
    ) {
      return { ok: true, projectId: id };
    }

    state.setProjectId(id);
    state.setProjectName(document.name);

    // Only the exact revision that was captured is now on disk. If the user
    // edited while the save was pending, the scene is still dirty.
    if (!revisionChangedBeforeWrite && state.contentRevision === revisionAtStart) {
      state.setModified(false);
      state.setDirty(false);
    }

    return { ok: true, projectId: id };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not save the project',
    };
  }
}

/** Loads a stored project and applies it to the current scene. */
export async function openProjectAction(
  id: string,
  currentSource?: ProjectDocument['source'],
): Promise<SaveResult> {
  // Loading the record is asynchronous too. If the scene changes while the
  // record is in flight, the restore must not begin against the replacement.
  const workingAtStart = getEditorWorkingScene();
  const sessionAtStart = useEditorStore.getState().sceneSession;
  const record = await loadProjectRecord(id);
  if (
    getEditorWorkingScene() !== workingAtStart ||
    useEditorStore.getState().sceneSession !== sessionAtStart
  ) {
    return { ok: false, error: RESTORE_CANCELLED_ERROR };
  }
  if (!record) return { ok: false, error: 'That project no longer exists' };

  const valid = validateProjectDocument(record.document);
  if (!valid.ok) return { ok: false, error: valid.error };

  const result = await applyProject(valid.value, currentSource);
  if (!result.ok) return result;

  // A successful apply commits exactly one new scene session. If the scene or
  // session changed again before this continuation resumed, the restore is no
  // longer the owner of global project state.
  const state = useEditorStore.getState();
  if (
    getEditorWorkingScene() !== workingAtStart ||
    state.sceneSession !== sessionAtStart + 1
  ) {
    return { ok: false, error: RESTORE_CANCELLED_ERROR };
  }

  projectRevisions.set(valid.value.id, record.revision);
  state.setProjectId(valid.value.id);
  state.setProjectName(valid.value.name);
  return { ok: true, projectId: valid.value.id };
}

/** Stored projects for the picker, newest first. */
export function listProjectSummaries(): Promise<ProjectSummary[]> {
  return listProjects();
}
