/**
 * Technology detection: turning a workspace's manifests into the categorized
 * stack the Info surface shows. Every function here is pure over already-read
 * file content, so a detection is testable without a filesystem.
 *
 * Two rules hold throughout. A detection names the file that proves it, and a
 * version is reported only when the evidence states one exactly — a range
 * (`>=1 <2`), a tag, or a URL leaves the version absent rather than inventing
 * a number a reader would take for the installed one.
 * @module @deepseek-ai/dsh-project-info/detect
 */

import { parse as parseYaml } from 'yaml'
import { parse as parseToml } from 'smol-toml'
import type { ProjectTechCategory, ProjectTechRole, ProjectTechnology } from './types.ts'

/**
 * Section order the result is sorted into; the surface renders it in this
 * order. Exported because it is also the closed category vocabulary an
 * analyzer's answer is validated against.
 */
export const CATEGORY_ORDER: readonly ProjectTechCategory[] = ['frontend', 'backend', 'database', 'devtools']

/**
 * Role order within one section, most defining first. Exported because it is
 * also the closed role vocabulary an analyzer's answer is validated against.
 */
export const ROLE_ORDER: readonly ProjectTechRole[] = [
  'language',
  'runtime',
  'framework',
  'server-framework',
  'bundler',
  'ui-library',
  'dbms',
  'orm',
  'package-manager',
  'linter',
  'formatter',
  'testing',
  'container',
]

/** One technology recognized by the name a manifest declares it under. */
interface DependencySignature {
  /** Stable slug of the technology. */
  readonly id: string
  /** Display name. */
  readonly name: string
  /** Section it belongs to. */
  readonly category: ProjectTechCategory
  /** What it does in that section. */
  readonly role: ProjectTechRole
  /** Declaration names that prove it; the first one present wins. */
  readonly names: readonly string[]
}

