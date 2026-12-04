const RESUME_OUTLINE = 'Use a single column and start with # Full Name. Put each supplied contact field on a separate line directly below the name in the document body. Spell out supplied profile and project URLs or attach them as Markdown links. List recent experience first. Use ### Job Title, followed by separate Company | Location and Month Year - Month Year lines, then concise achievement bullets. Keep dates consistent. Use plain text and standard bullets. Omit tables, images, skill bars, decorative rules, and unsupplied personal details. Use only facts and metrics provided by the candidate. If information is missing, omit it or use clearly marked placeholders for a blank template.'

export const RESUME_SECTIONS = ['SUMMARY', 'SKILLS', 'WORK EXPERIENCE', 'EDUCATION', 'CERTIFICATIONS', 'PROJECTS'] as const

interface ResumeLayout {
  label: string
  heading: string
  accent: string
  titleSize: number
  order: readonly (typeof RESUME_SECTIONS[number])[]
  serif?: boolean
  centeredTitle?: boolean
  sectionRule?: boolean
}

export const RESUME_LAYOUTS = {
  resume: {
    label: 'ATS Resume', heading: '111111', accent: '111111', titleSize: 18,
    order: RESUME_SECTIONS,
  },
  'resume-modern': {
    label: 'Modern Résumé', heading: '19464D', accent: '367B78', titleSize: 24, sectionRule: true,
    order: ['SUMMARY', 'WORK EXPERIENCE', 'SKILLS', 'PROJECTS', 'EDUCATION', 'CERTIFICATIONS'],
  },
  'resume-executive': {
    label: 'Executive Résumé', heading: '222E43', accent: '222E43', titleSize: 25, serif: true, centeredTitle: true,
    order: ['SUMMARY', 'WORK EXPERIENCE', 'EDUCATION', 'CERTIFICATIONS', 'SKILLS', 'PROJECTS'],
  },
  'resume-skills': {
    label: 'Skills-first Résumé', heading: '3D4164', accent: '525A84', titleSize: 22,
    order: ['SUMMARY', 'SKILLS', 'PROJECTS', 'WORK EXPERIENCE', 'CERTIFICATIONS', 'EDUCATION'],
  },
  'resume-graduate': {
    label: 'Graduate Résumé', heading: '61462C', accent: '85603A', titleSize: 23, sectionRule: true,
    order: ['SUMMARY', 'EDUCATION', 'PROJECTS', 'SKILLS', 'WORK EXPERIENCE', 'CERTIFICATIONS'],
  },
} satisfies Record<string, ResumeLayout>

export type ResumeTemplate = keyof typeof RESUME_LAYOUTS

export function resumeLayout(template: string): ResumeLayout | undefined {
  return Object.prototype.hasOwnProperty.call(RESUME_LAYOUTS, template) ? RESUME_LAYOUTS[template as ResumeTemplate] : undefined
}

export const RESUME_TEMPLATES = Object.keys(RESUME_LAYOUTS) as ResumeTemplate[]

function resumeTemplate(key: ResumeTemplate) {
  const { label, heading, accent, titleSize, order } = RESUME_LAYOUTS[key]
  return { label, heading, accent, titleSize, tableHeader: 'FFFFFF', outline: `${RESUME_OUTLINE} Use these standard section headings when applicable, in order: ${order.join(', ')}.` }
}

export const DOCUMENT_TEMPLATES = {
  professional: {
    label: 'Professional',
    outline: 'Use a short summary, clearly named sections, and recommendations or next steps if relevant.',
    heading: '1F3A5F', accent: 'C2410C', tableHeader: 'E8EEF7', titleSize: 26,
  },
  minimal: {
    label: 'Minimal',
    outline: 'Use a title and only the headings needed to organize the material. Go straight to the content and omit a separate summary unless requested.',
    heading: '27272A', accent: '71717A', tableHeader: 'F4F4F5', titleSize: 22,
  },
  technical: {
    label: 'Technical',
    outline: 'When relevant, organize as overview, requirements, implementation, and verification. Use numbered steps, tables for parameters, and fenced blocks for code.',
    heading: '134E4A', accent: '0F766E', tableHeader: 'E6F4F0', titleSize: 25,
  },
  resume: resumeTemplate('resume'),
  'resume-modern': resumeTemplate('resume-modern'),
  'resume-executive': resumeTemplate('resume-executive'),
  'resume-skills': resumeTemplate('resume-skills'),
  'resume-graduate': resumeTemplate('resume-graduate'),
} as const

export type DocumentTemplate = keyof typeof DOCUMENT_TEMPLATES

export function normalizeDocumentTemplate(value: unknown): DocumentTemplate {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(DOCUMENT_TEMPLATES, value)
    ? value as DocumentTemplate
    : 'professional'
}

export function templateForPrompt(prompt: string, fallback: DocumentTemplate): DocumentTemplate {
  const style = /\b(modern|executive|skills[- ]first|graduate)\s+(?:r[eé]sum[eé](?![\p{L}])|cv\b)/iu.exec(prompt)?.[1]
  const layoutChoice = /\b(?:use|using|with|in|template\s*:)\s*(?:the\s+)?(modern|executive|skills[- ]first|graduate)\s*(?:template\b|$)/iu.exec(prompt)?.[1]
  const requestedLayout = style ?? (mentionsResume(prompt) ? layoutChoice : undefined)
  const resumeChoice = RESUME_TEMPLATES.find(key => key === `resume-${requestedLayout?.toLowerCase().replace(/[- ]first$/, '')}`)
  if (resumeChoice) return resumeChoice
  const match = /\b(?:use|using|with|in)\s+(?:(?:the|an?)\s+)?(professional|minimal|technical|(?:ats\s+)?r[eé]sum[eé])\s+template\b|\btemplate\s*:\s*(professional|minimal|technical|(?:ats\s+)?r[eé]sum[eé])(?![\p{L}])/iu.exec(prompt)
  if (match) {
    const name = (match[1] ?? match[2]).toLowerCase()
    return /r[eé]sum[eé]/u.test(name) ? 'resume' : normalizeDocumentTemplate(name)
  }
  return mentionsResume(prompt) ? 'resume' : fallback
}

export function mentionsResume(prompt: string): boolean {
  return /\b(?:r[eé]sum[eé](?![\p{L}])|cv\b)/iu.test(prompt) && !/\b(?:resume|résumé)[ -]+(?:writing|tips|guide|advice|bullets?|summary|section|headline|feedback|review)\b/iu.test(prompt)
}

export function requestsNewResume(prompt: string): boolean {
  return /\b(?:create|generate|make|build|prepare|draft|write|design|give)\s+(?:(?:me|an?|the|my|new|professional|modern|executive|skills[- ]first|graduate|ats(?:[- ](?:friendly|optimized|safe))?|updated)\s+){0,6}(?:r[eé]sum[eé](?![\p{L}])|cv\b)(?!\s+(?:bullets?|summary|tips|advice|section|headline|feedback|review|guide)\b)/iu.test(prompt)
}

export function documentTemplateInstruction(template: DocumentTemplate): string {
  return `Document template: ${DOCUMENT_TEMPLATES[template].label}. ${DOCUMENT_TEMPLATES[template].outline} Follow any specific structure requested by the user.`
}
