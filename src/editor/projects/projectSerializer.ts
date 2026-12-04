import {
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  MeshToonMaterial,
  MeshPhysicalMaterial,
} from 'three';
import type { Material, Object3D, Texture } from 'three';
import type { WorkingScene } from '../workingScene';
import {
  TEXTURE_SLOT_KEYS,
  captureMaterialSnapshot,
  materialCapabilities,
  type MaterialSnapshot,
  type TextureSlotKey,
} from '../materials';
import { readPrimitiveMeta } from '../primitives';
import { isEditorHelper } from './glbExport';
import {
  PROJECT_FORMAT_VERSION,
  type ProjectDocument,
  type ProjectMaterial,
  type ProjectNode,
  type ProjectNodeKind,
  type ProjectTexture,
} from './projectFormat';

/**
 * Scene <-> project document.
 *
 * The scene is serialised by WALKING the live graph, never by reading editor
 * state, because the graph is the truth. Editing state (history, selection,
 * epochs) is deliberately not saved: a reopened project starts with a clean
 * slate and its own undo history, which is what a user expects from opening a
 * file rather than resuming a session.
 *
 * Only EDITOR-MODIFIED resources need saving. Imported geometry and textures
 * still live in the shared loader cache and are reconstructed from the source
 * asset on load. Materials are treated the same way: a source-backed material
 * stores its source-material key plus explicit overrides, not a lossy copy of
 * only the handful of properties the inspector exposes.
 */

function materialTypeOf(material: Material): string {
  return material.type ?? material.constructor?.name ?? 'MeshStandardMaterial';
}

/**
 * Rebuilds a material from a saved class.
 *
 * Returns null for a class the editor cannot reconstruct exactly. The caller
 * fails the restore with a clear message instead of silently substituting a
 * MeshStandardMaterial, which would change the model's appearance.
 */
function instantiateMaterial(type: string): Material | null {
  switch (type) {
    case 'MeshBasicMaterial':
      return new MeshBasicMaterial();
    case 'MeshLambertMaterial':
      return new MeshLambertMaterial();
    case 'MeshPhongMaterial':
      return new MeshPhongMaterial();
    case 'MeshToonMaterial':
      return new MeshToonMaterial();
    case 'MeshPhysicalMaterial':
      return new MeshPhysicalMaterial();
    case 'MeshStandardMaterial':
      return new MeshStandardMaterial();
    default:
      return null;
  }
}

function isMesh(value: Object3D): value is Mesh {
  return (value as Mesh).isMesh === true;
}

/** Material slots of a mesh as a flat, index-preserving list. */
function slotsOf(mesh: Mesh): (Material | null)[] {
  const material = mesh.material as Material | Material[] | undefined;
  if (!material) return [null];
  if (Array.isArray(material)) return material;
  return [material];
}

function kindOf(object: Object3D): ProjectNodeKind {
  const candidate = object as Object3D & {
    isBone?: boolean;
    isSkinnedMesh?: boolean;
    isMesh?: boolean;
    isGroup?: boolean;
  };
  if (candidate.isBone === true) return 'bone';
  if (candidate.isSkinnedMesh === true) return 'skinnedMesh';
  if (candidate.isMesh === true) return 'mesh';
  if (candidate.isGroup === true) return 'group';
  return 'object';
}

function sameNumber(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) < 1e-6;
}

function writeSnapshotDiff(
  record: ProjectMaterial,
  base: MaterialSnapshot,
  current: MaterialSnapshot,
  captureTexture: (texture: Texture) => string,
): void {
  if (base.color !== current.color) record.color = current.color;
  if (!sameNumber(base.roughness, current.roughness)) record.roughness = current.roughness;
  if (!sameNumber(base.metalness, current.metalness)) record.metalness = current.metalness;
  if (!sameNumber(base.opacity, current.opacity)) record.opacity = current.opacity;
  if (base.transparent !== current.transparent) record.transparent = current.transparent;
  if (base.depthWrite !== current.depthWrite) record.depthWrite = current.depthWrite;
  if (base.emissive !== current.emissive) record.emissive = current.emissive;
  if (!sameNumber(base.emissiveIntensity, current.emissiveIntensity)) {
    record.emissiveIntensity = current.emissiveIntensity;
  }

  const textures: Partial<Record<TextureSlotKey, string | null>> = {};
  for (const slotKey of TEXTURE_SLOT_KEYS) {
    const before = base.textures[slotKey] ?? null;
    const after = current.textures[slotKey] ?? null;
    if (before === after) continue;
    textures[slotKey] = after ? captureTexture(after) : null;
  }
  if (Object.keys(textures).length > 0) record.textures = textures;
}

