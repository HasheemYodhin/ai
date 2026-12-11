import { lazy, memo, Suspense, useMemo, useState, useRef, useEffect, useCallback, type KeyboardEvent } from 'react'
import { modelDisplayName } from '@/lib/models'
import type { DocumentDraft, DocumentProgress, DocumentRequest, Message } from '@/types'
import { cn } from '@/lib/utils'
import { AlertCircle, Bookmark, GitBranch, ChevronRight, X, Copy, Check, Pencil, Loader2, ImageDown, Volume2, VolumeX, FileText, FileSpreadsheet, Presentation, Download } from 'lucide-react'
import { speak } from '@/lib/tts'
import { useSettings } from '@/hooks/useSettings'
import { useSmoothText } from '@/hooks/useSmoothText'
import { loadMarkdownRenderer } from '@/lib/markdownRenderer'
import { DOCUMENT_FORMAT_LABELS, type DocumentFormat } from '@/lib/download'
import { normalizeDocumentTemplate } from '@/lib/documents/templates'
import { RegenerateMenu } from './RegenerateMenu'
import { DownloadMenu } from './DownloadMenu'
import logo from '../icon.svg'

const MarkdownRenderer = lazy(loadMarkdownRenderer)
const DocumentStudio = lazy(() => import('./DocumentStudio').then(module => ({ default: module.DocumentStudio })))

interface MessageBubbleProps {
  message: Message
  isStreaming?: boolean
  onRevealChange?: (id: string, revealing: boolean) => void
  onEdit?: (id: string, content: string) => void
  onRegenerate?: (id: string, overrides?: { model?: string; effort?: string }) => void
  saved?: boolean
  onSave?: (value: boolean) => void
  onBranch?: () => void
  onRecover?: () => void
  onRetryDocument?: (messageId: string, format: DocumentFormat) => Promise<void>
  onSaveDocumentDraft?: (messageId: string, draft: DocumentDraft) => void
  onSourceJump?: (messageId: string) => void
}

