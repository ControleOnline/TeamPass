import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildGroups, filterByGroup, creatableFolders, sharedRoots, serializeGroups, deserializeGroups, ALL } from '../src/lib/folders.js'
import { searchItems } from '../src/lib/search.js'

// Shape of folder/writableFolders.
const folders = [
  { id: 1, label: '7', level: 1, parent_id: 0, is_personal: 1, is_personal_root: 1, can_create: 1, is_readonly: 0 },
  { id: 2, label: 'Bancos', level: 2, parent_id: 1, is_personal: 1, is_personal_root: 0, can_create: 1, is_readonly: 0 },
  { id: 10, label: 'Controle Online', level: 1, parent_id: 0, is_personal: 0, can_create: 1, is_readonly: 0 },
  { id: 11, label: 'Infra', level: 2, parent_id: 10, is_personal: 0, can_create: 0, is_readonly: 1 },
  { id: 20, label: 'Jagunços', level: 1, parent_id: 0, is_personal: 0, can_create: 1, is_readonly: 0 },
  { id: 30, label: 'CO Clientes', level: 1, parent_id: 0, is_personal: 0, can_create: 1, is_readonly: 0 },
  // Only a subfolder of another tree is visible: it becomes a root for this user.
  { id: 41, label: 'Shared sub', level: 2, parent_id: 40, is_personal: 0, can_create: 1, is_readonly: 0 }
]

test('default groups: Pessoal, one per shared root, Todas', () => {
  const groups = buildGroups(folders)
  assert.deepEqual(groups.map((g) => g.name), ['Pessoal', 'CO Clientes', 'Controle Online', 'Jagunços', 'Shared sub', 'Todas'])
  assert.deepEqual([...groups[0].folderIds].sort(), [1, 2])
  assert.deepEqual([...groups.find((g) => g.name === 'Controle Online').folderIds].sort(), [10, 11])
  assert.equal(groups.at(-1).id, ALL)
  assert.equal(groups.at(-1).folderIds, null)
})

test('company names merge several roots', () => {
  const groups = buildGroups(folders, { 10: 'Controle Online', 30: 'Controle Online' })
  const co = groups.find((g) => g.id === 'company:Controle Online')
  assert.deepEqual([...co.folderIds].sort((a, b) => a - b), [10, 11, 30])
})

test('filterByGroup and Todas', () => {
  const groups = buildGroups(folders)
  const items = [{ id: 1, folder_id: 2 }, { id: 2, folder_id: 11 }, { id: 3, folder_id: 20 }]
  assert.deepEqual(filterByGroup(items, groups[0]).map((i) => i.id), [1])
  assert.deepEqual(filterByGroup(items, groups.find((g) => g.name === 'Controle Online')).map((i) => i.id), [2])
  assert.equal(filterByGroup(items, groups.at(-1)).length, 3)
})

test('creatableFolders skips read-only folders', () => {
  const groups = buildGroups(folders)
  assert.deepEqual(creatableFolders(folders, groups.find((g) => g.name === 'Controle Online')).map((f) => f.id), [10])
  assert.deepEqual(creatableFolders(folders, groups[0]).map((f) => f.label), ['7', '  Bancos'])
})

test('sharedRoots decodes titles', () => {
  assert.deepEqual(sharedRoots([{ id: 5, label: 'A &amp; B', parent_id: 0, is_personal: 0 }]), [{ id: 5, title: 'A & B' }])
})

test('groups survive messaging', () => {
  const groups = buildGroups(folders)
  const back = deserializeGroups(JSON.parse(JSON.stringify(serializeGroups(groups))))
  assert.ok(back[0].folderIds.has(2))
  assert.equal(back.at(-1).folderIds, null)
})

test('search ignores case and accents and matches label, login and url', () => {
  const items = [
    { label: 'Jagunços ERP', login: 'ana', url: '' },
    { label: 'GitHub', login: 'dev@controleonline.com', url: 'https://github.com' }
  ]
  assert.equal(searchItems(items, 'jaguncos').length, 1)
  assert.equal(searchItems(items, 'controleonline git').length, 1)
  assert.equal(searchItems(items, '').length, 2)
  assert.equal(searchItems(items, 'zzz').length, 0)
})
