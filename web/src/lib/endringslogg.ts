// Endringsloggen: hvem gjorde hva og når. Bare ledelsen kan lese den; før- og etter-bildet får bare administrator.
import { infiniteQueryOptions } from "@tanstack/react-query";
import type { Schemas } from "@spjelkdrift/api";
import { api } from "./api";
import { krev } from "./drift";
import { datoOgKlokke } from "./tekst";

export type Logglinje = Schemas["AuditEntry"];

export type LoggFilter = { entity?: string; entity_id?: string; user_id?: string };

export const endringsloggQuery = (filter: LoggFilter, limit = 50) =>
  infiniteQueryOptions({
    queryKey: ["endringslogg", filter, limit],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      krev(
        api.GET("/api/org/endringslogg", {
          params: { query: { ...filter, before: pageParam, limit } },
        }),
      ),
    getNextPageParam: (side) => side.next_before ?? undefined,
    retry: false,
  });

/** Hva tingen heter for brukeren, og hvor den kan åpnes. */
export const tingNavn: Record<string, string> = {
  agreement: "Avtale",
  checklist_template: "Sjekkliste",
  customer: "Kunde",
  deviation: "Avvik",
  document: "Dokument",
  equipment: "Maskin",
  file: "Fil",
  fire_drill: "Brannøvelse",
  fire_profile: "Brannvern",
  incident: "HMS-hendelse",
  invitation: "Invitasjon",
  lead: "Henvendelse",
  maintenance: "Vedlikehold",
  member: "Bruker",
  module: "Modul",
  object: "Objekt",
  org: "Bedriften",
  plan: "Årshjul",
  route: "Rute",
  route_share: "Delt rapport",
  signature: "Signatur",
  signing_link: "Signeringslenke",
  site: "Sted",
  support: "Support",
  task: "Oppgave",
  terms_template: "Vilkårsmal",
  time: "Timer",
  time_entry: "Timer",
  maintenance_item: "Vedlikehold",
  organization: "Bedriften",
  membership: "Bruker",
  trip: "Tur",
  user: "Konto",
};

const handlingNavn: Record<string, string> = {
  create: "opprettet",
  update: "endret",
  delete: "slettet",
  archive: "arkivert",
  close: "lukket",
  complete: "fullført",
  start: "startet",
  cancel: "avlyst",
  reply: "svarte",
  import: "importert",
  approve: "godkjent",
  unapprove: "godkjenning trukket",
  revoke: "stoppet",
  visit_message: "fikk melding om at stedet er ferdig",
  accept: "godtatt",
  open: "åpnet",
  end: "avsluttet",
  stop: "stoppet",
  resolve: "avklart",
  points: "GPS-punkter",
  reading: "avlesning",
  service: "service",
  save: "lagret",
  save_trip: "ført fra tur",
  create_from_task: "ført fra oppgave",
  create_from_plan: "opprettet fra årshjulet",
  create_from_report: "meldt via QR-kode",
  create_from_customer: "bestilt av kunden",
  make_task: "gjort til oppgave",
  password: "passord byttet",
  password_link: "lenke for nytt passord",
  password_reset: "passord satt",
  photo: "nytt profilbilde",
  photo_delete: "profilbilde fjernet",
  remove: "fjernet",
  report_link: "ny meldelenke",
  set: "slått av eller på",
  logo: "ny logo",
  road_data: "hentet fra Vegvesenet",
  points_unhide: "skjulte punkter vist igjen",
  point_create: "merket i kartet",
  point_update: "merking i kartet endret",
  point_delete: "merking i kartet slettet",
  access_code: "adkomst endret",
  phone: "telefonnummer endret",
  logo_delete: "logo fjernet",
  profile: "opplysninger endret",
  export: "lastet ned alle data",
  gi: "tilgang gitt",
  trekk: "tilgang trukket",
  les: "lest",
  endre: "endret",
};

/** «Avvik opprettet», «Oppgave fullført». Ukjente handlinger vises som de er. */
export function beskriv(l: Logglinje, medTing = true) {
  if (l.action === "module.set") {
    const pa = (l.after as { enabled?: boolean } | null)?.enabled;
    return pa === undefined ? "Modul slått av eller på" : `Modul slått ${pa ? "på" : "av"}`;
  }
  const punkt = l.action.indexOf(".");
  const handling = punkt < 0 ? l.action : l.action.slice(punkt + 1);
  const verb = handlingNavn[handling] ?? handling.replaceAll("_", " ");
  if (!medTing) return verb.charAt(0).toUpperCase() + verb.slice(1);
  const ting = punkt < 0 ? l.entity : l.action.slice(0, punkt);
  return `${tingNavn[ting] ?? tingNavn[l.entity] ?? l.entity} ${verb}`;
}

