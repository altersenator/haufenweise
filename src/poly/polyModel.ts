// Baut aus den bebilderten Seiten eines Gegenstands ein 3D-Modell mit freier Form:
// Umrisse lesen, Form schnitzen, Polygonnetz erzeugen, Fotos darauflegen, Physik-Quader berechnen.
import { useEffect, useState } from 'react'
import { BufferAttribute, BufferGeometry, CanvasTexture, MeshStandardMaterial, SRGBColorSpace, type Material } from 'three'
import type { FaceKey } from '../types'
import { carve, downsample, filledCount, greedyBoxes, project, surfaceNets, type ColliderBox, type Silhouette } from './carve'

export interface PolyModel {
  geometry: BufferGeometry
  /** Reihenfolge wie beim Quader: rechts, links, oben, unten, vorne, hinten */
  materials: Material[]
  boxes: ColliderBox[]
}

const TEX = 256 // Kantenlänge der Bilder, mit denen gerechnet wird
const OPAQUE = 110
const NEUTRAL = '#cfc8bb'
const MAT_ORDER: (FaceKey | 'bottom')[] = ['right', 'left', 'top', 'bottom', 'front', 'back']
const OPPOSITE: Record<FaceKey, FaceKey> = { front: 'back', back: 'front', left: 'right', right: 'left', top: 'top' }

interface Prepared {
  silhouette: Silhouette
  texture: CanvasTexture
}

/**
 * Liest ein Seitenbild: den Umriss (Deckkraft) und eine Textur, bei der die durchsichtigen
 * Ränder mit benachbarten Farben aufgefüllt sind. Sonst gäbe es dunkle Säume an der Form.
 */
async function prepare(blob: Blob): Promise<Prepared> {
  const bmp = await createImageBitmap(blob)
  const scale = Math.min(1, TEX / Math.max(bmp.width, bmp.height))
  const w = Math.max(2, Math.round(bmp.width * scale))
  const h = Math.max(2, Math.round(bmp.height * scale))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  const img = g.getImageData(0, 0, w, h)
  const px = img.data
  const alpha = new Uint8Array(w * h)
  const filled = new Uint8Array(w * h)
  let sr = 0
  let sg = 0
  let sb = 0
  let n = 0
  for (let i = 0; i < w * h; i++) {
    alpha[i] = px[i * 4 + 3]
    if (alpha[i] >= OPAQUE) {
      filled[i] = 1
      sr += px[i * 4]
      sg += px[i * 4 + 1]
      sb += px[i * 4 + 2]
      n++
    }
  }
  // Farben schrittweise in die durchsichtigen Bereiche hineinwachsen lassen
  for (let pass = 0; pass < 10; pass++) {
    const next: number[] = []
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (filled[i]) continue
        let r = 0
        let gg = 0
        let b = 0
        let m = 0
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const xx = x + dx
          const yy = y + dy
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
          const j = yy * w + xx
          if (!filled[j]) continue
          r += px[j * 4]
          gg += px[j * 4 + 1]
          b += px[j * 4 + 2]
          m++
        }
        if (m) next.push(i, r / m, gg / m, b / m)
      }
    for (let q = 0; q < next.length; q += 4) {
      const i = next[q]
      px[i * 4] = next[q + 1]
      px[i * 4 + 1] = next[q + 2]
      px[i * 4 + 2] = next[q + 3]
      filled[i] = 1
    }
  }
  const avg = n ? [sr / n, sg / n, sb / n] : [207, 200, 187]
  for (let i = 0; i < w * h; i++) {
    if (!filled[i]) {
      px[i * 4] = avg[0]
      px[i * 4 + 1] = avg[1]
      px[i * 4 + 2] = avg[2]
    }
    px[i * 4 + 3] = 255
  }
  g.putImageData(img, 0, 0)
  const texture = new CanvasTexture(c)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return { silhouette: { width: w, height: h, alpha }, texture }
}

/** Welche Seite eine Fläche mit dieser Richtung am ehesten zeigt */
function faceOf(nx: number, ny: number, nz: number): FaceKey | 'bottom' {
  const ax = Math.abs(nx)
  const ay = Math.abs(ny)
  const az = Math.abs(nz)
  if (ay >= ax && ay >= az) return ny > 0 ? 'top' : 'bottom'
  if (ax >= az) return nx > 0 ? 'right' : 'left'
  return nz > 0 ? 'front' : 'back'
}

