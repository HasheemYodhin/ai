import { useState, useRef, useCallback, useEffect, useLayoutEffect, type KeyboardEvent, type ChangeEvent } from 'react'
import { ArrowUp, Square, X, FileText, Image as ImageIcon, Sparkles, Wand2, Bot, Mic, AudioLines, Loader2, ListChecks } from 'lucide-react'
import { cn } from '@/lib/utils'
import { fileToDataUrl } from '@/lib/ocr'
import { captureScreenshot } from '@/lib/screenshot'
import { friendlyVoiceError, startVoiceInput, type VoiceInput } from '@/lib/voice'
import { apiClient } from '@/api/client'
import { ConnectorMenuIcon, PlusMenu, type ActiveMode } from './PlusMenu'
import { VoiceRecordingModal } from './VoiceRecordingModal'
import { ModelSwitcher } from './ModelSwitcher'
import { useSkills } from '@/hooks/useSkills'
import { useSettings } from '@/hooks/useSettings'
import { FLUX_IMAGE_MODEL } from '@/lib/models'
import { RESUME_LAYOUTS, RESUME_TEMPLATES } from '@/lib/documents/templates'
import type { UploadedFile, Project, ExtractedDocument, SendMessageOptions } from '@/types'

interface InputAreaProps {
  onSend: (content: string, images?: string[], opts?: SendMessageOptions) => void
  onRunAgentMode: (content: string, opts: { label: string; effort?: string; hint?: string; allowedTools?: string[]; viaVoice?: boolean; planMode?: boolean }) => void
  onGenerateImage: (prompt: string) => void
  onStop: () => void
  isLoading: boolean
  disabled?: boolean
  placeholder?: string
  projects: Project[]
  currentProjectId?: string | null
  onAddToProject: (projectId: string) => void
  /** Set externally (e.g. sidebar's "Research mode" shortcut) to pre-select a mode on mount. */
  initialMode?: ActiveMode | null
  onInitialModeConsumed?: () => void
}

const MAX_FILES = 5
const MAX_IMAGE_FILE_SIZE = 10 * 1024 * 1024
const MAX_DOCUMENT_FILE_SIZE = 25 * 1024 * 1024
const MAX_ZIP_FILE_SIZE = 100 * 1024 * 1024

function isZipFile(file: File): boolean {
  return file.type === 'application/zip'
    || file.type === 'application/x-zip-compressed'
    || file.name.toLowerCase().endsWith('.zip')
}

function attachmentLimit(file: File): number {
  if (isZipFile(file)) return MAX_ZIP_FILE_SIZE
  if (file.type.startsWith('image/')) return MAX_IMAGE_FILE_SIZE
  return MAX_DOCUMENT_FILE_SIZE
}

function attachmentLimitLabel(file: File): string {
  if (isZipFile(file)) return '100 MiB ZIP attachment limit'
  if (file.type.startsWith('image/')) return '10 MB image attachment limit'
  return '25 MiB document attachment limit'
}

