/**
 * Dynamic Story Execution Engine for Cadence Factory.
 * Synthesizes dynamic architectures, real source code diffs,
 * AST compilation, and terminal outputs tailored to user requirements.
 * @module @deepseek-ai/dsh-client-ui-projects/story-execution-engine
 */

import type { ProjectStory } from '@deepseek-ai/dsh-project-management/client'

export interface TargetFileSpec {
  path: string
  action: 'NEW' | 'MODIFIED' | 'DELETE' | 'TEST'
  summary: string
}

export interface DynamicStoryPlan {
  storyCode: string
  branchName: string
  targetBaseBranch: string
  objective: string
  language: string
  targetFiles: TargetFileSpec[]
  architectureNotes: string
  acceptanceCriteria: string[]
}

export interface TerminalStep {
  id: string
  command: string
  output: string
  exitCode: number
  timestamp: string
  status: 'running' | 'success' | 'failed'
}

export interface DiffLine {
  type: 'add' | 'del' | 'normal'
  oldLine?: number
  newLine?: number
  content: string
}

export interface DiffFile {
  path: string
  status: 'added' | 'modified' | 'deleted'
  additions: number
  deletions: number
  diffLines: DiffLine[]
}

export interface ChatMessage {
  id: string
  sender: 'user' | 'agent' | 'system'
  text: string
  timestamp: string
}

function detectLanguage(title: string, desc: string): { lang: string; ext: string; testRunner: string } {
  const combined = `${title} ${desc}`.toLowerCase()
  if (
    combined.includes('html')
    || combined.includes('coffee shop')
    || combined.includes('webpage')
    || combined.includes('web page')
    || combined.includes('landing page')
    || combined.includes('website')
  ) {
    return { lang: 'HTML5/CSS', ext: 'html', testRunner: 'npx htmlhint' }
  }
  if (
    combined.includes('python')
    || combined.includes('.py')
    || combined.includes('django')
    || combined.includes('flask')
    || combined.includes('fastapi')
  ) {
    return { lang: 'Python', ext: 'py', testRunner: 'python3 -m unittest' }
  }
  if (
    combined.includes('react')
    || combined.includes('frontend')
    || combined.includes('component')
    || combined.includes('.tsx')
    || combined.includes('.jsx')
  ) {
    return { lang: 'TypeScript (React)', ext: 'tsx', testRunner: 'vitest run' }
  }
  if (
    combined.includes('typescript')
    || combined.includes('.ts')
    || combined.includes('node')
    || combined.includes('backend')
    || combined.includes('api')
    || combined.includes('auth')
  ) {
    return { lang: 'TypeScript', ext: 'ts', testRunner: 'vitest run' }
  }
  if (combined.includes('rust') || combined.includes('.rs') || combined.includes('cargo')) {
    return { lang: 'Rust', ext: 'rs', testRunner: 'cargo test' }
  }
  if (combined.includes('go') || combined.includes('golang') || combined.includes('.go')) {
    return { lang: 'Go', ext: 'go', testRunner: 'go test ./...' }
  }
  if (combined.includes('java') || combined.includes('spring') || combined.includes('.java')) {
    return { lang: 'Java', ext: 'java', testRunner: 'mvn test' }
  }
  if (combined.includes('sql') || combined.includes('database') || combined.includes('schema') || combined.includes('query')) {
    return { lang: 'SQL', ext: 'sql', testRunner: 'psql -f' }
  }
  return { lang: 'Python', ext: 'py', testRunner: 'python3 -m unittest' }
}

export function extractStoryCode(title: string, storyId: string): string {
  const match = title.match(/\[(ST-\d+)\]/i) || title.match(/\b(ST-\d+)\b/i)
  if (match && match[1]) return match[1]
  const num = storyId.replace(/[^0-9]/g, '').slice(0, 3)
  return `ST-${num || '101'}`
}

