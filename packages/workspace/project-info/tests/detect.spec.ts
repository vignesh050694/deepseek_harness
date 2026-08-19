import { describe, expect, it } from 'vitest'
import {
  composeImages,
  detectTechnologies,
  exactVersion,
  npmDependencies,
  pythonRequirements,
} from '../src/detect.ts'
import type { ProjectTechnology } from '../src/types.ts'

/** Build the manifest map a detection reads. */
function workspace(files: Record<string, string>): Map<string, string> {
  return new Map(Object.entries(files))
}

/** The entry for one detection id, or undefined when it was not detected. */
function entry(found: readonly ProjectTechnology[], id: string): ProjectTechnology | undefined {
  return found.find(technology => technology.id === id)
}

describe('version reading', () => {
  it('reads a version a specifier states exactly', () => {
    expect(exactVersion('^18.2.0')).toBe('18.2.0')
    expect(exactVersion('~4.5')).toBe('4.5')
    expect(exactVersion('  22.19.0 ')).toBe('22.19.0')
    expect(exactVersion('v1.2.3')).toBe('1.2.3')
    expect(exactVersion('1.0.0-rc.7')).toBe('1.0.0-rc.7')
  })

  it('reports no version for a specifier that names no single one', () => {
    // A reader would take any number reported here for the pinned one, and
    // none of these specifiers pins anything.
    expect(exactVersion('>=1 <2')).toBeUndefined()
    expect(exactVersion('latest')).toBeUndefined()
    expect(exactVersion('workspace:^')).toBeUndefined()
    expect(exactVersion('github:owner/repo')).toBeUndefined()
    expect(exactVersion('')).toBeUndefined()
  })
})

describe('npm dependency reading', () => {
  it('merges runtime, development and peer dependencies', () => {
    const declared = npmDependencies(JSON.stringify({
      dependencies: { react: '^18.2.0' },
      devDependencies: { vitest: '^2.0.0' },
      peerDependencies: { typescript: '^5.4.0' },
    }))
    expect([...declared]).toStrictEqual([['react', '^18.2.0'], ['vitest', '^2.0.0'], ['typescript', '^5.4.0']])
  })

  it('lets the runtime declaration win over a development one of the same name', () => {
    const declared = npmDependencies(JSON.stringify({
      dependencies: { react: '18.2.0' },
      devDependencies: { react: '17.0.0' },
    }))
    expect(declared.get('react')).toBe('18.2.0')
  })

  it('reads nothing from content that is not a JSON object', () => {
    expect(npmDependencies('{ not json').size).toBe(0)
    expect(npmDependencies('[]').size).toBe(0)
    expect(npmDependencies(JSON.stringify({ dependencies: 'react' })).size).toBe(0)
    expect(npmDependencies(JSON.stringify({ dependencies: { react: 18 } })).size).toBe(0)
  })
})

describe('python requirement reading', () => {
  it('reads a distribution and the version only an equality states', () => {
    const declared = pythonRequirements([
      'fastapi==0.110.0',
      'sqlalchemy>=2.0',
      'ruff ; python_version >= "3.11"',
      'uvicorn[standard]==0.29.0',
      '# a comment',
      '-r other.txt',
      '',
    ])
    expect(declared.get('fastapi')).toBe('0.110.0')
    expect(declared.get('sqlalchemy')).toBeUndefined()
    expect(declared.has('sqlalchemy')).toBe(true)
    expect(declared.get('uvicorn')).toBe('0.29.0')
    expect(declared.has('ruff')).toBe(true)
    expect(declared.has('other.txt')).toBe(false)
  })

  it('skips a line that names no distribution', () => {
    expect(pythonRequirements(['!!! not a requirement', '--index-url https://example.test']).size).toBe(0)
  })

  it('keeps the stated version when the same distribution is listed twice', () => {
    expect(pythonRequirements(['redis', 'redis==5.0.1']).get('redis')).toBe('5.0.1')
    expect(pythonRequirements(['redis==5.0.1', 'redis']).get('redis')).toBe('5.0.1')
  })
})

