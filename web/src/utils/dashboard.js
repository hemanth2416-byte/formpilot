const STATUS_LABELS = {
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  rejected: 'Rejected',
  archived: 'Archived'
}

export const STATUS_OPTIONS = Object.keys(STATUS_LABELS).map((value) => ({
  value,
  label: STATUS_LABELS[value]
}))

export function statusTone(status) {
  switch (String(status || '').toLowerCase()) {
    case 'interviewing':
      return 'warning'
    case 'offer':
      return 'success'
    case 'rejected':
      return 'danger'
    case 'archived':
      return 'muted'
    default:
      return 'default'
  }
}

export function formatStatus(status) {
  return STATUS_LABELS[String(status || '').toLowerCase()] || 'Applied'
}

export function formatDateTime(value) {
  if (!value) return 'Not synced yet'
  const input = typeof value === 'number' ? value : Date.parse(value)
  if (!input || Number.isNaN(input)) return 'Not synced yet'

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(input)
}

export function formatShortDate(value) {
  if (!value) return 'Unknown'
  const input = typeof value === 'number' ? value : Date.parse(value)
  if (!input || Number.isNaN(input)) return 'Unknown'

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(input)
}

export function formatRelativeAge(value) {
  if (!value) return 'Not available'
  const input = typeof value === 'number' ? value : Date.parse(value)
  if (!input || Number.isNaN(input)) return 'Not available'

  const diffMs = Date.now() - input
  const dayMs = 24 * 60 * 60 * 1000
  const days = Math.floor(diffMs / dayMs)

  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days} days ago`

  const weeks = Math.floor(days / 7)
  if (weeks < 5) return `${weeks} week${weeks === 1 ? '' : 's'} ago`

  const months = Math.floor(days / 30)
  return `${months} month${months === 1 ? '' : 's'} ago`
}

export function normalizeArray(value) {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item || '').trim())
      .filter(Boolean)
  }
  if (!value) return []
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

export function listToTextarea(value) {
  return normalizeArray(value).join('\n')
}

export function commaList(value) {
  return normalizeArray(value).join(', ')
}

export function parseLineList(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function parseCommaList(value) {
  return normalizeArray(value)
}

export function createProfileDraft(profile = {}) {
  return {
    firstName: String(profile.firstName || ''),
    lastName: String(profile.lastName || ''),
    email: String(profile.email || ''),
    phone: String(profile.phone || ''),
    locationCity: String(profile.locationCity || profile.city || ''),
    locationState: String(profile.locationState || profile.state || ''),
    country: String(profile.country || profile.locationCountry || ''),
    currentTitle: String(profile.currentTitle || ''),
    currentCompany: String(profile.currentCompany || ''),
    linkedin: String(profile.linkedin || ''),
    website: String(profile.website || profile.portfolio || ''),
    workAuthUS: String(profile.workAuthUS || profile.workAuthorization || ''),
    desiredSalary: String(profile.desiredSalary || profile.salaryMin || ''),
    workModePreference: String(profile.workModePreference || profile.remotePreference || ''),
    availableStartDate: String(profile.availableStartDate || profile.startDate || ''),
    summary: String(profile.summary || ''),
    skillsText: commaList(profile.skills),
    experienceText: listToTextarea(profile.experience || profile.workExperience),
    educationText: listToTextarea(profile.education)
  }
}

export function buildProfilePayload(draft = {}) {
  return {
    firstName: String(draft.firstName || '').trim(),
    lastName: String(draft.lastName || '').trim(),
    email: String(draft.email || '').trim(),
    phone: String(draft.phone || '').trim(),
    locationCity: String(draft.locationCity || '').trim(),
    locationState: String(draft.locationState || '').trim(),
    country: String(draft.country || '').trim(),
    currentTitle: String(draft.currentTitle || '').trim(),
    currentCompany: String(draft.currentCompany || '').trim(),
    linkedin: String(draft.linkedin || '').trim(),
    website: String(draft.website || '').trim(),
    workAuthUS: String(draft.workAuthUS || '').trim(),
    desiredSalary: String(draft.desiredSalary || '').trim(),
    workModePreference: String(draft.workModePreference || '').trim(),
    availableStartDate: String(draft.availableStartDate || '').trim(),
    summary: String(draft.summary || '').trim(),
    skills: parseCommaList(draft.skillsText),
    experience: parseLineList(draft.experienceText),
    education: parseLineList(draft.educationText)
  }
}

export function buildProfilePatchPayload(draft = {}, originalProfile = {}) {
  const next = buildProfilePayload(draft)
  const base = buildProfilePayload(createProfileDraft(originalProfile))
  const patch = {}
  const keys = new Set([...Object.keys(base), ...Object.keys(next)])

  for (const key of keys) {
    if (JSON.stringify(base[key] ?? null) !== JSON.stringify(next[key] ?? null)) {
      patch[key] = next[key]
    }
  }

  return patch
}
