import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'

// Adapt the pinned upstream A2 SQLite store at its database boundary.
const a2Sqlite = {
  name: 'durable-sqlite',
  setup(build) {
    build.onLoad({ filter: /\/experimental-a2\/dist\/store-sqlite\.js$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8')
      const replace = (pattern, replacement) => {
        if (!pattern.test(source)) throw new Error('A2 SQLite changed: review the Cloudflare adapter')
        source = source.replace(pattern, replacement)
      }
      replace(/import \{ DatabaseSync \} from "node:sqlite";/, '')
      replace(/const db = new DatabaseSync\(path\);[\s\S]*?if \(db\.prepare/, 'const db = options.db;\n\tif (db.prepare')
      replace(/const tx = \(fn\) => \{[\s\S]*?\n\t\};/, 'const tx = (fn) => db.transactionSync(fn);')
      return { contents: source, loader: 'js' }
    })
  },
}

// A Static Assets binding would place a router in front of the Worker and hide ctx.access.
const inspectorAssets = {
  name: 'inspector-assets',
  setup(build) {
    build.onLoad({ filter: /\/dist\/inspect\/(app|engine|sheet-presentation)\.js$/ }, async ({ path }) => ({
      contents: await readFile(path, 'utf8'),
      loader: 'text',
    }))
  },
}

await build({
  entryPoints: ['worker.ts'],
  outfile: 'dist/worker.mjs',
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  external: ['node:*', 'cloudflare:*', '@vercel/connect', 'chat'],
  plugins: [a2Sqlite, inspectorAssets],
})
