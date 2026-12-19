'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as THREE from 'three';
import { drawSymbol, SCENE_COLORS, symbolName } from '@/lib/symbols';
import type { Scene, SceneItem, SceneProp } from '@/lib/types';

const HALF = 5;
const HALF_Y = 3;
const SURF_LABEL: Record<SceneItem['surface'], string> = { north: '北牆', east: '東牆', south: '南牆', west: '西牆', ceiling: '天花板', floor: '地板' };
const WALL_TINT: Record<SceneItem['surface'], string> = {
  north: '#1b2a55',
  east: '#1d3b45',
  south: '#3a2348',
  west: '#2f3320',
  ceiling: '#141b33',
  floor: '#10131f',
};

export interface DecodeSceneHandle {
  resetView: () => void;
  enableMotion: () => Promise<'granted' | 'denied' | 'unsupported'>;
  disableMotion: () => void;
}

/** 牆面座標 → 世界座標與朝向（站在房間中央，面向北方 -Z） */
function place(surface: SceneItem['surface'], x: number, y: number, inset = 0.04) {
  const o = new THREE.Object3D();
  switch (surface) {
    case 'north':
      o.position.set(x, y, -HALF + inset);
      break;
    case 'east':
      o.position.set(HALF - inset, y, x);
      o.rotation.y = -Math.PI / 2;
      break;
    case 'south':
      o.position.set(-x, y, HALF - inset);
      o.rotation.y = Math.PI;
      break;
    case 'west':
      o.position.set(-HALF + inset, y, -x);
      o.rotation.y = Math.PI / 2;
      break;
    case 'ceiling':
      o.position.set(x, HALF_Y - inset, -y);
      o.rotation.x = Math.PI / 2;
      break;
    case 'floor':
      o.position.set(x, -HALF_Y + inset, -y);
      o.rotation.x = -Math.PI / 2;
      break;
  }
  return o;
}

function canvasTexture(draw: (ctx: CanvasRenderingContext2D, s: number) => void, size = 256, height = size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = height;
  const ctx = c.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function itemTexture(it: SceneItem) {
  return canvasTexture((ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    if (it.frame) {
      ctx.strokeStyle = SCENE_COLORS[it.frame]?.hex ?? '#fff';
      ctx.lineWidth = s * 0.07;
      ctx.strokeRect(s * 0.06, s * 0.06, s * 0.88, s * 0.88);
    }
    ctx.fillStyle = SCENE_COLORS[it.color]?.hex ?? '#fff';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = s * 0.06;
    drawSymbol(ctx, it.shape, s / 2, s / 2, s * 0.3);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (it.label) {
      ctx.fillStyle = '#fff';
      ctx.font = `900 ${s * 0.2}px system-ui, sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = s * 0.03;
      ctx.strokeStyle = '#000';
      ctx.strokeText(it.label, s * 0.9, s * 0.95);
      ctx.fillText(it.label, s * 0.9, s * 0.95);
    }
  });
}

function wallTexture(surface: SceneItem['surface']) {
  return canvasTexture((ctx, s) => {
    ctx.fillStyle = WALL_TINT[surface];
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(255,255,255,.06)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo((i * s) / 8, 0);
      ctx.lineTo((i * s) / 8, s);
      ctx.moveTo(0, (i * s) / 8);
      ctx.lineTo(s, (i * s) / 8);
      ctx.stroke();
    }
  }, 512);
}

function labelTexture(text: string) {
  return canvasTexture((ctx, s) => {
    // 512×256 畫布對應 2×1 平面，文字不變形
    ctx.clearRect(0, 0, s, s / 2);
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.font = `900 ${s * 0.2}px system-ui, 'PingFang TC', 'Noto Sans TC', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, s / 2, s / 4);
  }, 512, 256);
}

function propMesh(p: SceneProp) {
  const g = new THREE.Group();
  const w = p.type === 'door' ? 1.8 : 2;
  const h = p.type === 'door' ? 3.6 : 1.2;
  const y = p.type === 'door' ? -HALF_Y + h / 2 : (p.y ?? 1.5);
  const mat = new THREE.MeshBasicMaterial({ color: p.type === 'door' ? '#3b2a1a' : '#0f2f4f' });
  const rect = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, h)), new THREE.LineBasicMaterial({ color: '#94a3b8' }));
  g.add(rect, edge);
  const o = place(p.surface, p.x, y, 0.02);
  g.position.copy(o.position);
  g.rotation.copy(o.rotation);
  return g;
}

function headingOf(yawDeg: number, pitchDeg: number) {
  if (pitchDeg > 55) return '天花板';
  if (pitchDeg < -55) return '地板';
  const y = ((yawDeg % 360) + 360) % 360;
  if (y < 45 || y >= 315) return '北';
  if (y < 135) return '東';
  if (y < 225) return '南';
  return '西';
}

