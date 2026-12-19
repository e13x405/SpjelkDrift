// QR-etikettene har id-en kortet ned til 22 tegn (base64url av de 16 bytene) så koden blir enklere å lese.
// Her gjøres den om til vanlig uuid igjen, uten oppslag, så det virker også uten dekning.
const TEGN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Kort id (22 tegn) til uuid. Gir null hvis teksten ikke er en kort id. */
export function kortIdTilUuid(kort: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(kort)) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const tegn of kort) {
    buffer = (buffer << 6) | TEGN.indexOf(tegn);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  if (bytes.length !== 16) return null;
  const hex = bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
