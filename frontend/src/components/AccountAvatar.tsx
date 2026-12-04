import { avatarBackground } from '@/lib/avatars'

export function AccountAvatar({ name, id, color = '', photo, className }: {
  name: string
  id: string
  color?: string
  photo?: string | null
  className: string
}) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]?.toLocaleUpperCase()).join('') || '?'
  return (
    <span aria-hidden="true" className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-white ${className}`}
      style={{ backgroundColor: avatarBackground(color, id) }}>
      {initials}
      {photo && <img alt="" src={photo} className="absolute inset-0 h-full w-full object-cover" />}
    </span>
  )
}
