import type { Kunde } from "../../lib/typer";

export const kundeTyper: { verdi: Kunde["kind"]; navn: string }[] = [
  { verdi: "privat", navn: "Privat" },
  { verdi: "bedrift", navn: "Bedrift" },
  { verdi: "offentlig", navn: "Offentlig" },
];
