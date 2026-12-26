// Accept only absolute web addresses. Display exactly the canonical URL that
// the receiver can choose to open, including its ASCII hostname.
export function webAddress(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !/^https?:\/\/[^/\\]/i.test(value) ||
    /[\x00-\x20\x7f\\\u202a-\u202e\u2066-\u2069]/.test(value)
  )
    return
  try {
    const u = new URL(value)
    if (!u.username && !u.password && u.hostname && u.href.length <= 2048) return u.href
  } catch {}
}
