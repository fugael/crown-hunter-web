import * as THREE from 'three';
import { clampDevicePixelRatio } from './dioramaConstants';
import {
  DEFAULT_INK_PAPER_UNIFORMS,
  INK_PAPER_FRAGMENT_SHADER,
  INK_PAPER_VERTEX_SHADER,
  type InkPaperUniformValues,
} from './shaders/inkPaperShader';

const POST_PROCESS_TIME_WRAP = 960;

export interface PostProcessPipeline {
  render(scene: THREE.Scene, camera: THREE.Camera, elapsedSec: number): void;
  setUniforms(patch: Partial<InkPaperUniformValues>): void;
  getUniforms(): Readonly<InkPaperUniformValues>;
  getUniformValue<K extends keyof InkPaperUniformValues>(
    key: K,
  ): InkPaperUniformValues[K];
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function createPostProcessPipeline(
  renderer: THREE.WebGLRenderer,
  width: number,
  height: number,
): PostProcessPipeline {
  const safeWidth = Math.max(1, Math.floor(width));
  const safeHeight = Math.max(1, Math.floor(height));
  const pixelRatio = clampDevicePixelRatio(renderer.getPixelRatio());
  const isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
  const supportsHalfFloatTarget =
    isWebGL2 &&
    (Boolean(renderer.extensions?.has?.('EXT_color_buffer_float')) ||
      Boolean(renderer.extensions?.has?.('EXT_color_buffer_half_float')));

  const renderTarget = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(safeWidth * pixelRatio)),
    Math.max(1, Math.floor(safeHeight * pixelRatio)),
    {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: supportsHalfFloatTarget
        ? THREE.HalfFloatType
        : THREE.UnsignedByteType,
      colorSpace: THREE.LinearSRGBColorSpace,
      depthBuffer: true,
      stencilBuffer: false,
      samples: isWebGL2 ? 4 : 0,
    },
  );

  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeometry = new THREE.PlaneGeometry(2, 2);

  const uniformValues: InkPaperUniformValues = {
    ...DEFAULT_INK_PAPER_UNIFORMS,
  };

  const shaderMaterial = new THREE.ShaderMaterial({
    vertexShader: INK_PAPER_VERTEX_SHADER,
    fragmentShader: INK_PAPER_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDiffuse: { value: renderTarget.texture },
      uTime: { value: uniformValues.uTime },
      uLineBoilFps: { value: uniformValues.uLineBoilFps },
      uLineBoilStrength: { value: uniformValues.uLineBoilStrength },
      uPaperGrainStrength: { value: uniformValues.uPaperGrainStrength },
      uInkContrast: { value: uniformValues.uInkContrast },
      uVignetteStrength: { value: uniformValues.uVignetteStrength },
      uNegativeFlash: { value: uniformValues.uNegativeFlash },
      uCorruption: { value: uniformValues.uCorruption },
      uFocusAmount: { value: uniformValues.uFocusAmount },
      uDrawTension: { value: uniformValues.uDrawTension },
    },
  });

  const quadMesh = new THREE.Mesh(quadGeometry, shaderMaterial);
  postScene.add(quadMesh);

  let enabled = true;
  let disposed = false;

  const syncUniform = <K extends keyof InkPaperUniformValues>(
    key: K,
    value: InkPaperUniformValues[K],
  ): void => {
    uniformValues[key] = value;
    const uniform = shaderMaterial.uniforms[key];
    if (uniform) {
      uniform.value = value;
    }
  };

  const setUniforms = (patch: Partial<InkPaperUniformValues>): void => {
    if (disposed) return;
    if (patch.uTime !== undefined) syncUniform('uTime', patch.uTime);
    if (patch.uLineBoilFps !== undefined) {
      syncUniform('uLineBoilFps', patch.uLineBoilFps);
    }
    if (patch.uLineBoilStrength !== undefined) {
      syncUniform('uLineBoilStrength', patch.uLineBoilStrength);
    }
    if (patch.uPaperGrainStrength !== undefined) {
      syncUniform('uPaperGrainStrength', patch.uPaperGrainStrength);
    }
    if (patch.uInkContrast !== undefined) {
      syncUniform('uInkContrast', patch.uInkContrast);
    }
    if (patch.uVignetteStrength !== undefined) {
      syncUniform('uVignetteStrength', patch.uVignetteStrength);
    }
    if (patch.uNegativeFlash !== undefined) {
      syncUniform('uNegativeFlash', patch.uNegativeFlash);
    }
    if (patch.uCorruption !== undefined) {
      syncUniform('uCorruption', patch.uCorruption);
    }
    if (patch.uFocusAmount !== undefined) {
      syncUniform('uFocusAmount', patch.uFocusAmount);
    }
    if (patch.uDrawTension !== undefined) {
      const clampedTension = Number.isFinite(patch.uDrawTension)
        ? Math.max(0, Math.min(1, patch.uDrawTension))
        : 0;
      syncUniform('uDrawTension', clampedTension);
    }
  };

  const getUniforms = (): Readonly<InkPaperUniformValues> => uniformValues;

  const getUniformValue = <K extends keyof InkPaperUniformValues>(
    key: K,
  ): InkPaperUniformValues[K] => uniformValues[key];

  const render = (
    scene: THREE.Scene,
    camera: THREE.Camera,
    elapsedSec: number,
  ): void => {
    if (disposed) return;
    if (!enabled) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      return;
    }

    const wrappedTime = Number.isFinite(elapsedSec)
      ? ((elapsedSec % POST_PROCESS_TIME_WRAP) + POST_PROCESS_TIME_WRAP) %
        POST_PROCESS_TIME_WRAP
      : 0;
    syncUniform('uTime', wrappedTime);

    renderer.setRenderTarget(renderTarget);
    renderer.render(scene, camera);

    renderer.setRenderTarget(null);
    renderer.render(postScene, postCamera);
  };

  const setEnabled = (nextEnabled: boolean): void => {
    enabled = nextEnabled;
  };

  const isEnabled = (): boolean => enabled;

  const resize = (nextWidth: number, nextHeight: number): void => {
    if (disposed) return;
    const w = Math.max(1, Math.floor(nextWidth));
    const h = Math.max(1, Math.floor(nextHeight));
    const pr = clampDevicePixelRatio(renderer.getPixelRatio());
    renderTarget.setSize(
      Math.max(1, Math.floor(w * pr)),
      Math.max(1, Math.floor(h * pr)),
    );
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    postScene.remove(quadMesh);
    quadGeometry.dispose();
    shaderMaterial.dispose();
    renderTarget.dispose();
  };

  return {
    render,
    setUniforms,
    getUniforms,
    getUniformValue,
    setEnabled,
    isEnabled,
    resize,
    dispose,
  };
}