describe('compose image reading', () => {
  it('reads every declared image in service order', () => {
    expect(composeImages('services:\n  db:\n    image: postgres:16\n  cache:\n    image: redis:7\n'))
      .toStrictEqual(['postgres:16', 'redis:7'])
  })

  it('reads nothing from a file it cannot parse or that declares no services', () => {
    expect(composeImages('services:\n  - [\n')).toStrictEqual([])
    expect(composeImages('version: "3"\n')).toStrictEqual([])
    expect(composeImages('services:\n  db:\n    build: .\n')).toStrictEqual([])
    expect(composeImages('just a string')).toStrictEqual([])
    expect(composeImages('services:\n  db:\n')).toStrictEqual([])
  })
})

describe('node detection', () => {
  it('names each technology with the version and the file that proves it', () => {
    const found = detectTechnologies(workspace({
      'package.json': JSON.stringify({
        engines: { node: '>=18.0.0' },
        dependencies: { react: '^18.2.0', express: '^4.19.2', pg: '^8.11.5' },
        devDependencies: { vite: '^5.2.0', typescript: '~5.4.5', eslint: '^9.0.0', prettier: '^3.2.5', vitest: '^1.6.0' },
      }),
      'pnpm-lock.yaml': '',
    }))
    expect(entry(found, 'react')).toStrictEqual({
      id: 'react',
      name: 'React',
      category: 'frontend',
      role: 'framework',
      version: '18.2.0',
      evidence: 'package.json',
    })
    expect(entry(found, 'typescript')?.version).toBe('5.4.5')
    expect(entry(found, 'vite')?.role).toBe('bundler')
    expect(entry(found, 'express')?.role).toBe('server-framework')
    expect(entry(found, 'postgresql')?.category).toBe('database')
    expect(entry(found, 'eslint')?.role).toBe('linter')
    expect(entry(found, 'prettier')?.role).toBe('formatter')
    expect(entry(found, 'vitest')?.role).toBe('testing')
    expect(entry(found, 'pnpm')).toStrictEqual({
      id: 'pnpm',
      name: 'pnpm',
      category: 'devtools',
      role: 'package-manager',
      evidence: 'pnpm-lock.yaml',
    })
  })

  it('reports no version for an engine range that names no single version', () => {
    const found = detectTechnologies(workspace({
      'package.json': JSON.stringify({ engines: { node: '^22.19 || >=24' } }),
    }))
    expect(entry(found, 'node')).toStrictEqual({
      id: 'node',
      name: 'Node.js',
      category: 'backend',
      role: 'runtime',
      evidence: 'package.json',
    })
  })

  it('reads the pinned runtime from .nvmrc when the manifest declares no engine', () => {
    const found = detectTechnologies(workspace({ 'package.json': '{}', '.nvmrc': '22.19.0\n' }))
    expect(entry(found, 'node')).toMatchObject({ version: '22.19.0', evidence: '.nvmrc' })
  })

  it('falls back to .node-version', () => {
    const found = detectTechnologies(workspace({ 'package.json': '{}', '.node-version': '20.11.1' }))
    expect(entry(found, 'node')).toMatchObject({ version: '20.11.1', evidence: '.node-version' })
  })

  it('calls a manifest without TypeScript a JavaScript project', () => {
    const found = detectTechnologies(workspace({ 'package.json': JSON.stringify({ dependencies: { express: '4.19.2' } }) }))
    expect(entry(found, 'javascript')?.role).toBe('language')
    expect(entry(found, 'typescript')).toBeUndefined()
  })

  it('credits tsconfig.json when it is the only TypeScript evidence', () => {
    expect(entry(detectTechnologies(workspace({ 'package.json': '{}', 'tsconfig.json': '{}' })), 'typescript'))
      .toMatchObject({ evidence: 'tsconfig.json' })
    expect(entry(detectTechnologies(workspace({ 'tsconfig.json': '{}' })), 'typescript'))
      .toMatchObject({ evidence: 'tsconfig.json' })
  })

  it('reads the package manager version the manifest pins', () => {
    const found = detectTechnologies(workspace({
      'package.json': JSON.stringify({ packageManager: 'pnpm@9.1.0' }),
      'pnpm-lock.yaml': '',
    }))
    expect(entry(found, 'pnpm')).toMatchObject({ version: '9.1.0', evidence: 'package.json' })
  })

  it('detects nothing from an empty workspace', () => {
    expect(detectTechnologies(workspace({}))).toStrictEqual([])
  })
})

