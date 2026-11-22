"use client"

import { useDocumentStore, type ArrangeCommand } from "@/registry/substrate/stores/document-store"
import { leavesOf, parentMap, type Groups } from "@/registry/substrate/lib/groups"
import { Panel } from "@/registry/substrate/components/panel"
import {
	LayerList,
	LayerItem,
	LayerIcon,
	LayerName,
	LayerActions,
	LayerVisibilityToggle,
	LayerLockToggle,
} from "@/registry/substrate/components/layer-list"
import {
	ContextMenu,
	ContextMenuTrigger,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuShortcut,
} from "@/registry/substrate/components/context-menu"
import {
	EmptyState,
	EmptyStateIcon,
	EmptyStateTitle,
	EmptyStateDescription,
} from "@/registry/substrate/components/empty-state"
import { RiFolderLine, RiStackLine } from "@remixicon/react"
import { toast } from "@/registry/substrate/components/toast"
import type { DesignElement } from "@/registry/substrate/types"

type Row = { id: string; depth: number }

/**
 * The layers as a tree, top of the stack first. Groups sit where their
 * topmost element is, with their children indented under them.
 */
function layerRows(elementOrder: string[], groups: Groups): Row[] {
	const index = new Map(elementOrder.map((id, i) => [id, i]))
	const top = (unit: string) => Math.max(-1, ...leavesOf(unit, groups).map((id) => index.get(id) ?? -1))
	const parents = parentMap(groups)
	const rows: Row[] = []
	const walk = (units: string[], depth: number) => {
		const live = units.filter((unit) => top(unit) >= 0)
		for (const unit of live.sort((a, b) => top(b) - top(a))) {
			rows.push({ id: unit, depth })
			if (groups[unit]) walk(groups[unit].children, depth + 1)
		}
	}
	walk([...elementOrder, ...Object.keys(groups)].filter((id) => !parents.has(id)), 0)
	return rows
}

const ARRANGE: { command: ArrangeCommand; label: string; key: string }[] = [
	{ command: "front", label: "Bring to front", key: "⌥⌘]" },
	{ command: "forward", label: "Bring forward", key: "⌘]" },
	{ command: "backward", label: "Send backward", key: "⌘[" },
	{ command: "back", label: "Send to back", key: "⌥⌘[" },
]