export function InputArea({
  onSend,
  onRunAgentMode,
  onGenerateImage,
  onStop,
  isLoading,
  disabled = false,
  placeholder = 'Ask anything…',
  projects,
  currentProjectId,
  onAddToProject,
  initialMode,
  onInitialModeConsumed,
}: InputAreaProps) {
  const { settings } = useSettings()
  const [value, setValue] = useState('')
  const [files, setFiles] = useState<UploadedFile[]>([])
  const [fileError, setFileError] = useState<string | null>(null)
  const [mode, setMode] = useState<ActiveMode>({ kind: 'chat' })
  // When on, a multi-step agent turn must be approved before it executes
  // instead of running immediately (see AgentConfig.require_plan_approval).
  // Only meaningful in agent mode; harmless to leave set when switching modes.
  const [planModeEnabled, setPlanModeEnabled] = useState(false)
  const [isQuickRecording, setIsQuickRecording] = useState(false)
  const [isTranscribing, setIsTranscribing] = useState(false)
  const [isExtractingDocuments, setIsExtractingDocuments] = useState(false)
  const [extractingFile, setExtractingFile] = useState<string | null>(null)
  const extractedFiles = useRef(new Map<string, ExtractedDocument>())
  const [voiceModalOpen, setVoiceModalOpen] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const quickRecorderRef = useRef<VoiceInput | null>(null)
  const quickVoiceController = useRef<AbortController | null>(null)
  useEffect(() => () => {
    quickVoiceController.current?.abort()
    quickRecorderRef.current?.cancel()
  }, [])
  // Set whenever text comes in via mic/voice-mode — tells the reply to speak
  // itself back automatically. Cleared once the message is actually sent.
  const [pendingViaVoice, setPendingViaVoice] = useState(false)
  const { skills } = useSkills()

  const insertTranscript = useCallback((text: string) => {
    setValue(prev => (prev.trim() ? `${prev.trim()} ${text}` : text))
    setPendingViaVoice(true)
    textareaRef.current?.focus()
  }, [])

  const handleMicClick = useCallback(async () => {
    if (isQuickRecording) {
      // Second click: stop recording and transcribe what was captured.
      const recorder = quickRecorderRef.current
      const controller = quickVoiceController.current
      setIsQuickRecording(false)
      if (!recorder) return
      setIsTranscribing(true)
      try {
        const text = await recorder.stop()
        if (controller?.signal.aborted) return
        if (text) insertTranscript(text)
        else setVoiceError('No speech detected. Try again.')
      } catch (err) {
        if (!controller?.signal.aborted) setVoiceError(friendlyVoiceError((err as Error).message || 'Transcription failed').text)
      } finally {
        quickRecorderRef.current = null
        if (!controller?.signal.aborted) setIsTranscribing(false)
      }
      return
    }

    setVoiceError(null)
    setIsTranscribing(true)
    const controller = new AbortController()
    quickVoiceController.current = controller
    try {
      const recorder = await startVoiceInput(controller.signal)
      if (controller.signal.aborted) { recorder.cancel(); return }
      quickRecorderRef.current = recorder
      setIsQuickRecording(true)
    } catch (err) {
      if (!controller.signal.aborted) setVoiceError((err as Error).message || 'Could not access the microphone')
    } finally {
      if (!controller.signal.aborted) setIsTranscribing(false)
    }
  }, [isQuickRecording, insertTranscript])

  useEffect(() => {
    if (initialMode) {
      setMode(initialMode)
      onInitialModeConsumed?.()
    }
  }, [initialMode, onInitialModeConsumed])

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${textarea.scrollHeight}px`
    if (!value) textarea.scrollTop = 0
  }, [value])

  const handleFiles = useCallback(async (fileList: FileList) => {
    setFileError(null)
    const remaining = MAX_FILES - files.length
    const toProcess = Array.from(fileList).slice(0, remaining)

    const accepted = toProcess.filter(f => {
      if (f.size > attachmentLimit(f)) {
        setFileError(`"${f.name}" exceeds the ${attachmentLimitLabel(f)}`)
        return false
      }
      return true
    })

    // Only small images are base64 encoded. Documents and ZIP files
    // retain their browser File handle and are streamed as multipart uploads.
    const next: UploadedFile[] = await Promise.all(
      accepted.map(async f => {
        if (f.type.startsWith('image/')) {
          const dataUrl = await fileToDataUrl(f)
          return {
            id: crypto.randomUUID(),
            name: f.name,
            size: f.size,
            type: f.type,
            file: f,
            dataUrl,
            preview: dataUrl,
          }
        }
        return {
          id: crypto.randomUUID(),
          name: f.name,
          size: f.size,
          type: f.type,
          file: f,
        }
      })
    )

    if (toProcess.length < fileList.length) {
      setFileError(`Maximum ${MAX_FILES} files allowed`)
    }
    setFiles(prev => [...prev, ...next])
  }, [files.length])

  const handleScreenshot = useCallback(async () => {
    setFileError(null)
    try {
      const dataUrl = await captureScreenshot()
      setFiles(prev => [...prev, {
        id: crypto.randomUUID(),
        name: `screenshot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`,
        size: Math.round(dataUrl.length * 0.75), // rough decoded-size estimate from base64 length
        type: 'image/png',
        dataUrl,
        preview: dataUrl,
      }])
    } catch (err) {
      setFileError((err as Error).message || 'Screenshot capture was cancelled or failed')
    }
  }, [])

  const removeFile = useCallback((id: string) => {
    extractedFiles.current.delete(id)
    setFiles(prev => prev.filter(f => f.id !== id))
  }, [])

  const handleFileInputChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFiles(e.target.files)
    }
    e.target.value = ''
  }, [handleFiles])

  const imageMode = mode.kind === 'image' || (mode.kind === 'chat' && settings.model === FLUX_IMAGE_MODEL)

  const handleSend = useCallback(async () => {
    const trimmed = value.trim()
    if ((!trimmed && files.length === 0) || isLoading || isExtractingDocuments || disabled) return
    if (mode.kind === 'resume' && settings.model === FLUX_IMAGE_MODEL) {
      setFileError('Choose a text model to create a résumé.')
      return
    }
    setFileError(null)

    if (mode.kind === 'agent') {
      onRunAgentMode(trimmed, { label: mode.label, effort: mode.effort, hint: mode.hint, allowedTools: mode.allowedTools, viaVoice: pendingViaVoice, planMode: planModeEnabled })
    } else if (imageMode) {
      if (files.length) {
        setFileError('Image generation uses a text prompt. Remove the attachments to continue.')
        return
      }
      onGenerateImage(trimmed)
    } else {
      const imageFiles = files.filter(f => f.type.startsWith('image/') && f.dataUrl)
      const images = imageFiles.map(f => f.dataUrl as string)

      const otherFiles = files.filter(f => !f.type.startsWith('image/'))
      let documents: ExtractedDocument[] | undefined
      if (otherFiles.length > 0) {
        setIsExtractingDocuments(true)
        setFileError(null)
        try {
          documents = []
          let remainingCharacters = 500_000
          for (const [index, file] of otherFiles.entries()) {
            setExtractingFile(`Reading file ${index + 1} of ${otherFiles.length} · ${file.name}`)
            let document = extractedFiles.current.get(file.id)
            if (!document) {
              const [result] = await apiClient.extractDocuments([file]).catch(error => {
                throw new Error(`${file.name} · ${error instanceof Error ? error.message : 'Could not read the file'}. Send again to retry.`)
              })
              if (!result) throw new Error(`No document was returned for ${file.name}.`)
              extractedFiles.current.set(file.id, result)
              document = result
            }
            if (remainingCharacters < document.text.length) {
              throw new Error('The combined document text is too large for one message. Remove a file or send the documents in separate messages.')
            }
            remainingCharacters -= document.text.length
            documents.push(document)
          }
        } catch (err) {
          setFileError((err as Error).message || 'Could not read the attached document')
          return
        } finally {
          setIsExtractingDocuments(false)
          setExtractingFile(null)
        }
      }
      const systemPromptOverride = mode.kind === 'skill'
        ? skills.find(s => s.id === mode.skillId)?.instructions
        : undefined

      onSend(trimmed, images.length ? images : undefined, {
        systemPromptOverride,
        viaVoice: pendingViaVoice,
        documents,
        documentRequest: mode.kind === 'resume' ? { template: mode.template, formats: mode.formats } : undefined,
        attachments: otherFiles.map(file => ({
          name: file.name,
          size: file.size,
          type: file.type,
          dataUrl: file.dataUrl,
        })),
      })
    }

    setValue('')
    extractedFiles.current.clear()
    setFiles([])
    setPendingViaVoice(false)
  }, [value, files, isLoading, isExtractingDocuments, disabled, mode, imageMode, settings.model, onSend, onRunAgentMode, onGenerateImage, skills, pendingViaVoice, planModeEnabled])

  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLTextAreaElement>) => {
    // IME keyboards emit Enter while composing; never submit partial text.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void handleSend()
    }
  }, [handleSend])

  const handleChange = useCallback((e: ChangeEvent<HTMLTextAreaElement>) => {
    setValue(e.target.value)
  }, [])

  const charCount = value.length
  const maxChars = 50000
  const isNearLimit = charCount > maxChars * 0.9
  const isOverLimit = charCount > maxChars

  const connectorName = mode.kind === 'agent' && mode.label.startsWith('Connector: ')
    ? mode.label.slice('Connector: '.length).trim()
    : null
  const activeProject = projects?.find(project => project.id === currentProjectId)
  const modeChip = mode.kind === 'image'
    ? { icon: Wand2, label: 'Create an image', placeholder: 'Describe the image to generate…' }
    : mode.kind === 'agent'
      ? { icon: Bot, label: mode.label, placeholder: connectorName ? `Ask ${connectorName}…` : `${mode.label}…` }
      : mode.kind === 'skill'
        ? { icon: Sparkles, label: mode.name, placeholder }
        : mode.kind === 'resume'
          ? { icon: FileText, label: 'Create résumé', placeholder: 'Describe your experience or attach your résumé…' }
          : null
  const effectivePlaceholder = modeChip?.placeholder ?? (imageMode ? 'Describe the image to generate…' : placeholder)

  return (
    <div className="bg-transparent">
      <div className="max-w-3xl mx-auto px-1 pt-2 pb-4 sm:px-4">
        {activeProject && (
          <p className="mb-2 text-xs font-medium text-text-secondary dark:text-text-dark-secondary">Project · {activeProject.name}</p>
        )}
        {modeChip && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent/10 text-accent text-xs font-medium">
              {connectorName
                ? <ConnectorMenuIcon name={connectorName} compact />
                : <modeChip.icon className="w-3.5 h-3.5" />}
              {modeChip.label}
              <button onClick={() => setMode({ kind: 'chat' })} aria-label={`Turn off ${modeChip.label}`} title={`Turn off ${modeChip.label}`} className="ml-0.5 hover:text-accent-hover">
                <X className="w-3 h-3" />
              </button>
            </span>
            {mode.kind === 'resume' && (
              <div role="group" aria-label="Résumé formats" className="flex items-center gap-2 px-1 text-xs">
                {(['pdf', 'docx'] as const).map(format => {
                  const checked = mode.formats.includes(format)
                  return (
                    <label key={format} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        className="accent-accent"
                        checked={checked}
                        disabled={checked && mode.formats.length === 1}
                        onChange={() => setMode({
                          ...mode,
                          formats: checked ? mode.formats.filter(selected => selected !== format) : [...mode.formats, format],
                        })}
                      />
                      {format === 'pdf' ? 'PDF' : 'Word'}
                    </label>
                  )
                })}
              </div>
            )}
            {mode.kind === 'resume' && (
              <label className="flex min-w-0 items-center gap-1.5 px-1 text-xs">
                Résumé template
                <select
                  value={mode.template}
                  disabled={isLoading || isExtractingDocuments}
                  onChange={event => {
                    const template = RESUME_TEMPLATES.find(value => value === event.target.value)
                    if (template) setMode({ ...mode, template })
                  }}
                  className="min-w-0 rounded-lg border border-border bg-surface px-2 py-1.5 text-base dark:border-border-dark dark:bg-surface-dark-secondary sm:text-xs"
                >
                  {RESUME_TEMPLATES.map(template => <option key={template} value={template}>{RESUME_LAYOUTS[template].label}</option>)}
                </select>
              </label>
            )}
            {mode.kind === 'agent' && (
              <button
                type="button"
                onClick={() => setPlanModeEnabled(v => !v)}
                aria-pressed={planModeEnabled}
                title="Propose a plan and wait for your approval before it runs"
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-colors',
                  planModeEnabled
                    ? 'bg-accent text-white'
                    : 'bg-surface-tertiary text-text-tertiary hover:text-text-secondary dark:bg-surface-dark-tertiary dark:hover:text-text-dark-secondary'
                )}
              >
                <ListChecks className="w-3.5 h-3.5" />
                Plan mode
              </button>
            )}
          </div>
        )}

        {files.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2">
            {files.map(file => (
              <div
                key={file.id}
                className="flex items-center gap-2 pl-2 pr-1 py-1.5 rounded-lg bg-surface-tertiary dark:bg-surface-dark-tertiary text-sm"
              >
                {file.preview ? (
                  <img src={file.preview} alt="" className="w-6 h-6 rounded object-cover" />
                ) : file.type.startsWith('image/') ? (
                  <ImageIcon className="w-4 h-4 text-accent" />
                ) : (
                  <FileText className="w-4 h-4 text-accent" />
                )}
                <span className="text-text-primary dark:text-text-dark-primary truncate max-w-[140px]">
                  {file.name}
                </span>
                <button
                  type="button"
                  onClick={() => removeFile(file.id)}
                  aria-label={`Remove ${file.name}`}
                  className="p-1 rounded hover:bg-surface dark:hover:bg-surface-dark text-text-tertiary hover:text-red-500 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {extractingFile && <p role="status" className="mb-2 text-xs text-text-secondary">{extractingFile}</p>}
        {fileError && (
          <p className="text-xs text-red-500 mb-2">{fileError}</p>
        )}

        {voiceError && (
          <p className="text-xs text-red-500 mb-2">{voiceError}</p>
        )}

        <div className="composer relative flex flex-col rounded-3xl transition-colors focus-within:border-accent/40">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.zip,.pdf,.docx,.xlsx,.pptx,.txt,.md,.markdown,.json,.jsonl,.csv"
            className="hidden"
            onChange={handleFileInputChange}
          />

          <textarea
            ref={textareaRef}
            value={value}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            placeholder={effectivePlaceholder}
            aria-label={effectivePlaceholder}
            rows={1}
            disabled={disabled}
            maxLength={maxChars + 100}
            className={cn(
              'w-full min-h-[3.25rem] max-h-[200px] shrink-0 resize-none overflow-y-auto bg-transparent px-5 pt-4 pb-2 text-base leading-7 outline-none',
              'text-text-primary dark:text-text-dark-primary',
              'placeholder:text-text-tertiary dark:placeholder:text-text-dark-tertiary',
              'disabled:opacity-50 scrollbar-thin'
            )}
          />

          <div className="flex items-center gap-0.5 px-2 pb-2.5 sm:gap-1 sm:px-2.5">
          <PlusMenu
            disabled={isLoading || isExtractingDocuments || disabled}
            mode={mode}
            onModeChange={setMode}
            onAttachFiles={() => fileInputRef.current?.click()}
            onScreenshot={handleScreenshot}
            projects={projects}
            currentProjectId={currentProjectId}
            onAddToProject={onAddToProject}
          />

          {connectorName && (
            <span className="self-center" title={`${connectorName} connector`}>
              <ConnectorMenuIcon name={connectorName} compact />
            </span>
          )}

          <div className="flex-1" />
          <ModelSwitcher placement="up" />
            <button
              type="button"
              onClick={handleMicClick}
              disabled={isLoading || isExtractingDocuments || disabled || isTranscribing}
              title={isQuickRecording ? 'Stop and transcribe' : 'Voice input'}
              aria-label={isQuickRecording ? 'Stop recording and transcribe' : 'Start voice input'}
              className={cn(
                'w-9 h-9 shrink-0 flex items-center justify-center rounded-full transition-colors disabled:opacity-40',
                isQuickRecording
                  ? 'bg-red-500 hover:bg-red-600 text-white'
                  : 'text-text-tertiary hover:text-text-primary dark:text-text-dark-tertiary dark:hover:text-text-dark-primary hover:bg-surface-tertiary dark:hover:bg-surface-dark-tertiary'
              )}
            >
              {isTranscribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setVoiceModalOpen(true)}
              disabled={isLoading || isExtractingDocuments || disabled || isTranscribing || isQuickRecording}
              title="Voice mode"
              aria-label="Open voice mode"
              className="w-9 h-9 shrink-0 flex items-center justify-center rounded-full text-text-tertiary hover:text-text-primary dark:text-text-dark-tertiary dark:hover:text-text-dark-primary hover:bg-surface-tertiary dark:hover:bg-surface-dark-tertiary transition-colors disabled:opacity-40"
            >
              <AudioLines className="w-4 h-4" />
            </button>
            {isLoading ? (
              <button
                type="button"
                onClick={onStop}
                className="ml-1 w-9 h-9 shrink-0 flex items-center justify-center rounded-full bg-text-primary dark:bg-text-dark-primary text-surface dark:text-surface-dark hover:opacity-90 active:scale-[0.97] transition-[opacity,transform]"
                title="Stop generation"
                aria-label="Stop generation"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={(!value.trim() && files.length === 0) || isExtractingDocuments || disabled}
                className={cn(
                  'ml-1 w-9 h-9 shrink-0 flex items-center justify-center rounded-full transition-[background-color,transform]',
                  (value.trim() || files.length > 0)
                    ? 'bg-accent hover:bg-accent-hover text-white active:scale-[0.97]'
                    : 'bg-surface-tertiary dark:bg-surface-dark-secondary text-text-tertiary dark:text-text-dark-tertiary cursor-not-allowed'
                )}
                title="Send message"
                aria-label="Send message"
              >
                {isExtractingDocuments
                  ? <Loader2 className="w-4 h-4 animate-spin" />
                  : <ArrowUp className="w-5 h-5" strokeWidth={2} />}
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between mt-2 px-1">
          <div className="flex items-center gap-1 text-xs text-text-tertiary dark:text-text-dark-tertiary">
            <kbd className="px-1 rounded border border-border dark:border-border-dark font-mono text-[11px] leading-4">Enter</kbd>
            <span className="mr-2">send</span>
            <kbd className="px-1 rounded border border-border dark:border-border-dark font-mono text-[11px] leading-4">Shift</kbd>
            <kbd className="px-1 rounded border border-border dark:border-border-dark font-mono text-[11px] leading-4">Enter</kbd>
            <span>new line</span>
          </div>
          {/* Hidden for whitespace-only input, which isn't sendable anyway. */}
          {value.trim().length > 0 && (
            <span className={cn(
              'text-xs font-mono tabular-nums text-text-tertiary dark:text-text-dark-tertiary',
              isOverLimit && 'text-red-500',
              isNearLimit && !isOverLimit && 'text-amber-500',
            )}>
              {isNearLimit ? `${charCount}/${maxChars} characters` : (() => {
                const tokens = Math.ceil(charCount / 4)
                return `~${tokens} ${tokens === 1 ? 'token' : 'tokens'}`
              })()}
            </span>
          )}
        </div>
      </div>

      {voiceModalOpen && (
        <VoiceRecordingModal
          onClose={() => setVoiceModalOpen(false)}
          onTranscribed={insertTranscript}
        />
      )}
    </div>
  )
}
