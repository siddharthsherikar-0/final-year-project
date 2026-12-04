import { TEXTURE_SLOT_KEYS, isValidHex, type TextureSlotKey } from '../materials';
import {
  isPrimitiveKind,
  validatePrimitiveParams,
  type PrimitiveKind,
  type PrimitiveParams,
} from '../primitives';

/**
 * Versioned project document.
 *
 * ================================ WHY A VERSION FIELD ================================
 * A saved project outlives the code that wrote it. `formatVersion` is checked on
 * load so a future format change can migrate old documents instead of silently
 * mis-reading them - and so a document written by a NEWER build is refused with
 * a clear message rather than restoring a scene that has lost fields.
 *
 * The document is plain JSON plus a separate binary side-channel for texture
 * pixels. Textures are deliberately NOT inlined as data URLs: a base64 PNG costs
 * a third more than the bytes it encodes, and several textures per material
 * quickly exceed what a JSON document should carry.
 * =======================================================================================
 */

/**
 * Current format. Bump when a field changes meaning, and add a migration.
 *
 * v2 adds:
 *   - `ProjectNode.stableId`, an identity that does not depend on the session's
 *     registry id prefix, so a project reopens in a NEW working scene.
 *   - `ProjectMaterial.sourceKey`, so an imported material can be rebuilt from
 *     the source asset and only explicit editor overrides are reapplied.
 *   - Texture sampling fields, so a restored image keeps its colour space,
 *     orientation and filtering.
 *
 * v1 documents are still readable. Their nodes fall back to the registry id
 * (same session) or the saved tree path (a fresh session), and their materials
 * are reconstructed from the legacy class + property table.
 */
export const PROJECT_FORMAT_VERSION = 2;

/** Formats this build can read. */
export const SUPPORTED_PROJECT_VERSIONS = [1, 2];

export interface ProjectFormatError {
  ok: false;
  error: string;
}

export type FormatResult<T> = { ok: true; value: T } | ProjectFormatError;

/** What the saved object was, so an editor-created container can be rebuilt. */
export type ProjectNodeKind = 'group' | 'mesh' | 'skinnedMesh' | 'bone' | 'object';

/** A node in the saved hierarchy. */
export interface ProjectNode {
  /**
   * Legacy session registry id. Written for v1 compatibility and diagnostics;
   * restoration NEVER relies on it when a stable id is available.
   */
  id: string;
  /**
   * Identity that survives a new working scene: the source hierarchy path for
   * imported nodes (`s:0.2.1`) or a generated id for editor-created objects.
   *
   * Optional only because v1 documents predate it. Every v2 node must carry
   * one in the current `s:`/`u:` namespace; path/registry fallback and the
   * legacy `v1:` namespace are reserved for v1 documents.
   */
  stableId?: string;
  /** Class of the live object, used when an editor-created container is rebuilt. */
  kind?: ProjectNodeKind;
  name: string;
  visible: boolean;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
  /** Sibling slot, so a restored scene keeps the author's ordering. */
  index: number;
  /** Present on editor-created primitives only. */
  primitive?: { kind: PrimitiveKind; params: PrimitiveParams };
  /** One entry per material slot. Absent for nodes that are not meshes. */
  materials?: (ProjectMaterial | null)[];
  children: ProjectNode[];
}

/** A material as stored in a project. */
export interface ProjectMaterial {
  /** Stable within the document; materials are shared by reference. */
  key: string;
  name: string;
  /** The three.js material class, so a reload rebuilds the same type. */
  type: string;
  /**
   * Source material baseline key (for materials cloned from the imported asset).
   *
   * When present, restore clones the freshly loaded source material and applies
   * the properties below as explicit overrides. That keeps class-specific state
   * the editor does not expose (clearcoat, shininess, side, ...) intact.
   */
  sourceKey?: string;
  /** Provenance, used to validate and to decide whether a texture is required. */
  origin?: 'source' | 'editor';
  color?: string | null;
  roughness?: number | null;
  metalness?: number | null;
  opacity?: number;
  transparent?: boolean;
  depthWrite?: boolean;
  emissive?: string | null;
  emissiveIntensity?: number | null;
  /**
   * Texture slot -> texture key in `textures`, or null to clear a source slot.
   * Absent for a source-backed material means "inherit the source texture".
   */
  textures?: Partial<Record<TextureSlotKey, string | null>>;
}