function writeFullSnapshot(
  record: ProjectMaterial,
  current: MaterialSnapshot,
  captureTexture: (texture: Texture) => string,
): void {
  record.color = current.color;
  record.roughness = current.roughness;
  record.metalness = current.metalness;
  record.opacity = current.opacity;
  record.transparent = current.transparent;
  record.depthWrite = current.depthWrite;
  record.emissive = current.emissive;
  record.emissiveIntensity = current.emissiveIntensity;

  const textures: Partial<Record<TextureSlotKey, string | null>> = {};
  for (const slotKey of TEXTURE_SLOT_KEYS) {
    const texture = current.textures[slotKey];
    if (!texture) continue;
    textures[slotKey] = captureTexture(texture);
  }
  if (Object.keys(textures).length > 0) record.textures = textures;
}

/**
 * Serialises one material into a shareable record.
 *
 * Materials are keyed so that two meshes using the SAME material serialise to
 * ONE record and reload as one shared instance - the scene's sharing semantics
 * are part of the project, not a rendering detail.
 */
function serialiseMaterial(
  working: WorkingScene,
  material: Material,
  materials: Record<string, ProjectMaterial>,
  captureTexture: (texture: Texture) => string,
): ProjectMaterial {
  const key = working.materialId(material) ?? (material.name || materialTypeOf(material));
  const existing = materials[key];
  if (existing) return existing;

  const type = materialTypeOf(material);
  const sourceKey = working.materialSourceKey(material);
  const record: ProjectMaterial = {
    key,
    name: typeof material.name === 'string' ? material.name : '',
    type,
    origin: sourceKey ? 'source' : 'editor',
  };
  if (sourceKey) record.sourceKey = sourceKey;

  const current = captureMaterialSnapshot(material);

  if (sourceKey) {
    const baseline = working.sourceMaterial(sourceKey);
    if (!baseline) {
      throw new Error(
        `Material "${record.name || key}" refers to source material "${sourceKey}", which is no longer available.`,
      );
    }
    if (materialTypeOf(baseline) !== type) {
      throw new Error(
        `Material "${record.name || key}" changed class from ${materialTypeOf(baseline)} to ${type}; it cannot be saved exactly.`,
      );
    }

    if (materialCapabilities(material).editable) {
      const baseSnapshot = working.snapshotOf(baseline);
      writeSnapshotDiff(record, baseSnapshot, current, captureTexture);
    }
    // An unsupported source class (ShaderMaterial, MatcapMaterial, ...) is
    // stored ONLY by reference. The source asset already holds every value, so
    // adding a partial property table would be lossy, not helpful.
  } else {
    if (!materialCapabilities(material).editable) {
      throw new Error(
        `Material "${record.name || key}" (${type}) cannot be saved because the editor does not support its full state.`,
      );
    }
    writeFullSnapshot(record, current, captureTexture);
  }

  materials[key] = record;
  return record;
}

