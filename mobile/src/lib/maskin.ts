// Tekster om service og EU-kontroll for en maskin.
import type { Maskin } from "./kjerne";

export function maskinMerker(m: Maskin): { tekst: string; forfalt: boolean }[] {
  const ut: { tekst: string; forfalt: boolean }[] = [];
  const enhet = m.meter_unit === "km" ? "km" : "timer";
  if (m.service_status === "forfalt") ut.push({ tekst: "Service forfalt", forfalt: true });
  else if (m.service_status === "snart")
    ut.push({
      tekst: m.service_remaining != null ? `Service om ${Math.max(0, Math.round(m.service_remaining))} ${enhet}` : "Service snart",
      forfalt: false,
    });
  if (m.eu_status === "forfalt") ut.push({ tekst: "EU-kontroll forfalt", forfalt: true });
  else if (m.eu_status === "snart" && m.eu_control_due)
    ut.push({ tekst: `EU-kontroll ${new Date(`${m.eu_control_due}T00:00:00`).toLocaleDateString("nb-NO", { day: "numeric", month: "short" })}`, forfalt: false });
  return ut;
}