const messageAction = 'rounded-lg p-1.5 text-text-tertiary hover:bg-surface-tertiary hover:text-text-primary dark:hover:bg-surface-dark-tertiary dark:hover:text-text-dark-primary'

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function DocumentProgressLog({ request, progress, isStreaming, onRetry }: {
  request: DocumentRequest
  progress: DocumentProgress
  isStreaming: boolean
  onRetry?: (format: DocumentFormat) => Promise<void>
}) {
  const [retries, setRetries] = useState<Partial<Record<DocumentFormat, 'building' | 'failed'>>>({})
  const active = isStreaming && (progress.stage === 'drafting' || progress.stage === 'building')
  const current = request.formats.find(format => progress.formats[format] === 'building')
  const failed = request.formats.some(format => progress.formats[format] === 'failed')
  const ready = request.formats.some(format => progress.formats[format] === 'ready')
  const retrying = request.formats.find(format => retries[format] === 'building')
  const heading = progress.stage === 'finished'
    ? retrying ? `Building ${DOCUMENT_FORMAT_LABELS[retrying]}…`
      : failed ? ready ? 'Some files could not be created' : 'Files could not be created' : 'Files ready'
    : progress.stage === 'failed' ? 'File preparation failed'
      : progress.stage === 'stopped' ? 'File preparation stopped'
        : !active ? 'File preparation interrupted'
          : progress.stage === 'drafting' ? 'Drafting document content…'
            : current ? `Building ${DOCUMENT_FORMAT_LABELS[current]}…` : 'Preparing downloads…'

  async function retry(format: DocumentFormat) {
    if (!onRetry) return
    setRetries(previous => ({ ...previous, [format]: 'building' }))
    try {
      await onRetry(format)
      setRetries(previous => ({ ...previous, [format]: undefined }))
    } catch {
      setRetries(previous => ({ ...previous, [format]: 'failed' }))
    }
  }

  return (
    <details open={active || failed} className="mb-3 w-full max-w-sm rounded-lg border border-border px-3 py-2 text-sm dark:border-border-dark">
      <summary className="cursor-pointer font-medium">
        <span role="status" aria-label="File preparation">{heading}</span>
      </summary>
      <ul aria-label="File preparation log" className="mt-2 space-y-1 border-t border-border pt-2 text-xs dark:border-border-dark">
        {request.formats.map(format => {
          const status = progress.formats[format]
          const retryStatus = retries[format]
          const canRetry = progress.stage === 'finished' && status === 'failed' && onRetry
          const label = status === 'ready' ? 'Ready' : status === 'failed'
            ? retryStatus === 'building' ? 'Building…' : retryStatus === 'failed' ? 'Retry failed' : 'Failed'
            : active ? status === 'building' ? 'Building…' : 'Queued'
              : status === 'building' ? 'Interrupted' : 'Skipped'
          return (
            <li key={format} className="flex items-center justify-between gap-2">
              <span>{DOCUMENT_FORMAT_LABELS[format]}</span>
              <div className="flex items-center gap-2">
                <span className={status === 'failed' && retryStatus !== 'building' ? 'text-red-600 dark:text-red-400' : 'text-text-secondary dark:text-text-dark-secondary'}>{label}</span>
                {canRetry && (
                  <button type="button" disabled={retryStatus === 'building'} onClick={() => void retry(format)} className="rounded border border-border px-2 py-1 text-accent disabled:opacity-50 dark:border-border-dark">
                    Retry {DOCUMENT_FORMAT_LABELS[format]}
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </details>
  )
}

export const MessageBubble = memo(function MessageBubble({ message, isStreaming, onRevealChange, onEdit, onRegenerate, saved, onSave, onBranch, onRecover, onRetryDocument, onSaveDocumentDraft, onSourceJump }: MessageBubbleProps) {
  const isUser = message.role === 'user'
  const isError = message.error
  const abandonedReply = !isStreaming && (message.replyState === 'waiting' || message.replyState === 'stalled')
  const truncated = message.replyState === 'truncated'
  const canRetry = isError || abandonedReply || message.replyState === 'stopped' || truncated
  const hasFiles = Boolean(message.generatedFiles?.length)
  const isDocument = Boolean(message.documentRequest || hasFiles)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [stepsOpen, setStepsOpen] = useState(false)
  const [studioFileName, setStudioFileName] = useState<string | null>(null)
  const { text: shownContent, revealing } = useSmoothText(hasFiles ? '' : message.content, !!isStreaming && !isUser)
  const writing = !!isStreaming || revealing
  useEffect(() => {
    onRevealChange?.(message.id, writing)
  }, [message.id, onRevealChange, writing])
  const [draft, setDraft] = useState(message.content)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [speakError, setSpeakError] = useState<string | null>(null)
  const [streamElapsed, setStreamElapsed] = useState(0)
  const { settings } = useSettings()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const stopSpeakingRef = useRef<(() => void) | null>(null)
  // Guards against re-triggering auto-play on unrelated re-renders — this
  // instance persists across re-renders because the parent list keys on
  // message.id, so the ref only resets when the message itself is new.
  const hasAutoPlayedRef = useRef(false)
  const isActing = !isUser && !isError && (
    !!isStreaming
    || !!message.isGeneratingImage
    || (!!message.agentActivity && !message.agentActivity.done)
  )

  useEffect(() => {
    if (isEditing) {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(draft.length, draft.length)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing])

  const handleToggleSpeak = useCallback(() => {
    if (isSpeaking) {
      stopSpeakingRef.current?.()
      setIsSpeaking(false)
      return
    }
    setSpeakError(null)
    setIsSpeaking(true)
    stopSpeakingRef.current = speak(message.content, () => setIsSpeaking(false), setSpeakError).stop
  }, [isSpeaking, message.content])

  // Auto-speak replies to a voice-input turn — feels like an actual voice
  // conversation instead of silently reverting to text once you'd spoken.
  useEffect(() => {
    if (!isUser && !hasFiles && message.viaVoice && !isStreaming && message.content && !hasAutoPlayedRef.current) {
      hasAutoPlayedRef.current = true
      handleToggleSpeak()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUser, hasFiles, message.viaVoice, isStreaming, message.content])

  useEffect(() => {
    return () => stopSpeakingRef.current?.()
  }, [])

  useEffect(() => {
    if (!isStreaming) {
      setStreamElapsed(0)
      return
    }
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      setStreamElapsed(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [isStreaming, message.id])

  const messageTime = useMemo(() => {
    const date = new Date(message.timestamp)
    if (!Number.isFinite(date.getTime())) return null
    return {
      label: date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      full: date.toLocaleString(),
      iso: date.toISOString(),
    }
  }, [message.timestamp])

  const handleCopy = async () => {
    setCopyError(null)
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(message.content)
      } else {
        const helper = document.createElement('textarea')
        helper.value = message.content
        helper.style.position = 'fixed'
        helper.style.opacity = '0'
        document.body.appendChild(helper)
        try {
          helper.select()
          if (!document.execCommand('copy')) throw new Error('Copy was not permitted')
        } finally {
          helper.remove()
        }
      }
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch (err) {
      setCopyError((err as Error).message || 'Could not copy message')
    }
  }

  const startEdit = () => {
    setDraft(message.content)
    setIsEditing(true)
  }

  const submitEdit = () => {
    const trimmed = draft.trim()
    setIsEditing(false)
    if (trimmed && trimmed !== message.content) {
      onEdit?.(message.id, trimmed)
    }
  }

  const handleEditKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submitEdit()
    } else if (e.key === 'Escape') {
      setIsEditing(false)
    }
  }

  return (
    <div
      className={cn(
        'group flex gap-4 w-full animate-fade-in',
        isUser ? 'justify-end' : 'justify-start'
      )}
    >
      {!isUser && (
        <div className="flex-shrink-0 pt-1" aria-label="Dabba">
          {isError ? (
            <AlertCircle className="w-6 h-6 text-red-500" strokeWidth={1.5} />
          ) : (
            <img
              src={logo}
              alt="Dabba"
              className={cn('w-6 h-6 object-contain', isActing && 'animate-spin')}
            />
          )}
        </div>
      )}

      <div className={cn(
        'flex flex-col min-w-0',
        isUser ? 'items-end max-w-[85%] md:max-w-[75%]' : 'items-start flex-1'
      )}>
        {isEditing ? (
          <div className="w-full min-w-[280px] rounded-2xl px-3.5 py-3 glass-input">
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={handleEditKeyDown}
              rows={Math.min(8, Math.max(2, draft.split('\n').length))}
              className="w-full resize-none bg-transparent text-[15px] leading-relaxed outline-none text-text-primary dark:text-text-dark-primary"
            />
            <div className="flex items-center justify-end gap-2 mt-2">
              <button
                onClick={() => setIsEditing(false)}
                className="text-xs px-3 py-1.5 rounded-lg text-text-secondary dark:text-text-dark-secondary hover:bg-surface-tertiary dark:hover:bg-surface-dark-tertiary transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={submitEdit}
                className="text-xs px-3 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-white font-medium transition-colors"
              >
                Save & submit
              </button>
            </div>
          </div>
        ) : (
          <div
            className={cn(
              isUser
                ? 'glass-card-user rounded-3xl px-5 py-3'
                : isError
                  ? 'w-full rounded-xl px-4 py-3 bg-red-50 dark:bg-red-950/20 border border-red-200/50 dark:border-red-900/50 text-text-primary dark:text-text-dark-primary'
                  : 'w-full pt-0.5'
            )}
          >
            {isUser ? (
              <div>
                {message.images && message.images.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-2">
                    {message.images.map((src, i) => (
                      <img
                        key={i}
                        src={src}
                        alt={`attachment ${i + 1}`}
                        className="max-h-40 rounded-lg border border-white/20 object-cover"
                      />
                    ))}
                  </div>
                )}
                {message.documentAttachments && message.documentAttachments.length > 0 && (
                  <div className={cn(
                    'grid gap-2',
                    message.content && 'mb-2',
                    message.documentAttachments.length > 1
                      ? 'sm:grid-cols-2'
                      : 'grid-cols-1'
                  )}>
                    {message.documentAttachments.map((attachment, index) => {
                      const isPdf = attachment.type === 'application/pdf'
                        || attachment.name.toLowerCase().endsWith('.pdf')
                      const extension = attachment.name.split('.').pop()?.toUpperCase() || 'FILE'

                      return (
                        <div
                          key={`${attachment.name}-${index}`}
                          className="w-[250px] max-w-full overflow-hidden rounded-xl border border-white/30 bg-white/95 text-left text-slate-900 shadow-sm"
                        >
                          {isPdf && attachment.dataUrl ? (
                            <div className="relative h-32 overflow-hidden bg-slate-100">
                              <object
                                data={`${attachment.dataUrl}#page=1&toolbar=0&navpanes=0&scrollbar=0`}
                                type="application/pdf"
                                aria-label={`Preview of ${attachment.name}`}
                                className="h-full w-full pointer-events-none"
                              >
                                <div className="flex h-full items-center justify-center">
                                  <FileText className="h-12 w-12 text-red-500" />
                                </div>
                              </object>
                              <span className="absolute left-2 top-2 rounded-md bg-red-600 px-1.5 py-0.5 text-[11px] font-medium text-white">
                                PDF
                              </span>
                            </div>
                          ) : (
                            <div className="flex h-24 items-center justify-center bg-slate-100">
                              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-100 text-blue-600">
                                <FileText className="h-6 w-6" />
                              </div>
                            </div>
                          )}
                          <div className="flex items-center gap-2.5 px-3 py-2.5">
                            <div className={cn(
                              'flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-[11px] font-medium text-white',
                              isPdf ? 'bg-red-600' : 'bg-blue-600'
                            )}>
                              {isPdf ? 'PDF' : extension.slice(0, 4)}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold" title={attachment.name}>
                                {attachment.name}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {formatFileSize(attachment.size)}
                              </p>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
                {message.content && (
                  <p className="text-[15px] leading-relaxed whitespace-pre-wrap">
                    {message.content}
                  </p>
                )}
                {message.imageMode === 'ocr' && (
                  <span className="mt-1 inline-block text-xs text-text-tertiary dark:text-text-dark-tertiary">
                    text extracted via OCR
                  </span>
                )}
              </div>
            ) : (
              <div className="text-base leading-7 text-text-primary dark:text-text-dark-primary">
                {message.agentActivity && message.agentActivity.steps.length > 0 && (() => {
                  const activity = message.agentActivity
                  const open = stepsOpen || !activity.done
                  const failed = activity.steps.filter(s => s.success === false).length
                  return (
                    <div className="mb-4">
                      <button
                        type="button"
                        onClick={() => setStepsOpen(o => !o)}
                        disabled={!activity.done}
                        aria-expanded={open}
                        className="flex items-center gap-2 h-8 -ml-1 px-1 rounded-lg text-[13px] text-text-secondary dark:text-text-dark-secondary hover:text-text-primary dark:hover:text-text-dark-primary transition-colors disabled:cursor-default"
                      >
                        {activity.done
                          ? <ChevronRight className={cn('w-4 h-4 transition-transform', open && 'rotate-90')} strokeWidth={1.5} />
                          : <Loader2 className="w-4 h-4 animate-spin text-accent" strokeWidth={1.5} />}
                        <span>
                          {activity.done
                            ? `Used ${activity.steps.length} tool${activity.steps.length === 1 ? '' : 's'}`
                            : `${activity.label}…`}
                        </span>
                        {failed > 0 && <span className="text-xs text-red-600 dark:text-red-400">{failed} failed</span>}
                      </button>
                      {open && (
                        <ol className="mt-1 ml-[7px] pl-4 border-l border-border dark:border-border-dark space-y-1.5">
                          {activity.steps.map((step, i) => {
                            const running = step.success === undefined && !activity.done
                            return (
                              <li key={i} title={step.detail} className="relative flex items-center gap-2 text-[13px] min-w-0">
                                <span className="absolute -left-[21px] flex items-center justify-center w-2.5 h-2.5 rounded-full bg-surface dark:bg-surface-dark">
                                  <span className={cn(
                                    'w-1.5 h-1.5 rounded-full',
                                    step.success === false ? 'bg-red-500' : running ? 'bg-accent animate-pulse' : 'bg-text-tertiary/60 dark:bg-text-dark-tertiary/60'
                                  )} />
                                </span>
                                <span className="font-mono text-xs text-text-primary dark:text-text-dark-primary flex-shrink-0">{step.tool.replace(/^mcp__([^_].*?)__(.+)$/, '$1 · $2')}</span>
                                {step.detail && (
                                  <span className="truncate text-text-tertiary dark:text-text-dark-tertiary">{step.detail}</span>
                                )}
                                {step.success === false && <X className="w-3.5 h-3.5 text-red-500 flex-shrink-0" strokeWidth={1.5} />}
                              </li>
                            )
                          })}
                        </ol>
                      )}
                    </div>
                  )
                })()}

                {message.isGeneratingImage && (
                  <div role="status" className="flex items-center gap-2 text-text-secondary dark:text-text-dark-secondary">
                    <Loader2 className="w-4 h-4 animate-spin text-accent" />
                    {message.imageQueueStatus === 'queued' ? 'Waiting for an AI Horde worker…' : 'Generating image…'}
                  </div>
                )}

                {message.generatedImages && message.generatedImages.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-2">
                    {message.generatedImages.map((src, i) => (
                      <div key={i} className="relative group/img">
                        <img src={src} alt={`generated ${i + 1}`} className="max-w-full max-h-80 rounded-lg border border-border dark:border-border-dark" />
                        <a
                          href={src}
                          download={`dabba-image-${i + 1}.${src.startsWith('data:image/webp;') ? 'webp' : src.startsWith('data:image/jpeg;') ? 'jpg' : 'png'}`}
                          className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/50 text-white opacity-0 group-hover/img:opacity-100 transition-opacity"
                          title="Download image"
                          aria-label={`Download image ${i + 1}`}
                        >
                          <ImageDown className="w-4 h-4" />
                        </a>
                      </div>
                    ))}
                  </div>
                )}

                {!isDocument && message.reasoning && (
                  // The expanded text floats over the reply (absolute, scrollable)
                  // instead of pushing the table/code below down ~280px, which
                  // made clicks land on the wrong element.
                  <details className="relative mb-2 rounded-lg border border-border px-3 py-2 text-sm text-text-secondary dark:border-border-dark dark:text-text-dark-secondary">
                    <summary className="cursor-pointer">Thinking</summary>
                    <p className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface p-3 shadow-lg dark:border-border-dark dark:bg-surface-dark-secondary">{message.reasoning}</p>
                  </details>
                )}

                {message.documentRequest && message.documentProgress && (
                  <DocumentProgressLog
                    request={message.documentRequest}
                    progress={message.documentProgress}
                    isStreaming={Boolean(isStreaming)}
                    onRetry={onRetryDocument && (format => onRetryDocument(message.id, format))}
                  />
                )}

                {shownContent ? (
                  <Suspense fallback={<p className="whitespace-pre-wrap">{shownContent}</p>}>
                    <MarkdownRenderer content={shownContent} className={writing ? 'streaming-cursor' : undefined} />
                  </Suspense>
                ) : isStreaming && !message.isGeneratingImage && !message.documentProgress ? (
                  <div className="flex items-center gap-3 h-7 text-text-primary dark:text-text-dark-primary" role="status" aria-label={isDocument ? 'Preparing files' : 'Dabba is thinking'}>
                    <span className="thinking-dot" />
                    {isDocument ? <span className="text-[13px] text-text-tertiary dark:text-text-dark-tertiary">Preparing files…</span> : streamElapsed >= 6 && (
                      <span className="text-[13px] text-text-tertiary dark:text-text-dark-tertiary">
                        {streamElapsed >= 20 ? 'Still waiting for the model' : 'Waiting for the model'} · {streamElapsed}s
                      </span>
                    )}
                  </div>
                ) : null}

                {!isDocument && !shownContent && isStreaming && !message.isGeneratingImage && streamElapsed >= 15 ? (
                  <p className="mt-1 max-w-md text-xs text-text-tertiary dark:text-text-dark-tertiary">
                    {['high', 'xhigh', 'max'].includes(settings.effort)
                      ? 'High reasoning effort makes large models slower to start. Medium effort is much quicker for everyday questions.'
                      : 'Large models can be slow to start when they are busy. A smaller model usually replies faster.'}
                  </p>
                ) : null}

                {message.documentSummary && (
                  <p className="text-sm leading-relaxed text-text-secondary dark:text-text-dark-secondary">{message.documentSummary}</p>
                )}
                {!hasFiles && !isStreaming && message.documentOutput && onSaveDocumentDraft && (
                  <button type="button" className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-border px-2 py-1.5 text-xs text-accent dark:border-border-dark" onClick={() => setStudioFileName('')}>
                    <Pencil size={13} /> Edit draft
                  </button>
                )}
                {message.generatedFiles && message.generatedFiles.length > 0 && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {message.generatedFiles.map((file, index) => {
                      const extension = file.name.split('.').pop()?.toUpperCase() || 'FILE'
                      const isPdf = file.type === 'application/pdf'
                      const isExcel = file.type.includes('spreadsheet')
                      const isPowerPoint = file.type.includes('presentation')
                      const Icon = isExcel
                        ? FileSpreadsheet
                        : isPowerPoint
                          ? Presentation
                          : FileText
                      const accentClass = isPdf
                        ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                        : isExcel
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : isPowerPoint
                            ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400'
                            : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'

                      return (
                        <div key={`${file.name}-${index}`} className="flex min-w-0 flex-col rounded-xl border border-border bg-surface-secondary dark:border-border-dark dark:bg-surface-dark-tertiary">
                          <a
                            href={file.dataUrl}
                            download={file.name}
                            className="group/file flex min-w-0 items-center gap-3 rounded-xl p-3 transition-colors hover:bg-surface-tertiary dark:hover:bg-surface-dark-secondary"
                            title={`Download ${file.name}`}
                          >
                            <div className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl', accentClass)}>
                              <Icon className="h-5 w-5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-text-primary dark:text-text-dark-primary">
                                {file.name}
                              </p>
                              <p className="mt-0.5 text-xs text-text-tertiary dark:text-text-dark-tertiary">
                                {extension} · {formatFileSize(file.size)}
                              </p>
                            </div>
                            <Download className="h-4 w-4 flex-shrink-0 text-text-tertiary transition-colors group-hover/file:text-accent" />
                          </a>
                          {!isStreaming && message.documentOutput && onSaveDocumentDraft && (
                            <div className="border-t border-border px-2 py-1 dark:border-border-dark">
                              <button type="button" aria-label={`Edit draft for ${file.name}`} onClick={() => setStudioFileName(file.name)}
                                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-accent hover:bg-surface-tertiary dark:hover:bg-surface-dark-secondary">
                                <Pencil size={13} /> Edit draft
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
                {studioFileName !== null && message.documentOutput && onSaveDocumentDraft && (
                  <Suspense fallback={<p role="status" className="mt-2 text-xs">Opening Document Studio…</p>}>
                    <DocumentStudio
                      original={message.documentOutput}
                      initialDraft={message.documentDraft ?? { body: message.documentOutput, template: normalizeDocumentTemplate(message.documentRequest?.template) }}
                      baseName={`${(message.documentBaseName || studioFileName.replace(/\.[^.]+$/, '') || 'dabba-document').slice(0, 48)}-revised`}
                      preferredFormat={studioFileName.split('.').pop() || message.documentRequest?.formats[0]}
                      onSave={draft => onSaveDocumentDraft(message.id, draft)}
                      onClose={() => setStudioFileName(null)}
                    />
                  </Suspense>
                )}
              </div>
            )}
          </div>
        )}

        {!writing && !!message.sources?.length && (
          <details className="mt-2 max-w-full rounded-lg border border-border p-2 text-sm dark:border-border-dark">
            <summary className="cursor-pointer font-medium">Sources ({message.sources.length})</summary>
            <ul className="mt-2 space-y-2">
              {message.sources.map((source, index) => (
                <li key={index} className="break-words">
                  {source.kind === 'web' && /^https?:\/\//i.test(source.url) ? (
                    <a className="text-accent underline" href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>
                  ) : source.kind === 'file' && onSourceJump ? (
                    <button type="button" className="text-left text-accent underline" onClick={() => onSourceJump(source.messageId)}>
                      {source.title}{source.pages?.length ? ` · ${source.pages.length === 1 ? 'Page' : 'Pages'} ${source.pages.join(', ')}` : ''}
                    </button>
                  ) : source.title}
                </li>
              ))}
            </ul>
          </details>
        )}
        {!isUser && message.replyState && <p role="status" className="mt-2 text-xs text-text-tertiary">{abandonedReply ? 'Reply interrupted' : { waiting: 'Waiting for the model', stalled: 'The model is taking longer than expected.', stopped: 'Reply stopped', failed: 'Reply failed', truncated: 'The reply reached the output limit. Increase Max Completion Output or retry with another model.' }[message.replyState]}</p>}
        {!isUser && message.replyState === 'stalled' && writing && onRegenerate && <RegenerateMenu retry retryFromModel={message.model} onRegenerate={overrides => onRegenerate(message.id, overrides)} />}
        {!writing && (onRecover || (!isUser && canRetry && onRegenerate)) && (
          <div className="mt-2 flex flex-wrap gap-2">
            {onRecover && (
              <button type="button" className="rounded-lg border border-border px-2 py-1 text-xs text-accent dark:border-border-dark" onClick={onRecover}>
                Recover reply
              </button>
            )}
            {!isUser && canRetry && !message.agentActivity && onRegenerate && <RegenerateMenu retry retryFromModel={message.model} onRegenerate={overrides => onRegenerate(message.id, overrides)} />}
            {!isUser && (isError || truncated) && onRegenerate && (
              <button type="button" className="rounded-lg border border-border px-2 py-1 text-xs text-accent dark:border-border-dark" onClick={() => onRegenerate(message.id)}>
                Retry
              </button>
            )}
          </div>
        )}
        <div className={cn(
          'flex flex-wrap items-center gap-2 mt-1 min-h-8 [&_svg]:w-4 [&_svg]:h-4 [&_svg]:stroke-[1.5]',
          isUser ? 'flex-row-reverse' : 'flex-row -ml-1.5'
        )}>

          {messageTime && !writing && !isActing && (
            <time dateTime={messageTime.iso} title={messageTime.full} className="whitespace-nowrap text-xs tabular-nums text-text-tertiary dark:text-text-dark-tertiary">
              {messageTime.label}
            </time>
          )}

          {/* Model + token usage on assistant replies */}
          {!isUser && !writing && !isError && message.model && (
            <span className="text-xs text-text-tertiary dark:text-text-dark-tertiary">
              {modelDisplayName(message.model)}
              {message.usage && ` · ${message.usage.totalTokens} tok`}
            </span>
          )}

          {!isEditing && !writing && (message.content || hasFiles || (message.generatedImages?.length ?? 0) > 0) && (
            <div className={cn(
              'flex flex-wrap items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity',
              isUser ? 'flex-row-reverse' : 'flex-row'
            )}>
              {!hasFiles && <button
                onClick={handleCopy}
                title={copied ? 'Copied' : 'Copy'}
                aria-label={copied ? 'Copied' : 'Copy message'}
                className="p-1.5 rounded-lg text-text-tertiary hover:text-text-primary dark:hover:text-text-dark-primary hover:bg-surface-tertiary dark:hover:bg-surface-dark-tertiary transition-colors"
              >
                {copied ? <Check className="w-3 h-3 text-green-500" /> : <Copy className="w-3 h-3" />}
              </button>}
              {onSave && (
                <button type="button" className={cn(messageAction, saved && 'text-accent')} aria-pressed={!!saved}
                  title={saved ? 'Remove saved message' : 'Save message'} aria-label={saved ? 'Remove saved message' : 'Save message'}
                  onClick={() => onSave(!saved)}><Bookmark className={saved ? 'fill-current' : undefined} /></button>
              )}
              {onBranch && !message.recoveryRequestId && !message.error && (
                <button type="button" className={messageAction} title="Branch from this message" aria-label="Branch from this message"
                  onClick={onBranch}><GitBranch /></button>
              )}
              {isUser && onEdit && (
                <button
                  onClick={startEdit}
                  title="Edit"
                  aria-label="Edit message"
                  className="p-1.5 rounded-lg text-text-tertiary hover:text-text-primary dark:hover:text-text-dark-primary hover:bg-surface-tertiary dark:hover:bg-surface-dark-tertiary transition-colors"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              )}
              {!isUser && !canRetry && onRegenerate && (
                <RegenerateMenu onRegenerate={(overrides) => onRegenerate(message.id, overrides)} />
              )}
              {!isUser && !isError && !hasFiles && message.content && (
                <button
                  onClick={handleToggleSpeak}
                  title={isSpeaking ? 'Stop' : 'Play aloud'}
                  aria-label={isSpeaking ? 'Stop reading aloud' : 'Read reply aloud'}
                  className={cn(
                    'p-1.5 rounded-lg transition-colors',
                    isSpeaking
                      ? 'text-accent'
                      : 'text-text-tertiary hover:text-text-primary dark:hover:text-text-dark-primary hover:bg-surface-tertiary dark:hover:bg-surface-dark-tertiary'
                  )}
                >
                  {isSpeaking ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                </button>
              )}
              {!isUser && !isError && !hasFiles && message.content && (
                <DownloadMenu content={message.content} baseName={message.content.slice(0, 40) || 'dabba-reply'} />
              )}
            </div>
          )}
          {speakError && (
            <span className="text-xs text-red-500">{speakError}</span>
          )}
          {copyError && (
            <span role="status" className="text-xs text-red-500">{copyError}</span>
          )}
        </div>
      </div>
    </div>
  )
})
