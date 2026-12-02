export const AVATAR_COLORS = {
  clay: '#9e432c',
  green: '#237047',
  blue: '#2858b8',
  violet: '#6743b2',
  pink: '#a33067',
  slate: '#475569',
} as const

export function avatarBackground(color: string, id: string): string {
  if (Object.prototype.hasOwnProperty.call(AVATAR_COLORS, color)) return AVATAR_COLORS[color as keyof typeof AVATAR_COLORS]
  const colors = Object.values(AVATAR_COLORS)
  const index = [...id].reduce((total, char) => total + char.charCodeAt(0), 0) % colors.length
  return colors[index]
}
