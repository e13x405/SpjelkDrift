// Hvem som kommer inn på stedene på en rute. Felles for web og app, så lederen får samme advarsel begge steder.
import type { components } from "./schema";

export type Adkomst = components["schemas"]["SiteAccess"];

/** Stedene der personen verken har kortet eller er registrert på nummeret. Bare ledere får listen som trengs. */
export function manglerTilgang(adkomst: Adkomst[] | undefined, stedIder: string[], personId: string | null | undefined): Adkomst[] {
  if (!personId) return [];
  return (adkomst ?? []).filter((a) => a.people && !a.people.includes(personId) && stedIder.includes(a.site_id));
}

const ramse = (n: string[]) => (n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} og ${n[n.length - 1]}`);
const steder = (l: Adkomst[]) => ramse(l.length > 3 ? [...l.slice(0, 2).map((a) => a.site_name), `${l.length - 2} steder til`] : l.map((a) => a.site_name));

/** «Ola mangler kort til Skolen og kan ikke ringe opp bommen på Solbakken», eller null når alt er i orden. */
export function tilgangTekst(navn: string, mangler: Adkomst[]): string | null {
  if (mangler.length === 0) return null;
  const kort = mangler.filter((a) => a.card && !a.phone);
  const nummer = mangler.filter((a) => a.phone && !a.card);
  const begge = mangler.filter((a) => a.card && a.phone);
  const deler = [
    kort.length > 0 && `mangler kort til ${steder(kort)}`,
    nummer.length > 0 && `kan ikke ringe opp bommen på ${steder(nummer)}`,
    begge.length > 0 && `mangler tilgang til ${steder(begge)}`,
  ].filter((d): d is string => !!d);
  return `${navn.split(" ")[0]} ${ramse(deler)}`;
}

/** Kort utgave til lister der man velger sjåfør. */
export function tilgangKort(mangler: Adkomst[]): string | null {
  if (mangler.length === 0) return null;
  return mangler.length === 1 ? `Mangler tilgang til ${mangler[0]!.site_name}` : `Mangler tilgang til ${mangler.length} steder`;
}
