// Ein Gegenstand im 3D-Haufen: ein Quader in echter Größe mit Physik und Fotos auf den Seiten.
import { Edges } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { CuboidCollider, RigidBody, type RapierRigidBody } from '@react-three/rapier'
import { memo, useCallback, useMemo } from 'react'
import { Quaternion } from 'three'
import { itemFaceBlobs, usePolyModel } from '../poly/polyModel'
import type { Item, Placement } from '../types'
import { halfExtents, type Vec3 } from './geometry'
import { useBodyMaterials } from './useBodyMaterials'

export interface BodyEntry {
  body: RapierRigidBody
  half: Vec3
}

/**
 * Gibt es den Körper in der Physik noch? Nach dem Herausnehmen wird er etwas früher gelöscht,
 * als er aus unserer Liste verschwindet. Ein Zugriff auf einen gelöschten Körper bringt die
 * Physik dauerhaft zum Absturz, deshalb vor jedem Zugriff prüfen.
 */
export function alive(body: RapierRigidBody | null | undefined): body is RapierRigidBody {
  if (!body) return false
  try {
    return body.isValid()
  } catch {
    return false
  }
}

type Handler = (id: string, e: ThreeEvent<PointerEvent>) => void

interface Props {
  item: Item
  initial: Placement
  locked: boolean
  selected: boolean
  dragging: boolean
  onRegister: (id: string, entry: BodyEntry | null) => void
  onDown: Handler
  onMove: Handler
  onUp: Handler
}

export const HeapBody = memo(function HeapBody({
  item,
  initial,
  locked,
  selected,
  dragging,
  onRegister,
  onDown,
  onMove,
  onUp,
}: Props) {
  const half = useMemo(() => halfExtents(item), [item])
  const materials = useBodyMaterials(item)
  // Freie Form: Polygonnetz und passende Physik-Quader aus den Umrissen
  const isPoly = item.shape === 'poly'
  const faceBlobs = useMemo(() => (isPoly ? itemFaceBlobs(item) : null), [isPoly, item])
  const size = useMemo(() => [half[0] * 2, half[1] * 2, half[2] * 2] as [number, number, number], [half])
  const { model } = usePolyModel(faceBlobs, size, item.polyDetail ?? 20)
  const poly = isPoly ? model : null

  // Start-Position und -Drehung nur beim ersten Erscheinen setzen, danach bewegt die Physik den Körper
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const position = useMemo(() => initial.pos, [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const quaternion = useMemo(() => new Quaternion(...initial.rot), [])

  const register = useCallback(
    (body: RapierRigidBody | null) => onRegister(item.id, body ? { body, half } : null),
    [item.id, half, onRegister],
  )

  const type = locked ? 'fixed' : dragging ? 'kinematicPosition' : 'dynamic'

  return (
    <RigidBody
      ref={register}
      type={type}
      colliders={false}
      position={position}
      quaternion={quaternion}
      linearDamping={0.6}
      angularDamping={2}
      ccd
    >
      {/* Beim Ziehen durchlässig, damit nichts angeschoben oder umgestoßen wird */}
      {poly ? (
        poly.boxes.map((b, i) => (
          <CuboidCollider key={i} args={b.half} position={b.pos} friction={0.9} restitution={0.02} density={250} sensor={dragging} />
        ))
      ) : (
        <CuboidCollider args={half} friction={0.9} restitution={0.02} density={250} sensor={dragging} />
      )}
      {poly ? (
        <mesh
          castShadow
          receiveShadow
          geometry={poly.geometry}
          material={poly.materials}
          onPointerDown={(e) => onDown(item.id, e)}
          onPointerMove={(e) => onMove(item.id, e)}
          onPointerUp={(e) => onUp(item.id, e)}
          onPointerCancel={(e) => onUp(item.id, e)}
        />
      ) : (
        <mesh
          castShadow
          receiveShadow
          material={materials}
          onPointerDown={(e) => onDown(item.id, e)}
          onPointerMove={(e) => onMove(item.id, e)}
          onPointerUp={(e) => onUp(item.id, e)}
          onPointerCancel={(e) => onUp(item.id, e)}
        >
          <boxGeometry args={[half[0] * 2, half[1] * 2, half[2] * 2]} />
        </mesh>
      )}
      {selected && (
        <mesh raycast={() => null}>
          <boxGeometry args={[half[0] * 2 + 0.01, half[1] * 2 + 0.01, half[2] * 2 + 0.01]} />
          <meshBasicMaterial visible={false} />
          <Edges color={locked ? '#868e96' : '#ff6a13'} lineWidth={3} />
        </mesh>
      )}
    </RigidBody>
  )
})