export function LayersPanel() {
	const elements = useDocumentStore((s) => s.elements)
	const elementOrder = useDocumentStore((s) => s.elementOrder)
	const groups = useDocumentStore((s) => s.groups)
	const selectedIds = useDocumentStore((s) => s.selectedIds)
	const hoveredId = useDocumentStore((s) => s.hoveredId)
	const select = useDocumentStore((s) => s.select)
	const setHovered = useDocumentStore((s) => s.setHovered)
	const updateElement = useDocumentStore((s) => s.updateElement)
	const updateGroup = useDocumentStore((s) => s.updateGroup)
	const deleteElements = useDocumentStore((s) => s.deleteElements)
	const addElement = useDocumentStore((s) => s.addElement)
	const pushSnapshot = useDocumentStore((s) => s.pushSnapshot)
	const deselectAll = useDocumentStore((s) => s.deselectAll)
	const arrange = useDocumentStore((s) => s.arrange)
	const groupSelection = useDocumentStore((s) => s.groupSelection)
	const ungroupSelection = useDocumentStore((s) => s.ungroupSelection)

	if (elementOrder.length === 0) {
		return (
			<Panel position="left">
				<EmptyState>
					<EmptyStateIcon>
						<RiStackLine className="size-5" />
					</EmptyStateIcon>
					<EmptyStateTitle>No layers yet</EmptyStateTitle>
					<EmptyStateDescription>
						Draw a shape on the canvas to get started
					</EmptyStateDescription>
				</EmptyState>
			</Panel>
		)
	}

	const parents = parentMap(groups)
	const leaves = (unit: string) => leavesOf(unit, groups).filter((id) => elements[id])
	const isSelected = (unit: string) => leaves(unit).every((id) => selectedIds.has(id))
	// Only the row the selection is made of is highlighted, not the rows inside a selected group
	const isHighlighted = (unit: string) => {
		const parent = parents.get(unit)
		return isSelected(unit) && !(parent && isSelected(parent))
	}
	// A layer's menu acts on the whole selection when that layer is part of it
	const targetIds = (unit: string) => (isSelected(unit) ? [...selectedIds] : leaves(unit))

	const onRowClick = (unit: string, e: React.MouseEvent) => {
		const ids = leaves(unit)
		if (e.shiftKey || e.metaKey || e.ctrlKey) {
			const next = new Set(selectedIds)
			const all = ids.every((id) => next.has(id))
			for (const id of ids) {
				if (all) next.delete(id)
				else next.add(id)
			}
			select([...next])
		} else {
			select(ids)
		}
	}

	// Showing or locking a group applies to every element in it
	const setOnAll = (unit: string, changes: Partial<Pick<DesignElement, "visible" | "locked">>) => {
		pushSnapshot()
		for (const id of leaves(unit)) updateElement(id, changes)
	}

	const deleteUnit = (unit: string) => {
		const removed = leaves(unit).map((id) => elements[id])
		pushSnapshot()
		deleteElements(removed.map((el) => el.id))
		deselectAll()
		const afterDelete = useDocumentStore.getState().elements
		toast.undo(removed.length > 1 ? "Layers deleted" : "Layer deleted", () => {
			const state = useDocumentStore.getState()
			// Nothing changed since: a real undo brings back the layers' groups and places too
			if (state.elements === afterDelete) {
				state.undo()
			} else {
				pushSnapshot()
				for (const el of removed) addElement(el)
			}
			select(removed.map((el) => el.id))
		})
	}

	return (
		<Panel position="left">
			<LayerList>
				{layerRows(elementOrder, groups).map(({ id, depth }) => {
					const group = groups[id]
					const el = elements[id]
					if (!group && !el) return null
					const members = leaves(id).map((m) => elements[m])
					const visible = group ? members.some((m) => m.visible) : el.visible
					const locked = group ? members.every((m) => m.locked) : el.locked
					const targets = targetIds(id)

					return (
						<ContextMenu key={id}>
							<ContextMenuTrigger asChild>
								<LayerItem
									depth={depth}
									selected={isHighlighted(id)}
									hovered={!group && hoveredId === id}
									onClick={(e) => onRowClick(id, e)}
									onMouseEnter={() => !group && setHovered(id)}
									onMouseLeave={() => !group && setHovered(null)}
								>
									{group ? (
										<RiFolderLine className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
									) : (
										<LayerIcon colour={el.fill?.color ?? undefined} />
									)}
									<LayerName
										onRename={(name) => {
											pushSnapshot()
											if (group) updateGroup(id, { name })
											else updateElement(id, { name })
										}}
									>
										{group ? group.name : el.name}
									</LayerName>
									<LayerActions>
										<LayerVisibilityToggle visible={visible} onVisibleChange={(v) => setOnAll(id, { visible: v })} />
										<LayerLockToggle locked={locked} onLockedChange={(v) => setOnAll(id, { locked: v })} />
									</LayerActions>
								</LayerItem>
							</ContextMenuTrigger>
							<ContextMenuContent>
								{group ? (
									<ContextMenuItem onSelect={() => ungroupSelection(leaves(id))}>
										Ungroup
										<ContextMenuShortcut>⇧⌘G</ContextMenuShortcut>
									</ContextMenuItem>
								) : (
									<ContextMenuItem
										onSelect={() => {
											pushSnapshot()
											const newId = crypto.randomUUID()
											addElement({ ...el, id: newId, x: el.x + 20, y: el.y + 20, name: `${el.name} copy` })
											select([newId])
										}}
									>
										Duplicate
										<ContextMenuShortcut>⌘D</ContextMenuShortcut>
									</ContextMenuItem>
								)}
								{targets.length > 1 && (
									<ContextMenuItem onSelect={() => groupSelection(targets)}>
										Group selection
										<ContextMenuShortcut>⌘G</ContextMenuShortcut>
									</ContextMenuItem>
								)}
								<ContextMenuSeparator />
								{ARRANGE.map(({ command, label, key }) => (
									<ContextMenuItem key={command} onSelect={() => arrange(command, targets)}>
										{label}
										<ContextMenuShortcut>{key}</ContextMenuShortcut>
									</ContextMenuItem>
								))}
								<ContextMenuSeparator />
								<ContextMenuItem onSelect={() => setOnAll(id, { visible: !visible })}>
									{visible ? "Hide" : "Show"}
								</ContextMenuItem>
								<ContextMenuItem onSelect={() => setOnAll(id, { locked: !locked })}>
									{locked ? "Unlock" : "Lock"}
								</ContextMenuItem>
								<ContextMenuSeparator />
								<ContextMenuItem onSelect={() => deleteUnit(id)}>
									Delete
									<ContextMenuShortcut>⌫</ContextMenuShortcut>
								</ContextMenuItem>
							</ContextMenuContent>
						</ContextMenu>
					)
				})}
			</LayerList>
		</Panel>
	)
}