describe('python detection', () => {
  it('reads the interpreter constraint, the distributions and the configured tools', () => {
    const found = detectTechnologies(workspace({
      'pyproject.toml': [
        '[project]',
        'requires-python = "3.11"',
        'dependencies = ["fastapi==0.110.0", "sqlalchemy>=2.0", "psycopg2-binary==2.9.9"]',
        '',
        '[tool.ruff]',
        'line-length = 120',
        '',
        '[tool.pytest.ini_options]',
        'testpaths = ["tests"]',
      ].join('\n'),
      'uv.lock': '',
    }))
    expect(entry(found, 'python')).toMatchObject({ role: 'language', evidence: 'pyproject.toml' })
    expect(entry(found, 'cpython')).toMatchObject({ version: '3.11' })
    expect(entry(found, 'fastapi')).toMatchObject({ version: '0.110.0', role: 'server-framework' })
    expect(entry(found, 'sqlalchemy')).toMatchObject({ role: 'orm' })
    expect(entry(found, 'postgresql')).toMatchObject({ role: 'dbms' })
    expect(entry(found, 'ruff')).toMatchObject({ role: 'linter' })
    expect(entry(found, 'pytest')).toMatchObject({ role: 'testing' })
    expect(entry(found, 'uv')).toMatchObject({ role: 'package-manager', evidence: 'uv.lock' })
  })

  it('reads Poetry dependencies and prefers a .python-version pin', () => {
    const found = detectTechnologies(workspace({
      'pyproject.toml': [
        '[tool.poetry.dependencies]',
        'python = "^3.12"',
        'django = "5.0.4"',
      ].join('\n'),
      '.python-version': '3.12.2\n',
      'poetry.lock': '',
    }))
    expect(entry(found, 'cpython')).toMatchObject({ version: '3.12.2', evidence: '.python-version' })
    expect(entry(found, 'django')).toMatchObject({ version: '5.0.4' })
    expect(entry(found, 'poetry')).toMatchObject({ role: 'package-manager' })
  })

  it('reads a pyproject that configures no tool at all', () => {
    const found = detectTechnologies(workspace({
      'pyproject.toml': '[project]\nname = "demo"\ndependencies = ["flask==3.0.3"]\n',
    }))
    expect(entry(found, 'flask')).toMatchObject({ version: '3.0.3' })
    expect(entry(found, 'pytest')).toBeUndefined()
  })

  it('lets a Poetry pin and a configured tool refine what the project table declared', () => {
    const found = detectTechnologies(workspace({
      'pyproject.toml': [
        '[project]',
        'dependencies = ["django>=5.0", "ruff"]',
        '',
        '[tool.poetry.dependencies]',
        'django = "5.0.4"',
        '',
        '[tool.ruff]',
        'line-length = 120',
      ].join('\n'),
    }))
    // The exact Poetry pin wins over the range the project table stated, and
    // a tool already declared as a dependency is not recorded twice.
    expect(entry(found, 'django')).toMatchObject({ version: '5.0.4' })
    expect(found.filter(technology => technology.id === 'ruff')).toHaveLength(1)
  })

  it('keeps one entry when two sources name a distribution and neither pins it', () => {
    const found = detectTechnologies(workspace({
      'pyproject.toml': '[project]\ndependencies = ["fastapi>=0.100"]\n\n[tool.poetry.dependencies]\nfastapi = ">=0.100"\n',
      'requirements.txt': 'fastapi\n',
    }))
    expect(found.filter(technology => technology.id === 'fastapi')).toHaveLength(1)
    expect(entry(found, 'fastapi')?.version).toBeUndefined()
  })

  it('lets a requirements pin refine what pyproject left as a range', () => {
    const found = detectTechnologies(workspace({
      'pyproject.toml': '[project]\ndependencies = ["fastapi>=0.100"]\n',
      'requirements.txt': 'fastapi==0.110.0\n',
    }))
    expect(entry(found, 'fastapi')).toMatchObject({ version: '0.110.0' })
  })

  it('reads requirements.txt and falls back to pip', () => {
    const found = detectTechnologies(workspace({ 'requirements.txt': 'flask==3.0.3\npytest\n' }))
    expect(entry(found, 'python')).toMatchObject({ evidence: 'requirements.txt' })
    expect(entry(found, 'flask')).toMatchObject({ version: '3.0.3' })
    expect(entry(found, 'pip')).toMatchObject({ role: 'package-manager' })
  })

  it('does not call the project pip-managed when a richer lockfile is committed', () => {
    const found = detectTechnologies(workspace({ 'requirements.txt': 'flask\n', 'uv.lock': '' }))
    expect(entry(found, 'pip')).toBeUndefined()
    expect(entry(found, 'uv')).toBeDefined()
  })

  it('still proves the language when pyproject.toml cannot be parsed', () => {
    const found = detectTechnologies(workspace({ 'pyproject.toml': '[project\nbroken' }))
    expect(entry(found, 'python')).toBeDefined()
    expect(entry(found, 'cpython')?.version).toBeUndefined()
  })

  it('proves the language from setup.py alone', () => {
    expect(entry(detectTechnologies(workspace({ 'setup.py': 'setup()' })), 'python'))
      .toMatchObject({ evidence: 'setup.py' })
    expect(entry(detectTechnologies(workspace({ '.python-version': '3.11' })), 'python'))
      .toMatchObject({ evidence: '.python-version' })
  })
})