/** A texture as stored in a project. */
export interface ProjectTexture {
  key: string;
  /** Original file name, for the inspector readout after a reload. */
  name: string;
  width: number;
  height: number;
  colorSpace: string;
  /** Sampling state; optional for documents written before v2. */
  flipY?: boolean;
  wrapS?: number;
  wrapT?: number;
  repeat?: [number, number];
  offset?: [number, number];
  rotation?: number;
  center?: [number, number];
  magFilter?: number;
  minFilter?: number;
  generateMipmaps?: boolean;
  anisotropy?: number;
  /** Encoded image bytes. */
  data: Blob;
}

export interface ProjectDocument {
  formatVersion: number;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** The source asset this project was built from, if any. */
  source: {
    modelId: string | null;
    modelName: string | null;
    fileUrl: string | null;
  } | null;
  /** Materials by key, so sharing is preserved exactly. */
  materials: Record<string, ProjectMaterial>;
  /** Textures by key; binary payloads live here. */
  textures: Record<string, ProjectTexture>;
  /** Top-level nodes under the working-scene root. */
  nodes: ProjectNode[];
}

const PROJECT_NODE_KINDS: readonly ProjectNodeKind[] = [
  'group',
  'mesh',
  'skinnedMesh',
  'bone',
  'object',
];

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0;
}

function checkVector(value: unknown, length: number, path: string): string | null {
  if (!Array.isArray(value) || value.length !== length) {
    return `${path} must contain ${length} numbers.`;
  }
  for (const entry of value) {
    if (!isFiniteNumber(entry)) return `${path} must contain only finite numbers.`;
  }
  return null;
}

function checkOptionalNumber(
  value: unknown,
  path: string,
  options: { nullable?: boolean; minimum?: number } = {},
): string | null {
  if (value === undefined) return null;
  if (value === null && options.nullable) return null;
  if (!isFiniteNumber(value)) return `${path} must be a finite number.`;
  if (options.minimum !== undefined && value < options.minimum) {
    return `${path} must be at least ${options.minimum}.`;
  }
  return null;
}

function checkOptionalBoolean(value: unknown, path: string): string | null {
  if (value !== undefined && typeof value !== 'boolean') {
    return `${path} must be true or false.`;
  }
  return null;
}

function checkOptionalArray2(value: unknown, path: string): string | null {
  if (value !== undefined) return checkVector(value, 2, path);
  return null;
}

