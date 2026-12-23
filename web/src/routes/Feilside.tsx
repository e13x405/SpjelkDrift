// Sidene man får når adressen ikke finnes, eller når noe går galt. Uten dem viser ruteren sine egne, på engelsk.
import { Link, type ErrorComponentProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { hovedKnappKlasse } from "../ui";

function Side({ tittel, children, handling }: { tittel: string; children: ReactNode; handling: ReactNode }) {
  return (
    <div className="grid h-full min-h-96 place-content-center justify-items-center gap-3 px-6 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">{tittel}</h1>
      <p className="max-w-md text-muted">{children}</p>
      <div className="mt-3">{handling}</div>
    </div>
  );
}

export function FinnesIkke() {
  return (
    <Side
      tittel="Fant ikke siden"
      handling={
        <Link to="/" className={hovedKnappKlasse}>
          Til Hjem
        </Link>
      }
    >
      Adressen er feil, eller siden er flyttet.
    </Side>
  );
}

/** Oftest er det nettet, eller at appen er oppdatert mens siden sto åpen. En ny lasting ordner begge. */
export function NoeGikkGalt({ error }: ErrorComponentProps) {
  console.error(error);
  return (
    <Side
      tittel="Noe gikk galt"
      handling={
        <button type="button" onClick={() => window.location.reload()} className={hovedKnappKlasse}>
          Last på nytt
        </button>
      }
    >
      Last siden på nytt. Hjelper ikke det, sjekk nettet.
    </Side>
  );
}
