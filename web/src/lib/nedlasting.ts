/**
 * Lagrer en blob som fil. Lenken legges i dokumentet før klikket (Safari på Mac
 * ignorerer ellers klikket), og adressen frigis først etter en stund (Safari
 * starter lagringen asynkront, så for tidlig revoke gir tom eller manglende fil).
 */
export function lagreFil(blob: Blob, navn: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = navn;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.append(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}