function hasOwn(record: UnknownRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/**
 * Validates one serialised material.
 *
 * Cross-references are checked here rather than at restore time so a malformed
 * document is refused before a texture is decoded or a single node is touched.
 */
function validateMaterialRecord(
  value: unknown,
  path: string,
  textureRecords: UnknownRecord,
): string | null {
  if (!isRecord(value)) return `${path} must be a material object.`;
  if (typeof value.key !== 'string' || value.key.length === 0) {
    return `${path}.key must be a non-empty string.`;
  }
  if (typeof value.name !== 'string') return `${path}.name must be a string.`;
  if (typeof value.type !== 'string' || value.type.length === 0) {
    return `${path}.type must be a non-empty string.`;
  }
  if (value.sourceKey !== undefined && (typeof value.sourceKey !== 'string' || value.sourceKey.length === 0)) {
    return `${path}.sourceKey must be a non-empty string when present.`;
  }
  if (
    value.origin !== undefined &&
    value.origin !== 'source' &&
    value.origin !== 'editor'
  ) {
    return `${path}.origin must be "source" or "editor" when present.`;
  }
  if (value.origin === 'source' && typeof value.sourceKey !== 'string') {
    return `${path}.sourceKey is required for a source material.`;
  }
  if (value.origin === 'editor' && typeof value.sourceKey === 'string') {
    return `${path}.sourceKey cannot be set on an editor material.`;
  }

  for (const field of ['color', 'emissive'] as const) {
    const entry = value[field];
    if (entry === undefined || entry === null) continue;
    if (typeof entry !== 'string' || !isValidHex(entry)) {
      return `${path}.${field} must be a hex colour or null.`;
    }
  }

  for (const field of ['roughness', 'metalness'] as const) {
    const error = checkOptionalNumber(value[field], `${path}.${field}`, {
      nullable: true,
      minimum: 0,
    });
    if (error) return error;
  }

  const opacityError = checkOptionalNumber(value.opacity, `${path}.opacity`, {
    minimum: 0,
  });
  if (opacityError) return opacityError;
  if (isFiniteNumber(value.opacity) && value.opacity > 1) {
    return `${path}.opacity must not exceed 1.`;
  }

  for (const field of ['transparent', 'depthWrite'] as const) {
    const error = checkOptionalBoolean(value[field], `${path}.${field}`);
    if (error) return error;
  }

  const emissiveIntensityError = checkOptionalNumber(
    value.emissiveIntensity,
    `${path}.emissiveIntensity`,
    { nullable: true, minimum: 0 },
  );
  if (emissiveIntensityError) return emissiveIntensityError;

  if (value.textures !== undefined) {
    if (!isRecord(value.textures)) return `${path}.textures must be an object.`;
    for (const [slot, textureKey] of Object.entries(value.textures)) {
      if (!TEXTURE_SLOT_KEYS.includes(slot as TextureSlotKey)) {
        return `${path}.textures uses an unknown slot "${slot}".`;
      }
      if (textureKey === null) continue;
      if (typeof textureKey !== 'string' || textureKey.length === 0) {
        return `${path}.textures.${slot} must be a texture key or null.`;
      }
      if (!hasOwn(textureRecords, textureKey)) {
        return `Material "${value.name || value.key}" needs texture "${textureKey}", but its image data is missing.`;
      }
    }
  }

  return null;
}

function validateTextureRecord(value: unknown, key: string, path: string): string | null {
  if (!isRecord(value)) return `${path} must be a texture object.`;
  if (typeof value.key !== 'string' || value.key !== key) {
    return `${path}.key must match its texture id "${key}".`;
  }
  if (typeof value.name !== 'string') return `${path}.name must be a string.`;
  if (!isNonNegativeInteger(value.width) || value.width === 0) {
    return `${path}.width must be a positive whole number.`;
  }
  if (!isNonNegativeInteger(value.height) || value.height === 0) {
    return `${path}.height must be a positive whole number.`;
  }
  if (typeof value.colorSpace !== 'string') return `${path}.colorSpace must be a string.`;

  const flipYError = checkOptionalBoolean(value.flipY, `${path}.flipY`);
  if (flipYError) return flipYError;

  for (const field of ['wrapS', 'wrapT', 'magFilter', 'minFilter'] as const) {
    const error = checkOptionalNumber(value[field], `${path}.${field}`, { minimum: 0 });
    if (error) return error;
  }

  for (const field of ['repeat', 'offset', 'center'] as const) {
    const error = checkOptionalArray2(value[field], `${path}.${field}`);
    if (error) return error;
  }

  const rotationError = checkOptionalNumber(value.rotation, `${path}.rotation`);
  if (rotationError) return rotationError;

  const mipmapsError = checkOptionalBoolean(value.generateMipmaps, `${path}.generateMipmaps`);
  if (mipmapsError) return mipmapsError;

  const anisotropyError = checkOptionalNumber(value.anisotropy, `${path}.anisotropy`, {
    minimum: 0,
  });
  if (anisotropyError) return anisotropyError;

  if (typeof Blob === 'undefined' || !(value.data instanceof Blob)) {
    return `${path}.data must be an image Blob.`;
  }

  return null;
}

function validateNode(
  value: unknown,
  path: string,
  formatVersion: number,
  materials: UnknownRecord,
  textures: UnknownRecord,
  stableIds: Set<string>,
  ancestors: Set<object>,
): string | null {
  if (!isRecord(value)) return `${path} must be a node object.`;
  if (ancestors.has(value)) return `${path} contains a hierarchy cycle.`;
  ancestors.add(value);

  try {
    if (typeof value.id !== 'string') return `${path}.id must be a string.`;
    if (formatVersion >= PROJECT_FORMAT_VERSION && value.stableId === undefined) {
      return `${path}.stableId is required in format version ${formatVersion}.`;
    }
    if (value.stableId !== undefined) {
      if (typeof value.stableId !== 'string' || value.stableId.length === 0) {
        return `${path}.stableId must be a non-empty string when present.`;
      }
      // `v1:` was an internal migration identity, never an identity emitted by
      // the current format. v1 documents may still carry it, but accepting it
      // in v2 would let a legacy path identity masquerade as a current stable id.
      const identityPattern =
        formatVersion >= PROJECT_FORMAT_VERSION ? /^(s|u):/ : /^(s|u|v1):/;
      if (!identityPattern.test(value.stableId)) {
        return formatVersion >= PROJECT_FORMAT_VERSION
          ? `${path}.stableId must start with "s:" or "u:" in format version ${formatVersion}.`
          : `${path}.stableId must start with "s:", "u:" or "v1:".`;
      }
      if (stableIds.has(value.stableId)) {
        return `${path}.stableId "${value.stableId}" is used by another node.`;
      }
      stableIds.add(value.stableId);
    }
    if (value.kind !== undefined) {
      if (
        typeof value.kind !== 'string' ||
        !PROJECT_NODE_KINDS.includes(value.kind as ProjectNodeKind)
      ) {
        return `${path}.kind is not a supported node kind.`;
      }
    }
    if (typeof value.name !== 'string') return `${path}.name must be a string.`;
    if (typeof value.visible !== 'boolean') return `${path}.visible must be true or false.`;

    const positionError = checkVector(value.position, 3, `${path}.position`);
    if (positionError) return positionError;
    const quaternionError = checkVector(value.quaternion, 4, `${path}.quaternion`);
    if (quaternionError) return quaternionError;
    const scaleError = checkVector(value.scale, 3, `${path}.scale`);
    if (scaleError) return scaleError;

    if (!isNonNegativeInteger(value.index)) {
      return `${path}.index must be a non-negative whole number.`;
    }

    if (value.primitive !== undefined) {
      if (!isRecord(value.primitive)) return `${path}.primitive must be an object.`;
      const primitive = value.primitive;
      if (!isPrimitiveKind(primitive.kind)) {
        return `${path}.primitive.kind is not a supported primitive.`;
      }
      if (!isRecord(primitive.params)) {
        return `${path}.primitive.params must be an object.`;
      }
      const validated = validatePrimitiveParams(primitive.kind, primitive.params);
      if (!validated.ok) return `${path}.primitive: ${validated.error}.`;
      if (
        value.kind !== undefined &&
        value.kind !== 'mesh' &&
        value.kind !== 'skinnedMesh'
      ) {
        return `${path}.primitive is only valid on a mesh.`;
      }
    }

    if (value.materials !== undefined) {
      if (!Array.isArray(value.materials)) return `${path}.materials must be an array.`;
      if (value.materials.length === 0) {
        return `${path}.materials must contain at least one slot.`;
      }
      if (
        value.kind !== undefined &&
        value.kind !== 'mesh' &&
        value.kind !== 'skinnedMesh'
      ) {
        return `${path}.materials is only valid on a mesh.`;
      }
      for (let index = 0; index < value.materials.length; index += 1) {
        const record = value.materials[index];
        if (record === null) continue;
        const error = validateMaterialRecord(
          record,
          `${path}.materials[${index}]`,
          textures,
        );
        if (error) return error;
        const recordKey = (record as { key?: unknown }).key;
        if (typeof recordKey !== 'string' || !hasOwn(materials, recordKey)) {
          return `${path}.materials[${index}] references material "${String(recordKey)}", which is not in the project.`;
        }
      }
    }

    if (!Array.isArray(value.children)) return `${path}.children must be an array.`;
    for (let index = 0; index < value.children.length; index += 1) {
      const error = validateNode(
        value.children[index],
        `${path}.children[${index}]`,
        formatVersion,
        materials,
        textures,
        stableIds,
        ancestors,
      );
      if (error) return error;
    }

    return null;
  } finally {
    ancestors.delete(value);
  }
}

function validateProjectSchema(value: unknown): string | null {
  if (!isRecord(value)) return 'That file is not a saved studio project';

  if (typeof value.formatVersion !== 'number' || !Number.isInteger(value.formatVersion)) {
    return 'That file is not a saved studio project';
  }
  if (!SUPPORTED_PROJECT_VERSIONS.includes(value.formatVersion)) {
    return value.formatVersion > PROJECT_FORMAT_VERSION
      ? `This project was saved by a newer version of the studio (format ${value.formatVersion})`
      : `This project uses an unsupported format version (${value.formatVersion})`;
  }

  if (typeof value.id !== 'string' || value.id.length === 0) {
    return 'That project is malformed: its id is missing.';
  }
  if (typeof value.name !== 'string') {
    return 'That project is malformed: its name is invalid.';
  }
  if (!isFiniteNumber(value.createdAt) || !isFiniteNumber(value.updatedAt)) {
    return 'That project is malformed: its timestamps are invalid.';
  }

  if (value.source !== null) {
    if (!isRecord(value.source)) {
      return 'That project is malformed: its source reference is invalid.';
    }
    for (const field of ['modelId', 'modelName', 'fileUrl'] as const) {
      const entry = value.source[field];
      if (entry !== null && typeof entry !== 'string') {
        return `That project is malformed: source.${field} must be text or null.`;
      }
    }
  }

  if (!isRecord(value.materials)) {
    return 'That project is malformed: its material table is invalid.';
  }
  if (!isRecord(value.textures)) {
    return 'That project is malformed: its texture table is invalid.';
  }
  for (const [key, record] of Object.entries(value.materials)) {
    if (key.length === 0) return 'That project is malformed: a material id is empty.';
    if (!isRecord(record) || record.key !== key) {
      return `That project is malformed: material "${key}" has a mismatched key.`;
    }
    const error = validateMaterialRecord(record, `materials.${key}`, value.textures);
    if (error) return `That project is malformed: ${error}`;
  }

  for (const [key, record] of Object.entries(value.textures)) {
    if (key.length === 0) return 'That project is malformed: a texture id is empty.';
    const error = validateTextureRecord(record, key, `textures.${key}`);
    if (error) return `That project is malformed: ${error}`;
  }

  if (!Array.isArray(value.nodes)) {
    return 'That project is malformed: its node list is invalid.';
  }
  const ancestors = new Set<object>();
  const stableIds = new Set<string>();
  for (let index = 0; index < value.nodes.length; index += 1) {
    const error = validateNode(
      value.nodes[index],
      `nodes[${index}]`,
      value.formatVersion,
      value.materials,
      value.textures,
      stableIds,
      ancestors,
    );
    if (error) return `That project is malformed: ${error}`;
  }

  return null;
}

/** The subset of a document that survives structured clone / JSON checks. */
export function isProjectDocument(value: unknown): value is ProjectDocument {
  return validateProjectSchema(value) === null;
}

/**
 * Validates a document before it is trusted.
 *
 * Refusing a wrong-version document is deliberate: half-applying a document
 * whose shape we do not understand would leave the user with a corrupted scene
 * and no way back. The validation is recursive and cross-references every
 * material, texture and node BEFORE any live scene object is touched.
 */
export function validateProjectDocument(value: unknown): FormatResult<ProjectDocument> {
  const error = validateProjectSchema(value);
  if (error) return { ok: false, error };
  return { ok: true, value: value as ProjectDocument };
}

/** Builds an empty, well-formed document. */
export function emptyProjectDocument(id: string, name: string): ProjectDocument {
  const now = Date.now();
  return {
    formatVersion: PROJECT_FORMAT_VERSION,
    id,
    name,
    createdAt: now,
    updatedAt: now,
    source: null,
    materials: {},
    textures: {},
    nodes: [],
  };
}

/** A filesystem-safe, human-readable file name for an export or download. */
export function safeFileName(name: string, extension: string): string {
  const base = name
    .trim()
    .replace(/[^a-z0-9._-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${base || 'project'}${extension}`;
}