import axios from 'axios'

const API_BASE =
  import.meta.env.VITE_API_URL ||
  'https://formpilot-production-ced2.up.railway.app'

const client = axios.create({
  baseURL: API_BASE,
  timeout: 10000
})

client.interceptors.request.use((config) => {
  const token = localStorage.getItem('fp_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

client.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('fp_token')
      localStorage.removeItem('fp_chatid')
      window.location.href = '/login'
    }
    return Promise.reject(err)
  }
)

export default client