describe('other language detection', () => {
  it('reads the Go toolchain and the modules it requires', () => {
    const found = detectTechnologies(workspace({
      'go.mod': [
        'module example.com/app',
        '',
        'go 1.22',
        '',
        'require (',
        '\tgithub.com/gin-gonic/gin v1.9.1',
        '\tgorm.io/gorm v1.25.9',
        ')',
      ].join('\n'),
    }))
    expect(entry(found, 'go')).toMatchObject({ version: '1.22' })
    expect(entry(found, 'gin')).toMatchObject({ version: '1.9.1', role: 'server-framework' })
    expect(entry(found, 'gorm')).toMatchObject({ role: 'orm' })
  })

  it('reads a Cargo manifest', () => {
    const found = detectTechnologies(workspace({
      'Cargo.toml': [
        '[package]',
        'name = "app"',
        'rust-version = "1.77"',
        '',
        '[dependencies]',
        'axum = "0.7.5"',
        'sqlx = { version = "0.7", features = ["postgres"] }',
      ].join('\n'),
    }))
    expect(entry(found, 'rust')).toMatchObject({ version: '1.77' })
    expect(entry(found, 'axum')).toMatchObject({ version: '0.7.5' })
    expect(entry(found, 'sqlx')).toMatchObject({ role: 'orm' })
  })

  it('still proves Rust when the manifest cannot be parsed', () => {
    expect(entry(detectTechnologies(workspace({ 'Cargo.toml': '[package' })), 'rust')).toBeDefined()
  })

  it('names a build manifest that proves only the language', () => {
    const java = detectTechnologies(workspace({ 'build.gradle': 'plugins { id "java" }' }))
    expect(entry(java, 'java')).toStrictEqual({
      id: 'java', name: 'Java', category: 'backend', role: 'language', evidence: 'build.gradle',
    })
    expect(entry(java, 'spring-boot')).toBeUndefined()
    expect(entry(detectTechnologies(workspace({ Gemfile: 'gem "rack"\n' })), 'rails')).toBeUndefined()
    const php = detectTechnologies(workspace({ 'composer.json': JSON.stringify({ require: { 'monolog/monolog': '^3' } }) }))
    expect(entry(php, 'php')?.version).toBeUndefined()
    expect(entry(php, 'laravel')).toBeUndefined()
  })

  it('reads Java, Ruby and PHP build manifests', () => {
    const java = detectTechnologies(workspace({
      'pom.xml': '<project><properties><java.version>21</java.version></properties><artifactId>spring-boot-starter</artifactId></project>',
    }))
    expect(entry(java, 'java')).toMatchObject({ version: '21' })
    expect(entry(java, 'spring-boot')).toBeDefined()

    const gradle = detectTechnologies(workspace({ 'build.gradle.kts': 'plugins { id("org.springframework.boot") }' }))
    expect(entry(gradle, 'java')).toMatchObject({ evidence: 'build.gradle.kts' })

    const ruby = detectTechnologies(workspace({ Gemfile: 'ruby "3.3.0"\ngem "rails", "~> 7.1"\n' }))
    expect(entry(ruby, 'ruby')).toMatchObject({ version: '3.3.0' })
    expect(entry(ruby, 'rails')).toBeDefined()

    const php = detectTechnologies(workspace({
      'composer.json': JSON.stringify({ require: { php: '8.3.0', 'laravel/framework': '^11.0' } }),
    }))
    expect(entry(php, 'php')).toMatchObject({ version: '8.3.0' })
    expect(entry(php, 'laravel')).toBeDefined()
  })
})

