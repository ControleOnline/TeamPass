// Search box: literal, case- and accent-insensitive, on label, login and URL.

export function fold(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

export function searchItems(items, query) {
  const terms = fold(query).split(/\s+/).filter(Boolean)
  if (!terms.length) return items
  return items.filter((item) => {
    const haystack = fold(`${item.label ?? ''} ${item.login ?? ''} ${item.url ?? ''}`)
    return terms.every((t) => haystack.includes(t))
  })
}