/** Technologies recognized from a `package.json` dependency name. */
export const NPM_SIGNATURES: readonly DependencySignature[] = [
  { id: 'next', name: 'Next.js', category: 'frontend', role: 'framework', names: ['next'] },
  { id: 'nuxt', name: 'Nuxt', category: 'frontend', role: 'framework', names: ['nuxt'] },
  { id: 'remix', name: 'Remix', category: 'frontend', role: 'framework', names: ['@remix-run/react'] },
  { id: 'angular', name: 'Angular', category: 'frontend', role: 'framework', names: ['@angular/core'] },
  { id: 'react', name: 'React', category: 'frontend', role: 'framework', names: ['react'] },
  { id: 'vue', name: 'Vue', category: 'frontend', role: 'framework', names: ['vue'] },
  { id: 'svelte', name: 'Svelte', category: 'frontend', role: 'framework', names: ['svelte'] },
  { id: 'solid', name: 'SolidJS', category: 'frontend', role: 'framework', names: ['solid-js'] },
  { id: 'preact', name: 'Preact', category: 'frontend', role: 'framework', names: ['preact'] },
  { id: 'vite', name: 'Vite', category: 'frontend', role: 'bundler', names: ['vite'] },
  { id: 'webpack', name: 'Webpack', category: 'frontend', role: 'bundler', names: ['webpack'] },
  { id: 'rollup', name: 'Rollup', category: 'frontend', role: 'bundler', names: ['rollup'] },
  { id: 'parcel', name: 'Parcel', category: 'frontend', role: 'bundler', names: ['parcel'] },
  { id: 'esbuild', name: 'esbuild', category: 'frontend', role: 'bundler', names: ['esbuild'] },
  { id: 'rspack', name: 'Rspack', category: 'frontend', role: 'bundler', names: ['@rspack/core'] },
  { id: 'tailwind', name: 'Tailwind CSS', category: 'frontend', role: 'ui-library', names: ['tailwindcss'] },
  { id: 'mui', name: 'Material UI', category: 'frontend', role: 'ui-library', names: ['@mui/material'] },
  { id: 'antd', name: 'Ant Design', category: 'frontend', role: 'ui-library', names: ['antd'] },
  { id: 'chakra', name: 'Chakra UI', category: 'frontend', role: 'ui-library', names: ['@chakra-ui/react'] },
  { id: 'bootstrap', name: 'Bootstrap', category: 'frontend', role: 'ui-library', names: ['bootstrap'] },
  {
    id: 'styled-components',
    name: 'styled-components',
    category: 'frontend',
    role: 'ui-library',
    names: ['styled-components'],
  },
  { id: 'emotion', name: 'Emotion', category: 'frontend', role: 'ui-library', names: ['@emotion/react'] },
  { id: 'nest', name: 'NestJS', category: 'backend', role: 'server-framework', names: ['@nestjs/core'] },
  { id: 'express', name: 'Express', category: 'backend', role: 'server-framework', names: ['express'] },
  { id: 'fastify', name: 'Fastify', category: 'backend', role: 'server-framework', names: ['fastify'] },
  { id: 'koa', name: 'Koa', category: 'backend', role: 'server-framework', names: ['koa'] },
  { id: 'hapi', name: 'hapi', category: 'backend', role: 'server-framework', names: ['@hapi/hapi'] },
  { id: 'hono', name: 'Hono', category: 'backend', role: 'server-framework', names: ['hono'] },
  { id: 'prisma', name: 'Prisma', category: 'database', role: 'orm', names: ['@prisma/client', 'prisma'] },
  { id: 'mongoose', name: 'Mongoose', category: 'database', role: 'orm', names: ['mongoose'] },
  { id: 'typeorm', name: 'TypeORM', category: 'database', role: 'orm', names: ['typeorm'] },
  { id: 'sequelize', name: 'Sequelize', category: 'database', role: 'orm', names: ['sequelize'] },
  { id: 'drizzle', name: 'Drizzle ORM', category: 'database', role: 'orm', names: ['drizzle-orm'] },
  { id: 'knex', name: 'Knex', category: 'database', role: 'orm', names: ['knex'] },
  { id: 'postgresql', name: 'PostgreSQL', category: 'database', role: 'dbms', names: ['pg', 'postgres'] },
  { id: 'mysql', name: 'MySQL', category: 'database', role: 'dbms', names: ['mysql2', 'mysql'] },
  { id: 'mongodb', name: 'MongoDB', category: 'database', role: 'dbms', names: ['mongodb'] },
  { id: 'sqlite', name: 'SQLite', category: 'database', role: 'dbms', names: ['better-sqlite3', 'sqlite3'] },
  { id: 'redis', name: 'Redis', category: 'database', role: 'dbms', names: ['ioredis', 'redis'] },
  { id: 'eslint', name: 'ESLint', category: 'devtools', role: 'linter', names: ['eslint'] },
  { id: 'oxlint', name: 'oxlint', category: 'devtools', role: 'linter', names: ['oxlint'] },
  { id: 'biome', name: 'Biome', category: 'devtools', role: 'linter', names: ['@biomejs/biome'] },
  { id: 'prettier', name: 'Prettier', category: 'devtools', role: 'formatter', names: ['prettier'] },
  { id: 'vitest', name: 'Vitest', category: 'devtools', role: 'testing', names: ['vitest'] },
  { id: 'jest', name: 'Jest', category: 'devtools', role: 'testing', names: ['jest'] },
  { id: 'mocha', name: 'Mocha', category: 'devtools', role: 'testing', names: ['mocha'] },
  { id: 'playwright', name: 'Playwright', category: 'devtools', role: 'testing', names: ['@playwright/test'] },
  { id: 'cypress', name: 'Cypress', category: 'devtools', role: 'testing', names: ['cypress'] },
]

