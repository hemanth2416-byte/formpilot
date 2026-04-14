import client from './client'

export async function fetchOverview() {
  const { data } = await client.get('/api/dashboard/overview')
  return data
}

export async function fetchApplications() {
  const { data } = await client.get('/api/dashboard/applications')
  return data
}

export async function updateApplicationStatus(id, status) {
  const { data } = await client.patch(`/api/dashboard/applications/${id}`, {
    status
  })
  return data
}

export async function fetchProfile() {
  const { data } = await client.get('/api/dashboard/profile')
  return data
}

export async function saveProfile(profile) {
  const { data } = await client.put('/api/dashboard/profile', {
    profile
  })
  return data
}

export async function fetchResume() {
  const { data } = await client.get('/api/dashboard/resume')
  return data
}

export async function uploadResume(file) {
  const formData = new FormData()
  formData.append('resume', file)

  const { data } = await client.post('/api/dashboard/resume', formData, {
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })

  return data
}

export async function fetchSettings() {
  const { data } = await client.get('/api/dashboard/settings')
  return data
}
