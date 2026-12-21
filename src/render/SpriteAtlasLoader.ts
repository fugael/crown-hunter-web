import * as THREE from 'three';
import assetManifestRaw from '../data/asset-manifest.json';
import spriteSlicesRaw from '../data/spriteslices.json';

export interface SpriteRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SpritePivot {
  readonly x: number;
  readonly y: number;
}

export interface SpriteUvRect {
  readonly u: number;
  readonly v: number;
  readonly uWidth: number;
  readonly vHeight: number;
}

export interface SpriteSliceEntry {
  readonly name: string;
  readonly unityRect: SpriteRect;
  readonly topLeftRect: SpriteRect;
  readonly pivot: SpritePivot;
  readonly uv: SpriteUvRect;
}

export interface SpriteSheetEntry {
  readonly assetId: string;
  readonly sheetWidth: number;
  readonly sheetHeight: number;
  readonly spriteMode: string;
  readonly pixelsPerUnit: number;
  readonly source: string;
  readonly slices: readonly SpriteSliceEntry[];
}

export interface SpriteSlicesData {
  readonly version: number;
  readonly sheets: Readonly<Record<string, SpriteSheetEntry>>;
}

interface AssetManifestEntry {
  readonly id: string;
  readonly path: string;
}

export interface SliceGeometrySpec {
  widthUnits: number;
  heightUnits: number;
  offsetX: number;
  offsetY: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface CreateSpriteMeshOptions {
  scale?: number;
  zOffset?: number;
  alphaTest?: number;
  trackForDispose?: boolean;
}

export interface SpriteAtlasLoader {
  getSheetNames(): readonly string[];
  getSlice(sheetName: string, sliceName: string): SpriteSliceEntry;
  getSheetPixelsPerUnit(sheetName: string): number;
  loadSheetTexture(sheetName: string): Promise<THREE.Texture>;
  createSpriteMesh(
    sheetName: string,
    sliceName: string,
    options?: CreateSpriteMeshOptions,
  ): Promise<THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>>;
  dispose(): void;
}

const spriteSlicesData = spriteSlicesRaw as SpriteSlicesData;
const assetManifest = assetManifestRaw as readonly AssetManifestEntry[];

const assetPathById = new Map<string, string>(
  assetManifest.map((entry) => [entry.id, entry.path]),
);

export function computeSliceGeometrySpec(
  slice: Readonly<SpriteSliceEntry>,
  pixelsPerUnit: number,
  scale: number = 1,
): SliceGeometrySpec {
  if (!Number.isFinite(pixelsPerUnit) || pixelsPerUnit <= 0) {
    throw new Error(
      `pixelsPerUnit must be a positive finite number, got ${pixelsPerUnit}.`,
    );
  }
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error(`scale must be a positive finite number, got ${scale}.`);
  }

  const widthUnits = (slice.unityRect.width / pixelsPerUnit) * scale;
  const heightUnits = (slice.unityRect.height / pixelsPerUnit) * scale;

  // Pivot (px, py) aligned to local origin (0, 0)
  const offsetX = (0.5 - slice.pivot.x) * widthUnits;
  const offsetY = (0.5 - slice.pivot.y) * heightUnits;

  const u0 = slice.uv.u;
  const v0 = slice.uv.v;
  const u1 = slice.uv.u + slice.uv.uWidth;
  const v1 = slice.uv.v + slice.uv.vHeight;

  return {
    widthUnits,
    heightUnits,
    offsetX,
    offsetY,
    u0,
    v0,
    u1,
    v1,
  };
}

export function createSliceGeometry(spec: SliceGeometrySpec): THREE.PlaneGeometry {
  const geometry = new THREE.PlaneGeometry(spec.widthUnits, spec.heightUnits);
  geometry.translate(spec.offsetX, spec.offsetY, 0);

  const uvAttr = geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uvAttr.count; i++) {
    const rawU = uvAttr.getX(i);
    const rawV = uvAttr.getY(i);
    uvAttr.setXY(i, rawU < 0.5 ? spec.u0 : spec.u1, rawV < 0.5 ? spec.v0 : spec.v1);
  }
  uvAttr.needsUpdate = true;

  return geometry;
}

export function createSpriteAtlasLoader(
  loadTexture4K: (path: string) => Promise<THREE.Texture>,
): SpriteAtlasLoader {
  const sheetNames = Object.freeze(Object.keys(spriteSlicesData.sheets));
  const texturePromises = new Map<string, Promise<THREE.Texture>>();
  const managedGeometries = new Set<THREE.BufferGeometry>();
  const managedMaterials = new Set<THREE.Material>();
  let disposed = false;

  const getSheet = (sheetName: string): SpriteSheetEntry => {
    const sheet = spriteSlicesData.sheets[sheetName];
    if (!sheet) {
      throw new Error(`Unknown sprite sheet: "${sheetName}".`);
    }
    return sheet;
  };

  const getSheetNames = (): readonly string[] => sheetNames;

  const getSlice = (sheetName: string, sliceName: string): SpriteSliceEntry => {
    const sheet = getSheet(sheetName);
    const slice = sheet.slices.find((s) => s.name === sliceName);
    if (!slice) {
      throw new Error(
        `Unknown sprite slice "${sliceName}" in sheet "${sheetName}".`,
      );
    }
    return slice;
  };

  const getSheetPixelsPerUnit = (sheetName: string): number =>
    getSheet(sheetName).pixelsPerUnit;

  const loadSheetTexture = (sheetName: string): Promise<THREE.Texture> => {
    const sheet = getSheet(sheetName);
    const cached = texturePromises.get(sheetName);
    if (cached) return cached;

    const path = assetPathById.get(sheet.assetId);
    if (!path) {
      throw new Error(
        `Missing asset-manifest entry for sheet "${sheetName}" (assetId="${sheet.assetId}").`,
      );
    }

    const promise = loadTexture4K(path).catch((err: unknown) => {
      texturePromises.delete(sheetName);
      throw err;
    });
    texturePromises.set(sheetName, promise);
    return promise;
  };

  const createSpriteMesh = async (
    sheetName: string,
    sliceName: string,
    options: CreateSpriteMeshOptions = {},
  ): Promise<THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>> => {
    if (disposed) {
      throw new Error('SpriteAtlasLoader has already been disposed.');
    }

    const sheet = getSheet(sheetName);
    const slice = getSlice(sheetName, sliceName);
    const texture = await loadSheetTexture(sheetName);

    if (disposed) {
      throw new Error('SpriteAtlasLoader was disposed while creating sprite mesh.');
    }

    const spec = computeSliceGeometrySpec(
      slice,
      sheet.pixelsPerUnit,
      options.scale ?? 1,
    );
    const geometry = createSliceGeometry(spec);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      alphaTest: options.alphaTest ?? 0.02,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    if (options.trackForDispose !== false) {
      managedGeometries.add(geometry);
      managedMaterials.add(material);
    }

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${sheetName}:${sliceName}`;
    mesh.position.z = options.zOffset ?? 0;
    return mesh;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    for (const geometry of managedGeometries) {
      geometry.dispose();
    }
    managedGeometries.clear();

    for (const material of managedMaterials) {
      material.dispose();
    }
    managedMaterials.clear();

    texturePromises.clear();
  };

  return {
    getSheetNames,
    getSlice,
    getSheetPixelsPerUnit,
    loadSheetTexture,
    createSpriteMesh,
    dispose,
  };
}
