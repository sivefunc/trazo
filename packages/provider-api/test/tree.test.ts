import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collapse, type ElementNode, findAllBy, findBy, textOf, toText } from '../src/index.ts'

const n = (role: string, fields: Partial<ElementNode> = {}, children: ElementNode[] = []) => ({
  role,
  ...fields,
  children,
})

test('collapse keeps every node with an id or text, in order, and drops the rest', () => {
  const tree = n('group', {}, [
    n('group', {}, [n('text', { text: 'A' })]),
    n('button', { id: 'b' }, [n('group', {}, [n('group')])]),
    n('group', {}, [n('group', {}, [n('text', { text: 'C' })])]),
    n('group', {}, [n('text', { text: 'D' }), n('group'), n('text', { id: 'e', text: 'E' })]),
    n('group', { text: '  ' }),
  ])
  assert.equal(
    toText(collapse(tree)),
    [
      'group',
      '  text "A"',
      '  button #b',
      '  text "C"',
      '  group',
      '    text "D"',
      '    text #e "E"',
    ].join('\n'),
  )
})

test('collapse of a tree with nothing named is an empty root', () => {
  assert.deepEqual(collapse(n('group', {}, [n('group')])), { role: 'group', children: [] })
})

test('findBy prefers the id, then matches the whole text ignoring case', () => {
  const tree = n('group', {}, [
    n('text', { text: 'Send request' }),
    n('text', { text: 'SEND' }),
    n('button', { id: 'review-send' }, [n('text', { text: 'Send' })]),
  ])
  assert.equal(findBy(tree, { id: 'review-send', text: 'Send' })?.id, 'review-send')
  assert.equal(findBy(tree, 'send')?.text, 'SEND') // not "Send request"
  assert.equal(findBy(tree, 'Send req'), undefined)
  assert.equal(findBy(tree, { id: 'missing', text: 'send request' })?.text, 'Send request')
  assert.equal(findBy(tree, { id: 'missing' }), undefined)
})

test('textOf is the own text, else the children joined', () => {
  const button = n('button', { id: 'x' }, [n('text', { text: 'Go' }), n('text', { text: 'now' })])
  assert.equal(textOf(button), 'Go now')
  assert.equal(textOf(n('text', { text: ' 1001 ' })), '1001')
  assert.equal(textOf(n('group')), '')
})

// Silent if wrong: the root of an iOS screen repeats all it holds, and a mask on it hides every change.
test('contains names the smallest nodes that hold the piece, and a blank piece names none', () => {
  const tree = n('group', { text: 'You. Hello, Ana. Sent, You. Bye' }, [
    n('group', { text: 'You. Hello,\nAna. Sent' }, [n('text', { id: 'one', text: 'Hello, Ana' })]),
    n('text', { id: 'two', text: 'You. HELLO' }),
  ])
  const ids = (contains: string) => findAllBy(tree, { contains }).map((x) => x.id)
  assert.deepEqual(ids('hello'), ['one', 'two'])
  assert.equal(findBy(tree, { contains: 'hello, ana' })?.id, 'one')
  assert.deepEqual(ids(' '), [])
})
