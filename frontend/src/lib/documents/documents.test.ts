// @vitest-environment node
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import * as docx from 'docx'
import { jsPDF } from 'jspdf'
import { buildDocxDocument } from './docx'
import { buildPdfDocument, toPdfText } from './pdf'
import { cleanMarkdown, parseDocument, toMarkdownFile } from './parse'
import { documentTemplateInstruction, requestsNewResume, templateForPrompt } from './templates'
import { splitDocumentReply } from './summary'

const SAMPLE = [
  "Sure! Here is the report you asked for:",
  '',
  '# Quarterly report',
  '',
  'This covers **uptime** and [the status page](https://example.com/status).',
  '',
  '## Results',
  '',
  '- First point',
  '  - Nested point',
  '- Second point',
  '',
  '1. Step one',
  '2. Step two',
  '',
  '| Service | Uptime |',
  '| :--- | ---: |',
  '| API | 99.9% |',
  '| Web | 99.5% |',
  '',
  '### Script',
  '',
  '```python',
  'print("hello")',
  '```',
  '',
  '---',
  '',
  'Let me know if you would like changes!',
].join('\n')

describe('generated file chat summaries', () => {
  it('keeps the short summary out of the file body', () => {
    expect(splitDocumentReply('**Chat summary:** Two steps for new teammates.\n\n# Onboarding\n\n1. Get access\n2. Set up the environment')).toEqual({
      summary: 'Two steps for new teammates.',
      body: '# Onboarding\n\n1. Get access\n2. Set up the environment',
    })
  })

  it('uses prose or table metadata for unmarked replies', () => {
    expect(splitDocumentReply(SAMPLE).summary).toBe('This covers uptime and the status page.')
    expect(splitDocumentReply('| Task | Owner |\n| --- | --- |\n| Setup | IT |').summary)
      .toBe('Includes 1 data row with columns for Task, Owner.')
    expect(splitDocumentReply('Chat summary: A file without a body.').body).toBe('')
  })
})

describe('cleaning a reply before it becomes a file', () => {
  it('drops the chat lead-in, the closing offer and the divider', () => {
    const cleaned = cleanMarkdown(SAMPLE)
    expect(cleaned.startsWith('# Quarterly report')).toBe(true)
    expect(cleaned).not.toContain('Sure!')
    expect(cleaned).not.toContain('Let me know')
    expect(cleaned.trimEnd().endsWith('```')).toBe(true)
  })

  it('unwraps a reply that is one big markdown code fence, but leaves real code alone', () => {
    expect(cleanMarkdown('```markdown\n# Title\n\nBody\n```')).toBe('# Title\n\nBody')
    expect(cleanMarkdown('```python\nprint(1)\n```')).toBe('```python\nprint(1)\n```')
  })

  it('keeps a first line that is real content', () => {
    expect(cleanMarkdown('Here are the facts.\n\nNo headings follow.')).toContain('Here are the facts.')
  })

  it('saves a markdown file that ends with exactly one newline', () => {
    const file = toMarkdownFile(SAMPLE)
    expect(file.endsWith('```\n')).toBe(true)
    expect(file.endsWith('\n\n')).toBe(false)
    expect(toMarkdownFile('   ')).toBe('')
  })
})

describe('parsing a reply into a document', () => {
  it('preserves authored closing text and Markdown hard breaks in an edited draft', () => {
    const body = '# Letter\n\nFirst line  \nSecond line\n\nLet me know when your account is ready.'
    const [paragraph, closing] = parseDocument(body, 'draft').blocks
    expect(paragraph.type === 'paragraph' && paragraph.inlines.some(item => item.br)).toBe(true)
    expect(closing).toMatchObject({ type: 'paragraph', inlines: [{ text: 'Let me know when your account is ready.' }] })
  })

  it('takes the # line as the title and promotes the headings under it', () => {
    const parsed = parseDocument(SAMPLE)
    expect(parsed.title).toBe('Quarterly report')
    const headings = parsed.blocks.filter(block => block.type === 'heading')
    expect(headings.map(block => block.type === 'heading' && block.level)).toEqual([1, 2])
  })

  it('finds lists, a table with alignment, and code', () => {
    const { blocks } = parseDocument(SAMPLE)
    const table = blocks.find(block => block.type === 'table')
    expect(table?.type === 'table' && table.align).toEqual(['left', 'right'])
    expect(table?.type === 'table' && table.rows).toHaveLength(2)
    const lists = blocks.filter(block => block.type === 'list')
    expect(lists.map(block => block.type === 'list' && block.ordered)).toEqual([false, true])
    expect(blocks.some(block => block.type === 'code' && block.lang === 'python')).toBe(true)
  })

  it('renders bold and links as styles, not as symbols', () => {
    const paragraph = parseDocument('# T\n\nA **bold** [link](https://example.com).').blocks[0]
    expect(paragraph.type === 'paragraph' && paragraph.inlines.some(item => item.bold && item.text === 'bold')).toBe(true)
    expect(paragraph.type === 'paragraph' && paragraph.inlines.some(item => item.link === 'https://example.com')).toBe(true)
  })

  it('does not invent a title when the reply has no # line', () => {
    expect(parseDocument('## Only a section\n\nText').title).toBeNull()
  })
})

