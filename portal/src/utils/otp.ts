/** Extract one code only. Never concatenate unrelated numbers from a copied message. */
export function pastedOtp(text: string, digits: number): string | null {
  const plain = text.trim();
  const max = Math.max(12, digits);
  if (/^[a-zA-Z0-9]+$/.test(plain) && /\d/.test(plain) && plain.length >= 4 && plain.length <= max) return plain;
  const groups = plain.match(/\d+(?:[ \t\u00a0\u202f–—-]+\d+)*/g) ?? [];
  const codes = groups.map(group => group.replace(/\D/g, "")).filter(code => code.length >= 4 && code.length <= max);
  const exact = codes.filter(code => code.length === digits);
  return exact.length === 1 ? exact[0]! : codes.length === 1 ? codes[0]! : null;
}
