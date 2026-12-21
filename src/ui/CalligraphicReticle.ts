import type { ArenaSnapshot } from '../core/ArenaSimulation';

export interface CalligraphicReticle {
  update(snapshot: ArenaSnapshot): void;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

export function createCalligraphicReticle(
  container: HTMLElement,
): CalligraphicReticle {
  const wrap = document.createElement('div');
  wrap.className = 'ch-reticle';
  wrap.hidden = true;

  const svg = createSvgEl('svg', {
    width: '56',
    height: '56',
    viewBox: '-28 -28 56 56',
    'aria-hidden': 'true',
  });

  // Disruptor Ready subtle Ice Cyan (#29B6C9) outer indicator arcs
  const disruptorGroup = createSvgEl('g', {
    class: 'ch-reticle-disruptor',
    opacity: '0',
  });
  const disruptorArcTop = createSvgEl('path', {
    d: 'M -7 -19 A 20 20 0 0 1 7 -19',
    fill: 'none',
    stroke: '#29B6C9',
    'stroke-width': '1.8',
    'stroke-linecap': 'round',
  });
  const disruptorArcBottom = createSvgEl('path', {
    d: 'M -7 19 A 20 20 0 0 0 7 19',
    fill: 'none',
    stroke: '#29B6C9',
    'stroke-width': '1.8',
    'stroke-linecap': 'round',
  });
  disruptorGroup.append(disruptorArcTop, disruptorArcBottom);

  // Dual-layer calligraphy arms: dark Ink Black (#0E0E10) halo + Paper White (#F2EFE9) core
  // Reads razor-sharp against BOTH pale misty sky and ink-black crows!
  const armsGroup = createSvgEl('g', { class: 'ch-reticle-arms' });

  const makeTickPair = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): { outer: SVGLineElement; inner: SVGLineElement } => {
    const outer = createSvgEl('line', {
      x1: String(x1),
      y1: String(y1),
      x2: String(x2),
      y2: String(y2),
      stroke: '#0E0E10',
      'stroke-width': '3.6',
      'stroke-linecap': 'round',
    });
    const inner = createSvgEl('line', {
      x1: String(x1),
      y1: String(y1),
      x2: String(x2),
      y2: String(y2),
      stroke: '#F2EFE9',
      'stroke-width': '1.6',
      'stroke-linecap': 'round',
    });
    armsGroup.append(outer, inner);
    return { outer, inner };
  };

  const tickTop = makeTickPair(0, -16, 0, -9);
  const tickBottom = makeTickPair(0, 16, 0, 9);
  const tickLeft = makeTickPair(-16, 0, -9, 0);
  const tickRight = makeTickPair(16, 0, 9, 0);

  // Center ink-outlined diamond dot
  const centerDiamond = createSvgEl('polygon', {
    points: '0,-3.2 3.2,0 0,3.2 -3.2,0',
    fill: '#F2EFE9',
    stroke: '#0E0E10',
    'stroke-width': '1.4',
  });

  svg.append(disruptorGroup, armsGroup, centerDiamond);
  wrap.append(svg);
  container.appendChild(wrap);

  let pointerX = -100;
  let pointerY = -100;
  let pointerInsideCanvas = false;
  let lastDisruptorVisible = false;
  let lastStrokeColor = '#F2EFE9';
  let lastWeak = false;
  let disposed = false;
  let enabled = false;

