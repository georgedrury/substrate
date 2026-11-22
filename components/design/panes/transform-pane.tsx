"use client"

import { useCallback } from "react"
import { useDocumentStore } from "@/registry/substrate/stores/document-store"
import { Pane, PaneHeader, PaneLabel } from "@/registry/substrate/components/pane"
import { HistoryControls } from "@/registry/substrate/components/history-controls"
import { NumberInput } from "@/registry/substrate/components/number-input"
import { scaleBoxWithin, selectionBounds } from "@/registry/substrate/lib/math"
import type { DesignElement } from "@/registry/substrate/types"

export function TransformPane() {
	const selectedIds = useDocumentStore((s) => s.selectedIds)
	const elements = useDocumentStore((s) => s.elements)
	const updateElement = useDocumentStore((s) => s.updateElement)
	const pushSnapshot = useDocumentStore((s) => s.pushSnapshot)

	const selectedElements = [...selectedIds].map((id) => elements[id]).filter(Boolean)
	const element = selectedElements[0]
	if (!element) return null
	if (selectedElements.length > 1) return <SelectionTransform elements={selectedElements} />

	return (
		<Pane>
			<PaneHeader>
				<PaneLabel>Transform</PaneLabel>
				<HistoryControls size="sm" />
			</PaneHeader>
			<div className="grid grid-cols-2 gap-2">
				<TransformField
						label="X"
						value={element.x}
						field="x"
						elementId={element.id}
						updateElement={updateElement}
						pushSnapshot={pushSnapshot}
					/>
					<TransformField
						label="Y"
						value={element.y}
						field="y"
						elementId={element.id}
						updateElement={updateElement}
						pushSnapshot={pushSnapshot}
					/>
					<TransformField
						label="W"
						value={element.width}
						field="width"
						elementId={element.id}
						updateElement={updateElement}
						pushSnapshot={pushSnapshot}
						min={0}
					/>
					<TransformField
						label="H"
						value={element.height}
						field="height"
						elementId={element.id}
						updateElement={updateElement}
						pushSnapshot={pushSnapshot}
						min={0}
					/>
					<TransformField
						label="R"
						value={element.rotation}
						field="rotation"
						elementId={element.id}
						updateElement={updateElement}
						pushSnapshot={pushSnapshot}
						suffix="°"
					/>
					<TransformField
						label="%"
						value={element.opacity * 100}
						field="opacity"
						elementId={element.id}
						updateElement={updateElement}
						pushSnapshot={pushSnapshot}
						min={0}
						max={100}
						suffix="%"
						scale={0.01}
					/>
				</div>
		</Pane>
	)
}

function TransformField({
	label,
	value,
	field,
	elementId,
	updateElement,
	pushSnapshot,
	min,
	max,
	suffix,
	scale,
}: {
	label: string
	value: number
	field: string
	elementId: string
	updateElement: (id: string, changes: Record<string, number>) => void
	pushSnapshot: () => void
	min?: number
	max?: number
	suffix?: string
	scale?: number
}) {
	const onChange = useCallback(
		(v: number) => {
			updateElement(elementId, { [field]: scale ? v * scale : v })
		},
		[elementId, field, updateElement, scale],
	)

	const onStart = useCallback(() => pushSnapshot(), [pushSnapshot])

	return (
		<NumberInput
			label={label}
			value={value}
			onChange={onChange}
			onStart={onStart}
			min={min}
			max={max}
			suffix={suffix}
		/>
	)
}

/**
 * Several elements (or a group) are edited through the box around them:
 * X and Y move them all, W and H scale them from the box's top-left corner,
 * and opacity applies to each. There is no shared rotation to show.
 */
function SelectionTransform({ elements }: { elements: DesignElement[] }) {
	const updateElement = useDocumentStore((s) => s.updateElement)
	const pushSnapshot = useDocumentStore((s) => s.pushSnapshot)
	const box = selectionBounds(elements)
	const onStart = useCallback(() => pushSnapshot(), [pushSnapshot])
	if (!box) return null

	// Read the elements fresh: a scrub calls onChange many times before this re-renders
	const current = () => {
		const all = useDocumentStore.getState().elements
		return elements.map((el) => all[el.id]).filter((el) => el !== undefined)
	}
	const setBox = (changes: Partial<typeof box>) => {
		const live = current()
		const from = selectionBounds(live)
		if (!from) return
		const to = { ...from, ...changes }
		to.width = Math.max(1, to.width)
		to.height = Math.max(1, to.height)
		for (const el of live) updateElement(el.id, scaleBoxWithin(el, el.rotation, from, to))
	}
	const opacity = elements[0].opacity
	const mixedOpacity = elements.some((el) => el.opacity !== opacity)

	return (
		<Pane>
			<PaneHeader>
				<PaneLabel>Transform</PaneLabel>
				<HistoryControls size="sm" />
			</PaneHeader>
			<div className="grid grid-cols-2 gap-2">
				<NumberInput label="X" value={box.x} onStart={onStart} onChange={(x) => setBox({ x })} />
				<NumberInput label="Y" value={box.y} onStart={onStart} onChange={(y) => setBox({ y })} />
				<NumberInput label="W" value={box.width} min={1} onStart={onStart} onChange={(width) => setBox({ width })} />
				<NumberInput label="H" value={box.height} min={1} onStart={onStart} onChange={(height) => setBox({ height })} />
				<NumberInput
					label="%"
					value={opacity * 100}
					min={0}
					max={100}
					suffix="%"
					title={mixedOpacity ? "Opacity differs between the selected elements; this shows the first" : undefined}
					onStart={onStart}
					onChange={(v) => {
						for (const el of current()) updateElement(el.id, { opacity: v / 100 })
					}}
				/>
			</div>
		</Pane>
	)
}
