// Freie Form aus Umrissen ("Visual Hull").
//
// So funktioniert es: Wir stellen uns den Gegenstand als Klotz aus vielen kleinen Würfeln vor,
// so groß wie seine Maße. Jede bebilderte, freigestellte Seite ist ein Umriss. Von vorne gesehen
// muss jeder Würfel innerhalb des vorderen Umrisses liegen, von der Seite innerhalb des seitlichen,
// von oben innerhalb des oberen. Würfel, die in einem Umriss auf durchsichtigem Hintergrund landen,
// werden weggeschnitzt. Übrig bleibt eine grobe, aber erkennbare Form, etwa ein Stuhl mit Lücke
// unter der Sitzfläche.
//
// Dieser Teil kommt ohne Grafikbibliothek aus und lässt sich daher auch ohne Browser testen.
import type { FaceKey } from '../types'

/** Umriss einer Seite: Deckkraft der Pixel (0 bis 255), Zeile für Zeile von oben links */
export interface Silhouette {
  width: number
  height: number
  alpha: Uint8Array
}

export interface VoxelGrid {
  nx: number
  ny: number
  nz: number
  /** 1 = gefüllt, Index i + nx * (j + ny * k); i nach rechts, j nach oben, k nach vorne */
  data: Uint8Array
  /** Größe des Gegenstands in Metern */
  size: [number, number, number]
}

const OPAQUE = 110

/** Ein Umriss, der fast nirgends durchsichtig ist, schnitzt nichts (dann war die Seite nicht freigestellt). */
export function isUsefulSilhouette(s: Silhouette): boolean {
  let clear = 0
  for (let i = 0; i < s.alpha.length; i++) if (s.alpha[i] < OPAQUE) clear++
  return clear / s.alpha.length > 0.01
}

function sample(s: Silhouette, u: number, v: number): boolean {
  const x = Math.min(s.width - 1, Math.max(0, Math.floor(u * s.width)))
  const y = Math.min(s.height - 1, Math.max(0, Math.floor(v * s.height)))
  return s.alpha[y * s.width + x] >= OPAQUE
}

/**
 * Wo ein Punkt (in Metern, Ursprung in der Mitte) im Bild einer Seite landet.
 * u läuft im Bild nach rechts, v nach unten (0 bis 1). Passt zur Ausrichtung der entzerrten Seiten.
 */
export function project(face: FaceKey, x: number, y: number, z: number, w: number, h: number, d: number): [number, number] {
  const vSide = (h / 2 - y) / h
  switch (face) {
    case 'front':
      return [(x + w / 2) / w, vSide]
    case 'back':
      return [(w / 2 - x) / w, vSide]
    case 'right':
      return [(d / 2 - z) / d, vSide]
    case 'left':
      return [(z + d / 2) / d, vSide]
    case 'top':
      return [(x + w / 2) / w, (z + d / 2) / d]
  }
}

/** Anzahl Würfel pro Achse: `detail` entlang der längsten Seite, die anderen anteilig */
export function gridSize(size: [number, number, number], detail: number): [number, number, number] {
  const longest = Math.max(...size)
  return size.map((s) => Math.max(3, Math.round((s / longest) * detail))) as [number, number, number]
}

/** Wie viele Zellen ein Umriss in u- und v-Richtung hat (passend zum Würfelgitter) */
function cellsFor(face: FaceKey, nx: number, ny: number, nz: number): [number, number] {
  if (face === 'front' || face === 'back') return [nx, ny]
  if (face === 'left' || face === 'right') return [nz, ny]
  return [nx, nz]
}

/**
 * Teilt einen Umriss in Zellen so groß wie die Würfel und misst, welcher Anteil jeder Zelle
 * zum Gegenstand gehört. So gehen dünne Teile wie Stuhlbeine nicht verloren, auch wenn sie
 * schmaler als ein Würfel sind.
 */
