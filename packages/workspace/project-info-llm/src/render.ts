/**
 * The one model request an analysis makes: the manifests it carries, the
 * instruction that shapes the answer, and the reading of that answer back
 * into project info's own technology vocabulary.
 * @module @deepseek-ai/dsh-project-info-llm/render
 */

import { z } from 'zod'
import { CATEGORY_ORDER, ROLE_ORDER, orderTechnologies } from '@deepseek-ai/dsh-project-info'
import type { ProjectTechCategory, ProjectTechRole, ProjectTechnology } from '@deepseek-ai/dsh-project-info/types'

/**
 * Verbatim system prompt of the analysis request. It states the closed
 * category and role vocabularies because an answer outside them is discarded,
 * and it states the evidence rule because an entry whose evidence names a file
 * the request never carried is discarded too — a surface renders every entry
 * with the file that proves it, and a technology asserted without one is a
 * guess.
 */
export const ANALYZER_SYSTEM_PROMPT = `You are identifying the technology stack of a software project from its manifest files.

Answer with one JSON object and nothing else — no prose, no Markdown fence:

{"technologies": [{"id": "react", "name": "React", "category": "frontend", "role": "ui-library", "version": "18.2.0", "evidence": "frontend/package.json"}]}

Every field is required except "version".

- "id": lowercase slug, unique in the answer.
- "name": the technology's own spelling ("PostgreSQL", "FastAPI").
- "category": exactly one of ${CATEGORY_ORDER.join(', ')}.
- "role": exactly one of ${ROLE_ORDER.join(', ')}.
- "version": only when a manifest states one; normalize a range to its number ("^18.2.0" is "18.2.0"). Omit it for a range with a ceiling, a tag, a workspace protocol, or a URL.
- "evidence": the exact path, as given below, of the file that proves this entry.

Rules:
- Report only what the provided files show. Never infer a framework, a database, or a deployment target from a directory name or a dependency you were not shown.
- Report a technology once, under the category and role that describe what it does in this project.
- Report the technologies that describe the project: its languages, runtimes, frameworks, UI libraries, data stores, and the tools its own development requires. Leave out transitive dependencies and one-off utilities.`

/** One manifest as the request carries it. */
export interface AnalyzedFile {
  /** Workspace-relative path, which is also the evidence value an entry must name. */
  readonly path: string
  /** File content, already truncated to the reader's per-file ceiling. */
  readonly content: string
}

/** The request text, and which manifests reached it. */
export interface AnalyzerInput {
  /** The single user message's text. */
  readonly text: string
  /**
   * Paths whose content the text carries, which are exactly the evidence
   * values an answer's entries may name. A file left out by the budget is
   * absent here, so an entry claiming it is discarded rather than shown with
   * evidence the model never read.
   */
  readonly paths: readonly string[]
}

/** Byte length of one string as the budget counts it. */
function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

/**
 * Build the request's single user message.
 *
 * Files are framed in walk order until the budget runs out, and a file that
 * does not fit whole is left out rather than cut: a half-read `package.json`
 * is not valid JSON, and a model asked to name what a truncated manifest
 * declares reports the dependencies it happened to see as the whole set.
 * @param input - Workspace path, the manifests read, and the byte budget.
 * @returns the request text and the paths it carries.
 */
export function buildAnalyzerInput(input: {
  workspacePath: string
  files: readonly AnalyzedFile[]
  maxInputBytes: number
}): AnalyzerInput {
  const header = `Project directory: ${input.workspacePath}\nManifest files: ${String(input.files.length)}\n`
  let used = byteLength(header)
  const sections: string[] = []
  const paths: string[] = []
  for (const file of input.files) {
    const section = `\n## ${file.path}\n\n${file.content.trimEnd()}\n`
    const cost = byteLength(section)
    if (used + cost > input.maxInputBytes) continue
    used += cost
    sections.push(section)
    paths.push(file.path)
  }
  return { text: `${header}${sections.join('')}`, paths }
}

/**
 * The answer's outer object. Its entries stay `unknown` here and are
 * validated one at a time: an entry naming a category the vocabulary does not
 * have is that entry's defect, and discarding the whole stack over it would
 * leave the surface with nothing when the rest of the answer is sound.
 */
const AnswerSchema = z.object({ technologies: z.array(z.unknown()).max(200) })

/** One entry of the answer, in project info's own vocabulary. */
const EntrySchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(64),
  category: z.enum(CATEGORY_ORDER as readonly [ProjectTechCategory, ...ProjectTechCategory[]]),
  role: z.enum(ROLE_ORDER as readonly [ProjectTechRole, ...ProjectTechRole[]]),
  version: z.string().trim().min(1).max(64).optional(),
  evidence: z.string().trim().min(1),
})

/**
 * The JSON body of an answer that arrived wrapped in a Markdown fence or with
 * a sentence before it. Models are asked for bare JSON and usually send it;
 * recovering the object rather than refusing the run is the difference
 * between a stack and an error message the reader can do nothing about.
 * @param text - The model's raw output.
 * @returns the JSON text, or undefined when the output holds no object.
 */
export function extractJsonObject(text: string): string | undefined {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  return start === -1 || end <= start ? undefined : text.slice(start, end + 1)
}

/**
 * Read an answer back into project info's technology vocabulary.
 *
 * An entry is kept only when it is in project info's own vocabulary and its
 * evidence names a file this request actually carried: the surface renders that path as the proof of the detection, and a
 * path invented by the model would send a reader to a file that does not
 * exist. Entries are deduplicated by id and ordered exactly as manifest
 * detection's are.
 * @param text - The model's raw output.
 * @param evidencePaths - Paths the request carried, which are the only ones an entry may name.
 * @returns the technologies the answer proves.
 * @throws when the output holds no JSON object, or one that is not the asked-for answer. An
 * unusable entry inside a well-formed answer is discarded rather than thrown over.
 */
export function parseAnalyzerAnswer(text: string, evidencePaths: ReadonlySet<string>): ProjectTechnology[] {
  const json = extractJsonObject(text)
  if (json === undefined) throw new Error('project-info-llm: the analyzer answered with no JSON object')
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (error) {
    // `JSON.parse` throws a SyntaxError, whose string form names both the
    // failure and where in the text it is.
    throw new Error(`project-info-llm: the analyzer's answer is not valid JSON: ${String(error)}`)
  }
  const answer = AnswerSchema.safeParse(parsed)
  if (!answer.success) {
    throw new Error(`project-info-llm: the analyzer's answer does not match the asked-for JSON: ${answer.error.message}`)
  }
  const kept: ProjectTechnology[] = []
  for (const candidate of answer.data.technologies) {
    const entry = EntrySchema.safeParse(candidate)
    if (!entry.success || !evidencePaths.has(entry.data.evidence)) continue
    kept.push({
      id: entry.data.id.toLowerCase(),
      name: entry.data.name,
      category: entry.data.category,
      role: entry.data.role,
      ...entry.data.version === undefined ? {} : { version: entry.data.version },
      evidence: entry.data.evidence,
    })
  }
  return orderTechnologies(kept)
}
