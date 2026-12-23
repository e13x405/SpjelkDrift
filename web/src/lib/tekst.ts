// Visningstekster for verdier fra API-et.
import type { Arbeid, Avtalelinje, Sted, StedType, Tur } from "./typer";
import { visAreal, visMeter } from "./geo";

export const stedTyper: { verdi: StedType; navn: string }[] = [
  { verdi: "vei", navn: "Vei" },
  { verdi: "parkering", navn: "Parkering" },
  { verdi: "naering", navn: "Næringsbygg" },
  { verdi: "privat", navn: "Privat innkjørsel" },
  { verdi: "annet", navn: "Annet" },
];

export const arbeidValg: { verdi: Arbeid; navn: string }[] = [
  { verdi: "begge", navn: "Begge" },
  { verdi: "broyting", navn: "Brøyting" },
  { verdi: "stroing", navn: "Strøing" },
];

export const arbeidNavn: Record<Arbeid, string> = { begge: "Brøyting og strøing", broyting: "Bare brøyting", stroing: "Bare strøing" };

/** «Bare strøing» der det skiller seg ut. Begge deler er det vanlige og sies ikke. */
export const arbeidMerke = (s: Sted) => (s.effective_work === "begge" ? null : arbeidNavn[s.effective_work]);

export const stedTypeNavn = (k: StedType) => stedTyper.find((t) => t.verdi === k)?.navn ?? k;

/** «Rute Nord» heter det allerede, men en rute som heter «Nord» trenger ordet foran. */
export const ruteTekst = (navn: string[]) => navn.map((n) => (/^rut[ea]\b/i.test(n) ? n : `Rute ${n}`)).join(", ");

export function stedMal(s: Sted): string | null {
  if (s.length_m) return visMeter(s.length_m);
  if (s.area_m2) return visAreal(s.area_m2);
  return null;
}

const kortDag = (d: Date) =>
  d.toLocaleDateString("nb-NO", { day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });

/** Når noe sist skjedde: «i dag 04.32», «i går 04.32», ellers datoen (med klokkeslett om man ber om det). */
export function sistTekst(iso: string, medKlokke = false): string {
  const d = new Date(iso);
  const dag = (forskyv: number) => {
    const x = new Date();
    x.setDate(x.getDate() - forskyv);
    return x.toDateString() === d.toDateString();
  };
  if (dag(0)) return `i dag ${klokke(iso)}`;
  if (dag(1)) return `i går ${klokke(iso)}`;
  return medKlokke ? `${kortDag(d)} ${klokke(iso)}` : kortDag(d);
}

const kr = new Intl.NumberFormat("nb-NO", { style: "currency", currency: "NOK", maximumFractionDigits: 2 });
/** «45 min», «2 t» eller «2 t 10 min». */
export function visMinutter(minutter: number): string {
  const min = Math.max(0, Math.round(minutter));
  const t = Math.floor(min / 60);
  return [t > 0 && `${t} t`, (t === 0 || min % 60 > 0) && `${min % 60} min`].filter(Boolean).join(" ");
}

const helKr = new Intl.NumberFormat("nb-NO", { style: "currency", currency: "NOK", maximumFractionDigits: 0 });
export const visKroner = (ore: number) => kr.format(ore / 100);
/** Uten «,00» når beløpet er i hele kroner. */
export const visBelop = (ore: number) => (ore % 100 === 0 ? helKr.format(ore / 100) : visKroner(ore));

export const linjeTyper: { verdi: Avtalelinje["kind"]; navn: string }[] = [
  { verdi: "fastpris", navn: "Fastpris" },
  { verdi: "per_tur", navn: "Per tur" },
  { verdi: "per_time", navn: "Per time" },
  { verdi: "per_jobb", navn: "Per jobb" },
];

/** Hva sjåføren gjør på turen. Rekkefølgen er den samme som i appen. */
export const aktivitetNavn: Record<NonNullable<Avtalelinje["activity"]>, string> = {
  broyting: "Brøyting",
  stroing: "Strøing",
  hovling: "Høvling",
  bortkjoring: "Bortkjøring av snø",
  annet: "Annet",
};

/** Hvorfor sjåføren hoppet over stedet. */
export const grunnNavn: Record<NonNullable<Tur["stops"][number]["skip_reason"]>, string> = {
  bil_i_veien: "Bil i veien",
  last_port: "Låst port",
  allerede_ryddet: "Allerede ryddet",
  ikke_behov: "Ikke behov",
};

/** Hva bildet fra turen viser. Samme som i appen. */
export const avvikNavn: Record<NonNullable<Tur["photos"][number]["kind"]>, string> = {
  skade: "Skade",
  bil_i_veien: "Bil i veien",
  hinder: "Hinder",
  annet: "Annet",
};

export function linjeTekst(l: Avtalelinje): string {
  const tekst = linjeTekstUtenAktivitet(l);
  return l.activity ? `${tekst} (${aktivitetNavn[l.activity].toLowerCase()})` : tekst;
}

function linjeTekstUtenAktivitet(l: Avtalelinje): string {
  // Avtaler er nesten alltid i hele kroner, og da er «,00» bare støy.
  const belop = visBelop(l.amount_ore);
  switch (l.kind) {
    case "fastpris":
      return `Fastpris ${belop}`;
    case "per_tur":
      return l.after_visits ? `${belop} per tur over ${l.after_visits}` : `${belop} per tur`;
    case "per_time":
      return `${belop} per time`;
    case "per_jobb":
      return `${belop} per jobb`;
  }
}

/** «04.32». Punktum, som i appen, i PDF-ene og i meldingen til kunden. */
export const klokke = (iso: string) =>
  new Date(iso).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");

/** «23. des. kl. 04.32». `dato` styrer hvor mye av datoen som er med. */
export const datoOgKlokke = (iso: string, dato: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) =>
  `${new Date(iso).toLocaleDateString("nb-NO", dato)} kl. ${klokke(iso)}`;