function coverage(s: Silhouette, cols: number, rows: number): Float32Array {
  const sum = new Float32Array(cols * rows)
  const cnt = new Float32Array(cols * rows)
  for (let y = 0; y < s.height; y++) {
    const r = Math.min(rows - 1, Math.floor(((y + 0.5) / s.height) * rows))
    for (let x = 0; x < s.width; x++) {
      const c = Math.min(cols - 1, Math.floor(((x + 0.5) / s.width) * cols))
      cnt[r * cols + c]++
      if (s.alpha[y * s.width + x] >= OPAQUE) sum[r * cols + c]++
    }
  }
  for (let i = 0; i < sum.length; i++) sum[i] = cnt[i] ? sum[i] / cnt[i] : 0
  return sum
}

/** Ab diesem Anteil gilt eine Zelle als Teil des Gegenstands */
const KEEP = 0.12

export function carve(silhouettes: Partial<Record<FaceKey, Silhouette>>, size: [number, number, number], detail: number): VoxelGrid {
  const [w, h, d] = size
  const [nx, ny, nz] = gridSize(size, detail)
  const data = new Uint8Array(nx * ny * nz)
  const useful = (Object.entries(silhouettes) as [FaceKey, Silhouette | undefined][])
    .filter((e): e is [FaceKey, Silhouette] => !!e[1] && isUsefulSilhouette(e[1]))
    .map(([face, s]) => {
      const [cols, rows] = cellsFor(face, nx, ny, nz)
      return { face, cols, rows, cov: coverage(s, cols, rows) }
    })
  for (let k = 0; k < nz; k++) {
    const z = -d / 2 + ((k + 0.5) / nz) * d
    for (let j = 0; j < ny; j++) {
      const y = -h / 2 + ((j + 0.5) / ny) * h
      for (let i = 0; i < nx; i++) {
        const x = -w / 2 + ((i + 0.5) / nx) * w
        let inside = true
        for (const { face, cols, rows, cov } of useful) {
          const [u, v] = project(face, x, y, z, w, h, d)
          const c = Math.min(cols - 1, Math.max(0, Math.floor(u * cols)))
          const r = Math.min(rows - 1, Math.max(0, Math.floor(v * rows)))
          if (cov[r * cols + c] < KEEP) {
            inside = false
            break
          }
        }
        data[i + nx * (j + ny * k)] = inside ? 1 : 0
      }
    }
  }
  return { nx, ny, nz, data, size }
}

export function filledCount(g: VoxelGrid): number {
  let n = 0
  for (let i = 0; i < g.data.length; i++) n += g.data[i]
  return n
}

/** Vergröbert ein Gitter: ein grober Würfel gilt als gefüllt, wenn mindestens 40 % seiner feinen Würfel gefüllt sind. */
export function downsample(g: VoxelGrid, maxCells: number): VoxelGrid {
  const longest = Math.max(g.nx, g.ny, g.nz)
  if (longest <= maxCells) return g
  const f = longest / maxCells
  const nx = Math.max(1, Math.round(g.nx / f))
  const ny = Math.max(1, Math.round(g.ny / f))
  const nz = Math.max(1, Math.round(g.nz / f))
  const data = new Uint8Array(nx * ny * nz)
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        let filled = 0
        let total = 0
        const i0 = Math.floor((i * g.nx) / nx)
        const i1 = Math.max(i0 + 1, Math.floor(((i + 1) * g.nx) / nx))
        const j0 = Math.floor((j * g.ny) / ny)
        const j1 = Math.max(j0 + 1, Math.floor(((j + 1) * g.ny) / ny))
        const k0 = Math.floor((k * g.nz) / nz)
        const k1 = Math.max(k0 + 1, Math.floor(((k + 1) * g.nz) / nz))
        for (let c = k0; c < k1; c++)
          for (let b = j0; b < j1; b++)
            for (let a = i0; a < i1; a++) {
              filled += g.data[a + g.nx * (b + g.ny * c)]
              total++
            }
        data[i + nx * (j + ny * k)] = filled / total >= 0.4 ? 1 : 0
      }
  return { nx, ny, nz, data, size: g.size }
}

export interface ColliderBox {
  half: [number, number, number]
  pos: [number, number, number]
}

/**
 * Fasst benachbarte gefüllte Würfel zu möglichst großen Quadern zusammen.
 * Diese Quader benutzt die Physik: Sie bilden die Form nach, auch mit Lücken (Stuhlbeine).
 */
