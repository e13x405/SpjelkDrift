// Typer hentet ut av de genererte API-typene, slik at ingenting skrives for hånd.
import type { paths } from "@spjelkdrift/api";

type Json<R> = R extends { content: { "application/json": infer T } } ? T : never;
type Ok<R> = R extends { 200: infer A } ? Json<A> : R extends { 201: infer B } ? Json<B> : never;

export type Svar<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends { responses: infer R }
  ? Ok<R>
  : never;
export type Body<P extends keyof paths, M extends keyof paths[P]> = paths[P][M] extends {
  requestBody?: infer B;
}
  ? Json<NonNullable<B>>
  : never;

export type Sted = Svar<"/api/steder", "get">[number];
export type StedInn = Body<"/api/steder", "post">;
export type StedType = Sted["kind"];
export type Kunde = Svar<"/api/kunder", "get">[number];
/** Hva som skal gjøres hos kunden eller på stedet: brøyting, strøing eller begge deler. */
export type Arbeid = Kunde["work"];
export type KundeInn = Body<"/api/kunder", "post">;
export type Rute = Svar<"/api/sesongdrift/ruter", "get">[number];
export type RuteInn = Body<"/api/sesongdrift/ruter", "post">;
export type Avtale = Svar<"/api/sesongdrift/avtaler", "get">[number];
export type AvtaleInn = Body<"/api/sesongdrift/avtaler", "post">;
export type Avtalelinje = AvtaleInn["lines"][number];
export type LiveTur = Svar<"/api/sesongdrift/live", "get">[number];
export type TurAvvik = Svar<"/api/sesongdrift/avvik", "get">[number];
export type TurOppsummering = Svar<"/api/sesongdrift/turer", "get">[number];
export type Tur = Svar<"/api/sesongdrift/turer/{id}", "get">;
