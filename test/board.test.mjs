import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

test('only a caller admitted by Access can read and post', async t => {
  // Only the test entry point supplies a simulated Access context.
  const mf = new Miniflare(convertV4MiniflareOptions({
    compatibilityDate: '2026-11-22', compatibilityFlags: ['nodejs_compat'],
    durableObjects: { BOARD: { className: 'BoardObject', useSQLite: true } }, r2Buckets: ['FILES'],
    modules: [
      { type: 'ESModule', path: 'test-entry.mjs', contents: `
        import worker from './worker.mjs'
        export { BoardObject } from './worker.mjs'
        export default { fetch(req, env) {
          const ctx = new URL(req.url).hostname === 'member.test'
            ? { access: { getIdentity: async () => ({ email: 'member@example.test', user_uuid: 'member' }) } } : {}
          return worker.fetch(req, env, ctx)
        } }` },
      { type: 'ESModule', path: 'worker.mjs', contents: await readFile('dist/worker.mjs', 'utf8') },
    ],
  }))
  t.after(() => mf.dispose())
  for (const path of ['/', '/api/board/messages?channel=general']) {
    const denied = await mf.dispatchFetch('https://guest.test' + path, { headers: { 'x-board-access-id': 'member' } })
    assert.equal(denied.status, 403)
  }
  const base = 'https://member.test/api/board/messages'
  const post = await mf.dispatchFetch(base, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'general', text: 'from a member' }) })
  assert.ok(post.ok, await post.text())
  const read = await mf.dispatchFetch(base + '?channel=general')
  assert.equal(read.status, 200)
  assert.ok((await read.json()).messages.some(m => m.text === 'from a member'))
})