describe('Word export', () => {
  async function wordFiles() {
    const buffer = await docx.Packer.toBuffer(buildDocxDocument(docx, parseDocument(SAMPLE), 'Chat title'))
    const zip = await JSZip.loadAsync(buffer)
    const body = await zip.file('word/document.xml')!.async('string')
    const footer = await zip.file('word/footer1.xml')!.async('string')
    return { body, footer }
  }

  it('uses real Title and Heading styles, a table, lists and a hyperlink', async () => {
    const { body } = await wordFiles()
    expect(body).toContain('w:val="Title"')
    expect(body).toContain('w:val="Heading1"')
    expect(body).toContain('w:val="Heading2"')
    expect(body).toContain('<w:tbl>')
    expect(body).toContain('<w:tblHeader/>')
    expect(body).toContain('<w:numPr>')
    expect(body).toContain('<w:hyperlink')
  })

  it('has no Markdown symbols in the visible text', async () => {
    const { body } = await wordFiles()
    const text = body.replace(/<[^>]+>/g, '')
    for (const symbol of ['**', '## ', '```', '| ---']) expect(text).not.toContain(symbol)
    expect(text).not.toContain('Sure!')
  })

  it('puts page numbers in the footer', async () => {
    expect((await wordFiles()).footer).toContain('PAGE')
  })
})

describe('PDF export', () => {
  it('makes a PDF and starts a new page when the content is long', () => {
    const short = buildPdfDocument(jsPDF, SAMPLE, 'Chat title')
    expect(short.output('arraybuffer').byteLength).toBeGreaterThan(1000)
    expect(short.getNumberOfPages()).toBe(1)
    const long = buildPdfDocument(jsPDF, `# Long\n\n${Array.from({ length: 120 }, (_, i) => `Paragraph ${i} with some text.`).join('\n\n')}`)
    expect(long.getNumberOfPages()).toBeGreaterThan(1)
  })

  it('maps symbols the PDF fonts cannot draw and counts letters it must drop', () => {
    const arrow = String.fromCodePoint(0x2192)
    const rocket = String.fromCodePoint(0x1f680)
    const tamil = String.fromCodePoint(0x0bb5)
    expect(toPdfText(`a ${arrow} b ${rocket}`).text).toBe('a -> b ')
    expect(toPdfText('Café – “quoted”').text).toBe('Café – “quoted”')
    expect(toPdfText(`x${tamil}`)).toEqual({ text: 'x?', lostLetters: 1 })
  })
})

it('applies the requested template to PDF and Word and sends its outline to the model', async () => {
  const technical = templateForPrompt('Create a PDF using the Technical template', 'professional')
  expect(technical).toBe('technical')
  expect(documentTemplateInstruction(technical)).toContain('requirements, implementation, and verification')
  expect(templateForPrompt('Create a PDF', 'minimal')).toBe('minimal')

  class InspectablePdf extends jsPDF {
    constructor() { super({ unit: 'pt', format: 'a4', compress: false }) }
  }
  const professionalPdf = buildPdfDocument(InspectablePdf, SAMPLE, '', 'professional').output()
  const minimalPdf = buildPdfDocument(InspectablePdf, SAMPLE, '', 'minimal').output()
  expect(professionalPdf).toContain(' 26 Tf')
  expect(minimalPdf).toContain(' 22 Tf')
  expect(minimalPdf).not.toContain(' 26 Tf')

  const technicalWord = await docx.Packer.toBuffer(buildDocxDocument(docx, parseDocument(SAMPLE), '', technical))
  const minimalWord = await docx.Packer.toBuffer(buildDocxDocument(docx, parseDocument(SAMPLE), '', 'minimal'))
  const technicalStyles = await (await JSZip.loadAsync(technicalWord)).file('word/styles.xml')!.async('string')
  const minimalStyles = await (await JSZip.loadAsync(minimalWord)).file('word/styles.xml')!.async('string')
  expect(technicalStyles).toContain('w:color="0F766E"')
  expect(minimalStyles).not.toContain('<w:pBdr>')
})

