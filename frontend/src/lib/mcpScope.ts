/** Route explicit, tool-only MCP requests through the approval-capable agent stream. */
export function requestsExclusiveMcpTool(prompt: string): boolean {
  const exclusion = /\bonly\b|\bexclusively\b|\b(?:do not|don['’]t|never)\s+(?:use|call|run|invoke|fall back)\b|\b(?:no|without)\s+(?:other tools|alternatives|fallbacks|web_search|rag_query)\b/i
  const reference = /\bmcp__[\w-]+__[\w-]+\b/i.test(prompt)
    || (/\b(?:MCP|GitHub)\b/i.test(prompt) && /\b[a-z][a-z0-9]+_[a-z0-9_]+\b/i.test(prompt))
  return reference && exclusion.test(prompt)
}
