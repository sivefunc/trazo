// Builds the package that is published, whole, in `packages/cli/dist/`: the command as one file,
// the viewer, the schemas, the guides and a package.json of its own. The repo's packages are
// compiled into that file, because Node does not run `.ts` files under node_modules.
// Run with Bun: `bun run build` here. To publish: `npm publish packages/cli/dist`.

import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { $ } from 'bun'

const cli = join(import.meta.dir, '..')
const repo = join(cli, '../..')
const out = join(cli, 'dist')
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

await $`bun run build`.cwd(join(repo, 'packages/viewer')).quiet()

// Every dependency that is not a package of this repo stays outside the file.
const versions: Record<string, string> = {}
for (const name of readdirSync(join(repo, 'packages')))
  Object.assign(versions, json(join(repo, 'packages', name, 'package.json')).dependencies)
const outside = Object.keys(versions).filter((name) => !versions[name]?.startsWith('workspace:'))

rmSync(out, { recursive: true, force: true })
mkdirSync(out)
const built = await Bun.build({
  entrypoints: [join(cli, 'src/main.ts')],
  outdir: out,
  target: 'node',
  external: outside.flatMap((name) => [name, `${name}/*`]),
})
if (!built.success) throw new AggregateError(built.logs, 'The command could not be built.')

cpSync(join(repo, 'packages/store/src/schema.sql'), join(out, 'schema.sql'))
cpSync(join(repo, 'packages/viewer/dist'), join(out, 'viewer'), { recursive: true })
cpSync(join(repo, 'packages/format/schema'), join(out, 'schema'), { recursive: true })

// The helper an app starts in its test build (`@sivefunc/trazo/agent`): its source as it is, for the app's Metro
// to bundle (React Native's own Babel preset strips the types). Not compiled here: a bundler would turn its
// `require('react-native')` into a call Metro cannot see. Its types come from a declaration of its own, so an app's
// `tsc` does not check this source.
mkdirSync(join(out, 'agent'))
const agent = join(repo, 'packages/agent-react-native/src')
for (const file of readdirSync(agent)) cpSync(join(agent, file), join(out, 'agent', file))
writeFileSync(
  join(out, 'agent/index.d.ts'),
  `/** Starts Trazo's helper inside the app: call it first in the app's entry, in its test build only. */
export declare function startTrazoAgent(opts: { url: string }): void
`,
)
mkdirSync(join(out, 'docs'))
for (const file of ['docs/getting-started.md', 'docs/agents.md', 'docs/viewer.md', 'LICENSE'])
  cpSync(join(repo, file), join(out, file))

// Keep the site artwork and sample outside the npm package. Its README links back to GitHub.
const readme = readFileSync(join(repo, 'README.md'), 'utf8')
  .replaceAll(
    '](docs/images/',
    '](https://raw.githubusercontent.com/sivefunc/trazo/main/docs/images/',
  )
  .replace(/\]\((docs|examples)\//g, '](https://github.com/sivefunc/trazo/blob/main/$1/')
writeFileSync(join(out, 'README.md'), readme)

// Only what the file imports: the viewer's own packages are already in its bundle.
const code = readFileSync(join(out, 'main.js'), 'utf8').replace(/^#!.*/, '')
const imported = new Bun.Transpiler({ loader: 'js' }).scanImports(code).map((i) => i.path)
const dependencies = Object.fromEntries(
  outside
    .filter((name) => imported.some((path) => path === name || path.startsWith(`${name}/`)))
    .sort()
    .map((name) => [name, versions[name]]),
)
const { name, version, license, description } = json(join(cli, 'package.json'))
const published = {
  name,
  version,
  description,
  license,
  keywords: ['e2e', 'testing', 'maestro', 'playwright', 'react-native', 'expo', 'visual-diff'],
  repository: { type: 'git', url: 'git+https://github.com/sivefunc/trazo.git' },
  type: 'module',
  bin: { trazo: 'main.js' },
  exports: {
    './agent': { types: './agent/index.d.ts', default: './agent/index.ts' },
    './schema/*': './schema/*',
    './package.json': './package.json',
  },
  engines: { node: '>=26' },
  publishConfig: { access: 'public' },
  dependencies,
  // The helper runs inside the app: the app's React and React Native, never ones of its own.
  peerDependencies: { react: '*', 'react-native': '*' },
  peerDependenciesMeta: { react: { optional: true }, 'react-native': { optional: true } },
}
writeFileSync(join(out, 'package.json'), `${JSON.stringify(published, null, 2)}\n`)
console.log(`${name} ${version}: ${out}`)
