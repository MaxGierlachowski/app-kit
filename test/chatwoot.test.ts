import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { ChatwootError, createSupport, lastReplyId, preview, readReply, secretMatches, supportConfigFromEnv, UnknownContact } from '../src/server.ts'

type Call = { method: string; path: string; body: Record<string, unknown> | undefined }
function setup(routes: Record<string, unknown>) {
  const calls: Call[] = []
  const support = createSupport({
    url: 'https://support.example/',
    inbox: 'inbox',
    hmacToken: 'token',
    fetch: (async (url: string, init: RequestInit) => {
      const path = url.replace('https://support.example/public/api/v1/inboxes/inbox/contacts', '')
      calls.push({ method: init.method!, path, body: init.body ? JSON.parse(init.body as string) : undefined })
      const answer = routes[`${init.method} ${path}`]
      if (answer instanceof Error) throw answer
      if (typeof answer === 'number') return new Response('', { status: answer })
      return Response.json(answer ?? {})
    }) as never,
  })!
  return { support, calls }
}
const message = (id: number, message_type: number, more: object = {}) => ({ id, content: `m${id}`, message_type, created_at: id, ...more })

test('no chat without a full configuration', () => {
  assert.equal(createSupport({}), null)
  assert.equal(createSupport({ url: 'x', inbox: 'y' }), null)
  assert.ok(createSupport(supportConfigFromEnv({ CHATWOOT_URL: 'x', CHATWOOT_INBOX_IDENTIFIER: 'y', CHATWOOT_HMAC_TOKEN: 'z' })))
})

test('contacts are signed; attributes never end up in the field Chatwoot merges by', async () => {
  const { support, calls } = setup({ 'POST ': { source_id: 'src' } })
  assert.equal(await support.createContact({ identifier: 'user', name: 'Bo', attributes: { email: 'typed@example.com' } }), 'src')
  assert.deepEqual(calls[0]!.body, {
    identifier: 'user',
    identifier_hash: createHmac('sha256', 'token').update('user').digest('hex'),
    name: 'Bo',
    custom_attributes: { email: 'typed@example.com' },
  })
  await support.setAttributes('src', { email: 'typed@example.com' }, 'user')
  assert.equal(calls[1]!.method, 'PATCH')
  assert.equal('email' in calls[1]!.body!, false)
})

test('messages of all conversations in order, without notes and events', async () => {
  const { support } = setup({
    'GET /src/conversations': [
      { id: 2, status: 'open', messages: [message(9, 1, { sender: { name: 'Ann', available_name: 'Annie' } }), message(7, 0)] },
      { id: 1, status: 'resolved' },
    ],
    'GET /src/conversations/1/messages': [message(1, 0), message(2, 1, { private: true }), message(3, 2), message(4, 1, { content: null })],
  })
  const messages = await support.messages('src')
  assert.deepEqual(messages.map((m) => [m.id, m.fromTeam, m.author]), [[1, false, null], [7, false, null], [9, true, 'Annie']])
  assert.equal(messages[0]!.at, 1000)
  assert.equal(lastReplyId(messages), 9)
  assert.equal(lastReplyId([]), 0)
})

test('writes into the open conversation or starts one', async () => {
  const open = setup({ 'GET /src/conversations': [{ id: 3, status: 'resolved' }, { id: 2, status: 'pending' }] })
  await open.support.send('src', 'hi')
  assert.deepEqual(open.calls.at(-1), { method: 'POST', path: '/src/conversations/2/messages', body: { content: 'hi' } })
  const fresh = setup({ 'GET /src/conversations': [{ id: 3, status: 'resolved' }], 'POST /src/conversations': { id: 4, status: 'open' } })
  await fresh.support.send('src', 'hi', { attributes: { app: '1' } })
  assert.deepEqual(fresh.calls.slice(1).map((c) => [c.path, c.body]), [['/src/conversations', { custom_attributes: { app: '1' } }], ['/src/conversations/4/messages', { content: 'hi' }]])
})

test('errors tell an unknown contact from a refusal and an outage', async () => {
  await assert.rejects(setup({ 'GET /src/conversations': 404 }).support.messages('src'), UnknownContact)
  await assert.rejects(setup({ 'GET /src/conversations': 500 }).support.messages('src'), (e: ChatwootError) => e.status === 500)
  await assert.rejects(setup({ 'GET /src/conversations': new Error('down') }).support.messages('src'), (e: ChatwootError) => e.status === 0)
})

test('the webhook: only public answers of the team', () => {
  const reply = {
    event: 'message_created', message_type: 'outgoing', content: 'Hello', sender: { name: 'Ann' },
    conversation: { custom_attributes: { device: 'x' }, contact_inbox: { source_id: 'src' }, meta: { sender: { identifier: 'user', email: null } } },
  }
  assert.deepEqual(readReply(reply), { text: 'Hello', author: 'Ann', identifier: 'user', sourceId: 'src', email: undefined, attributes: { device: 'x' } })
  for (const more of [{ private: true }, { message_type: 'incoming' }, { event: 'conversation_updated' }, { content: null }]) assert.equal(readReply({ ...reply, ...more }), null)
  for (const junk of [null, 1, 'x', [], {}]) assert.equal(readReply(junk), null)
})

test('secrets and previews', () => {
  assert.equal(secretMatches('abc', 'abc'), true)
  for (const [a, b] of [['abd', 'abc'], ['ab', 'abc'], ['', ''], [undefined, undefined], [undefined, 'abc']]) assert.equal(secretMatches(a, b), false)
  assert.equal(preview('abc', 3), 'abc')
  assert.equal(preview('abcd', 3), 'ab…')
})