function serialiseNode(
  working: WorkingScene,
  object: Object3D,
  index: number,
  materials: Record<string, ProjectMaterial>,
  captureTexture: (texture: Texture) => string,
): ProjectNode {
  const stableId = working.stableIdOf(object) ?? working.ensureStableId(object);
  const node: ProjectNode = {
    id: working.registry.idOf(object) ?? '',
    stableId,
    kind: kindOf(object),
    name: typeof object.name === 'string' ? object.name : '',
    visible: object.visible,
    position: [object.position.x, object.position.y, object.position.z],
    quaternion: [
      object.quaternion.x,
      object.quaternion.y,
      object.quaternion.z,
      object.quaternion.w,
    ],
    scale: [object.scale.x, object.scale.y, object.scale.z],
    index,
    children: [],
  };

  if (isMesh(object)) {
    const meta = readPrimitiveMeta(object);
    if (meta) node.primitive = { kind: meta.kind, params: { ...meta.params } };

    node.materials = slotsOf(object).map((material) =>
      material ? serialiseMaterial(working, material, materials, captureTexture) : null,
    );
  }

  object.children.forEach((child, childIndex) => {
    // Selection outlines and import-time wireframe aids are editor affordances,
    // not model nodes. They are not part of the project and are recreated by the
    // editor when needed.
    if (isEditorHelper(child)) return;
    node.children.push(serialiseNode(working, child, childIndex, materials, captureTexture));
  });
  return node;
}

export interface SerialiseResult {
  materials: Record<string, ProjectMaterial>;
  textures: Record<string, ProjectTexture>;
  nodes: ProjectNode[];
}

/**
 * Walks the working scene and produces the editable parts of a document.
 *
 * Editor helper objects are skipped: they are rebuilt by the editor, and saving
 * them would duplicate data the source asset or the selection layer owns.
 */
export function serialiseWorkingScene(
  working: WorkingScene,
  storeTexture?: (key: string, texture: Texture) => void,
): SerialiseResult {
  const materials: Record<string, ProjectMaterial> = {};
  const capturedTextures = new Set<string>();

  const capture = (texture: Texture): string => {
    const key = working.textureId(texture);
    if (!key) throw new Error('Could not assign an id to a texture while saving');
    // The same texture can back several slots/materials; encode it once.
    if (!capturedTextures.has(key)) {
      capturedTextures.add(key);
      storeTexture?.(key, texture);
    }
    return key;
  };

  const nodes = working.root.children
    .filter((child) => !isEditorHelper(child))
    .map((child) => serialiseNode(working, child, working.root.children.indexOf(child), materials, capture));

  // Texture payloads are filled in by the caller's asynchronous encoder; the keys
  // are already referenced by the material records at this point.
  return { materials, textures: {}, nodes };
}

/**
 * Applies the stored, explicit properties of a material record.
 *
 * A property the record explicitly carries but the material class does not
 * support is an ERROR, not something to silently ignore: writing roughness to a
 * MeshBasicMaterial would produce a document that claims to restore state the
 * material can never show.
 */
export function applyProjectMaterial(material: Material, record: ProjectMaterial): string | null {
  const capabilities = materialCapabilities(material);
  const label = record.name || record.key;
  const bag = material as unknown as Record<string, unknown>;

  if (record.color !== undefined && record.color !== null) {
    if (!capabilities.color) return `${label}: ${capabilities.type} does not support a base colour`;
    const color = bag.color as { set: (value: string) => void } | undefined;
    if (!color) return `${label}: missing base colour property`;
    color.set(record.color);
  }

  if (record.roughness !== undefined && record.roughness !== null) {
    if (!capabilities.roughness) return `${label}: ${capabilities.type} does not support roughness`;
    bag.roughness = record.roughness;
  }

  if (record.metalness !== undefined && record.metalness !== null) {
    if (!capabilities.metalness) return `${label}: ${capabilities.type} does not support metalness`;
    bag.metalness = record.metalness;
  }

  if (record.emissive !== undefined && record.emissive !== null) {
    if (!capabilities.emissive) return `${label}: ${capabilities.type} does not support emissive colour`;
    const emissive = bag.emissive as { set: (value: string) => void } | undefined;
    if (!emissive) return `${label}: missing emissive property`;
    emissive.set(record.emissive);
  }

  if (record.emissiveIntensity !== undefined && record.emissiveIntensity !== null) {
    if (!capabilities.emissive) {
      return `${label}: ${capabilities.type} does not support emissive intensity`;
    }
    bag.emissiveIntensity = record.emissiveIntensity;
  }

  if (typeof record.opacity === 'number') bag.opacity = record.opacity;
  if (typeof record.transparent === 'boolean') bag.transparent = record.transparent;
  if (typeof record.depthWrite === 'boolean') bag.depthWrite = record.depthWrite;
  if (typeof record.name === 'string') material.name = record.name;

  material.needsUpdate = true;
  return null;
}