/** Technologies recognized from a Python distribution name. */
export const PYTHON_SIGNATURES: readonly DependencySignature[] = [
  { id: 'fastapi', name: 'FastAPI', category: 'backend', role: 'server-framework', names: ['fastapi'] },
  { id: 'django', name: 'Django', category: 'backend', role: 'server-framework', names: ['django'] },
  { id: 'flask', name: 'Flask', category: 'backend', role: 'server-framework', names: ['flask'] },
  { id: 'litestar', name: 'Litestar', category: 'backend', role: 'server-framework', names: ['litestar'] },
  { id: 'sqlalchemy', name: 'SQLAlchemy', category: 'database', role: 'orm', names: ['sqlalchemy'] },
  { id: 'tortoise', name: 'Tortoise ORM', category: 'database', role: 'orm', names: ['tortoise-orm'] },
  {
    id: 'postgresql',
    name: 'PostgreSQL',
    category: 'database',
    role: 'dbms',
    names: ['psycopg', 'psycopg2', 'psycopg2-binary', 'asyncpg'],
  },
  { id: 'mysql', name: 'MySQL', category: 'database', role: 'dbms', names: ['pymysql', 'mysqlclient'] },
  { id: 'mongodb', name: 'MongoDB', category: 'database', role: 'dbms', names: ['pymongo', 'motor'] },
  { id: 'redis', name: 'Redis', category: 'database', role: 'dbms', names: ['redis'] },
  { id: 'ruff', name: 'Ruff', category: 'devtools', role: 'linter', names: ['ruff'] },
  { id: 'flake8', name: 'Flake8', category: 'devtools', role: 'linter', names: ['flake8'] },
  { id: 'pylint', name: 'Pylint', category: 'devtools', role: 'linter', names: ['pylint'] },
  { id: 'black', name: 'Black', category: 'devtools', role: 'formatter', names: ['black'] },
  { id: 'pytest', name: 'pytest', category: 'devtools', role: 'testing', names: ['pytest'] },
]

/** Technologies recognized from a Go module path prefix. */
export const GO_SIGNATURES: readonly DependencySignature[] = [
  { id: 'gin', name: 'Gin', category: 'backend', role: 'server-framework', names: ['github.com/gin-gonic/gin'] },
  { id: 'echo', name: 'Echo', category: 'backend', role: 'server-framework', names: ['github.com/labstack/echo'] },
  { id: 'fiber', name: 'Fiber', category: 'backend', role: 'server-framework', names: ['github.com/gofiber/fiber'] },
  { id: 'chi', name: 'chi', category: 'backend', role: 'server-framework', names: ['github.com/go-chi/chi'] },
  { id: 'gorm', name: 'GORM', category: 'database', role: 'orm', names: ['gorm.io/gorm'] },
  {
    id: 'postgresql',
    name: 'PostgreSQL',
    category: 'database',
    role: 'dbms',
    names: ['github.com/lib/pq', 'github.com/jackc/pgx'],
  },
]

/** Technologies recognized from a Cargo dependency name. */
export const CARGO_SIGNATURES: readonly DependencySignature[] = [
  { id: 'axum', name: 'Axum', category: 'backend', role: 'server-framework', names: ['axum'] },
  { id: 'actix', name: 'Actix Web', category: 'backend', role: 'server-framework', names: ['actix-web'] },
  { id: 'rocket', name: 'Rocket', category: 'backend', role: 'server-framework', names: ['rocket'] },
  { id: 'diesel', name: 'Diesel', category: 'database', role: 'orm', names: ['diesel'] },
  { id: 'sqlx', name: 'SQLx', category: 'database', role: 'orm', names: ['sqlx'] },
]

/** Container image name fragments that identify a data store in a compose file. */
export const COMPOSE_IMAGE_SIGNATURES: readonly { fragment: string; id: string; name: string }[] = [
  { fragment: 'postgres', id: 'postgresql', name: 'PostgreSQL' },
  { fragment: 'timescale', id: 'postgresql', name: 'PostgreSQL' },
  { fragment: 'mariadb', id: 'mariadb', name: 'MariaDB' },
  { fragment: 'mysql', id: 'mysql', name: 'MySQL' },
  { fragment: 'mongo', id: 'mongodb', name: 'MongoDB' },
  { fragment: 'redis', id: 'redis', name: 'Redis' },
  { fragment: 'clickhouse', id: 'clickhouse', name: 'ClickHouse' },
  { fragment: 'elasticsearch', id: 'elasticsearch', name: 'Elasticsearch' },
  { fragment: 'rabbitmq', id: 'rabbitmq', name: 'RabbitMQ' },
]

/** The compose files a read may find, in the order docker itself prefers them. */
export const COMPOSE_PATHS: readonly string[] = [
  'compose.yaml',
  'compose.yml',
  'docker-compose.yml',
  'docker-compose.yaml',
]

