import { describe, expect, it } from 'vitest'
import { SUGGESTED_CONNECTORS } from './ConnectorsPage'
import { parseConnectorArguments } from './ConnectorModal'

describe('MCP catalog configuration audit', () => {
  it('uses unique connector names and identifiers', () => {
    expect(new Set(SUGGESTED_CONNECTORS.map(entry => entry.id)).size).toBe(SUGGESTED_CONNECTORS.length)
    expect(new Set(SUGGESTED_CONNECTORS.map(entry => entry.name)).size).toBe(SUGGESTED_CONNECTORS.length)
  })

  it.each(SUGGESTED_CONNECTORS)('$name declares its setup requirements without embedded credentials', entry => {
    if (!entry.command) {
      expect(entry.args).toBeUndefined()
      expect(entry.env).toBeUndefined()
      expect(entry.note || entry.id === 'custom').toBeTruthy()
      return
    }

    expect(['npx', 'mcp-server-sqlite', 'python3']).toContain(entry.command)
    expect(entry.note).toBeTruthy()
    const args = parseConnectorArguments(entry.args ?? '')
    expect(args.length).toBeGreaterThan(0)
    for (const arg of args) {
      if (!arg.includes('://')) continue
      const url = new URL(arg)
      expect(url.username).toBe('')
      expect(url.password).toBe('')
      expect(url.href).not.toContain('/sse')
    }
    for (const line of entry.env?.split('\n') ?? []) {
      expect(line).toMatch(/^[A-Z_][A-Z_0-9]*=$/)
    }
  })
})
