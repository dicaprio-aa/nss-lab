export function normalizePhone(value: string): string | null {
  const input = value.trim()
  if (!/^[+0-9().\s-]{7,20}$/.test(input)) return null

  let digits = input.replace(/\D/g, '')
  const explicitInternational = input.startsWith('+') || digits.startsWith('00')
  if (digits.startsWith('00')) digits = digits.slice(2)

  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`
  if (/^910[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(3)}`

  if (explicitInternational && /^[1-9]\d{6,14}$/.test(digits)) return `+${digits}`
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`
  if (digits.length > 10 && /^[1-9]\d{6,14}$/.test(digits)) {
    return `+${digits}`
  }
  return null
}
