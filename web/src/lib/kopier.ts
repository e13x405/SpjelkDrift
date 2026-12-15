// Kopier tekst til utklippstavlen. `navigator.clipboard` finnes bare på HTTPS og localhost, så på demoen
// (http via Tailscale) faller vi tilbake til et skjult tekstfelt og `execCommand("copy")`. Gir false hvis
// ingen av delene virket, så knappen kan be brukeren kopiere selv.
export async function kopier(tekst: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(tekst);
      return true;
    }
  } catch {
    // Prøv reserven under.
  }
  const felt = document.createElement("textarea");
  felt.value = tekst;
  felt.setAttribute("readonly", "");
  felt.style.position = "fixed";
  felt.style.top = "0";
  felt.style.opacity = "0";
  document.body.appendChild(felt);
  felt.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  felt.remove();
  return ok;
}