const DecodeScene = forwardRef<
  DecodeSceneHandle,
  { scene: Scene; lowMotion: boolean; onPick?: (it: SceneItem) => void; onHeading?: (h: string) => void; highlight?: SceneItem['shape'][] }
>(function DecodeScene({ scene, lowMotion, onPick, onHeading }, ref) {
  const boxRef = useRef<HTMLDivElement>(null);
  const api = useRef<DecodeSceneHandle>({ resetView: () => undefined, enableMotion: async () => 'unsupported', disableMotion: () => undefined });
  const cb = useRef({ onPick, onHeading, lowMotion });
  useEffect(() => {
    cb.current = { onPick, onHeading, lowMotion };
  }, [onPick, onHeading, lowMotion]);

  useImperativeHandle(ref, () => ({
    resetView: () => api.current.resetView(),
    enableMotion: () => api.current.enableMotion(),
    disableMotion: () => api.current.disableMotion(),
  }));

  useEffect(() => {
    const box = boxRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    box.appendChild(renderer.domElement);
    const world = new THREE.Scene();
    world.background = new THREE.Color('#05070f');
    const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 50);
    camera.rotation.order = 'YXZ';
    const disposables: { dispose: () => void }[] = [];

    // 牆面、天花板、地板
    const surfaces: { s: SceneItem['surface']; w: number; h: number }[] = [
      { s: 'north', w: HALF * 2, h: HALF_Y * 2 },
      { s: 'east', w: HALF * 2, h: HALF_Y * 2 },
      { s: 'south', w: HALF * 2, h: HALF_Y * 2 },
      { s: 'west', w: HALF * 2, h: HALF_Y * 2 },
      { s: 'ceiling', w: HALF * 2, h: HALF * 2 },
      { s: 'floor', w: HALF * 2, h: HALF * 2 },
    ];
    for (const { s, w, h } of surfaces) {
      const tex = wallTexture(s);
      const mat = new THREE.MeshBasicMaterial({ map: tex });
      const geo = new THREE.PlaneGeometry(w, h);
      const mesh = new THREE.Mesh(geo, mat);
      const o = place(s, 0, 0, 0);
      mesh.position.copy(o.position);
      mesh.rotation.copy(o.rotation);
      world.add(mesh);
      const lt = labelTexture(SURF_LABEL[s]);
      const lm = new THREE.Mesh(new THREE.PlaneGeometry(2, 1), new THREE.MeshBasicMaterial({ map: lt, transparent: true }));
      const lo = s === 'ceiling' || s === 'floor' ? place(s, 0, s === 'ceiling' ? 3.6 : -3.6, 0.03) : place(s, 0, HALF_Y - 0.7, 0.03);
      lm.position.copy(lo.position);
      lm.rotation.copy(lo.rotation);
      world.add(lm);
      disposables.push(tex, mat, geo, lt);
    }
    for (const p of scene.props ?? []) world.add(propMesh(p));

    // 符號
    const pickables: THREE.Mesh[] = [];
    const itemGeo = new THREE.PlaneGeometry(1.35, 1.35);
    disposables.push(itemGeo);
    scene.items.forEach((it, i) => {
      const tex = itemTexture(it);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
      const mesh = new THREE.Mesh(itemGeo, mat);
      const o = place(it.surface, it.x, it.y, 0.06);
      mesh.position.copy(o.position);
      mesh.rotation.copy(o.rotation);
      mesh.userData = { index: i, phase: Math.random() * Math.PI * 2 };
      world.add(mesh);
      pickables.push(mesh);
      disposables.push(tex, mat);
    });

    // 視角：拖曳＋（可選）體感
    let yaw = 0;
    let pitch = 0;
    let vy = 0;
    let vp = 0;
    let motion = false;
    let motionYawOffset = 0;
    let dragYawOffset = 0;
    const devQ = new THREE.Quaternion();
    let hasDev = false;
    const euler = new THREE.Euler();
    const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
    const q0 = new THREE.Quaternion();
    const zee = new THREE.Vector3(0, 0, 1);
    const yAxis = new THREE.Vector3(0, 1, 0);
    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null || e.gamma == null) return;
      const orient = THREE.MathUtils.degToRad((screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) as number);
      euler.set(THREE.MathUtils.degToRad(e.beta), THREE.MathUtils.degToRad(e.alpha), -THREE.MathUtils.degToRad(e.gamma), 'YXZ');
      devQ.setFromEuler(euler).multiply(q1).multiply(q0.setFromAxisAngle(zee, -orient));
      if (!hasDev) {
        hasDev = true;
        motionYawOffset = yawOfQuat(devQ);
      }
    };
    const yawOfQuat = (q: THREE.Quaternion) => {
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
      return Math.atan2(f.x, -f.z);
    };

    let lastHeading = '';
    const tmpQ = new THREE.Quaternion();
    const applyCamera = () => {
      if (motion && hasDev) {
        tmpQ.setFromAxisAngle(yAxis, motionYawOffset - dragYawOffset);
        camera.quaternion.copy(tmpQ.multiply(devQ));
      } else {
        camera.rotation.set(pitch, -yaw, 0, 'YXZ');
      }
      const f = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      const h = headingOf(THREE.MathUtils.radToDeg(Math.atan2(f.x, -f.z)), THREE.MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, f.y)))));
      if (h !== lastHeading) {
        lastHeading = h;
        cb.current.onHeading?.(h);
      }
    };

    // 指標操作：拖曳旋轉、輕點選取
    const el = renderer.domElement;
    let down: { x: number; y: number; t: number; lx: number; ly: number } | null = null;
    const raycaster = new THREE.Raycaster();
    const sens = () => (camera.fov / 70) * 0.0055;
    const onDown = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      down = { x: e.clientX, y: e.clientY, t: performance.now(), lx: e.clientX, ly: e.clientY };
      vy = vp = 0;
    };
    const onMove = (e: PointerEvent) => {
      if (!down) return;
      const dx = e.clientX - down.lx;
      const dy = e.clientY - down.ly;
      down.lx = e.clientX;
      down.ly = e.clientY;
      if (motion && hasDev) {
        dragYawOffset += dx * sens();
      } else {
        yaw -= dx * sens();
        pitch = THREE.MathUtils.clamp(pitch + dy * sens(), -1.45, 1.45);
        vy = -dx * sens();
        vp = dy * sens();
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const dt = performance.now() - down.t;
      down = null;
      if (moved < 10 && dt < 500) {
        const r = el.getBoundingClientRect();
        const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        raycaster.setFromCamera(ndc, camera);
        const hit = raycaster.intersectObjects(pickables, false)[0];
        if (hit) cb.current.onPick?.(scene.items[hit.object.userData.index as number]);
      }
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', () => (down = null));

    const resize = () => {
      const w = box.clientWidth || 1;
      const h = box.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.fov = w > h ? 60 : 75;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);

    let t0 = performance.now();
    renderer.setAnimationLoop((t) => {
      const dt = Math.min(0.05, (t - t0) / 1000);
      t0 = t;
      if (!down && !motion && !cb.current.lowMotion && (Math.abs(vy) > 1e-4 || Math.abs(vp) > 1e-4)) {
        yaw += vy;
        pitch = THREE.MathUtils.clamp(pitch + vp, -1.45, 1.45);
        vy *= 0.9;
        vp *= 0.9;
      } else if (cb.current.lowMotion) {
        vy = vp = 0;
      }
      if (!cb.current.lowMotion) {
        for (const m of pickables) {
          const s = 1 + Math.sin(t / 700 + m.userData.phase) * 0.03;
          m.scale.set(s, s, 1);
        }
      }
      void dt;
      applyCamera();
      renderer.render(world, camera);
    });

    api.current = {
      resetView: () => {
        yaw = 0;
        pitch = 0;
        vy = vp = 0;
        dragYawOffset = 0;
        if (hasDev) motionYawOffset = yawOfQuat(devQ);
      },
      enableMotion: async () => {
        const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
        if (!DOE) return 'unsupported';
        try {
          if (typeof DOE.requestPermission === 'function') {
            const res = await DOE.requestPermission();
            if (res !== 'granted') return 'denied';
          }
        } catch {
          return 'denied';
        }
        hasDev = false;
        window.addEventListener('deviceorientation', onOrient);
        motion = true;
        // 若幾秒內沒有感測資料，視為不支援
        await new Promise((r) => setTimeout(r, 800));
        if (!hasDev) {
          window.removeEventListener('deviceorientation', onOrient);
          motion = false;
          return 'unsupported';
        }
        dragYawOffset = 0;
        return 'granted';
      },
      disableMotion: () => {
        window.removeEventListener('deviceorientation', onOrient);
        motion = false;
        hasDev = false;
        yaw = 0;
        pitch = 0;
      },
    };

    return () => {
      renderer.setAnimationLoop(null);
      window.removeEventListener('deviceorientation', onOrient);
      ro.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      el.remove();
    };
  }, [scene]);

  return <div className="scene" ref={boxRef} aria-label="360° 房間，拖曳轉動視角，點選符號" role="application" />;
});

export default DecodeScene;
export { symbolName };
