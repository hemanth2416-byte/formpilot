import { createContext, useContext, useState } from 'react'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem('fp_token'))
  const [chatId, setChatId] = useState(() => localStorage.getItem('fp_chatid'))
  const [user, setUser] = useState(null)

  function login(newToken, newChatId) {
    setToken(newToken)
    setChatId(newChatId)
    localStorage.setItem('fp_token', newToken)
    localStorage.setItem('fp_chatid', newChatId)
  }

  function logout() {
    setToken(null)
    setChatId(null)
    setUser(null)
    localStorage.removeItem('fp_token')
    localStorage.removeItem('fp_chatid')
  }

  return (
    <AuthContext.Provider value={{ token, chatId, user, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}