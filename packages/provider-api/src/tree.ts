// Helpers on the normalized element tree, shared by every provider and the runner.

import type { Selector } from '@trazo/format'
import type { ElementNode } from './types.ts'

const has = (s: string | undefined): s is string => s !== undefined && s.trim() !== ''

/**
 * Drops layout-only nodes: a node with no text and no id gives its place to its only child,
 * and disappears when it has no children. Every node with an id or text stays, in order.
 */
export function collapse(node: ElementNode): ElementNode {
  return collapseNode(node) ?? { role: node.role, children: [] }
}

function collapseNode(node: ElementNode): ElementNode | undefined {
  const children = node.children.flatMap((c) => collapseNode(c) ?? [])
  const named = has(node.text) || has(node.id)
  if (!named && children.length === 0) return undefined
  if (!named && children.length === 1) return children[0]
  return { ...node, children }
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * The first node, depth first, that the selector names: by id first, then by whole text ignoring case. With
 * `contains`, the first of the smallest nodes whose text holds the piece: a group repeats what its children say.
 */
export function findBy(tree: ElementNode, selector: Selector): ElementNode | undefined {
  if (typeof selector === 'string') return find(tree, (n) => matchesText(n, selector))
  if ('contains' in selector) return smallest(tree, selector.contains)[0]
  if ('id' in selector) {
    const byId = find(tree, (n) => n.id === selector.id)
    if (byId || selector.text === undefined) return byId
  }
  const text = selector.text
  return text === undefined ? undefined : find(tree, (n) => matchesText(n, text))
}

/**
 * Every node the selector names, depth first, with `findBy`'s rule: the id's matches, or, when
 * the id is on no node and the selector has text, the text's. For masks: a list repeats its ids.
 */
export function findAllBy(tree: ElementNode, selector: Selector): ElementNode[] {
  if (typeof selector === 'string') return findAll(tree, (n) => matchesText(n, selector))
  if ('contains' in selector) return smallest(tree, selector.contains)
  if ('id' in selector) {
    const byId = findAll(tree, (n) => n.id === selector.id)
    if (byId.length > 0 || selector.text === undefined) return byId
  }
  const text = selector.text
  return text === undefined ? [] : findAll(tree, (n) => matchesText(n, text))
}

/** The nodes whose text holds `piece` with no node inside that holds it too. A blank piece is in none. */
function smallest(node: ElementNode, piece: string): ElementNode[] {
  const inside = node.children.flatMap((c) => smallest(c, piece))
  if (inside.length > 0) return inside
  const wanted = norm(piece)
  return wanted !== '' && has(node.text) && norm(node.text).includes(wanted) ? [node] : []
}

function findAll(node: ElementNode, test: (n: ElementNode) => boolean): ElementNode[] {
  const out = test(node) ? [node] : []
  for (const c of node.children) out.push(...findAll(c, test))
  return out
}

function matchesText(node: ElementNode, text: string): boolean {
  return has(node.text) && norm(node.text) === norm(text)
}

function find(node: ElementNode, test: (n: ElementNode) => boolean): ElementNode | undefined {
  if (test(node)) return node
  for (const c of node.children) {
    const hit = find(c, test)
    if (hit) return hit
  }
  return undefined
}

/** The node's own text, else the texts of its descendants joined by spaces. */
export function textOf(node: ElementNode): string {
  if (has(node.text)) return node.text.trim()
  return node.children
    .map(textOf)
    .filter((t) => t !== '')
    .join(' ')
}

/** One line per node, indented by depth: `role #id "text"`. For logs and text diffs. */
export function toText(tree: ElementNode): string {
  const lines: string[] = []
  const walk = (n: ElementNode, depth: number) => {
    let line = `${'  '.repeat(depth)}${n.role}`
    if (has(n.id)) line += ` #${n.id}`
    if (has(n.text)) line += ` ${JSON.stringify(n.text)}`
    lines.push(line)
    for (const c of n.children) walk(c, depth + 1)
  }
  walk(tree, 0)
  return lines.join('\n')
}
