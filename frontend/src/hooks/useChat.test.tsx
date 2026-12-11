import type { ReactNode } from 'react'
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiClient, HttpResponseError, TerminalChatError } from '@/api/client'
import { FLUX_IMAGE_MODEL } from '@/lib/models'
import * as downloads from '@/lib/download'
import { SettingsProvider } from '@/hooks/useSettings'
import { useChat } from '@/hooks/useChat'
import type { Message } from '@/types'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function wrapper({ children }: { children: ReactNode }) {
  return <SettingsProvider>{children}</SettingsProvider>
}

describe('useChat multi-conversation execution', () => {
  afterEach(() => vi.restoreAllMocks())

  it('keeps running replies attached to their original conversations', async () => {
    const first = deferred<string>()
    const second = deferred<string>()
    vi.spyOn(apiClient, 'chat')
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)

    const updates = new Map<string, Message[]>()
    const onConversationUpdate = (id: string, messages: Message[]) => {
      updates.set(id, messages)
    }
    const { result, rerender } = renderHook(
      ({ activeConversationId }) => useChat({ activeConversationId, onConversationUpdate }),
      { initialProps: { activeConversationId: 'chat-a' }, wrapper },
    )

    act(() => result.current.setMessages([], 'chat-a'))
    let firstRun!: Promise<void>
    act(() => {
      firstRun = result.current.sendMessage('first question', undefined, { conversationId: 'chat-a' })
    })
    expect(result.current.isLoading).toBe(true)

    rerender({ activeConversationId: 'chat-b' })
    act(() => result.current.setMessages([], 'chat-b'))
    expect(result.current.isLoading).toBe(false)

    let secondRun!: Promise<void>
    act(() => {
      secondRun = result.current.sendMessage('second question', undefined, { conversationId: 'chat-b' })
    })

    await act(async () => {
      first.resolve('first answer')
      await firstRun
    })
    const chatA = updates.get('chat-a') ?? []
    expect(chatA[chatA.length - 1]?.content).toBe('first answer')
    expect(result.current.messages.some(message => message.content === 'first answer')).toBe(false)

    await act(async () => {
      second.resolve('second answer')
      await secondRun
    })
    expect(result.current.messages[result.current.messages.length - 1]?.content).toBe('second answer')
    const chatB = updates.get('chat-b') ?? []
    expect(chatB[chatB.length - 1]?.content).toBe('second answer')
  })
  it.each([
    { failure: new TerminalChatError('VyceAI rejected the request.'), recoverable: false },
    { failure: new HttpResponseError(400, 'Invalid request.'), recoverable: false },
    { failure: new HttpResponseError(409, 'Request already submitted.'), recoverable: true },
    { failure: new TypeError('Connection lost.'), recoverable: true },
  ])('keeps recovery only for uncertain failures ($failure.message)', async ({ failure, recoverable }) => {
    vi.spyOn(apiClient, 'chat').mockRejectedValue(failure)
    const { result } = renderHook(() => useChat({ activeConversationId: 'chat' }), { wrapper })
    await act(async () => { await result.current.sendMessage('Hello') })

    const reply = result.current.messages.slice(-1)[0]!
    expect(reply.content).toBe(failure.message)
    expect(Boolean(reply.recoveryRequestId)).toBe(recoverable)
    if (recoverable) {
      vi.spyOn(apiClient, 'recoverChatReply').mockRejectedValue(new HttpResponseError(404, 'No recoverable reply was found.'))
      await act(async () => { await result.current.recoverReply(reply.id) })
      expect(result.current.messages.slice(-1)[0]?.recoveryRequestId).toBeUndefined()
      expect(result.current.messages.slice(-1)[0]?.content).toBe(failure.message)
    }
  })

  it('preserves a truncated reply and retries without duplicating the prompt', async () => {
    const chat = vi.spyOn(apiClient, 'chat')
      .mockImplementationOnce(async (_messages, options) => {
        options?.onChunk?.({ content: 'The first step is', finishReason: 'length' })
        return 'The first step is'
      })
      .mockResolvedValueOnce('Full answer')
    const { result } = renderHook(() => useChat({ activeConversationId: 'chat' }), { wrapper })
    await act(async () => { await result.current.sendMessage('Explain the steps') })

    const [prompt, reply] = result.current.messages
    expect(reply).toMatchObject({ content: 'The first step is', replyState: 'truncated', error: false })
    await act(async () => { await result.current.regenerate(reply.id, { model: 'gemini-3.5-flash-lite' }) })

    expect(chat).toHaveBeenCalledTimes(2)
    expect(result.current.messages).toHaveLength(2)
    expect(result.current.messages[0]).toEqual(prompt)
    expect(result.current.messages[1]).toMatchObject({ content: 'Full answer', replyState: undefined })
  })

  it('stops a stalled reply and retries with the original prompt, context, and user message', async () => {
    vi.useFakeTimers()
    try {
      const chat = vi.spyOn(apiClient, 'chat')
        .mockImplementationOnce((_messages, options) => new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
        }))
        .mockResolvedValueOnce('Replacement answer')
      const { result } = renderHook(() => useChat({ activeConversationId: 'chat' }), { wrapper })
      act(() => result.current.setMessages([
        { id: 'earlier-user', role: 'user', content: 'Earlier question', timestamp: 1 },
        { id: 'earlier-assistant', role: 'assistant', content: 'Earlier answer', timestamp: 2 },
      ]))
      act(() => { void result.current.sendMessage('Current question', undefined, { systemPromptOverride: 'Project instructions' }) })
      const userId = result.current.messages[2].id
      const replyId = result.current.messages[3].id
      expect(result.current.messages[3].replyState).toBe('waiting')
      act(() => vi.advanceTimersByTime(45_000))
      expect(result.current.messages[3].replyState).toBe('stalled')
      await act(async () => { await result.current.regenerate(replyId, { model: 'alternate' }) })
      expect(chat.mock.calls[0][1]?.signal?.aborted).toBe(true)
      expect(chat.mock.calls[1][1]?.model).toBe('alternate')
      expect(chat.mock.calls[1][0].map(message => message.content).slice(1)).toEqual([
        'Earlier question', 'Earlier answer', 'Current question',
      ])
      expect(chat.mock.calls[1][0][0].content).toContain('Project instructions')
      expect(result.current.messages).toHaveLength(4)
      expect(result.current.messages[2].id).toBe(userId)
      expect(result.current.messages[3].content).toBe('Replacement answer')
    } finally { vi.useRealTimers() }
  })

  it('marks a reply stopped even when it never received text', async () => {
    const pending = deferred<string>()
    vi.spyOn(apiClient, 'chat').mockReturnValueOnce(pending.promise)
    const { result } = renderHook(() => useChat({ activeConversationId: 'chat' }), { wrapper })
    let run!: Promise<void>
    act(() => { run = result.current.sendMessage('Hello', undefined, { systemPromptOverride: 'Instructions' }) })
    act(() => result.current.stopGeneration())
    await act(async () => { pending.resolve('Late answer'); await run })
    expect(result.current.isLoading).toBe(false)
    expect(result.current.messages[1]).toMatchObject({ replyState: 'stopped', content: '' })
    expect(result.current.messages[1].recoveryRequestId).toBeUndefined()
  })

  it('retries an old FLUX error on the image endpoint using the original prompt', async () => {
    const chat = vi.spyOn(apiClient, 'chat')
    const image = vi.spyOn(apiClient, 'generateImages').mockResolvedValue(['data:image/png;base64,example'])
    const { result } = renderHook(() => useChat({ activeConversationId: 'chat' }), { wrapper })
    act(() => result.current.setMessages([
      { id: 'prompt', role: 'user', content: 'Draw a mountain', timestamp: 1 },
      { id: 'reply', role: 'assistant', content: 'Previous routing error', model: FLUX_IMAGE_MODEL, error: true, timestamp: 2 },
    ]))
    await act(async () => { await result.current.regenerate('reply') })

    expect(chat).not.toHaveBeenCalled()
    expect(image).toHaveBeenCalledWith('Draw a mountain', expect.objectContaining({ model: FLUX_IMAGE_MODEL }))
    expect(result.current.messages.slice(-1)[0]?.generatedImages).toEqual(['data:image/png;base64,example'])
  })

  it('keeps a fully failed draft and retries PDF and Word independently without the model', async () => {
    const summary = 'An analyst résumé.'
    const body = '# Mira Rao\n\n## Skills\n\n- SQL'
    const chat = vi.spyOn(apiClient, 'chat').mockResolvedValue(`Chat summary: ${summary}\n\n${body}`)
    const exporter = vi.spyOn(downloads, 'createGeneratedDocument').mockRejectedValue(new Error('Export failed'))
    const onConversationUpdate = vi.fn()
    const { result } = renderHook(() => useChat({ activeConversationId: 'chat', onConversationUpdate }), { wrapper })
    await act(async () => {
      await result.current.sendMessage('Data analyst with SQL experience', undefined, {
        documentRequest: { formats: ['pdf', 'docx'], template: 'resume' },
      })
    })

    const reply = result.current.messages.slice(-1)[0]!
    expect(reply).toMatchObject({
      content: '', documentOutput: body, documentSummary: summary, generatedFiles: [],
      documentProgress: { stage: 'finished', formats: { pdf: 'failed', docx: 'failed' } },
    })
    expect(onConversationUpdate).toHaveBeenLastCalledWith('chat', expect.arrayContaining([reply]))
    const pdf = { name: 'mira-rao.pdf', size: 1, type: 'application/pdf', dataUrl: 'data:application/pdf;base64,AA==' }
    const docx = { ...pdf, name: 'mira-rao.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
    const pendingPdf = deferred<typeof pdf>()
    exporter.mockClear().mockImplementation(async (_body, _name, format) => format === 'pdf' ? pendingPdf.promise : docx)
    await act(async () => {
      const rebuildPdf = result.current.retryDocument(reply.id, 'pdf')
      await result.current.retryDocument(reply.id, 'pdf')
      await result.current.retryDocument(reply.id, 'docx')
      pendingPdf.resolve(pdf)
      await rebuildPdf
    })

    expect(chat).toHaveBeenCalledTimes(1)
    expect(exporter.mock.calls).toEqual([
      [body, reply.documentBaseName, 'pdf', 'resume'],
      [body, reply.documentBaseName, 'docx', 'resume'],
    ])
    expect(result.current.messages.slice(-1)[0]).toMatchObject({
      generatedFiles: [docx, pdf],
      documentProgress: { stage: 'finished', formats: { pdf: 'ready', docx: 'ready' } },
    })
    expect(onConversationUpdate).toHaveBeenLastCalledWith('chat', result.current.messages)
  })

})