export interface RestoredMaterial {
  material: Material;
  /** Source baseline key, or null when the editor created the material. */
  sourceKey: string | null;
}

export type RestoreMaterialsResult =
  | { ok: true; materials: Map<string, RestoredMaterial> }
  | { ok: false; error: string };

export interface RestoreMaterialsContext {
  /** Required for source-backed records; absent only in isolated legacy tests. */
  working?: WorkingScene;
  /** Resolves a texture key to a live texture. */
  resolveTexture: (key: string) => Texture | null;
  /** Lets project restore retain a failed staged-material disposal for retry. */
  disposeMaterial?: (material: Material) => void;
}

/**
 * Builds live material instances from the document's material table.
 *
 * Source-backed records clone the freshly loaded source material first, then
 * apply explicit overrides. That is what keeps clearcoat, shininess, side and
 * every other class-specific field the inspector never displayed.
 */
export function restoreMaterials(
  record: ProjectDocument['materials'],
  context: RestoreMaterialsContext,
): RestoreMaterialsResult {
  const materials = new Map<string, RestoredMaterial>();
  const created: Material[] = [];

  const fail = (error: string): RestoreMaterialsResult => {
    for (const material of created) {
      try {
        if (context.disposeMaterial) context.disposeMaterial(material);
        else material.dispose();
      } catch {
        // Preserve the original material restoration failure.
      }
    }
    return { ok: false, error };
  };

  for (const [key, entry] of Object.entries(record)) {
    let material: Material;
    let sourceKey: string | null = null;

    if (entry.sourceKey) {
      if (!context.working) {
        return fail(`Material "${entry.name || key}" requires its source asset, which is not available.`);
      }
      const baseline = context.working.sourceMaterial(entry.sourceKey);
      if (!baseline) {
        return fail(
          `Material "${entry.name || key}" refers to source material "${entry.sourceKey}", which is not present in this scene.`,
        );
      }
      if (entry.type && materialTypeOf(baseline) !== entry.type) {
        return fail(
          `Material "${entry.name || key}" was saved as ${entry.type}, but the source now provides ${materialTypeOf(baseline)}.`,
        );
      }
      material = baseline.clone();
      sourceKey = entry.sourceKey;
    } else {
      if (entry.origin === 'source') {
        return fail(`Material "${entry.name || key}" is source-backed but has no source key.`);
      }
      const instance = instantiateMaterial(entry.type);
      if (!instance) {
        return fail(
          `Unsupported material class "${entry.type}" for "${entry.name || key}". This project cannot be restored without silently changing the material.`,
        );
      }
      if (!materialCapabilities(instance).editable) {
        return fail(
          `Unsupported material class "${entry.type}" for "${entry.name || key}". This project cannot be restored without silently changing the material.`,
        );
      }
      material = instance;
    }
    created.push(material);

    const applyError = applyProjectMaterial(material, entry);
    if (applyError) return fail(applyError);

    const bag = material as unknown as Record<string, Texture | null>;
    for (const [slotKey, textureKey] of Object.entries(entry.textures ?? {})) {
      if (!TEXTURE_SLOT_KEYS.includes(slotKey as TextureSlotKey)) {
        return fail(`Material "${entry.name || key}" uses an unknown texture slot "${slotKey}".`);
      }
      if (textureKey === null) {
        bag[slotKey] = null;
        continue;
      }
      const texture = context.resolveTexture(textureKey);
      if (!texture) {
        return fail(
          `Material "${entry.name || key}" needs texture "${textureKey}", but it could not be restored.`,
        );
      }
      bag[slotKey] = texture;
    }

    material.needsUpdate = true;
    materials.set(key, { material, sourceKey });
  }

  return { ok: true, materials };
}

/** True when a document's version can be read by this build. */
export function isReadableFormat(version: number): boolean {
  return version <= PROJECT_FORMAT_VERSION;
}
