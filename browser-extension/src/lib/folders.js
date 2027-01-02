// Groups shown in the selector at the top of the popup: Personal / each company / All.
//
// A company is a name given to one or more shared root folders (options page). Without
// configuration, each shared root folder is its own company. The groups include every
// descendant folder, so the selector follows the TeamPass tree and its permissions.

import { PERSONAL, companyDestination } from './destination.js'
import { t } from './i18n.js'

export const ALL = 'all'

function childrenMap(folders) {
  const map = new Map()
  for (const f of folders) {
    const parent = Number(f.parent_id ?? 0)
    if (!map.has(parent)) map.set(parent, [])
    map.get(parent).push(Number(f.id))
  }
  return map
}

function withDescendants(rootIds, children) {
  const out = new Set()
  const stack = [...rootIds]
  while (stack.length) {
    const id = stack.pop()
    if (out.has(id)) continue
    out.add(id)
    for (const c of children.get(id) ?? []) stack.push(c)
  }
  return out
}

function decodeTitle(value) {
  return String(value ?? '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
}

/** Shared root folders (candidates for companies), from folder/writableFolders. */
export function sharedRoots(folders) {
  const ids = new Set(folders.map((f) => Number(f.id)))
  return folders
    .filter((f) => !Number(f.is_personal) && (!Number(f.parent_id) || !ids.has(Number(f.parent_id))))
    .map((f) => ({ id: Number(f.id), title: decodeTitle(f.label ?? f.title) }))
}

/**
 * Builds the groups.
 * @param folders   rows of folder/writableFolders
 * @param companies { [rootFolderId]: companyName } from the options page (may be empty)
 * @returns [{ id, name, folderIds: Set<number> }] — Pessoal first, companies, Todas last
 */
export function buildGroups(folders, companies = {}) {
  const children = childrenMap(folders)
  const groups = []

  const personalRoots = folders
    .filter((f) => Number(f.is_personal) && (Number(f.is_personal_root) || !Number(f.parent_id)))
    .map((f) => Number(f.id))
  const personalIds = withDescendants(personalRoots, children)
  for (const f of folders) if (Number(f.is_personal)) personalIds.add(Number(f.id))
  if (personalIds.size) groups.push({ id: PERSONAL, name: t('groupPersonal'), folderIds: personalIds })

  const byCompany = new Map()
  for (const root of sharedRoots(folders)) {
    const name = String(companies[root.id] ?? '').trim() || root.title || t('folderFallback', root.id)
    if (!byCompany.has(name)) byCompany.set(name, [])
    byCompany.get(name).push(root.id)
  }
  for (const [name, roots] of [...byCompany.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    groups.push({ id: companyDestination(name), name, folderIds: withDescendants(roots, children) })
  }

  groups.push({ id: ALL, name: t('groupAll'), folderIds: null })
  return groups
}

/** Items whose folder belongs to the group (Todas = everything). */
export function filterByGroup(items, group) {
  if (!group || group.folderIds === null) return items
  return items.filter((item) => group.folderIds.has(Number(item.folder_id)))
}

/** Folders of a group where the user may create items, in tree order, with an indented label. */
export function creatableFolders(folders, group) {
  return folders
    .filter((f) => Number(f.can_create) === 1 && Number(f.is_readonly) !== 1)
    .filter((f) => !group || group.folderIds === null || group.folderIds.has(Number(f.id)))
    .map((f) => ({
      id: Number(f.id),
      label: `${'  '.repeat(Math.max(0, Number(f.level ?? 1) - 1))}${decodeTitle(f.label ?? f.title)}`
    }))
}

/** Serializable copy of the groups for messaging (Sets become arrays). */
export function serializeGroups(groups) {
  return groups.map((g) => ({ id: g.id, name: g.name, folderIds: g.folderIds === null ? null : [...g.folderIds] }))
}

export function deserializeGroups(groups) {
  return groups.map((g) => ({ ...g, folderIds: g.folderIds === null ? null : new Set(g.folderIds) }))
}