describe('container and schema detection', () => {
  it('reads the data stores a compose file runs', () => {
    const found = detectTechnologies(workspace({
      Dockerfile: 'FROM node:22',
      'docker-compose.yml': 'services:\n  db:\n    image: postgres:16.2\n  cache:\n    image: redis:7\n',
    }))
    expect(entry(found, 'docker')).toMatchObject({ role: 'container' })
    expect(entry(found, 'docker-compose')).toMatchObject({ evidence: 'docker-compose.yml' })
    expect(entry(found, 'postgresql')).toMatchObject({ version: '16.2', evidence: 'docker-compose.yml' })
    expect(entry(found, 'redis')).toBeDefined()
  })

  it('reports no version for an image that states no tag', () => {
    const found = detectTechnologies(workspace({ 'compose.yaml': 'services:\n  db:\n    image: postgres\n' }))
    expect(entry(found, 'postgresql')).toStrictEqual({
      id: 'postgresql', name: 'PostgreSQL', category: 'database', role: 'dbms', evidence: 'compose.yaml',
    })
  })

  it('reads the datasource a Prisma schema declares', () => {
    const found = detectTechnologies(workspace({
      'prisma/schema.prisma': 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
    }))
    expect(entry(found, 'postgresql')).toMatchObject({ evidence: 'prisma/schema.prisma' })
  })

  it('reports no store for a provider it does not recognize', () => {
    expect(detectTechnologies(workspace({ 'prisma/schema.prisma': 'provider = "somethingelse"' }))).toStrictEqual([])
    expect(detectTechnologies(workspace({ 'prisma/schema.prisma': 'datasource db {}' }))).toStrictEqual([])
  })

  it('keeps the detection closest to the code when two sources name one store', () => {
    const found = detectTechnologies(workspace({
      'package.json': JSON.stringify({ dependencies: { pg: '^8.11.5' } }),
      'docker-compose.yml': 'services:\n  db:\n    image: postgres:16\n',
    }))
    const stores = found.filter(technology => technology.id === 'postgresql')
    expect(stores).toHaveLength(1)
    expect(stores[0]).toMatchObject({ evidence: 'package.json', version: '8.11.5' })
  })
})

describe('result ordering', () => {
  it('orders by section and then by role', () => {
    const found = detectTechnologies(workspace({
      'package.json': JSON.stringify({
        dependencies: { react: '18.2.0', express: '4.19.2', pg: '8.11.5' },
        devDependencies: { vite: '5.2.0', eslint: '9.0.0' },
      }),
      'pnpm-lock.yaml': '',
    }))
    expect(found.map(technology => technology.category)).toStrictEqual([...found.map(technology => technology.category)].sort(
      (left, right) => ['frontend', 'backend', 'database', 'devtools'].indexOf(left)
        - ['frontend', 'backend', 'database', 'devtools'].indexOf(right),
    ))
    const frontend = found.filter(technology => technology.category === 'frontend')
    expect(frontend.map(technology => technology.role)).toStrictEqual(['framework', 'bundler'])
  })
})
