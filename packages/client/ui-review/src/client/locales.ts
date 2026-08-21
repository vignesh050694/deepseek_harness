/** Locale keys for the adversarial review plugin. */
export type ReviewKey =
  | 'view.review'
  | 'review.title'
  | 'review.run'
  | 'review.running'
  | 'review.status.notStarted'
  | 'review.status.inProgress'
  | 'review.status.completed'
  | 'review.status.failed'
  | 'review.status.timeout'
  | 'review.status.label'
  | 'review.verdict.label'
  | 'review.verdict.pass'
  | 'review.verdict.changesRequested'
  | 'review.empty'
  | 'review.summary.label'
  | 'review.summary.clean'
  | 'review.category.bug'
  | 'review.category.security'
  | 'review.category.design'
  | 'review.category.test'
  | 'review.category.quality'
  | 'review.severity.blocker'
  | 'review.severity.critical'
  | 'review.severity.major'
  | 'review.severity.minor'
  | 'review.finding.recommendation'
  | 'review.finding.wholeFile'
  | 'review.finding.note'
  | 'review.progress.preparing'
  | 'review.progress.thinking'
  | 'review.progress.examining'
  | 'review.progress.filesExamined'
  | 'review.action.fixWithAgent'
  | 'review.action.sending'
  | 'review.action.acknowledge'
  | 'review.action.fixed'
  | 'review.action.ignore'
  | 'review.action.reopen'
  | 'review.state.open'
  | 'review.state.acknowledged'
  | 'review.state.fixed'
  | 'review.state.ignored'
  | 'review.history.label'
  | 'review.history.count'
  | 'review.error.noReviewer'
  | 'review.error.alreadyRunning'
  | 'review.error.nothingToReview'
  | 'review.error.sessionNotFound'
  | 'review.error.generic'
  | 'review.error.noConversation'
  | 'review.sentToAgent'

/** Namespace this package's dictionaries register under. */
export const NS = 'review' as const

/** English dictionary. */
export const en: Record<ReviewKey, string> = {
  'view.review': 'Review',
  'review.title': 'Adversarial Review',
  'review.run': 'Run Review',
  'review.running': 'Reviewing…',
  'review.status.notStarted': 'Not started',
  'review.status.inProgress': 'In progress',
  'review.status.completed': 'Completed',
  'review.status.failed': 'Failed',
  'review.status.timeout': 'Timed out',
  'review.status.label': 'Status',
  'review.verdict.label': 'Verdict',
  'review.verdict.pass': 'PASS',
  'review.verdict.changesRequested': 'CHANGES REQUESTED',
  'review.empty': 'No review yet. Trigger an adversarial review to get feedback.',
  'review.summary.label': 'Summary',
  'review.summary.clean': 'The reviewer found nothing to report.',
  'review.category.bug': 'bugs',
  'review.category.security': 'vulnerabilities',
  'review.category.design': 'design issues',
  'review.category.test': 'test gaps',
  'review.category.quality': 'code smells',
  'review.severity.blocker': 'Blocker',
  'review.severity.critical': 'Critical',
  'review.severity.major': 'Major',
  'review.severity.minor': 'Minor',
  'review.finding.recommendation': 'Recommendation',
  'review.finding.wholeFile': 'whole file',
  'review.finding.note': 'Note',
  'review.progress.preparing': 'Starting the reviewer…',
  'review.progress.thinking': 'The reviewer is deciding what to look at…',
  'review.progress.examining': 'Examining',
  'review.progress.filesExamined': '{count} files read',
  'review.action.fixWithAgent': 'Fix with Agent',
  'review.action.sending': 'Sending…',
  'review.action.acknowledge': 'Acknowledge',
  'review.action.fixed': 'Mark fixed',
  'review.action.ignore': 'Ignore',
  'review.action.reopen': 'Reopen',
  'review.state.open': 'Open',
  'review.state.acknowledged': 'Acknowledged',
  'review.state.fixed': 'Fixed',
  'review.state.ignored': 'Ignored',
  'review.history.label': 'History',
  'review.history.count': '{count} reviews completed',
  'review.error.noReviewer': 'No reviewer is configured for this deployment.',
  'review.error.alreadyRunning': 'A review is already running for this session.',
  'review.error.nothingToReview': 'This session changed no files, so there is nothing to review.',
  'review.error.sessionNotFound': 'This session is no longer available.',
  'review.error.generic': 'The review could not be started.',
  'review.error.noConversation': 'This session cannot accept a prompt right now.',
  'review.sentToAgent': 'Sent to the coding agent to fix.',
}