it('uses the ATS résumé template for résumés and honors explicit template choices', async () => {
  expect(templateForPrompt('Create a résumé for a data analyst', 'professional')).toBe('resume')
  expect(templateForPrompt('Export my CV using the Minimal template', 'technical')).toBe('minimal')
  expect(templateForPrompt('Export a PDF, template: ATS résumé', 'technical')).toBe('resume')
  expect(templateForPrompt('Create a PDF of resume writing tips', 'professional')).toBe('professional')
  expect(documentTemplateInstruction('resume')).toContain('Use only facts and metrics provided by the candidate')

  const resume = '# Mira Rao\n\n## Professional Experience\n\n- Automated monthly reporting.\n\n## Contact Details\n\nmira@example.com | +91 98765 43210 | Bengaluru | [LinkedIn](https://www.linkedin.com/in/mira-rao)\n\nCore Competencies:\n\n| Tool | Use |\n| --- | --- |\n| SQL | Reporting |\n\n## Projects\n\n- [Dashboard demo](https://example.com/demo) and github.com/example/dashboard.'
  class InspectablePdf extends jsPDF {
    constructor() { super({ unit: 'pt', format: 'a4', compress: false }) }
  }
  const pdf = buildPdfDocument(InspectablePdf, resume, '', 'resume')
  expect(pdf.getNumberOfPages()).toBe(1)
  const pdfText = pdf.output()
  expect(pdfText).toContain(' 18 Tf')
  expect(pdfText).not.toContain('Page 1 of 1')
  expect(pdfText).toContain('(WORK EXPERIENCE) Tj')
  expect(pdfText).toContain('(mira@example.com) Tj')
  const targets = [
    'mailto:mira@example.com',
    'tel:+919876543210',
    'https://www.linkedin.com/in/mira-rao',
    'https://example.com/demo',
    'https://github.com/example/dashboard',
  ]
  for (const target of targets) expect(pdfText).toContain(`/URI (${target})`)
  expect(pdfText).toContain('github.com/example/dashboard.')

  const buffer = await docx.Packer.toBuffer(buildDocxDocument(docx, parseDocument(resume), '', 'resume'))
  const zip = await JSZip.loadAsync(buffer)
  const body = await zip.file('word/document.xml')!.async('string')
  const relationships = await zip.file('word/_rels/document.xml.rels')!.async('string')
  for (const target of targets) expect(relationships).toContain(`Target="${target}"`)
  expect(body).toContain('>mira@example.com</w:t></w:r></w:hyperlink></w:p><w:p>')
  expect(body).toContain('https://www.linkedin.com/in/mira-rao')
  expect(body).toContain('WORK EXPERIENCE')
  expect(body.indexOf('mira@example.com')).toBeLessThan(body.indexOf('SKILLS'))
  expect(body.indexOf('SKILLS')).toBeLessThan(body.indexOf('WORK EXPERIENCE'))
  expect(body.replace(/<[^>]+>/g, '')).toContain('SQL | Reporting')
  expect(body).toContain('<w:numPr>')
  expect(body).not.toContain('<w:tbl>')
  expect(body).not.toContain('<w:footerReference')
})

it.each([
  { template: 'resume-modern', name: 'Modern', sections: ['WORK EXPERIENCE', 'SKILLS', 'PROJECTS', 'EDUCATION'], color: '19464D' },
  { template: 'resume-executive', name: 'Executive', sections: ['WORK EXPERIENCE', 'EDUCATION', 'SKILLS', 'PROJECTS'], color: '222E43' },
  { template: 'resume-skills', name: 'Skills-first', sections: ['SKILLS', 'PROJECTS', 'WORK EXPERIENCE', 'EDUCATION'], color: '3D4164' },
  { template: 'resume-graduate', name: 'Graduate', sections: ['EDUCATION', 'PROJECTS', 'SKILLS', 'WORK EXPERIENCE'], color: '61462C' },
] as const)('renders the $name résumé section order and keeps links in PDF and Word', async ({ template, name, sections, color }) => {
  const prompt = `Create a ${name} résumé`
  expect(requestsNewResume(prompt)).toBe(true)
  expect(templateForPrompt(prompt, 'professional')).toBe(template)
  const input = '# Mira Rao\n\nmira@example.com\n\n## Education\nB.Sc.\n\n## Skills\nSQL\n\n## Work Experience\nData analyst\n\n## Projects\n[Dashboard](https://example.com/dashboard)'
  class InspectablePdf extends jsPDF {
    constructor() { super({ unit: 'pt', format: 'a4', compress: false }) }
  }
  const pdf = buildPdfDocument(InspectablePdf, input, '', template).output()
  const buffer = await docx.Packer.toBuffer(buildDocxDocument(docx, parseDocument(input), '', template))
  const zip = await JSZip.loadAsync(buffer)
  const word = await zip.file('word/document.xml')!.async('string')
  const styles = await zip.file('word/styles.xml')!.async('string')
  const relations = await zip.file('word/_rels/document.xml.rels')!.async('string')
  for (const text of [pdf, word]) {
    let previous = text.indexOf('mira@example.com')
    expect(previous).toBeGreaterThanOrEqual(0)
    for (const heading of sections) {
      const position = text.indexOf(heading)
      expect(position).toBeGreaterThan(previous)
      previous = position
    }
    expect(text).toContain('example.com/dashboard')
  }
  expect(pdf).toContain('/URI (mailto:mira@example.com)')
  expect(pdf).toContain('/URI (https://example.com/dashboard)')
  expect(relations).toContain('Target="https://example.com/dashboard"')
  expect(styles).toContain(`<w:color w:val="${color}"/>`)
  expect(word).not.toContain('<w:tbl>')
})
