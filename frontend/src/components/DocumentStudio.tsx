import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, X } from 'lucide-react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { DOCUMENT_FORMAT_LABELS, downloadDocument, type DocumentFormat } from '@/lib/download'
import { DOCUMENT_TEMPLATES, normalizeDocumentTemplate, resumeLayout } from '@/lib/documents/templates'
import type { DocumentDraft } from '@/types'

const formats = Object.keys(DOCUMENT_FORMAT_LABELS) as DocumentFormat[]
const templates = Object.entries(DOCUMENT_TEMPLATES)
const control = 'rounded-lg border border-border bg-surface px-3 py-2 text-base dark:border-border-dark dark:bg-surface-dark sm:text-sm'
const action = `${control} hover:border-accent disabled:opacity-50`

interface DocumentStudioProps {
  original: string
  initialDraft: DocumentDraft
  baseName: string
  preferredFormat?: string
  onSave: (draft: DocumentDraft) => void
  onClose: () => void
}

export function DocumentStudio({ original, initialDraft, baseName, preferredFormat, onSave, onClose }: DocumentStudioProps) {
  const [draft, setDraft] = useState(initialDraft)
  const [format, setFormat] = useState(formats.find(item => item === preferredFormat) ?? 'pdf')
  const [showOriginal, setShowOriginal] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')
  const exportInProgress = useRef(false)
  const dirty = draft.body !== initialDraft.body || draft.template !== initialDraft.template
  const hasContent = Boolean(draft.body.trim())
  const usesTemplate = format === 'pdf' || format === 'docx'

  function close() {
    if (exportInProgress.current) return
    if (!dirty || window.confirm('Discard unsaved changes to this draft?')) onClose()
  }

  const dialog = useDialogFocus(true, close)

  async function exportDraft() {
    if (!hasContent || exportInProgress.current) return
    exportInProgress.current = true
    setExporting(true)
    setError('')
    try {
      await downloadDocument(draft.body, baseName, format, draft.template)
    } catch {
      setError(`Could not download the revised ${DOCUMENT_FORMAT_LABELS[format]} file. Try again.`)
    } finally {
      exportInProgress.current = false
      setExporting(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-2 sm:p-4">
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="document-studio-title"
        className="flex w-full max-w-5xl max-h-[calc(100dvh-1rem)] flex-col rounded-2xl border border-border bg-surface text-text-primary shadow-xl dark:border-border-dark dark:bg-surface-dark-secondary dark:text-text-dark-primary sm:max-h-[calc(100dvh-2rem)]"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3 dark:border-border-dark sm:px-6">
          <h2 id="document-studio-title" className="font-semibold">Document Studio</h2>
          <button type="button" onClick={close} aria-label="Close Document Studio" disabled={exporting}
            className="rounded-lg p-2 text-text-secondary hover:bg-surface-tertiary disabled:opacity-50 dark:text-text-dark-secondary dark:hover:bg-surface-dark-tertiary">
            <X size={18} />
          </button>
        </header>
        <div className="space-y-4 overflow-auto px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Export format
              <select className={control} value={format} onChange={event => setFormat(event.target.value as DocumentFormat)} disabled={exporting}>
                {formats.map(value => <option key={value} value={value}>{DOCUMENT_FORMAT_LABELS[value]}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              PDF and Word template
              <select className={`${control} disabled:opacity-50`} value={draft.template} disabled={!usesTemplate || exporting}
                onChange={event => setDraft(previous => ({ ...previous, template: normalizeDocumentTemplate(event.target.value) }))}>
                <optgroup label="Documents">
                  {templates.filter(([value]) => !resumeLayout(value)).map(([value, template]) => <option key={value} value={value}>{template.label}</option>)}
                </optgroup>
                <optgroup label="Résumés">
                  {templates.filter(([value]) => resumeLayout(value)).map(([value, template]) => <option key={value} value={value}>{template.label}</option>)}
                </optgroup>
              </select>
            </label>
            <button type="button" className={action} aria-pressed={showOriginal} onClick={() => setShowOriginal(value => !value)}>
              Compare with original
            </button>
          </div>
          <div className={`grid gap-3 ${showOriginal ? 'md:grid-cols-2' : ''}`}>
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
              Draft (Markdown)
              <textarea value={draft.body} onChange={event => {
                const body = event.currentTarget.value
                setDraft(previous => ({ ...previous, body }))
              }} disabled={exporting} spellCheck={false}
                className={`${control} h-[min(55dvh,32rem)] min-h-40 w-full resize-y font-mono leading-relaxed`} />
            </label>
            {showOriginal && (
              <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
                Original (Markdown)
                <textarea readOnly value={original} className={`${control} h-[min(55dvh,32rem)] min-h-40 w-full resize-y font-mono leading-relaxed`} />
              </label>
            )}
          </div>
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        </div>
        <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-4 py-3 dark:border-border-dark sm:px-6">
          <button type="button" className={action} onClick={() => { onSave(draft); onClose() }} disabled={!dirty || !hasContent || exporting}>
            Save draft
          </button>
          <button type="button" onClick={() => void exportDraft()} disabled={!hasContent || exporting}
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50">
            <Download size={16} />
            {exporting ? 'Exporting…' : 'Download revised file'}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
