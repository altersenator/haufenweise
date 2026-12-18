// Drehbare 3D-Vorschau der freien Form, für den Editor und die Detailansicht.
// Wird erst geladen, wenn man sie braucht (enthält die 3D-Bibliothek).
import { Edges, OrbitControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { useMemo } from 'react'
import type { FaceKey } from '../types'
import { usePolyModel } from './polyModel'

interface Props {
  faces: Partial<Record<FaceKey, Blob>>
  /** Maße in Zentimetern */
  widthCm: number
  heightCm: number
  depthCm: number
  detail: number
  height?: number
}

export default function PolyPreview({ faces, widthCm, heightCm, depthCm, detail, height = 300 }: Props) {
  const size = useMemo(() => [widthCm / 100, heightCm / 100, depthCm / 100] as [number, number, number], [widthCm, heightCm, depthCm])
  const valid = widthCm > 0 && heightCm > 0 && depthCm > 0
  const { model, loading } = usePolyModel(valid ? faces : null, size, detail)
  const longest = Math.max(...size, 0.1)
  const dist = longest * 2.4

  if (!valid) {
    return (
      <div className="poly-stage" style={{ height }}>
        <p className="body-empty">Gib Breite, Höhe und Tiefe ein, dann erscheint hier die Form.</p>
      </div>
    )
  }

  return (
    <div className="poly-stage" style={{ height }}>
      <Canvas dpr={[1, 2]} camera={{ position: [dist * 0.55, dist * 0.35, dist * 0.8], fov: 40, near: 0.01, far: 50 }}>
        <color attach="background" args={['#eef2f1']} />
        <hemisphereLight intensity={1} groundColor="#b8b0a2" />
        <directionalLight position={[2, 4, 3]} intensity={1.4} />
        {model && (
          <mesh geometry={model.geometry} material={model.materials} position={[0, 0, 0]} />
        )}
        {/* Umriss der Kiste mit den eingegebenen Maßen, zum Vergleich */}
        <mesh raycast={() => null}>
          <boxGeometry args={size} />
          <meshBasicMaterial visible={false} />
          <Edges color="#9aa7a9" />
        </mesh>
        <OrbitControls autoRotate autoRotateSpeed={1.2} enablePan={false} minDistance={longest * 0.8} maxDistance={longest * 5} />
      </Canvas>
      {loading && <span className="poly-status">Form wird berechnet …</span>}
      {!loading && !model && (
        <span className="poly-status">Aus diesen Fotos lässt sich keine Form schnitzen. Nimm freigestellte Fotos oder die Kastenform.</span>
      )}
      <span className="body-hint">Zum Drehen wischen</span>
    </div>
  )
}