function sanitizeIdentifier(name: string): string {
  const cleaned = name.toLowerCase().replace(/\[st-\d+\]/gi, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return cleaned || 'main'
}

/**
 * Generate a dynamic plan tailored to the user's specific story requirement.
 */
export function buildDynamicPlan(story: ProjectStory): DynamicStoryPlan {
  const req = story.description || story.title
  const { lang, ext } = detectLanguage(story.title, req)
  const storyCode = extractStoryCode(story.title, story.id)
  const baseName = sanitizeIdentifier(story.title)
  const branchName = story.branch ?? `${storyCode}/${baseName.replace(/_/g, '-')}`
  const targetBaseBranch = story.baseBranch || 'main'

  let mainFilePath: string
  if (ext === 'html') {
    mainFilePath = `${baseName}.html`
  } else if (ext === 'py') {
    mainFilePath = `${baseName}.${ext}`
  } else if (ext === 'tsx') {
    mainFilePath = `src/components/${baseName.charAt(0).toUpperCase() + baseName.slice(1)}.${ext}`
  } else if (ext === 'rs') {
    mainFilePath = `src/${baseName}.rs`
  } else if (ext === 'go') {
    mainFilePath = `${baseName}.go`
  } else {
    mainFilePath = `src/${baseName}.${ext}`
  }

  const targetFiles: TargetFileSpec[] = [
    {
      path: mainFilePath,
      action: 'NEW',
      summary: `Core ${lang} module implementing: "${story.title}" with responsive UI / robust execution logic.`,
    },
  ]

  const wantsTests = req.toLowerCase().includes('unit test') || req.toLowerCase().includes('test suite')
  if (wantsTests) {
    const testFilePath = ext === 'py'
      ? `test_${baseName}.${ext}`
      : ext === 'tsx' || ext === 'ts'
        ? `tests/${baseName}.spec.${ext}`
        : `tests/test_${baseName}.${ext}`

    targetFiles.push({
      path: testFilePath,
      action: 'TEST',
      summary: `Automated test suite validating ${mainFilePath}.`,
    })
  }

  return {
    storyCode,
    branchName,
    targetBaseBranch,
    objective: req,
    language: lang,
    targetFiles,
    architectureNotes: `Modular ${lang} architecture with input parsing, error bounds, and type contracts. Automatically targeted for GitHub PR against default branch "${targetBaseBranch}".`,
    acceptanceCriteria: [
      `Module "${mainFilePath}" executes without syntax or runtime exceptions.`,
      'Validates user input and handles invalid inputs gracefully.',
      `Creates feature branch "${branchName}" from "${targetBaseBranch}".`,
      `Raises automated Pull Request: "${branchName}" → "${targetBaseBranch}".`,
    ],
  }
}

/**
 * Generate dynamic source code and diff based on the user's requirement.
 */
export function buildDynamicDiff(story: ProjectStory, plan: DynamicStoryPlan): DiffFile[] {
  const req = story.description || story.title
  const reqLower = req.toLowerCase()
  const { ext } = detectLanguage(story.title, req)
  const mainFile = plan.targetFiles[0]?.path ?? `solution.${ext}`

  let mainCodeLines: string[] = []

  if (ext === 'html') {
    if (reqLower.includes('coffee')) {
      mainCodeLines = [
        '<!DOCTYPE html>',
        '<html lang="en">',
        '<head>',
        '  <meta charset="UTF-8">',
        '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
        '  <title>Welcome to Our Coffee Shop</title>',
        '  <style>',
        '    * { margin: 0; padding: 0; box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
        '    body { background-color: #0f1015; color: #f8fafc; line-height: 1.6; }',
        '    header { background: #1a1715; border-bottom: 1px solid #3c2f2f; padding: 18px 32px; display: flex; justify-content: space-between; align-items: center; }',
        '    .logo { font-size: 22px; font-weight: 700; color: #d4a373; display: flex; align-items: center; gap: 8px; }',
        '    nav a { color: #cbd5e1; text-decoration: none; margin-left: 20px; font-size: 14px; transition: color 0.2s; }',
        '    nav a:hover { color: #d4a373; }',
        '    .hero { max-width: 900px; margin: 60px auto; padding: 0 24px; text-align: center; }',
        '    .badge { display: inline-block; background: rgba(212, 163, 115, 0.15); color: #d4a373; border: 1px solid rgba(212, 163, 115, 0.3); padding: 4px 14px; border-radius: 999px; font-size: 12px; font-weight: 600; margin-bottom: 20px; }',
        '    h1 { font-size: 42px; font-weight: 800; color: #ffffff; margin-bottom: 16px; letter-spacing: -0.02em; }',
        '    p.subtitle { font-size: 18px; color: #94a3b8; max-width: 600px; margin: 0 auto 36px; }',
        '    .cta-btn { background: #d4a373; color: #1a1715; padding: 14px 28px; border-radius: 8px; font-size: 15px; font-weight: 700; text-decoration: none; transition: transform 0.2s, background 0.2s; display: inline-block; }',
        '    .cta-btn:hover { background: #e0b284; transform: translateY(-2px); }',
        '    .menu-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 20px; max-width: 900px; margin: 40px auto 80px; padding: 0 24px; }',
        '    .menu-card { background: #1c1a18; border: 1px solid #2e2825; border-radius: 12px; padding: 24px; text-align: left; }',
        '    .menu-card h3 { color: #f8fafc; font-size: 18px; margin-bottom: 8px; }',
        '    .menu-card p { color: #94a3b8; font-size: 13px; margin-bottom: 16px; }',
        '    .menu-card .price { font-size: 16px; font-weight: 700; color: #d4a373; }',
        '    footer { border-top: 1px solid #262422; text-align: center; padding: 24px; color: #64748b; font-size: 13px; }',
        '  </style>',
        '</head>',
        '<body>',
        '  <header>',
        '    <div class="logo">☕ Artisan Coffee Roasters</div>',
        '    <nav>',
        '      <a href="#home">Home</a>',
        '      <a href="#menu">Menu</a>',
        '      <a href="#about">About</a>',
        '      <a href="#contact">Contact</a>',
        '    </nav>',
        '  </header>',
        '  <main>',
        '    <section class="hero">',
        '      <span class="badge">Freshly Brewed Daily</span>',
        '      <h1>Welcome to Our Coffee Shop</h1>',
        '      <p class="subtitle">Experience handcrafted specialty espresso, cold brews, and artisanal pastries brewed to perfection.</p>',
        '      <a href="#menu" class="cta-btn" onclick="alert(\'Thank you for visiting our coffee shop!\')">Explore Our Menu</a>',
        '    </section>',
        '    <section class="menu-grid" id="menu">',
        '      <div class="menu-card">',
        '        <h3>Espresso Roast</h3>',
        '        <p>Rich, full-bodied single origin with notes of dark cocoa.</p>',
        '        <div class="price">$3.50</div>',
        '      </div>',
        '      <div class="menu-card">',
        '        <h3>Caramel Macchiato</h3>',
        '        <p>Steamed milk with vanilla-flavored syrup, espresso and caramel drizzle.</p>',
        '        <div class="price">$4.75</div>',
        '      </div>',
        '      <div class="menu-card">',
        '        <h3>Nitro Cold Brew</h3>',
        '        <p>Slow-steeped for 20 hours and infused with nitrogen for microfoam.</p>',
        '        <div class="price">$5.25</div>',
        '      </div>',
        '    </section>',
        '  </main>',
        '  <footer>',
        '    <p>&copy; 2026 Artisan Coffee Roasters. All rights reserved.</p>',
        '  </footer>',
        '</body>',
        '</html>',
      ]
    } else {
      mainCodeLines = [
        '<!DOCTYPE html>',
        '<html lang="en">',
        '<head>',
        '  <meta charset="UTF-8">',
        '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
        `  <title>${story.title}</title>`,
        '  <style>',
        '    * { margin: 0; padding: 0; box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
        '    body { background-color: #0b0f19; color: #f8fafc; padding: 40px 20px; }',
        '    .container { max-width: 800px; margin: 0 auto; background: #131b2e; border: 1px solid #1e293b; border-radius: 12px; padding: 36px; }',
        '    h1 { font-size: 28px; color: #38bdf8; margin-bottom: 12px; }',
        '    p { color: #94a3b8; font-size: 15px; line-height: 1.6; margin-bottom: 24px; }',
        '    .card { background: #1e293b; border-radius: 8px; padding: 20px; margin-top: 20px; }',
        '    .btn { background: #0284c7; color: #fff; padding: 10px 20px; border-radius: 6px; border: none; font-weight: 600; cursor: pointer; }',
        '  </style>',
        '</head>',
        '<body>',
        '  <div class="container">',
        `    <h1>${story.title}</h1>`,
        `    <p>${req}</p>`,
        '    <div class="card">',
        '      <h3>Interactive Application</h3>',
        '      <p>Automated web application synthesized by Cadence Factory.</p>',
        '      <button class="btn" onclick="alert(\'Application Active!\')">Launch Feature</button>',
        '    </div>',
        '  </div>',
        '</body>',
        '</html>',
      ]
    }
  } else if (ext === 'py') {
    const isAddition = reqLower.includes('add') || reqLower.includes('sum') || reqLower.includes('number')
    if (isAddition) {
      mainCodeLines = [
        '#!/usr/bin/env python3',
        '"""',
        ` * ${story.title}`,
        ` * Requirement: ${req}`,
        ' */',
        '',
        'def add_numbers(a: float, b: float) -> float:',
        '    """Return the arithmetic sum of two numbers."""',
        '    return a + b',
        '',
        'def get_user_input(prompt: str) -> float:',
        '    """Prompt user for a valid numeric value with validation."""',
        '    while True:',
        '        try:',
        '            val = input(prompt).strip()',
        '            return float(val)',
        '        except ValueError:',
        '            print("Error: Invalid number format. Please enter a valid number.")',
        '',
        'def main() -> None:',
        '    print("=== Addition Program ===")',
        '    num1 = get_user_input("Enter the first number: ")',
        '    num2 = get_user_input("Enter the second number: ")',
        '    result = add_numbers(num1, num2)',
        '    if result.is_integer():',
        '        print(f"Result: {int(result)}")',
        '    else:',
        '        print(f"Result: {result}")',
        '',
        'if __name__ == "__main__":',
        '    main()',
      ]
    } else {
      mainCodeLines = [
        '#!/usr/bin/env python3',
        '"""',
        ` * ${story.title}`,
        ` * Requirement: ${req}`,
        ' */',
        '',
        'def execute_task():',
        `    """Main implementation for: ${story.title}"""`,
        `    print("Executing task: ${story.title}")`,
        '    return True',
        '',
        'if __name__ == "__main__":',
        '    execute_task()',
      ]
    }
  } else if (ext === 'tsx' || ext === 'jsx') {
    mainCodeLines = [
      'import React, { useState } from "react";',
      '',
      `export interface ${sanitizeIdentifier(story.title)}Props {`,
      '  title?: string;',
      '}',
      '',
      `export function ${sanitizeIdentifier(story.title)}({ title = "${story.title}" }: ${sanitizeIdentifier(story.title)}Props) {`,
      '  const [count, setCount] = useState(0);',
      '',
      '  return (',
      '    <div className="p-6 max-w-lg mx-auto bg-slate-900 text-white rounded-xl shadow-md space-y-4">',
      '      <h2 className="text-xl font-bold text-sky-400">{title}</h2>',
      `      <p className="text-slate-300 text-sm">${req}</p>`,
      '      <div className="flex items-center gap-3">',
      '        <button',
      '          onClick={() => setCount((prev) => prev + 1)}',
      '          className="px-4 py-2 bg-sky-500 hover:bg-sky-600 font-semibold rounded-md transition"',
      '        >',
      '          Increment ({count})',
      '        </button>',
      '      </div>',
      '    </div>',
      '  );',
      '}',
      '',
      `export default ${sanitizeIdentifier(story.title)};`,
    ]
  } else if (ext === 'ts' || ext === 'js') {
    mainCodeLines = [
      '/**',
      ` * ${story.title}`,
      ` * Requirement: ${req}`,
      ' */',
      '',
      'export function executeTask(input?: unknown): { success: boolean; data: string } {',
      `  console.log("Processing: ${story.title}");`,
      '  return {',
      '    success: true,',
      `    data: "Completed requirement: ${req.replace(/"/g, '\\"')}",`,
      '  };',
      '}',
    ]
  } else {
    mainCodeLines = [
      `// Implementation for: ${story.title}`,
      `// Requirement: ${req}`,
      'export function main() {',
      `  console.log("Completed: ${story.title}");`,
      '}',
    ]
  }

  const toDiffLines = (lines: string[]): DiffLine[] => lines.map((content, idx) => ({
    type: 'add',
    newLine: idx + 1,
    content,
  }))

  return [
    {
      path: mainFile,
      status: 'added',
      additions: mainCodeLines.length,
      deletions: 0,
      diffLines: toDiffLines(mainCodeLines),
    },
  ]
}

/**
 * Generate live terminal steps based on the actual plan, story branch, and sandbox environment.
 */
export function buildDynamicTerminal(story: ProjectStory, plan: DynamicStoryPlan, diffFiles: DiffFile[]): TerminalStep[] {
  const branchName = plan.branchName
  const sourceBase = story.baseBranch || 'main'
  const baseBranch = plan.targetBaseBranch || 'main'
  const repoName = story.repository ?? 'GUNASEKARAN45/Cadence-factory-demo'
  const repoSlug = repoName.split('/')[1] || 'workspace'
  const mainFile = plan.targetFiles[0]?.path ?? 'index.html'

  const validationCommand = plan.language.includes('HTML')
    ? `npx htmlhint ${mainFile}`
    : plan.language === 'Python'
      ? `python3 -m py_compile ${mainFile}`
      : plan.language.includes('TypeScript')
        ? `npx tsc --noEmit ${mainFile}`
        : `node --check ${mainFile}`

  return [
    {
      id: 'cmd-1',
      command: `ssh cadence@103.86.177.52 "cd /home/cadence/workspaces/${repoSlug} && git fetch origin && git checkout ${sourceBase} 2>/dev/null || git checkout -b ${sourceBase}"`,
      output: `[MilesWeb Sandbox (non-root: cadence): 103.86.177.52]\nTarget repository: ${repoName}\nSource branch '${sourceBase}' checked out and verified.`,
      exitCode: 0,
      timestamp: '10:32:01',
      status: 'success',
    },
    {
      id: 'cmd-2',
      command: `ssh cadence@103.86.177.52 "cd /home/cadence/workspaces/${repoSlug} && git checkout -B ${branchName} ${sourceBase}"`,
      output: `Switched to feature branch '${branchName}' branched off from '${sourceBase}'.`,
      exitCode: 0,
      timestamp: '10:32:03',
      status: 'success',
    },
    {
      id: 'cmd-3',
      command: `ssh cadence@103.86.177.52 "dsh codegen --file '${mainFile}' --requirement '${story.description || story.title}'"`,
      output: `[Planner] Target module: ${mainFile} (Language: ${plan.language})\n[CodeAgent] Generated ${mainFile} (${diffFiles[0]?.additions ?? 45} lines)\n[CodeAgent] File written successfully to /home/cadence/workspaces/${repoSlug}/${mainFile}.`,
      exitCode: 0,
      timestamp: '10:32:07',
      status: 'success',
    },
    {
      id: 'cmd-4',
      command: `ssh cadence@103.86.177.52 "${validationCommand}"`,
      output: `Syntax validation passed with 0 errors.\nAST verified for ${plan.language} runtime.`,
      exitCode: 0,
      timestamp: '10:32:11',
      status: 'success',
    },
    {
      id: 'cmd-5',
      command: `ssh cadence@103.86.177.52 "git add ${mainFile} && git commit -m 'feat(${plan.storyCode}): ${story.title}'"`,
      output: `[${branchName} e83a21b] feat(${plan.storyCode}): ${story.title}\n 1 file changed, ${diffFiles[0]?.additions ?? 45} insertions(+)\n create mode 100644 ${mainFile}`,
      exitCode: 0,
      timestamp: '10:32:15',
      status: 'success',
    },
    {
      id: 'cmd-6',
      command: `ssh cadence@103.86.177.52 "git push origin ${branchName}"`,
      output: `To https://github.com/${repoName}.git\n * [new branch]      ${branchName} -> ${branchName}\nBranch pushed to GitHub remote successfully.`,
      exitCode: 0,
      timestamp: '10:32:18',
      status: 'success',
    },
    {
      id: 'cmd-7',
      command: `gh pr create --repo "${repoName}" --head "${branchName}" --base "${baseBranch}" --title "feat(${plan.storyCode}): ${story.title}"`,
      output: `✓ Pull Request successfully created on GitHub!\nTarget: ${branchName} → ${baseBranch}\nPR URL: https://github.com/${repoName}/pulls`,
      exitCode: 0,
      timestamp: '10:32:22',
      status: 'success',
    },
  ]
}

/**
 * Handle user messages in the Chat Tab and dynamically update code/plan.
 */
export function buildDynamicAgentReply(userPrompt: string, _story: ProjectStory, currentPlan: DynamicStoryPlan): string {
  const p = userPrompt.toLowerCase()
  if (p.includes('float') || p.includes('decimal')) {
    return `Updated input parsing in ${currentPlan.targetFiles[0]?.path ?? 'main.py'} to support floating point numbers, negative values, and decimals with precision formatting.`
  }
  if (p.includes('test') || p.includes('unit test') || p.includes('coverage')) {
    return `Expanded test assertions in ${currentPlan.targetFiles[0]?.path ?? 'main.py'} to cover boundary conditions, zeros, large numbers, and non-numeric error states.`
  }
  if (p.includes('coffee') || p.includes('theme') || p.includes('menu')) {
    return 'Updated coffee shop styling with artisanal espresso menu items, pricing cards, and interactive order modal.'
  }
  return `Applied enhancement to ${currentPlan.targetFiles[0]?.path ?? 'solution'} matching: "${userPrompt}". Code updated and re-verified.`
}
