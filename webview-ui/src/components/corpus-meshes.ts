/**
 * three.js objects for corpus nodes: a typed shape, a camera-facing status
 * halo, an optional gap badge and an optional title label. Geometries and
 * the halo/badge textures are shared; per-node materials and label textures
 * are returned for disposal.
 */
import {
  BoxGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry, DodecahedronGeometry, Group, Mesh,
  MeshLambertMaterial, OctahedronGeometry, SphereGeometry, Sprite, SpriteMaterial, TetrahedronGeometry,
  TorusGeometry,
} from 'three';
import type { BufferGeometry } from 'three';
import { GAP_COLORS, STATUS_COLORS, type CorpusNode } from './corpus-graph';

export interface Disposable { dispose(): void }

const geometryCache = new Map<string, BufferGeometry>();
const textureCache = new Map<string, CanvasTexture>();

function geometryFor(type: string): BufferGeometry {
  const cached = geometryCache.get(type);
  if (cached) return cached;
  let g: BufferGeometry;
  switch (type) {
    case 'vision':
    case 'product-brief': g = new SphereGeometry(1, 20, 20); break;
    case 'epic': g = new ConeGeometry(1, 1.5, 8); break;
    case 'prd': g = new BoxGeometry(1.3, 1.3, 1.3); break;
    case 'architecture': g = new TorusGeometry(0.9, 0.35, 10, 16); break;
    case 'architecture-decision': g = new TetrahedronGeometry(1.1); break;
    case 'system-component': g = new DodecahedronGeometry(1); break;
    case 'story': g = new CylinderGeometry(0.7, 0.9, 1.3, 8); break;
    case 'risk': g = new OctahedronGeometry(1); break;
    case 'requirement':
    case 'nfr':
    case 'additional-req': g = new BoxGeometry(1, 1, 1); break;
    default: g = new SphereGeometry(0.9, 12, 12);
  }
  geometryCache.set(type, g);
  return g;
}

/** Draw on a 2D canvas; false when the context is missing or drawing fails
 *  (the node then just goes without that decoration). */
function drawn(c: HTMLCanvasElement, draw: (ctx: CanvasRenderingContext2D) => void): boolean {
  try {
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    draw(ctx);
    return true;
  } catch {
    return false;
  }
}

function canvasTexture(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): CanvasTexture | null {
  const cached = textureCache.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  if (!drawn(c, draw)) return null;
  const tex = new CanvasTexture(c);
  textureCache.set(key, tex);
  return tex;
}

/** Ring that always faces the camera, coloured by status. */
function haloTexture(color: string): CanvasTexture | null {
  return canvasTexture(`halo:${color}`, 64, 64, ctx => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(32, 32, 26, 0, Math.PI * 2);
    ctx.stroke();
  });
}

/** "!" badge for validation errors (red) or warnings (amber). */
function badgeTexture(color: string, ink: string): CanvasTexture | null {
  return canvasTexture(`badge:${color}:${ink}`, 64, 64, ctx => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(32, 32, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.font = 'bold 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('!', 32, 35);
  });
}

function labelSprite(name: string, color: string, y: number): { sprite: Sprite; owned: Disposable[] } | null {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 48;
  const ok = drawn(c, ctx => {
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.length > 24 ? `${name.slice(0, 22)}…` : name, 128, 24);
  });
  if (!ok) return null;
  const tex = new CanvasTexture(c);
  const mat = new SpriteMaterial({ map: tex, transparent: true, opacity: 0.9, depthWrite: false });
  const sprite = new Sprite(mat);
  sprite.scale.set(40, 8, 1);
  sprite.position.set(0, y, 0);
  return { sprite, owned: [tex, mat] };
}

function sprite(texture: CanvasTexture | null, size: number, x: number, y: number): { sprite: Sprite; owned: Disposable[] } | null {
  if (!texture) return null;
  const mat = new SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  const s = new Sprite(mat);
  s.scale.set(size, size, 1);
  s.position.set(x, y, 0);
  return { sprite: s, owned: [mat] };
}

/** Group for one node; `owned` lists what to dispose when it is discarded. */
export function createNodeObject(node: CorpusNode, withLabel: boolean): { group: Group; owned: Disposable[] } {
  const owned: Disposable[] = [];
  const group = new Group();

  const material = new MeshLambertMaterial({ color: new Color(node.color), transparent: true });
  owned.push(material);
  const mesh = new Mesh(geometryFor(node.type), material);
  // Match the library's default sphere size (cbrt(val) * 4) so shapes read at layout scale.
  const s = Math.cbrt(node.val) * 2.2;
  mesh.scale.set(s, s, s);
  group.add(mesh);

  const halo = node.statusKind === 'open' ? null : sprite(haloTexture(STATUS_COLORS[node.statusKind]), 3.4 * s, 0, 0);
  const badge = node.gap ? sprite(badgeTexture(GAP_COLORS[node.gap], node.gap === 'error' ? '#ffffff' : '#1e1e1e'), 1.4 * s, 1.3 * s, 1.3 * s) : null;
  const label = withLabel ? labelSprite(node.name, node.color, 1.6 * s + 3) : null;
  for (const part of [halo, badge, label]) {
    if (!part) continue;
    group.add(part.sprite);
    owned.push(...part.owned);
  }
  return { group, owned };
}
