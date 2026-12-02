import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react'
import { apiClient, type PlatformUser, type ProfileDetails } from '@/api/client'

export interface UserProfile {
  id: string
  name: string
  email: string
  bio: string
  jobTitle: string
  location: string
  avatarColor: string
  createdAt: number
  role: string
}

function toProfile(user: PlatformUser): UserProfile {
  return { ...user, bio: user.bio ?? '', jobTitle: user.jobTitle ?? '', location: user.location ?? '', avatarColor: user.avatarColor ?? '' }
}

interface AuthContextType {
  currentUser: UserProfile | null
  /** True when the server granted this account the admin role. Admin-only
   *  endpoints (code execution, Cowork, MCP, hooks, schedules, background
   *  processes) return 403 for everyone else, so the UI hides or disables them. */
  isAdmin: boolean
  isReady: boolean
  signup: (name: string, email: string, password: string) => Promise<void>
  login: (email: string, password: string, admin?: boolean) => Promise<void>
  updateProfile: (profile: ProfileDetails) => Promise<void>
  photoUrl: string | null
  changePhoto: (photo: File | null) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthContextType>({
  currentUser: null,
  isAdmin: false,
  isReady: false,
  signup: async () => {},
  login: async () => {},
  updateProfile: async () => {},
  photoUrl: null,
  changePhoto: async () => {},
  logout: () => {},
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null)
  const [isReady, setReady] = useState(false)
  const [photo, setPhoto] = useState<{ userId: string; url: string } | null>(null)
  const [photoRevision, setPhotoRevision] = useState(0)
  const userId = currentUser?.id

  useEffect(() => {
    const controller = new AbortController()
    apiClient.currentUser(controller.signal)
      .then(user => { if (!controller.signal.aborted) setCurrentUser(user ? toProfile(user) : null) })
      .catch(() => { if (!controller.signal.aborted) setCurrentUser(null) })
      .finally(() => { if (!controller.signal.aborted) setReady(true) })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    let url: string | undefined
    void apiClient.profilePhoto(controller.signal).then(blob => {
      if (controller.signal.aborted) return
      url = blob ? URL.createObjectURL(blob) : undefined
      setPhoto(url ? { userId, url } : null)
    }).catch(() => {
      if (!controller.signal.aborted) setPhoto(null)
    })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [userId, photoRevision])

  const signup = useCallback(async (name: string, email: string, password: string) => {
    if (!name.trim()) throw new Error('Name is required')
    if (!email.trim()) throw new Error('Email is required')
    if (password.length < 10) throw new Error('Password must be at least 10 characters')
    const { user } = await apiClient.signup(name.trim(), email.trim(), password)
    setCurrentUser(toProfile(user))
  }, [])

  const login = useCallback(async (email: string, password: string, admin = false) => {
    const { user } = await apiClient.login(email.trim(), password, admin)
    setCurrentUser(toProfile(user))
  }, [])

  const logout = useCallback(() => {
    void apiClient.logout()
    setCurrentUser(null)
  }, [])

  const updateProfile = useCallback(async (profile: ProfileDetails) => {
    const user = await apiClient.updateProfile(profile)
    setCurrentUser(current => current?.id === user.id ? toProfile(user) : current)
  }, [])

  const changePhoto = useCallback(async (file: File | null) => {
    await apiClient.changeProfilePhoto(file)
    setPhoto(null)
    setPhotoRevision(revision => revision + 1)
  }, [])

  return (
    <AuthContext.Provider value={{
      currentUser, isAdmin: currentUser?.role === 'admin', isReady, signup, login, updateProfile, logout,
      photoUrl: photo && photo.userId === userId ? photo.url : null, changePhoto,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
