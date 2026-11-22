/**
 * Pure helpers for groups. The selection always holds element ids; groups
 * decide which elements a click picks up.
 *
 * ```ts
 * const target = selectionTarget(hitId, selectedIds, groups) // the group to select, or the element
 * select(leavesOf(target, groups))
 * ```
 *
 * A "unit" is an element or a group: whatever a click on the canvas selects.
 */

import type { Group } from "@/lib/substrate/types"

export type Groups = Record<string, Group>

/** Each element or group's parent group */
export function parentMap(groups: Groups): Map<string, string> {
  const parents = new Map<string, string>()
  for (const group of Object.values(groups)) {
    for (const child of group.children) parents.set(child, group.id)
  }
  return parents
}

/** The groups around `id`, outermost first, ending with `id` itself */
export function ancestry(id: string, groups: Groups, parents = parentMap(groups)): string[] {
  const chain = [id]
  let current = parents.get(id)
  // A guard against a cycle in malformed data
  while (current && !chain.includes(current)) {
    chain.unshift(current)
    current = parents.get(current)
  }
  return chain
}

/** The elements inside a group, at any depth, or just `id` when it is an element */
export function leavesOf(id: string, groups: Groups): string[] {
  const group = groups[id]
  if (!group) return [id]
  const leaves: string[] = []
  const visit = (unit: string, seen: Set<string>) => {
    if (seen.has(unit)) return
    seen.add(unit)
    const g = groups[unit]
    if (!g) leaves.push(unit)
    else for (const child of g.children) visit(child, seen)
  }
  visit(id, new Set())
  return leaves
}

/** True when the selection is part of `groupId` but not all of it, so clicks pick inside it */
function isInside(groupId: string, selected: Set<string>, groups: Groups): boolean {
  if (selected.size === 0) return false
  const leaves = leavesOf(groupId, groups)
  return leaves.length > selected.size && [...selected].every((id) => leaves.includes(id))
}

/**
 * What a click on element `hitId` selects: its outermost group, or, once the
 * selection is inside a group (after a double-click), the next level down.
 * `deep` goes one level further than a click would, for a double-click.
 */
export function selectionTarget(
  hitId: string,
  selected: Set<string>,
  groups: Groups,
  { deep = false }: { deep?: boolean } = {},
): string {
  const chain = ancestry(hitId, groups)
  let level = 0
  while (level < chain.length - 1 && isInside(chain[level], selected, groups)) level++
  if (deep && level < chain.length - 1) level++
  return chain[level]
}

/**
 * The units a selection is made of: for each selected element, the element or
 * group on its chain just below the deepest group the selection is inside.
 * Deduplicated, in the order the elements were given.
 */
export function selectionUnits(selected: Iterable<string>, groups: Groups): string[] {
  const ids = [...selected]
  const set = new Set(ids)
  const parents = parentMap(groups)
  const units: string[] = []
  for (const id of ids) {
    const chain = ancestry(id, groups, parents)
    let level = 0
    while (level < chain.length - 1 && isInside(chain[level], set, groups)) level++
    if (!units.includes(chain[level])) units.push(chain[level])
  }
  return units
}

/** The group every unit sits in, if they share one, so a new group can nest inside it */
function sharedParent(units: string[], parents: Map<string, string>): string | null {
  const first = parents.get(units[0]) ?? null
  return units.every((unit) => (parents.get(unit) ?? null) === first) ? first : null
}

/**
 * Group the selection's units under a new group. When the units share a
 * parent group, the new group takes their place inside it. Returns the groups
 * unchanged when there are fewer than two units.
 */
export function groupUnits(groups: Groups, selected: Iterable<string>, group: Omit<Group, "children">): Groups {
  const units = selectionUnits(selected, groups)
  if (units.length < 2) return groups
  const parents = parentMap(groups)
  const parent = sharedParent(units, parents)
  const next: Groups = { ...groups, [group.id]: { ...group, children: units } }
  // Take the units out of whatever group held them
  for (const unit of units) {
    const holder = parents.get(unit)
    if (holder && holder !== parent) {
      next[holder] = { ...next[holder], children: next[holder].children.filter((c) => c !== unit) }
    }
  }
  if (parent) {
    const children = next[parent].children
    const at = Math.min(...units.map((u) => children.indexOf(u)).filter((i) => i >= 0))
    const kept = children.filter((c) => !units.includes(c))
    kept.splice(Math.min(at, kept.length), 0, group.id)
    next[parent] = { ...next[parent], children: kept }
  }
  return pruneGroups(next)
}

/** Dissolve groups: their children move into their parent, or to the top level */
export function ungroup(groups: Groups, ids: Iterable<string>): Groups {
  const next: Groups = { ...groups }
  for (const id of ids) {
    const group = next[id]
    if (!group) continue
    const parent = parentMap(next).get(id)
    delete next[id]
    if (parent) {
      const children = next[parent].children.flatMap((c) => (c === id ? group.children : [c]))
      next[parent] = { ...next[parent], children }
    }
  }
  return next
}

/**
 * Tidy groups after elements are deleted: drop ids that no longer exist, then
 * dissolve groups left with fewer than two children, at any depth.
 * `exists` says whether an element id is still in the document; omit it to
 * keep every element id.
 */
export function pruneGroups(groups: Groups, exists: (id: string) => boolean = () => true): Groups {
  let next: Groups = {}
  for (const group of Object.values(groups)) {
    next[group.id] = { ...group, children: group.children.filter((c) => groups[c] || exists(c)) }
  }
  for (;;) {
    const small = Object.values(next).find((g) => g.children.length < 2)
    if (!small) return next
    // Its children, if any, take its place in its parent
    next = ungroup(next, [small.id])
  }
}

/**
 * Copies of the groups that lie wholly inside a set of copied elements, with
 * new ids. `idMap` maps each copied element's old id to its new one. Groups
 * only partly copied are left out, so their copied elements come back loose.
 */
export function cloneGroups(groups: Groups, idMap: Map<string, string>, newId: () => string): Groups {
  const covered = Object.values(groups).filter((g) => leavesOf(g.id, groups).every((leaf) => idMap.has(leaf)))
  const groupIds = new Map(covered.map((g) => [g.id, newId()]))
  const copies: Groups = {}
  for (const group of covered) {
    const id = groupIds.get(group.id)!
    copies[id] = {
      id,
      name: group.name,
      children: group.children.map((c) => groupIds.get(c) ?? idMap.get(c) ?? c),
    }
  }
  return copies
}

/** The groups a set of elements needs to keep its grouping on a clipboard: those wholly inside it */
export function groupsWithin(groups: Groups, ids: Iterable<string>): Groups {
  const set = new Set(ids)
  const kept: Groups = {}
  for (const group of Object.values(groups)) {
    if (leavesOf(group.id, groups).every((leaf) => set.has(leaf))) kept[group.id] = group
  }
  return kept
}

/**
 * A stacking order with each group's elements moved next to each other, at the
 * place of the group's topmost element, keeping their own order. Grouping
 * calls this so a group never has other elements sandwiched inside it.
 */
export function gatherOrder(order: string[], leaves: string[]): string[] {
  const set = new Set(leaves)
  const members = order.filter((id) => set.has(id))
  if (members.length === 0) return order
  const top = members[members.length - 1]
  const result: string[] = []
  for (const id of order) {
    if (set.has(id) && id !== top) continue
    if (id === top) result.push(...members)
    else result.push(id)
  }
  return result
}
