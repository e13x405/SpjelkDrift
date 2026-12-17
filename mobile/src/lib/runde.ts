// Runden: kontroll av utstyret i et bygg, etasje for etasje, med ett OK-trykk per enhet.
//
// Alt lagres på telefonen først og legges i køen, som oppgavene: runden virker uten dekning, og kan
// fortsettes senere (den ligger på telefonen til den avsluttes). Endringer på en enhet («Endret?») og nye
// enheter gjelder med en gang og stopper aldri runden.
import type { Schemas } from "@spjelkdrift/api";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import * as lager from "./lager";
import { IkkeKontakt, hent } from "./sesongdrift";
import { api, baseUrl, hentLegitimasjon } from "./session";

export type Bygget = Schemas["Bygget"];
export type Enhet = Schemas["Unit"];
export type Utstyrstype = Schemas["EquipmentType"];
export type Tegning = Schemas["Drawing"];
export type Endring = Exclude<Schemas["ObjectEventKind"], "lagt_til" | "gjenopprettet">;

/** Det som er gjort i runden så langt, per enhet. */
export type Kontrollert = { ok: boolean; at: string; avvik: number; fikset: number };

export type LokalRunde = {
  id: string;
  sted_id: string;
  started_at: string;
  /** Etasjen som vises. */
  etasje: string | null;
  kontrollert: Record<string, Kontrollert>;
  /** Endringer meldt i runden, per enhet. */
  endret: Record<string, Endring>;
  /** Enheter flyttet til en annen etasje i runden. */
  flyttet: Record<string, string>;
  /** Enheter lagt til i runden, før serveren har svart. */
  nye: Enhet[];
};

/** Et punkt med avvik: notat, bilder og om det ble fikset på stedet. */
export type PunktAvvik = { item_id: string; note: string; fixed: boolean; bilder: string[] };

const byggNokkel = (sted: string) => `bygget:${sted}`;
const rundeNokkel = (sted: string) => `runde:${sted}`;

/** Bygget fra serveren, husket til neste gang det ikke er dekning. Null: aldri hentet og ingen dekning. */
export async function hentBygget(stedId: string): Promise<Bygget | null> {
  try {
    const b = await hent(({ signal, header }) =>
      api.GET("/api/steder/{id}/bygget", { params: { header, path: { id: stedId } }, signal }),
    );
    await lager.skrivMellomlager(byggNokkel(stedId), b);
    return b;
  } catch (e) {
    const lagret = await lager.lesNokkel<Bygget>(byggNokkel(stedId));
    if (lagret || e instanceof IkkeKontakt) return lagret;
    throw e;
  }
}

export async function lesBygget(stedId: string): Promise<Bygget | null> {
  return lager.lesNokkel<Bygget>(byggNokkel(stedId));
}

export async function lesRunde(stedId: string): Promise<LokalRunde | null> {
  return lager.lesNokkel<LokalRunde>(rundeNokkel(stedId));
}

export async function lagreRunde(r: LokalRunde) {
  await lager.skrivMellomlager(rundeNokkel(r.sted_id), r);
  lager.varsle();
}

export async function startRunde(stedId: string, etasje: string | null): Promise<LokalRunde> {
  const r: LokalRunde = {
    id: Crypto.randomUUID(),
    sted_id: stedId,
    started_at: new Date().toISOString(),
    etasje,
    kontrollert: {},
    endret: {},
    flyttet: {},
    nye: [],
  };
  await lagreRunde(r);
  return r;
}

/** Enhetene slik de er nå i runden: nye lagt til, flyttede i ny etasje. Fjernede er med, merket i `endret`. */
export function enheter(b: Bygget, r: LokalRunde): Enhet[] {
  const kjente = new Set(b.units.map((u) => u.id));
  return [...b.units, ...r.nye.filter((u) => !kjente.has(u.id))].map((u) =>
    r.flyttet[u.id] ? { ...u, floor_id: r.flyttet[u.id] } : u,
  );
}

/** Enheten er ferdig i runden: kontrollert, eller fjernet / finnes ikke. */
export const ferdigIRunden = (r: LokalRunde, id: string) =>
  !!r.kontrollert[id] || r.endret[id] === "fjernet" || r.endret[id] === "finnes_ikke";

/** OK eller avvik på én enhet. Avvikene får id her, så bildene kan sendes til dem etterpå. */
export async function kontroller(r: LokalRunde, enhet: Enhet, avvik: PunktAvvik[]): Promise<LokalRunde> {
  const at = new Date().toISOString();
  const svar = avvik.map((a) => ({
    item_id: a.item_id,
    ok: false,
    note: a.note.trim() || null,
    fixed: a.fixed,
    deviation_id: Crypto.randomUUID(),
  }));
  await lager.leggIOppgaveKo("kontroll", enhet.id, {
    id: Crypto.randomUUID(),
    round_id: r.id,
    object_id: enhet.id,
    answers: svar,
    checked_at: at,
  } satisfies Schemas["CheckInput"]);
  for (const [i, a] of avvik.entries()) {
    for (const fil of a.bilder) {
      await lager.leggIOppgaveKo("bilde", Crypto.randomUUID(), { mal: "avvik", id: svar[i].deviation_id }, fil);
    }
  }
  const fikset = avvik.filter((a) => a.fixed).length;
  const ny: LokalRunde = {
    ...r,
    kontrollert: { ...r.kontrollert, [enhet.id]: { ok: fikset === avvik.length, at, avvik: avvik.length - fikset, fikset } },
  };
  await lagreRunde(ny);
  return ny;
}

