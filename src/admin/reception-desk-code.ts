export function normalizeReceptionDeskCode(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const code = value.trim();
  return /^[0-9]{1,2}$/.test(code) ? code.padStart(2, '0') : code;
}
