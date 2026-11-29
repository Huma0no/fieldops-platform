/** Shared session state for the Dispatch panel. */
import { createContext, useContext, useState, useEffect } from 'react'
import { api, userStorageKey } from '@shared/api.js'

const AuthContext = createContext(null)

function getSession () {
  try {
    const raw = localStorage.getItem(userStorageKey())
    return raw ? { dispatcher: JSON.parse(raw) } : null
  } catch (_) {
    return null
  }
}

export function AuthProvider ({ children }) {
  const [session, setSession] = useState(() => getSession())

  useEffect(() => {
    function onExpired () {
      localStorage.removeItem(userStorageKey())
      setSession(null)
    }
    window.addEventListener('auth:expired', onExpired)
    if (session) {
      api.get('/auth/me').then(({ user }) => {
        if (!['DISPATCH_OWNER', 'DISPATCHER'].includes(user.role)) throw new Error('This account does not have Dispatch access')
        login(user)
      }).catch(() => {})
    }
    return () => window.removeEventListener('auth:expired', onExpired)
  }, [])

  function login (user) {
    localStorage.setItem(userStorageKey(), JSON.stringify(user))
    setSession({ dispatcher: user })
  }

  async function logout () {
    try { await api.post('/auth/logout', {}) } catch (_) {}
    localStorage.removeItem(userStorageKey())
    setSession(null)
  }

  return <AuthContext.Provider value={{ session, login, logout }}>{children}</AuthContext.Provider>
}

export function useAuth () {
  return useContext(AuthContext)
}