/** «Endret?»: flyttet, byttet, fjernet eller finnes ikke. Gjelder med en gang. */
export async function meldEndring(r: LokalRunde, enhet: Enhet, kind: Endring, etasje?: string | null): Promise<LokalRunde> {
  await lager.leggIOppgaveKo("enhet_hendelse", enhet.id, {
    id: Crypto.randomUUID(),
    kind,
    floor_id: kind === "flyttet" ? (etasje ?? null) : null,
    occurred_at: new Date().toISOString(),
  } satisfies Schemas["ObjectEventInput"]);
  const ny: LokalRunde = { ...r, endret: { ...r.endret, [enhet.id]: kind } };
  if (kind === "flyttet" && etasje) ny.flyttet = { ...r.flyttet, [enhet.id]: etasje };
  await lagreRunde(ny);
  return ny;
}

/** Angrer «fjernet» eller «finnes ikke» fra denne runden. «Finnes ikke» ga et avvik, som lukkes på web. */
export async function angre(r: LokalRunde, enhet: Enhet): Promise<LokalRunde> {
  await lager.leggIOppgaveKo("enhet_hendelse", enhet.id, {
    id: Crypto.randomUUID(),
    kind: "gjenopprettet",
    occurred_at: new Date().toISOString(),
  } satisfies Schemas["ObjectEventInput"]);
  const endret = { ...r.endret };
  delete endret[enhet.id];
  const ny = { ...r, endret };
  await lagreRunde(ny);
  return ny;
}

/** Ny enhet funnet i etasjen. Får neste nummer for typen, som serveren også gir den. */
export async function nyEnhet(r: LokalRunde, b: Bygget, etasje: string, type: Utstyrstype): Promise<{ runde: LokalRunde; enhet: Enhet }> {
  const nr = Math.max(
    0,
    ...enheter(b, r)
      .filter((u) => u.type_id === type.id)
      .map((u) => Number(/(\d+)$/.exec(u.name)?.[1] ?? 0)),
  );
  const enhet: Enhet = {
    id: Crypto.randomUUID(),
    name: `${type.equipment_type} ${nr + 1}`,
    floor_id: etasje,
    type_id: type.id,
    round_order: null,
    pos_x_m: null,
    pos_y_m: null,
    last_checked_at: null,
    last_ok: null,
    next_due: null,
    open_deviations: 0,
  };
  await lager.leggIOppgaveKo("ny_enhet", r.sted_id, {
    id: enhet.id,
    floor_id: etasje,
    type_id: type.id,
  } satisfies Schemas["NewUnitInput"]);
  const ny = { ...r, nye: [...r.nye, enhet] };
  await lagreRunde(ny);
  return { runde: ny, enhet };
}

/** Avslutter runden og fjerner den fra telefonen. Uten noe kontrollert er det ingen runde å avslutte. */
export async function avsluttRunde(r: LokalRunde) {
  if (Object.keys(r.kontrollert).length > 0) {
    await lager.leggIOppgaveKo("runde_ferdig", r.id, { finished_at: new Date().toISOString() } satisfies Schemas["FinishRoundInput"]);
  }
  await lager.slettNokkel(rundeNokkel(r.sted_id));
  lager.varsle();
}

// ---------- Tegningen ----------

/** Fra meter til piksler på etasjens tegning. */
export function tilPiksel(t: Tegning, x: number, y: number): [number, number] {
  const dx = (x - t.origin_x_m) / t.m_per_px;
  const dy = (y - t.origin_y_m) / t.m_per_px;
  const sin = Math.sin(t.rotation);
  const cos = Math.cos(t.rotation);
  return [cos * dx + sin * dy, -sin * dx + cos * dy];
}

/** Tegningen som fil på telefonen, så den kan vises uten dekning. Hentes én gang per tegning. */
export async function tegningsfil(etasjeId: string, t: Tegning): Promise<string | null> {
  if (Platform.OS === "web") {
    // Forhåndsvisning i nettleser: ingen filer, bare en objekt-URL.
    const leg = await hentLegitimasjon();
    const svar = await fetch(`${baseUrl}/api/etasjer/${etasjeId}/tegning`, { headers: { "x-org-id": leg?.orgId ?? "", Authorization: `Bearer ${leg?.token ?? ""}` } });
    return svar.ok ? URL.createObjectURL(await svar.blob()) : null;
  }
  const mappe = new Directory(Paths.document, "tegninger");
  if (!mappe.exists) mappe.create({ intermediates: true });
  const fil = new File(mappe, `${t.file_id}.img`);
  if (fil.exists) return fil.uri;
  const leg = await hentLegitimasjon();
  if (!leg) return null;
  try {
    await File.downloadFileAsync(`${baseUrl}/api/etasjer/${etasjeId}/tegning`, fil, {
      headers: { Authorization: `Bearer ${leg.token}`, "x-org-id": leg.orgId },
      idempotent: true,
    });
    return fil.uri;
  } catch {
    return null;
  }
}