  const isOverInteractiveUi = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    return (
      target.closest(
        'button, aside, .ch-screen, .ch-modal-backdrop, .ch-cutscene-overlay, .ch-outcome-overlay, .ch-hud-top-left, .ch-hud-bottom-center',
      ) !== null
    );
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (disposed) return;
    pointerX = event.clientX;
    pointerY = event.clientY;
    pointerInsideCanvas = enabled && !isOverInteractiveUi(event.target);
    wrap.hidden = !pointerInsideCanvas;
    if (pointerInsideCanvas) {
      wrap.style.transform = `translate3d(${pointerX - 28}px, ${pointerY - 28}px, 0)`;
    }
  };

  const onPointerLeave = (): void => {
    if (disposed) return;
    pointerInsideCanvas = false;
    wrap.hidden = true;
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  document.addEventListener('pointerleave', onPointerLeave);

  const setTickRadius = (
    pair: { outer: SVGLineElement; inner: SVGLineElement },
    dx: number,
    dy: number,
    innerR: number,
    outerR: number,
  ): void => {
    const x1 = (dx * outerR).toFixed(1);
    const y1 = (dy * outerR).toFixed(1);
    const x2 = (dx * innerR).toFixed(1);
    const y2 = (dy * innerR).toFixed(1);
    pair.outer.setAttribute('x1', x1);
    pair.outer.setAttribute('y1', y1);
    pair.outer.setAttribute('x2', x2);
    pair.outer.setAttribute('y2', y2);
    pair.inner.setAttribute('x1', x1);
    pair.inner.setAttribute('y1', y1);
    pair.inner.setAttribute('x2', x2);
    pair.inner.setAttribute('y2', y2);
  };

  const update = (snapshot: ArenaSnapshot): void => {
    if (disposed || !enabled || !pointerInsideCanvas) return;

    const { drawRatio, sweetSpotActive, phase, tremorAngleRad, overdrawSpreadDeg } =
      snapshot.charge;
    const isDrawing = drawRatio > 0;
    const isWeak = isDrawing && drawRatio < 0.25;
    const isOverdraw = phase === 'overdraw';

    // Contract ticks smoothly as bow draws (16px -> 6.5px)
    const innerR = 10 - drawRatio * 4.5;
    const outerR = innerR + (isWeak ? 4.5 : sweetSpotActive ? 8.5 : 6.5);
    setTickRadius(tickTop, 0, -1, innerR, outerR);
    setTickRadius(tickBottom, 0, 1, innerR, outerR);
    setTickRadius(tickLeft, -1, 0, innerR, outerR);
    setTickRadius(tickRight, 1, 0, innerR, outerR);

    // Weak draw opacity vs Sweet Spot gold flare
    const strokeColor = sweetSpotActive
      ? '#C9A45C'
      : isWeak
        ? '#B4B0A8'
        : '#F2EFE9';
    if (strokeColor !== lastStrokeColor || isWeak !== lastWeak) {
      lastStrokeColor = strokeColor;
      lastWeak = isWeak;
      const innerWidth = isWeak ? '1.1' : sweetSpotActive ? '2.1' : '1.6';
      for (const p of [tickTop, tickBottom, tickLeft, tickRight]) {
        p.inner.setAttribute('stroke', strokeColor);
        p.inner.setAttribute('stroke-width', innerWidth);
      }
      centerDiamond.setAttribute('fill', strokeColor);
      armsGroup.setAttribute('opacity', isWeak ? '0.45' : '1');
    }

    // Overdraw physical tremor jitter + Sweet Spot pop
    let jitterX = 0;
    let jitterY = 0;
    if (isOverdraw && overdrawSpreadDeg > 0) {
      const amp = Math.min(4.5, overdrawSpreadDeg * 0.32);
      jitterX = Math.sin(tremorAngleRad * 37) * amp;
      jitterY = Math.cos(tremorAngleRad * 53) * amp;
    }
    const scale = sweetSpotActive ? 1.12 : 1.0;
    wrap.style.transform = `translate3d(${(pointerX - 28 + jitterX).toFixed(1)}px, ${(pointerY - 28 + jitterY).toFixed(1)}px, 0) scale(${scale})`;

    // Disruptor ready indicator
    const disruptorReady =
      snapshot.disruptor.unlocked && snapshot.disruptor.ready;
    if (disruptorReady !== lastDisruptorVisible) {
      lastDisruptorVisible = disruptorReady;
      disruptorGroup.setAttribute('opacity', disruptorReady ? '0.88' : '0');
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    window.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerleave', onPointerLeave);
    wrap.remove();
  };

  const setEnabled = (nextEnabled: boolean): void => {
    enabled = nextEnabled;
    if (!enabled) {
      pointerInsideCanvas = false;
      wrap.hidden = true;
    }
  };

  return { update, setEnabled, dispose };
}