export function greedyBoxes(g: VoxelGrid): ColliderBox[] {
  const { nx, ny, nz, data, size } = g
  const used = new Uint8Array(data.length)
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k)
  const free = (i: number, j: number, k: number) => data[at(i, j, k)] === 1 && !used[at(i, j, k)]
  const cx = size[0] / nx
  const cy = size[1] / ny
  const cz = size[2] / nz
  const boxes: ColliderBox[] = []
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (!free(i, j, k)) continue
        let i1 = i
        while (i1 + 1 < nx && free(i1 + 1, j, k)) i1++
        let j1 = j
        grow: while (j1 + 1 < ny) {
          for (let a = i; a <= i1; a++) if (!free(a, j1 + 1, k)) break grow
          j1++
        }
        let k1 = k
        growZ: while (k1 + 1 < nz) {
          for (let b = j; b <= j1; b++) for (let a = i; a <= i1; a++) if (!free(a, b, k1 + 1)) break growZ
          k1++
        }
        for (let c = k; c <= k1; c++) for (let b = j; b <= j1; b++) for (let a = i; a <= i1; a++) used[at(a, b, c)] = 1
        const sx = (i1 - i + 1) * cx
        const sy = (j1 - j + 1) * cy
        const sz = (k1 - k + 1) * cz
        boxes.push({
          half: [sx / 2, sy / 2, sz / 2],
          pos: [-size[0] / 2 + i * cx + sx / 2, -size[1] / 2 + j * cy + sy / 2, -size[2] / 2 + k * cz + sz / 2],
        })
      }
  return boxes
}

export interface RawMesh {
  /** Eckpunkte in Metern, je drei Werte */
  positions: Float32Array
  /** Dreiecke als Indizes, je drei Werte, Vorderseite zeigt nach außen */
  indices: Uint32Array
}

/**
 * Macht aus dem Würfelgitter eine Oberfläche aus Polygonen ("Surface Nets").
 * Pro Würfelzelle an der Grenze zwischen innen und außen entsteht ein Eckpunkt,
 * benachbarte Eckpunkte werden zu Vierecken verbunden. Das Ergebnis ist eine einfache,
 * leicht abgerundete Polygonform statt einer Treppe aus Würfeln.
 */