const modulNavn: Record<string, string> = {
  timer: "Timer",
  vedlikehold: "Vedlikehold",
  sesongdrift: "Sesongdrift",
  brannvern: "Brannvern",
  hms: "HMS",
  feilmelding: "Feilmelding",
  innkjop: "Innkjøp",
  rapport: "Rapport",
  integrasjoner: "Integrasjoner",
};

/** Hva endringen gjaldt, når loggen vet det: navnet eller tittelen på tingen, antall ved import. */
export function emne(l: Logglinje): string | null {
  const b = (l.after ?? l.before) as Record<string, unknown> | null | undefined;
  if (l.action === "module.set") {
    return modulNavn[l.entity_id] ?? l.entity_id;
  }
  if (!b || typeof b !== "object") return null;
  if (typeof b.antall === "number") return `${b.antall} stk.`;
  for (const k of ["title", "name", "filename", "site_name", "signer_name", "email"]) {
    const v = b[k];
    if (typeof v === "string" && v.trim()) return v.length > 60 ? v.slice(0, 57) + "…" : v;
  }
  return null;
}

const feltNavn: Record<string, string> = {
  title: "tittel",
  name: "navn",
  description: "beskrivelse",
  status: "status",
  priority: "prioritet",
  assigned_to: "ansvarlig",
  due_date: "frist",
  site_id: "sted",
  object_id: "objekt",
  customer_id: "kunde",
  address: "adresse",
  phone: "telefon",
  contact_name: "kontaktperson",
  contact_phone: "kontaktpersonens telefon",
  email: "e-post",
  kind: "type",
  notes: "notat",
  note: "notat",
  role: "rolle",
  started_at: "start",
  ended_at: "slutt",
  answers: "svar",
  items: "punkter",
  geometry: "kart",
  location: "kart",
  customer_number: "kundenummer",
  org_number: "org.nr.",
  enabled: "på/av",
  closed_at: "lukket",
  completed_at: "fullført",
  archived_at: "arkivert",
  work: "brøyting og strøing",
  notify_visits: "melding når stedet er ferdig",
  visit_messages: "melding til kundene når stedet er ferdig",
  last_service_meter: "service ved",
  last_service_on: "siste service",
  meter_value: "måler",
  meter_read_at: "avlest",
  eu_control_due: "EU-kontroll",
  driver_id: "fører",
  valid_from: "gyldig fra",
  valid_to: "gyldig til",
  lines: "prislinjer",
  terms: "vilkår",
  site_ids: "steder",
  minutes: "minutter",
  points: "punkter i kartet",
  has_access_code: "portkode",
  has_access_card: "kort",
  has_access_phone: "nummer til bommen",
  access_people: "antall med tilgang",
  start: "start",
  end: "slutt",
};

const viaLenke = new Set(["task.create_from_report", "route_share.open", "signature.create", "invitation.accept", "member.password_reset"]);

/** Hvem som gjorde det. Uten bruker er det enten en offentlig lenke eller appen selv (årshjul, påminnelser). */
export const hvem = (l: Logglinje) => l.user_name ?? (viaLenke.has(l.action) ? "Via lenke" : "Automatisk");

/** Feltene som ble endret, med norske navn. Tekniske felt (id, tidsstempler) tas ikke med. */
export function endredeFelt(l: Logglinje) {
  if (l.action === "module.set") return [];
  return l.changed_fields
    .filter((f) => f !== "id" && f !== "organization_id" && f !== "updated_at" && f !== "created_at")
    .map((f) => feltNavn[f] ?? f.replaceAll("_", " "));
}

/** Kort, lesbar verdi for før/etter-visningen. */
export function verdi(v: unknown): string {
  if (v === null || v === undefined || v === "") return "tomt";
  if (typeof v === "boolean") return v ? "ja" : "nei";
  if (typeof v === "string") {
    if (/^\d{4}-\d{2}-\d{2}T/.test(v)) return datoOgKlokke(v, { dateStyle: "short" });
    return v.length > 120 ? v.slice(0, 117) + "…" : v;
  }
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return `${v.length} stk.`;
  return "endret";
}

/** Lenke til tingen i appen, der den har en egen side. */
export function lenke(l: Logglinje): { to: string; search?: Record<string, string>; params?: Record<string, string> } | null {
  switch (l.entity) {
    case "deviation":
      return { to: "/avvik", search: { id: l.entity_id } };
    case "task":
      return { to: "/oppgaver", search: { id: l.entity_id } };
    case "site":
      return { to: "/steder/$id", params: { id: l.entity_id } };
    case "customer":
      return { to: "/kunder/$id", params: { id: l.entity_id } };
    case "route":
      return { to: "/ruter/$id", params: { id: l.entity_id } };
    case "trip":
      return { to: "/turlogg", search: { id: l.entity_id } };
    default:
      return null;
  }
}
