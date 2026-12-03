import { DurableObject } from 'cloudflare:workers'
import { sqlite } from 'experimental-a2/store-sqlite'
import { deliverSchedulerAppend, deliverSchedulerClear, type A2Scheduler, type DrainableServer, type SchedulerTask } from 'experimental-a2/server'
import { board } from '@vercel/board'
import { a2 } from 'board-source/packages/board/src/server/a2.ts'
import { ddl, sqlTables, type Sql } from 'board-source/packages/board/src/store/sql.ts'
import { CSP, relative, shell } from 'board-source/packages/board/src/inspect/shell.ts'
import app from './node_modules/@vercel/board/dist/inspect/app.js'
import engine from './node_modules/@vercel/board/dist/inspect/engine.js'

import sheet from './node_modules/@vercel/board/dist/inspect/sheet-presentation.js'
const scripts = new Map([['/app.js', app], ['/engine.js', engine], ['/sheet-presentation.js', sheet]])

type Env = {
  BOARD: DurableObjectNamespace<BoardObject>
  FILES: R2Bucket
}

type AccessIdentity = { id: string; handle: string }

function accessRequired() {
  return new Response('Cloudflare Access sign-in is required. Enable Cloudflare Access for this Worker to sign in.', {
    status: 403, headers: { 'cache-control': 'no-store' },
  })
}

function store(storage: DurableObjectStorage) {
  const exec = (query: string, ...values: SqlStorageValue[]) => storage.sql.exec(query, ...values)
  const database = {
    exec(statement: string) { return exec(statement) },
    prepare(statement: string) {
      return {
        all: (...values: SqlStorageValue[]) => exec(statement, ...values).toArray(),
        get: (...values: SqlStorageValue[]) => exec(statement, ...values).toArray()[0],
        run: (...values: SqlStorageValue[]) => ({ changes: exec(statement, ...values).rowsWritten }),
      }
    },
    close() {},
    transactionSync: <T>(fn: () => T) => storage.transactionSync(fn),
  }
  const log = sqlite({ path: ':memory:', db: database } as Parameters<typeof sqlite>[0])
  for (const statement of ddl('sqlite')) exec(statement)
  const run = ({ text, values }: Sql) => {
    const bindings: SqlStorageValue[] = []
    const query = text.replace(/\$(\d+)/g, (_, index) => {
      const value = values[Number(index) - 1]
      bindings.push((typeof value === 'boolean' ? Number(value) : value ?? null) as SqlStorageValue)
      return '?'
    })
    return exec(query, ...bindings).toArray()
  }
  const tables = sqlTables({
    all: async (query) => run(query),
    read: async (queries) => storage.transactionSync(() => queries.map(run)),
    commit: async (claim, writes) => storage.transactionSync(() => {
      if (run(claim).length === 0) return false
      for (const write of writes) run(write)
      return true
    }),
    close: async () => {},
  })
  return { log, tables, close: async () => {} }
}

function alarms(storage: DurableObjectStorage): A2Scheduler {
  let servers: readonly DrainableServer[] = []
  return {
    async schedule(task) {
      const key = task.kind === 'drain' ? JSON.stringify([task.contract, task.sessionId, task.dueAt]) : task.id
      const time = String(task.dueAt).padStart(16, '0')
      await storage.transaction(async (txn) => {
        await txn.put(`schedule:${time}:${key}`, task)
        const next = await txn.getAlarm()
        if (next === null || task.dueAt < next) await txn.setAlarm(task.dueAt)
      })
    },
    handler(...mounted) {
      servers = mounted
      return async (request) => {
        const task = await request.json<SchedulerTask>()
        const server = servers.find(({ contract }) => contract.name === task.contract)
        if (!server) throw new Error(`Unknown contract ${task.contract}`)
        if (task.kind === 'drain') await server.drain(task.sessionId)
        else if (task.kind === 'append') await deliverSchedulerAppend(server, task)
        else await deliverSchedulerClear(server, task)
        return new Response(null, { status: 204 })
      }
    },
  }
}

export class BoardObject extends DurableObject<Env> {
  private readonly backend
  private team?: ReturnType<typeof board>

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.backend = a2({
      store: store(ctx.storage),
      scheduler: alarms(ctx.storage),
      blob: {
        async put(key, data, contentType) {
          await env.FILES.put(key, data, { httpMetadata: { contentType } })
        },
        async get(key) {
          const file = await env.FILES.get(key)
          return file && { data: file.body, contentType: file.httpMetadata?.contentType ?? 'application/octet-stream' }
        },
      },
    })
  }

  async serve(request: Request, identity: AccessIdentity) {
    const url = new URL(request.url)
    this.team ??= board({
      backend: this.backend,
      url: `${url.origin}/api/board`,
      basePath: '/api/board',
      authenticate: async ({ headers }) => {
        const id = headers.get('x-board-access-id')
        const handle = headers.get('x-board-access-handle')
        return id && handle ? { id, handle, kind: 'person' as const } : null
      },
    })
    const reading = ['GET', 'HEAD', 'OPTIONS'].includes(request.method)
    const origin = request.headers.get('origin')
    if (!reading && ((origin !== null && origin !== url.origin) ||
      (request.headers.has('sec-fetch-site') && origin !== url.origin))) {
      return new Response('Invalid origin', { status: 403 })
    }
    if (url.pathname === '/board' || url.pathname.startsWith('/board/')) {
      const suffix = url.pathname.slice('/board'.length)
      if (request.headers.get('x-inspect-token') !== 'page' || relative(suffix)) return new Response(null, { status: 403 })
      url.pathname = `/api/board${suffix}`
    }
    const forwarding = new Request(url, request)
    // Only the Worker holding the Durable Object binding can call this RPC.
    forwarding.headers.set('x-board-access-id', identity.id)
    forwarding.headers.set('x-board-access-handle', identity.handle)
    return this.team.fetch(forwarding)
  }

  override async alarm() {
    const storage = this.ctx.storage
    const due = await storage.list<SchedulerTask>({ prefix: 'schedule:', limit: 32 })
    for (const [key, task] of due) {
      if (task.dueAt > Date.now()) break
      await this.backend.scheduler(new Request("https://board.internal/", { method: 'POST', body: JSON.stringify(task) }))
      await storage.delete(key)
    }
    await storage.transaction(async (txn) => {
      const remaining = await txn.list<SchedulerTask>({ prefix: 'schedule:', limit: 1 })
      const next = remaining.values().next().value
      if (next) await txn.setAlarm(Math.max(Date.now(), next.dueAt))
    })
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    if (!ctx.access) return accessRequired()
    const url = new URL(request.url)
    const reading = request.method === 'GET' || request.method === 'HEAD'
    const inspectorPage = /^\/(?:$|c\/|tasks(?:\/|$)|settings(?:\/|$))/.test(url.pathname)
    if (inspectorPage && reading) {
      return new Response(shell({ token: 'page', profile: null, base: '' }), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP, 'cache-control': 'no-store' },
      })
    }
    const script = reading && scripts.get(url.pathname)
    if (script) {
      return new Response(request.method === 'HEAD' ? null : script, {
        headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'private, no-cache' },
      })
    }
    const identity = await ctx.access.getIdentity()
    if (!identity?.email || !identity.user_uuid) return accessRequired()
    const handle = identity.email.split('@')[0].replace(/[^a-z0-9._-]/gi, '-') || 'user'
    return env.BOARD.getByName('general').serve(request, { id: `cloudflare:user:${identity.user_uuid}`, handle })
  },
} satisfies ExportedHandler<Env>