export async function buildPolyModel(
  faces: Partial<Record<FaceKey, Blob>>,
  size: [number, number, number],
  detail: number,
): Promise<PolyModel | null> {
  const keys = (Object.keys(faces) as FaceKey[]).filter((k) => faces[k])
  const prepared: Partial<Record<FaceKey, Prepared>> = {}
  for (const k of keys) prepared[k] = await prepare(faces[k]!)

  const silhouettes: Partial<Record<FaceKey, Silhouette>> = {}
  for (const k of keys) silhouettes[k] = prepared[k]!.silhouette
  const grid = carve(silhouettes, size, detail)
  if (filledCount(grid) < 4) return null

  const mesh = surfaceNets(grid)
  const [w, h, d] = size

  // Dreiecke nach Seite sortieren, damit jede Gruppe ihr eigenes Foto bekommt
  const buckets: number[][] = MAT_ORDER.map(() => [])
  const P = mesh.positions
  const I = mesh.indices
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3
    const b = I[t + 1] * 3
    const c = I[t + 2] * 3
    const ux = P[b] - P[a]
    const uy = P[b + 1] - P[a + 1]
    const uz = P[b + 2] - P[a + 2]
    const vx = P[c] - P[a]
    const vy = P[c + 1] - P[a + 1]
    const vz = P[c + 2] - P[a + 2]
    const f = faceOf(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
    buckets[MAT_ORDER.indexOf(f)].push(t)
  }

  const count = I.length
  const positions = new Float32Array(count * 3)
  const uvs = new Float32Array(count * 2)
  const geometry = new BufferGeometry()
  const materials: Material[] = []
  let cursor = 0
  MAT_ORDER.forEach((key, m) => {
    // Fehlt das Foto einer Seite, nehmen wir das der gegenüberliegenden
    const texKey: FaceKey | null = key === 'bottom' ? null : prepared[key] ? key : prepared[OPPOSITE[key]] ? OPPOSITE[key] : null
    materials.push(
      texKey
        ? new MeshStandardMaterial({ map: prepared[texKey]!.texture, roughness: 0.85, flatShading: true })
        : new MeshStandardMaterial({ color: NEUTRAL, roughness: 0.9, flatShading: true }),
    )
    const start = cursor
    for (const t of buckets[m]) {
      for (let q = 0; q < 3; q++) {
        const src = I[t + q] * 3
        const x = P[src]
        const y = P[src + 1]
        const z = P[src + 2]
        positions.set([x, y, z], cursor * 3)
        if (texKey) {
          const [u, v] = project(texKey, x, y, z, w, h, d)
          uvs[cursor * 2] = Math.min(1, Math.max(0, u))
          uvs[cursor * 2 + 1] = 1 - Math.min(1, Math.max(0, v))
        }
        cursor++
      }
    }
    if (cursor > start) geometry.addGroup(start, cursor - start, m)
  })
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
  geometry.computeVertexNormals() // ohne gemeinsame Eckpunkte: kantige, flächige Optik
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()

  const boxes = greedyBoxes(downsample(grid, 10))
  if (!boxes.length) return null
  return { geometry, materials, boxes }
}

// ---- Zwischenspeicher, damit dieselbe Form nicht ständig neu berechnet wird ----

const blobIds = new WeakMap<Blob, number>()
let nextId = 1
const idOf = (b: Blob) => {
  let id = blobIds.get(b)
  if (!id) {
    id = nextId++
    blobIds.set(b, id)
  }
  return id
}
const cache = new Map<string, Promise<PolyModel | null>>()

export function getPolyModel(faces: Partial<Record<FaceKey, Blob>>, size: [number, number, number], detail: number) {
  const key = [
    ...(Object.keys(faces) as FaceKey[]).sort().map((k) => `${k}:${faces[k] ? idOf(faces[k]!) : 0}`),
    size.map((s) => s.toFixed(3)).join('x'),
    detail,
  ].join('|')
  let p = cache.get(key)
  if (!p) {
    p = buildPolyModel(faces, size, detail).catch((err) => {
      console.error(err)
      return null
    })
    cache.set(key, p)
    if (cache.size > 40) cache.delete(cache.keys().next().value!)
  }
  return p
}

/** React-Hook: liefert das Modell, sobald es berechnet ist (vorher null). */
export function usePolyModel(
  faces: Partial<Record<FaceKey, Blob>> | null,
  size: [number, number, number],
  detail: number,
): { model: PolyModel | null; loading: boolean } {
  const [state, setState] = useState<{ model: PolyModel | null; loading: boolean }>({ model: null, loading: true })
  const [w, h, d] = size
  useEffect(() => {
    if (!faces || !(w > 0 && h > 0 && d > 0)) {
      setState({ model: null, loading: false })
      return
    }
    let alive = true
    setState((s) => ({ model: s.model, loading: true }))
    getPolyModel(faces, [w, h, d], detail).then((model) => alive && setState({ model, loading: false }))
    return () => {
      alive = false
    }
  }, [faces, w, h, d, detail])
  return state
}

/** Die Seitenbilder eines gespeicherten Gegenstands */
export function itemFaceBlobs(item: { faces?: Partial<Record<FaceKey, { image: Blob } | undefined>>; image: Blob }) {
  const out: Partial<Record<FaceKey, Blob>> = {}
  if (item.faces) {
    for (const [k, f] of Object.entries(item.faces)) {
      if (f) out[k as FaceKey] = f.image
    }
  }
  if (!Object.keys(out).length) out.front = item.image
  return out
}