/** A version a manifest states exactly, with the common range prefixes allowed. */
const EXACT_VERSION = /^[\^~=v]{0,2}(\d+(?:\.\d+)*(?:[-+][0-9A-Za-z.-]+)?)$/

/**
 * The version a declared specifier states exactly. A range with a bound and a
 * ceiling, a dist-tag, a workspace protocol, or a URL states no single
 * version, and reporting one from them would show a number the project never
 * pinned.
 * @param specifier - The declared specifier (`^18.2.0`, `>=1 <2`, `latest`).
 * @returns the version, or `undefined` when the specifier names no single one.
 */
export function exactVersion(specifier: string): string | undefined {
  const match = EXACT_VERSION.exec(specifier.trim())
  return match?.[1]
}

/** Parse text as a JSON object, or `undefined` when it is neither valid nor an object. */
function jsonObject(text: string): Record<string, unknown> | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // A manifest that is mid-edit is not a failed read: it contributes
    // nothing to the detection, and every other manifest still counts.
    return undefined
  }
  return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : undefined
}

/** The string values of one object-valued field, keyed by name. */
function stringRecord(container: Record<string, unknown> | undefined, field: string): Map<string, string> {
  const value = container?.[field]
  const entries = new Map<string, string>()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return entries
  for (const [name, specifier] of Object.entries(value)) {
    if (typeof specifier === 'string') entries.set(name, specifier)
  }
  return entries
}

/**
 * Every dependency a `package.json` declares, runtime and development alike.
 * Development dependencies are included because the linter, the formatter,
 * and the test runner — the whole Dev Tools section — live there.
 * @param text - `package.json` content.
 * @returns declared name to specifier, empty for unreadable content.
 */
export function npmDependencies(text: string): Map<string, string> {
  const manifest = jsonObject(text)
  const all = new Map<string, string>()
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    for (const [name, specifier] of stringRecord(manifest, field)) {
      if (!all.has(name)) all.set(name, specifier)
    }
  }
  return all
}

/**
 * Distribution names and their exact versions from PEP 508 requirement lines.
 * Only `==` states a version; `>=` and `~=` bound a range, so those record the
 * distribution without one.
 * @param lines - Requirement lines, comments and environment markers included.
 * @returns lowercased distribution name to exact version, when one is stated.
 */
