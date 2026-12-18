// Kleines 3D-Fenster für den Scan-Modus: zeigt die Form, die aus den bisher aufgenommenen
// Seiten entsteht, und markiert Seiten, für die noch ein Foto fehlt, in Orange.
import { Edges } from '@react-three/drei'
import { Canvas, useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DoubleSide, type Group } from 'three'
import { FACE_KEYS, FACE_LABELS, type FaceKey } from '../types'
import { usePolyModel } from './polyModel'

interface Props {
  faces: Partial<Record<FaceKey, Blob>>
  /** Maße in cm, falls schon eingetragen (sonst werden die Proportionen geschätzt) */
  dims?: { w: number; h: number; d: number }
  busy?: boolean
}

/** Schätzt Breite, Höhe und Tiefe (relativ) aus den Seitenverhältnissen der entzerrten Seiten */
async function estimateSize(faces: Partial<Record<FaceKey, Blob>>): Promise<[number, number, number]> {
  const ratio: Partial<Record<FaceKey, number>> = {}
  for (const k of FACE_KEYS) {
    const b = faces[k]
    if (!b) continue
    const bmp = await createImageBitmap(b)
    ratio[k] = bmp.width / bmp.height
    bmp.close()
  }
  const h = 1
  const fw = ratio.front ?? ratio.back
  const sd = ratio.right ?? ratio.left
  let w = fw ?? 0
  let d = sd ?? 0
  if (!w && d && ratio.top) w = ratio.top * d
  if (!d && w && ratio.top) d = w / ratio.top
  if (!w) w = 0.8
  if (!d) d = w * 0.6
  return [w, h, d]
}

const PLANES: Record<FaceKey, { pos: (w: number, h: number, d: number) => [number, number, number]; rot: [number, number, number]; size: (w: number, h: number, d: number) => [number, number] }> = {
  front: { pos: (_w, _h, d) => [0, 0, d / 2], rot: [0, 0, 0], size: (w, h) => [w, h] },
  back: { pos: (_w, _h, d) => [0, 0, -d / 2], rot: [0, Math.PI, 0], size: (w, h) => [w, h] },
  right: { pos: (w) => [w / 2, 0, 0], rot: [0, Math.PI / 2, 0], size: (_w, h, d) => [d, h] },
  left: { pos: (w) => [-w / 2, 0, 0], rot: [0, -Math.PI / 2, 0], size: (_w, h, d) => [d, h] },
  top: { pos: (_w, h) => [0, h / 2, 0], rot: [-Math.PI / 2, 0, 0], size: (w, _h, d) => [w, d] },
}

function Turn({ children }: { children: React.ReactNode }) {
  const g = useRef<Group>(null)
  useFrame((_, dt) => {
    if (g.current) g.current.rotation.y += dt * 0.7
  })
  return <group ref={g}>{children}</group>
}

export default function PolyMini({ faces, dims, busy }: Props) {
  const [estimated, setEstimated] = useState<[number, number, number]>([0.8, 1, 0.5])
  useEffect(() => {
    let alive = true
    estimateSize(faces).then((s) => alive && setEstimated(s))
    return () => {
      alive = false
    }
  }, [faces])

  const known = dims && dims.w > 0 && dims.h > 0 && dims.d > 0
  const size = useMemo<[number, number, number]>(() => {
    const raw = known ? [dims!.w, dims!.h, dims!.d] : estimated
    const longest = Math.max(...raw)
    return raw.map((v) => v / longest) as [number, number, number] // auf 1 normiert, nur die Form zählt
  }, [known, dims, estimated])

  const hasAny = FACE_KEYS.some((k) => faces[k])
  const { model, loading } = usePolyModel(hasAny ? faces : null, size, 16)
  const missing = FACE_KEYS.filter((k) => !faces[k])
  const [w, h, d] = size

  return (
    <div className="poly-mini" aria-label="Aktuelle Form">
      <Canvas dpr={1} camera={{ position: [1.3, 0.9, 1.9], fov: 40, near: 0.01, far: 20 }} gl={{ alpha: true }}>
        <hemisphereLight intensity={1.1} groundColor="#8a8378" />
        <directionalLight position={[2, 3, 2]} intensity={1.2} />
        <Turn>
          {model && <mesh geometry={model.geometry} material={model.materials} scale={1} />}
          <mesh>
            <boxGeometry args={size} />
            <meshBasicMaterial visible={false} />
            <Edges color="#ffffff" />
          </mesh>
          {/* Seiten ohne Foto leuchten orange: hier fehlt noch Bildinformation */}
          {missing.map((k) => (
            <mesh key={k} position={PLANES[k].pos(w, h, d)} rotation={PLANES[k].rot}>
              <planeGeometry args={PLANES[k].size(w, h, d)} />
              <meshBasicMaterial color="#ff6a13" transparent opacity={0.35} side={DoubleSide} depthWrite={false} />
            </mesh>
          ))}
        </Turn>
      </Canvas>
      <div className="poly-mini-text">
        {busy || loading ? 'Form wird berechnet …' : missing.length ? `Fehlt: ${missing.map((k) => FACE_LABELS[k]).join(', ')}` : 'Alle Seiten erfasst'}
      </div>
    </div>
  )
}