export function surfaceNets(g: VoxelGrid, smooth = true): RawMesh {
  // Gitterpunkte = Würfelmitten, mit einer leeren Schicht außen herum
  const px = g.nx + 2
  const py = g.ny + 2
  const pz = g.nz + 2
  const field = new Float32Array(px * py * pz)
  const P = (i: number, j: number, k: number) => i + px * (j + py * k)
  for (let k = 0; k < g.nz; k++)
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) field[P(i + 1, j + 1, k + 1)] = g.data[i + g.nx * (j + g.ny * k)]

  const occ = field.slice()
  if (smooth) {
    // Leicht weichzeichnen (1-2-1 in jeder Richtung), damit Kanten schräg statt treppig werden
    const tmp = new Float32Array(field.length)
    const pass = (src: Float32Array, dst: Float32Array, step: number, n: number, coord: (idx: number) => number) => {
      for (let idx = 0; idx < src.length; idx++) {
        const c = coord(idx)
        const a = c > 0 ? src[idx - step] : 0
        const b = c < n - 1 ? src[idx + step] : 0
        dst[idx] = (a + 2 * src[idx] + b) / 4
      }
    }
    pass(field, tmp, 1, px, (idx) => idx % px)
    pass(tmp, field, px, py, (idx) => Math.floor(idx / px) % py)
    pass(field, tmp, px * py, pz, (idx) => Math.floor(idx / (px * py)))
    // Gefüllte Würfel bleiben immer innen, damit dünne Teile beim Glätten nicht verschwinden
    for (let n = 0; n < field.length; n++) field[n] = Math.max(tmp[n], occ[n] ? 0.5 : 0)
  }

  const iso = smooth ? 0.35 : 0.5
  const cellIndex = new Int32Array(px * py * pz).fill(-1)
  const pos: number[] = []
  const corners: [number, number, number][] = []
  for (let c = 0; c < 8; c++) corners.push([c & 1, (c >> 1) & 1, (c >> 2) & 1])
  const edges: [number, number][] = []
  for (let c = 0; c < 8; c++) for (let b = 0; b < 3; b++) if (!(c & (1 << b))) edges.push([c, c | (1 << b)])

  const [W, H, D] = g.size
  const sx = W / g.nx
  const sy = H / g.ny
  const sz = D / g.nz
  const toX = (i: number) => -W / 2 + (i - 0.5) * sx
  const toY = (j: number) => -H / 2 + (j - 0.5) * sy
  const toZ = (k: number) => -D / 2 + (k - 0.5) * sz

  const v = new Float32Array(8)
  for (let k = 0; k < pz - 1; k++)
    for (let j = 0; j < py - 1; j++)
      for (let i = 0; i < px - 1; i++) {
        let mask = 0
        for (let c = 0; c < 8; c++) {
          const [a, b, e] = corners[c]
          v[c] = field[P(i + a, j + b, k + e)] - iso
          if (v[c] > 0) mask |= 1 << c
        }
        if (mask === 0 || mask === 255) continue
        let ax = 0
        let ay = 0
        let az = 0
        let n = 0
        for (const [a, b] of edges) {
          if (v[a] > 0 === v[b] > 0) continue
          const t = v[a] / (v[a] - v[b])
          ax += corners[a][0] + t * (corners[b][0] - corners[a][0])
          ay += corners[a][1] + t * (corners[b][1] - corners[a][1])
          az += corners[a][2] + t * (corners[b][2] - corners[a][2])
          n++
        }
        cellIndex[P(i, j, k)] = pos.length / 3
        pos.push(toX(i + ax / n), toY(j + ay / n), toZ(k + az / n))
      }

  const idx: number[] = []
  const axes: [number, number, number][] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  for (let k = 0; k < pz; k++)
    for (let j = 0; j < py; j++)
      for (let i = 0; i < px; i++) {
        for (let a = 0; a < 3; a++) {
          const [dx, dy, dz] = axes[a]
          const i2 = i + dx
          const j2 = j + dy
          const k2 = k + dz
          if (i2 >= px || j2 >= py || k2 >= pz) continue
          const inside0 = field[P(i, j, k)] > iso
          const inside1 = field[P(i2, j2, k2)] > iso
          if (inside0 === inside1) continue
          // Die vier Zellen rund um diese Kante (in der Ebene senkrecht zur Achse)
          const b = axes[(a + 1) % 3]
          const c = axes[(a + 2) % 3]
          const cell = (ob: number, oc: number) => {
            const ci = i - ob * b[0] - oc * c[0]
            const cj = j - ob * b[1] - oc * c[1]
            const ck = k - ob * b[2] - oc * c[2]
            if (ci < 0 || cj < 0 || ck < 0 || ci >= px - 1 || cj >= py - 1 || ck >= pz - 1) return -1
            return cellIndex[P(ci, cj, ck)]
          }
          const q = [cell(0, 0), cell(1, 0), cell(1, 1), cell(0, 1)]
          if (q.some((x) => x < 0)) continue
          // Ausrichtung so, dass die Vorderseite nach außen zeigt
          if (inside0) idx.push(q[0], q[1], q[2], q[0], q[2], q[3])
          else idx.push(q[0], q[2], q[1], q[0], q[3], q[2])
        }
      }

  // Die geglättete Oberfläche ragt etwas über die Würfel hinaus. Auf die echten Maße zurückbringen.
  const positions = new Float32Array(pos)
  for (let axis = 0; axis < 3; axis++) {
    let lo = Infinity
    let hi = -Infinity
    for (let i = axis; i < positions.length; i += 3) {
      lo = Math.min(lo, positions[i])
      hi = Math.max(hi, positions[i])
    }
    const full = g.size[axis]
    if (!(hi > lo)) continue
    // Nur so weit strecken oder stauchen, wie der Gegenstand die Kiste ausfüllt
    const f = Math.min(full, hi - lo) / (hi - lo)
    const mid = (hi + lo) / 2
    const target = Math.max(-full / 2 + (hi - lo) * f / 2, Math.min(full / 2 - (hi - lo) * f / 2, mid))
    for (let i = axis; i < positions.length; i += 3) positions[i] = target + (positions[i] - mid) * f
  }
  return { positions, indices: new Uint32Array(idx) }
}
