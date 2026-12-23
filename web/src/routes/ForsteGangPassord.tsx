// Kontoer laget med midlertidig passord (Brukere > «Lag brukernavn») må velge sitt eget passord før
// de kommer videre. Vises i stedet for appen til passordet er byttet.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import { Innloggingsramme } from "../Innloggingsramme";
import { ErrorText, Field, PrimaryButton } from "../ui";

const MIN = 8;

export function ForsteGangPassord({ navn }: { navn: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [igjen, setIgjen] = useState("");
  const bytt = useMutation({
    mutationFn: () => krev(api.PUT("/api/me/passord", { body: { current: naa, new: nytt } })),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["me"] });
      await router.invalidate();
    },
  });
  const forKort = nytt.length > 0 && nytt.length < MIN;
  const ulike = igjen.length > 0 && igjen !== nytt;
  const kan = !!naa && nytt.length >= MIN && nytt === igjen && !bytt.isPending;

  function send(e: FormEvent) {
    e.preventDefault();
    if (kan) bytt.mutate();
  }

  return (
    <Innloggingsramme>
      <form onSubmit={send} className="space-y-4">
        <header className="space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight break-words">Velg ditt eget passord</h1>
          <p className="text-muted">{navn}, du logget inn med et midlertidig passord. Lag ditt eget før du går videre.</p>
        </header>
        <Field label="Det midlertidige passordet" type="password" autoComplete="current-password" value={naa} onChange={(e) => setNaa(e.target.value)} required autoFocus />
        <Field label={`Nytt passord (minst ${MIN} tegn)`} type="password" autoComplete="new-password" value={nytt} onChange={(e) => setNytt(e.target.value)} required />
        <Field label="Nytt passord en gang til" type="password" autoComplete="new-password" value={igjen} onChange={(e) => setIgjen(e.target.value)} required />
        <ErrorText>{bytt.error?.message ?? (forKort ? `Passordet må ha minst ${MIN} tegn.` : ulike ? "Passordene er ikke like." : null)}</ErrorText>
        <PrimaryButton type="submit" disabled={!kan}>
          {bytt.isPending ? "Lagrer …" : "Lagre passordet"}
        </PrimaryButton>
      </form>
    </Innloggingsramme>
  );
}
