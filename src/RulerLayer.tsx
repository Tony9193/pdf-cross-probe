import { useRef } from 'react'
import type { PDFPageProxy } from 'pdfjs-dist'
import { formatRulerValue, measureRulerPoints } from './ruler.ts'
import type { RulerPoint, RulerUnit } from './ruler.ts'

export type RulerSegment = {
  page: number
  start: RulerPoint
  end: RulerPoint
  pendingSecondClick?: boolean
}

type RulerLayerProps = {
  page: PDFPageProxy
  scale: number
  rotation: number
  mirror: boolean
  active: boolean
  unit: RulerUnit
  calibrationFactor: number
  segment: RulerSegment | null
  onChange: (next: RulerSegment | null) => void
}

export default function RulerLayer({
  page,
  scale,
  rotation,
  mirror,
  active,
  unit,
  calibrationFactor,
  segment,
  onChange,
}: RulerLayerProps) {
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 })
  const dragRef = useRef<{
    pointerId: number
    start: RulerPoint
    downX: number
    downY: number
  } | null>(null)

  const pageNumber = page.pageNumber
  const pageSegment = segment?.page === pageNumber ? segment : null
  if (!active && !pageSegment) return null

  function toPdfPoint(rect: DOMRect, clientX: number, clientY: number): RulerPoint {
    const scaleX = rect.width > 0 ? rect.width / vp.width : scale
    const scaleY = rect.height > 0 ? rect.height / vp.height : scale
    const localX = mirror ? (rect.right - clientX) / scaleX : (clientX - rect.left) / scaleX
    const localY = (clientY - rect.top) / scaleY
    const [px, py] = vp.convertToPdfPoint(localX, localY)
    return [+px.toFixed(3), +py.toFixed(3)]
  }

  const widthCss = Math.max(1, vp.width * scale)
  const heightCss = Math.max(1, vp.height * scale)

  let geometry: {
    x1: number
    y1: number
    x2: number
    y2: number
    labelText: string
    subText: string
  } | null = null

  if (pageSegment) {
    const [vx1, vy1] = vp.convertToViewportPoint(pageSegment.start[0], pageSegment.start[1]) as [number, number]
    const [vx2, vy2] = vp.convertToViewportPoint(pageSegment.end[0], pageSegment.end[1]) as [number, number]
    const m = measureRulerPoints(pageSegment.start, pageSegment.end, unit, calibrationFactor)
    geometry = {
      x1: vx1 * scale,
      y1: vy1 * scale,
      x2: vx2 * scale,
      y2: vy2 * scale,
      labelText: formatRulerValue(m.distance, unit),
      subText: `ΔX ${formatRulerValue(m.dx, unit)} · ΔY ${formatRulerValue(m.dy, unit)}`,
    }
  }

  const pillWidth = geometry ? Math.max(128, geometry.subText.length * 6.4 + 18) : 0
  const pillHeight = 36

  return (
    <svg
      className={`ruler-layer ${active ? 'is-active' : ''}`}
      data-ruler-active={active ? 'true' : 'false'}
      width="100%"
      height="100%"
      viewBox={`0 0 ${widthCss} ${heightCss}`}
      onPointerDown={event => {
        if (!active || !event.isPrimary || event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        const svg = event.currentTarget
        const rect = svg.getBoundingClientRect()
        const point = toPdfPoint(rect, event.clientX, event.clientY)
        if (pageSegment?.pendingSecondClick) {
          dragRef.current = null
          onChange({
            page: pageNumber,
            start: pageSegment.start,
            end: point,
            pendingSecondClick: false,
          })
          return
        }
        svg.setPointerCapture(event.pointerId)
        dragRef.current = {
          pointerId: event.pointerId,
          start: point,
          downX: event.clientX,
          downY: event.clientY,
        }
        onChange({
          page: pageNumber,
          start: point,
          end: point,
          pendingSecondClick: false,
        })
      }}
      onPointerMove={event => {
        if (!active) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (dragRef.current?.pointerId === event.pointerId) {
          const point = toPdfPoint(rect, event.clientX, event.clientY)
          onChange({
            page: pageNumber,
            start: dragRef.current.start,
            end: point,
            pendingSecondClick: false,
          })
          return
        }
        if (pageSegment?.pendingSecondClick) {
          const point = toPdfPoint(rect, event.clientX, event.clientY)
          onChange({
            page: pageNumber,
            start: pageSegment.start,
            end: point,
            pendingSecondClick: true,
          })
        }
      }}
      onPointerUp={event => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        dragRef.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
        const rect = event.currentTarget.getBoundingClientRect()
        const end = toPdfPoint(rect, event.clientX, event.clientY)
        const movedPx = Math.hypot(event.clientX - drag.downX, event.clientY - drag.downY)
        onChange({
          page: pageNumber,
          start: drag.start,
          end,
          pendingSecondClick: movedPx < 4,
        })
      }}
      onPointerCancel={() => {
        dragRef.current = null
      }}
      onLostPointerCapture={() => {
        dragRef.current = null
      }}
    >
      {active && <rect width={widthCss} height={heightCss} fill="transparent" />}
      {geometry && (
        <g pointerEvents="none">
          {/* Orthogonal ΔX / ΔY guide legs */}
          <path
            d={`M ${geometry.x1} ${geometry.y1} L ${geometry.x2} ${geometry.y1} L ${geometry.x2} ${geometry.y2}`}
            fill="none"
            stroke="#0284c7"
            strokeWidth="1.15"
            strokeDasharray="3 3"
            opacity="0.7"
          />
          {/* Direct measurement line with white halo for visibility on both light & dark paper */}
          <line
            x1={geometry.x1}
            y1={geometry.y1}
            x2={geometry.x2}
            y2={geometry.y2}
            stroke="#ffffff"
            strokeWidth="3.6"
            strokeLinecap="round"
            opacity="0.9"
          />
          <line
            x1={geometry.x1}
            y1={geometry.y1}
            x2={geometry.x2}
            y2={geometry.y2}
            stroke="#d97706"
            strokeWidth="1.8"
            strokeDasharray="5 3"
            strokeLinecap="round"
          />
          {/* Crosshair endpoints */}
          {[
            [geometry.x1, geometry.y1],
            [geometry.x2, geometry.y2],
          ].map(([cx, cy], idx) => (
            <g key={idx} transform={`translate(${cx} ${cy})`}>
              <circle r="4.2" fill="#ffffff" stroke="#d97706" strokeWidth="1.8" />
              <line x1="-7" y1="0" x2="7" y2="0" stroke="#d97706" strokeWidth="1.2" />
              <line x1="0" y1="-7" x2="0" y2="7" stroke="#d97706" strokeWidth="1.2" />
            </g>
          ))}
          {/* Upright readout badge */}
          {(Math.hypot(geometry.x2 - geometry.x1, geometry.y2 - geometry.y1) >= 2 || !pageSegment?.pendingSecondClick) && (() => {
            const rawMx = (geometry.x1 + geometry.x2) / 2
            const rawMy = (geometry.y1 + geometry.y2) / 2 - 24
            const clampedX = Math.max(pillWidth / 2 + 6, Math.min(widthCss - pillWidth / 2 - 6, rawMx))
            const clampedY = rawMy < pillHeight / 2 + 6
              ? Math.min(heightCss - pillHeight / 2 - 6, (geometry.y1 + geometry.y2) / 2 + 24)
              : rawMy
            return (
              <g
                className="ruler-readout-pill"
                transform={`translate(${clampedX} ${clampedY})${mirror ? ' scale(-1 1)' : ''}`}
              >
                <rect
                  x={-pillWidth / 2}
                  y={-pillHeight / 2}
                  width={pillWidth}
                  height={pillHeight}
                  rx="6"
                  fill="rgba(17, 24, 39, 0.9)"
                  stroke="#f59e0b"
                  strokeWidth="1.2"
                />
                <text
                  x="0"
                  y="-3"
                  textAnchor="middle"
                  fill="#fbbf24"
                  fontSize="12"
                  fontWeight="700"
                  fontFamily="Consolas, 'Segoe UI', sans-serif"
                >
                  {geometry.labelText}
                </text>
                <text
                  x="0"
                  y="11"
                  textAnchor="middle"
                  fill="#e5e7eb"
                  fontSize="10"
                  fontFamily="Consolas, 'Segoe UI', sans-serif"
                >
                  {geometry.subText}
                </text>
              </g>
            )
          })()}
        </g>
      )}
    </svg>
  )
}