export function pythonRequirements(lines: readonly string[]): Map<string, string | undefined> {
  const found = new Map<string, string | undefined>()
  for (const raw of lines) {
    // A comment or an environment marker ends the requirement; neither is
    // part of the distribution it qualifies.
    const line = raw.replace(/[#;].*$/, '').trim()
    if (line === '' || line.startsWith('-')) continue
    const name = /^[A-Za-z0-9._-]+/.exec(line)?.[0]
    if (name === undefined) continue
    // Extras (`uvicorn[standard]`) select optional features of the same
    // distribution, so they are dropped before the version is read.
    const rest = line.slice(name.length).replace(/^\s*\[[^\]]*\]/, '').trim()
    const version = rest.startsWith('==') ? exactVersion(rest.slice(2).replace(/[\s,].*$/, '')) : undefined
    const key = name.toLowerCase()
    if (!found.has(key) || version !== undefined) found.set(key, version)
  }
  return found
}

/** Build one technology entry, omitting the version key when none is known. */
function technology(base: Omit<ProjectTechnology, 'version'>, version: string | undefined): ProjectTechnology {
  return version === undefined ? base : { ...base, version }
}

/** Match a signature table against declared names, emitting one technology per match. */
function matchSignatures(
  signatures: readonly DependencySignature[],
  declared: ReadonlyMap<string, string | undefined>,
  evidence: string,
  matches: (declaredName: string, signatureName: string) => boolean = (left, right) => left === right,
): ProjectTechnology[] {
  const found: ProjectTechnology[] = []
  const names = [...declared.keys()]
  for (const signature of signatures) {
    for (const name of signature.names) {
      const hit = names.find(candidate => matches(candidate, name))
      if (hit === undefined) continue
      const specifier = declared.get(hit)
      found.push(technology(
        { id: signature.id, name: signature.name, category: signature.category, role: signature.role, evidence },
        specifier === undefined ? undefined : exactVersion(specifier),
      ))
      break
    }
  }
  return found
}

/** The Node half: language, runtime, and everything a `package.json` declares. */
function detectNode(files: ReadonlyMap<string, string>): ProjectTechnology[] {
  const packageJson = files.get('package.json')
  const tsconfig = files.get('tsconfig.json')
  if (packageJson === undefined) {
    // A TypeScript config with no manifest beside it still proves the
    // language; nothing here states the version it is built with.
    return tsconfig === undefined
      ? []
      : [{ id: 'typescript', name: 'TypeScript', category: 'backend', role: 'language', evidence: 'tsconfig.json' }]
  }
  const found: ProjectTechnology[] = []
  const dependencies = npmDependencies(packageJson)
  const typescript = dependencies.get('typescript')
  if (typescript !== undefined || tsconfig !== undefined) {
    found.push(technology(
      {
        id: 'typescript',
        name: 'TypeScript',
        category: 'backend',
        role: 'language',
        evidence: typescript === undefined ? 'tsconfig.json' : 'package.json',
      },
      typescript === undefined ? undefined : exactVersion(typescript),
    ))
  } else {
    found.push({ id: 'javascript', name: 'JavaScript', category: 'backend', role: 'language', evidence: 'package.json' })
  }
  const engines = stringRecord(jsonObject(packageJson), 'engines').get('node')
  const pinnedFile = files.get('.nvmrc') !== undefined ? '.nvmrc' : '.node-version'
  const pinned = files.get('.nvmrc') ?? files.get('.node-version')
  const stated = engines ?? pinned?.trim()
  found.push(technology(
    {
      id: 'node',
      name: 'Node.js',
      category: 'backend',
      role: 'runtime',
      evidence: engines !== undefined ? 'package.json' : pinned === undefined ? 'package.json' : pinnedFile,
    },
    stated === undefined ? undefined : exactVersion(stated),
  ))
  found.push(...matchSignatures(NPM_SIGNATURES, dependencies, 'package.json'))
  return found
}

/** Parse TOML, treating unparsable content as absent rather than as a failure. */
function tomlObject(text: string): Record<string, unknown> | undefined {
  try {
    return parseToml(text)
  } catch {
    // Same rule as an unparsable package.json: a mid-edit manifest
    // contributes nothing and refuses nothing.
    return undefined
  }
}

/** Distributions a `pyproject.toml` declares, across PEP 621 and Poetry layouts. */
function pyprojectDependencies(parsed: Record<string, unknown>): Map<string, string | undefined> {
  const project = parsed['project']
  const listed = typeof project === 'object' && project !== null && Array.isArray((project as { dependencies?: unknown }).dependencies)
    ? (project as { dependencies: unknown[] }).dependencies.filter((entry): entry is string => typeof entry === 'string')
    : []
  const declared = pythonRequirements(listed)
  const tool = parsed['tool']
  const table = typeof tool === 'object' && tool !== null ? tool as Record<string, unknown> : undefined
  for (const [name, specifier] of stringRecord(table?.['poetry'] as Record<string, unknown> | undefined, 'dependencies')) {
    const version = exactVersion(specifier)
    const key = name.toLowerCase()
    if (!declared.has(key) || version !== undefined) declared.set(key, version)
  }
  // A tool configured in pyproject is used by the project even when it is not
  // a declared dependency, which is how ruff and pytest normally appear.
  for (const name of Object.keys(table ?? {})) {
    if (!declared.has(name)) declared.set(name, undefined)
  }
  return declared
}

/** The Python half: language, interpreter constraint, and declared distributions. */
function detectPython(files: ReadonlyMap<string, string>): ProjectTechnology[] {
  const pyproject = files.get('pyproject.toml')
  const requirements = files.get('requirements.txt')
  const setupPy = files.get('setup.py')
  const pythonVersion = files.get('.python-version')
  if (pyproject === undefined && requirements === undefined && setupPy === undefined && pythonVersion === undefined) {
    return []
  }
  const evidence = pyproject !== undefined
    ? 'pyproject.toml'
    : requirements !== undefined
      ? 'requirements.txt'
      : setupPy !== undefined ? 'setup.py' : '.python-version'
  const declared = new Map<string, string | undefined>()
  let requiresPython: string | undefined
  const parsed = pyproject === undefined ? undefined : tomlObject(pyproject)
  if (parsed !== undefined) {
    for (const [name, version] of pyprojectDependencies(parsed)) declared.set(name, version)
    const project = parsed['project']
    const stated = typeof project === 'object' && project !== null
      ? (project as { 'requires-python'?: unknown })['requires-python']
      : undefined
    if (typeof stated === 'string') requiresPython = stated
  }
  if (requirements !== undefined) {
    for (const [name, version] of pythonRequirements(requirements.split('\n'))) {
      if (!declared.has(name) || version !== undefined) declared.set(name, version)
    }
  }
  const pinned = pythonVersion?.trim()
  return [
    { id: 'python', name: 'Python', category: 'backend', role: 'language', evidence },
    technology(
      {
        id: 'cpython',
        name: 'CPython',
        category: 'backend',
        role: 'runtime',
        evidence: pinned === undefined ? evidence : '.python-version',
      },
      exactVersion(pinned ?? requiresPython ?? ''),
    ),
    ...matchSignatures(PYTHON_SIGNATURES, declared, evidence),
  ]
}

/** The Go half: the toolchain the module declares and the modules it requires. */
function detectGo(files: ReadonlyMap<string, string>): ProjectTechnology[] {
  const goMod = files.get('go.mod')
  if (goMod === undefined) return []
  const version = /^go\s+(\d+(?:\.\d+)*)/m.exec(goMod)?.[1]
  const declared = new Map<string, string | undefined>()
  for (const line of goMod.split('\n')) {
    const match = /^\s*(?:require\s+)?([a-z0-9.-]+\.[a-z]{2,}\/\S+)\s+v(\d+(?:\.\d+)*)/i.exec(line)
    if (match?.[1] !== undefined) declared.set(match[1], match[2])
  }
  return [
    technology({ id: 'go', name: 'Go', category: 'backend', role: 'language', evidence: 'go.mod' }, version),
    ...matchSignatures(GO_SIGNATURES, declared, 'go.mod', (candidate, name) => candidate.startsWith(name)),
  ]
}

/** The Rust half: the crate's stated toolchain and its dependencies. */
function detectRust(files: ReadonlyMap<string, string>): ProjectTechnology[] {
  const cargo = files.get('Cargo.toml')
  if (cargo === undefined) return []
  const parsed = tomlObject(cargo)
  const declared = new Map<string, string | undefined>()
  const dependencies = parsed?.['dependencies']
  if (typeof dependencies === 'object' && dependencies !== null) {
    for (const [name, value] of Object.entries(dependencies)) {
      declared.set(name, typeof value === 'string' ? value : undefined)
    }
  }
  return [
    technology(
      { id: 'rust', name: 'Rust', category: 'backend', role: 'language', evidence: 'Cargo.toml' },
      stringRecord(parsed, 'package').get('rust-version'),
    ),
    ...matchSignatures(CARGO_SIGNATURES, declared, 'Cargo.toml'),
  ]
}

/** Languages proven by a build manifest this package does not parse further. */
function detectOtherLanguages(files: ReadonlyMap<string, string>): ProjectTechnology[] {
  const found: ProjectTechnology[] = []
  const pom = files.get('pom.xml')
  const build = pom ?? files.get('build.gradle') ?? files.get('build.gradle.kts')
  if (build !== undefined) {
    const evidence = pom !== undefined
      ? 'pom.xml'
      : files.get('build.gradle') !== undefined ? 'build.gradle' : 'build.gradle.kts'
    found.push(technology(
      { id: 'java', name: 'Java', category: 'backend', role: 'language', evidence },
      // Only Maven states the language level in a form worth reading; a
      // Gradle build states it in code this package does not evaluate.
      pom === undefined ? undefined : /<java\.version>([^<]+)<\/java\.version>/.exec(pom)?.[1]?.trim(),
    ))
    if (build.includes('spring-boot')) {
      found.push({ id: 'spring-boot', name: 'Spring Boot', category: 'backend', role: 'server-framework', evidence })
    }
  }
  const gemfile = files.get('Gemfile')
  if (gemfile !== undefined) {
    found.push(technology(
      { id: 'ruby', name: 'Ruby', category: 'backend', role: 'language', evidence: 'Gemfile' },
      /^\s*ruby\s+['"]([^'"]+)['"]/m.exec(gemfile)?.[1],
    ))
    if (/^\s*gem\s+['"]rails['"]/m.test(gemfile)) {
      found.push({
        id: 'rails',
        name: 'Ruby on Rails',
        category: 'backend',
        role: 'server-framework',
        evidence: 'Gemfile',
      })
    }
  }
  const composer = files.get('composer.json')
  if (composer !== undefined) {
    const required = stringRecord(jsonObject(composer), 'require')
    found.push(technology(
      { id: 'php', name: 'PHP', category: 'backend', role: 'language', evidence: 'composer.json' },
      exactVersion(required.get('php') ?? ''),
    ))
    if (required.has('laravel/framework')) {
      found.push({
        id: 'laravel',
        name: 'Laravel',
        category: 'backend',
        role: 'server-framework',
        evidence: 'composer.json',
      })
    }
  }
  return found
}

/** Lockfiles that prove which package manager the project is installed with. */
const LOCKFILES: readonly { path: string; id: string; name: string }[] = [
  { path: 'pnpm-lock.yaml', id: 'pnpm', name: 'pnpm' },
  { path: 'yarn.lock', id: 'yarn', name: 'Yarn' },
  { path: 'package-lock.json', id: 'npm', name: 'npm' },
  { path: 'bun.lockb', id: 'bun', name: 'Bun' },
  { path: 'uv.lock', id: 'uv', name: 'uv' },
  { path: 'poetry.lock', id: 'poetry', name: 'Poetry' },
  { path: 'Pipfile.lock', id: 'pipenv', name: 'Pipenv' },
]

/** The package manager a lockfile or a `packageManager` field proves. */
function detectPackageManagers(files: ReadonlyMap<string, string>): ProjectTechnology[] {
  const found: ProjectTechnology[] = []
  const pinned = jsonObject(files.get('package.json') ?? '')?.['packageManager']
  for (const lockfile of LOCKFILES) {
    if (!files.has(lockfile.path)) continue
    // `"packageManager": "pnpm@9.1.0"` states the version a lockfile does not.
    const stated = typeof pinned === 'string' && pinned.startsWith(`${lockfile.id}@`)
      ? exactVersion(pinned.slice(lockfile.id.length + 1))
      : undefined
    found.push(technology(
      {
        id: lockfile.id,
        name: lockfile.name,
        category: 'devtools',
        role: 'package-manager',
        evidence: stated === undefined ? lockfile.path : 'package.json',
      },
      stated,
    ))
  }
  // pip is the fallback only when no richer manager left a lockfile behind.
  if (files.has('requirements.txt') && !found.some(entry => ['uv', 'poetry', 'pipenv'].includes(entry.id))) {
    found.push({ id: 'pip', name: 'pip', category: 'devtools', role: 'package-manager', evidence: 'requirements.txt' })
  }
  return found
}

/**
 * Every `image:` a compose file declares. A compose file this package cannot
 * parse yields no images rather than a failure — no other detection depends
 * on it.
 * @param text - Compose file content.
 * @returns the declared image references, in service order.
 */
export function composeImages(text: string): string[] {
  let parsed: unknown
  try {
    parsed = parseYaml(text)
  } catch {
    return []
  }
  const services = typeof parsed === 'object' && parsed !== null ? (parsed as { services?: unknown }).services : undefined
  if (typeof services !== 'object' || services === null) return []
  const images: string[] = []
  for (const service of Object.values(services)) {
    const image = typeof service === 'object' && service !== null ? (service as { image?: unknown }).image : undefined
    if (typeof image === 'string') images.push(image)
  }
  return images
}

/** Container tooling and the data stores a compose file runs. */
function detectContainers(files: ReadonlyMap<string, string>): ProjectTechnology[] {
  const found: ProjectTechnology[] = []
  if (files.has('Dockerfile')) {
    found.push({ id: 'docker', name: 'Docker', category: 'devtools', role: 'container', evidence: 'Dockerfile' })
  }
  const composePath = COMPOSE_PATHS.find(path => files.has(path))
  const compose = composePath === undefined ? undefined : files.get(composePath)
  if (composePath === undefined || compose === undefined) return found
  found.push({
    id: 'docker-compose',
    name: 'Docker Compose',
    category: 'devtools',
    role: 'container',
    evidence: composePath,
  })
  const images = composeImages(compose)
  for (const signature of COMPOSE_IMAGE_SIGNATURES) {
    const image = images.find(candidate => candidate.toLowerCase().includes(signature.fragment))
    if (image === undefined) continue
    found.push(technology(
      { id: signature.id, name: signature.name, category: 'database', role: 'dbms', evidence: composePath },
      // `postgres:16.2` states a version; a bare `postgres` states none.
      exactVersion(/:(.+)$/.exec(image)?.[1] ?? ''),
    ))
  }
  return found
}

/** Display names of the datasource providers a Prisma schema may declare. */
const PRISMA_PROVIDERS: Record<string, { id: string; name: string }> = {
  postgresql: { id: 'postgresql', name: 'PostgreSQL' },
  postgres: { id: 'postgresql', name: 'PostgreSQL' },
  mysql: { id: 'mysql', name: 'MySQL' },
  sqlite: { id: 'sqlite', name: 'SQLite' },
  mongodb: { id: 'mongodb', name: 'MongoDB' },
  sqlserver: { id: 'sqlserver', name: 'SQL Server' },
  cockroachdb: { id: 'cockroachdb', name: 'CockroachDB' },
}

/** The DBMS a Prisma schema names as its datasource provider. */
function detectPrisma(files: ReadonlyMap<string, string>): ProjectTechnology[] {
  const schema = files.get('prisma/schema.prisma')
  if (schema === undefined) return []
  const provider = /provider\s*=\s*"([a-z]+)"/.exec(schema)?.[1]
  const named = provider === undefined ? undefined : PRISMA_PROVIDERS[provider]
  return named === undefined
    ? []
    : [{ id: named.id, name: named.name, category: 'database', role: 'dbms', evidence: 'prisma/schema.prisma' }]
}

/**
 * Every technology a workspace's manifests prove, ordered by section and then
 * by role. One technology is reported once: a store named by both a driver
 * dependency and a compose image is the same store, and the first detection —
 * the one closest to the code — keeps its evidence.
 * @param files - Manifest content keyed by workspace-relative path.
 * @returns the detected stack, deduplicated and ordered for display.
 */
export function detectTechnologies(files: ReadonlyMap<string, string>): ProjectTechnology[] {
  const all = [
    ...detectNode(files),
    ...detectPython(files),
    ...detectGo(files),
    ...detectRust(files),
    ...detectOtherLanguages(files),
    ...detectPrisma(files),
    ...detectContainers(files),
    ...detectPackageManagers(files),
  ]
  return orderTechnologies(all)
}

/**
 * Deduplicate by id and sort into display order: section first, then role,
 * then name. The first entry with an id keeps its evidence, which is what
 * makes the detection closest to the code outrank a later one naming the same
 * technology. An analyzer's entries go through this too, so a model-derived
 * stack reaches a surface in the same order a manifest-derived one does.
 * @param entries - Detections in discovery order, duplicates allowed.
 * @returns the unique entries, ordered for display.
 */
export function orderTechnologies(entries: readonly ProjectTechnology[]): ProjectTechnology[] {
  const unique = new Map<string, ProjectTechnology>()
  for (const entry of entries) {
    if (!unique.has(entry.id)) unique.set(entry.id, entry)
  }
  return [...unique.values()].sort((left, right) => {
    const byCategory = CATEGORY_ORDER.indexOf(left.category) - CATEGORY_ORDER.indexOf(right.category)
    if (byCategory !== 0) return byCategory
    const byRole = ROLE_ORDER.indexOf(left.role) - ROLE_ORDER.indexOf(right.role)
    return byRole === 0 ? left.name.localeCompare(right.name) : byRole
  })
}
