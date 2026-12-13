// Min konto: hvem jeg er, og bytte av passord.
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { krev } from "../lib/drift";
import { rolleTekst } from "../lib/kjerne";
import { appRoute } from "../router";
import { Card, ErrorText, Field, PageHeader, PrimaryButton } from "../ui";

const MIN = 10;

export function Konto() {
  const { me } = appRoute.useRouteContext();
  return (
    <div className="max-w-xl space-y-5">
      <PageHeader over="Innstillinger" title="Min konto" />
      <Card>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          <dt className="text-muted">Navn</dt>
          <dd className="min-w-0 break-words">{me.user.name}</dd>
          <dt className="text-muted">E-post</dt>
          <dd className="min-w-0 break-words">{me.user.email}</dd>
          {me.organizations.map((o) => (
            <div key={o.organization_id} className="contents">
              <dt className="text-muted">Bedrift</dt>
              <dd className="min-w-0 break-words">
                {o.organization_name} <span className="text-muted">· {rolleTekst[o.role] ?? o.role}</span>
              </dd>
            </div>
          ))}
        </dl>
      </Card>
      <ByttPassord />
    </div>
  );
}

function ByttPassord() {
  const [naa, setNaa] = useState("");
  const [nytt, setNytt] = useState("");
  const [igjen, setIgjen] = useState("");
  const bytt = useMutation({
    meta: { melding: "Passordet er byttet" },
    mutationFn: () => krev(api.PUT("/api/me/passord", { body: { current: naa, new: nytt } })),
    onSuccess: () => {
      setNaa("");
      setNytt("");
      setIgjen("");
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
    <Card>
      <form onSubmit={send} className="space-y-4">
        <div>
          <h2 className="text-lg font-bold">Bytt passord</h2>
          <p className="text-sm text-muted">Du blir logget ut på andre enheter, men ikke her.</p>
        </div>
        <Field label="Passordet du har nå" type="password" autoComplete="current-password" value={naa} onChange={(e) => setNaa(e.target.value)} required />
        <Field label={`Nytt passord (minst ${MIN} tegn)`} type="password" autoComplete="new-password" value={nytt} onChange={(e) => setNytt(e.target.value)} required />
        <Field label="Nytt passord en gang til" type="password" autoComplete="new-password" value={igjen} onChange={(e) => setIgjen(e.target.value)} required />
        <ErrorText>{bytt.error?.message ?? (forKort ? `Passordet må ha minst ${MIN} tegn.` : ulike ? "Passordene er ikke like." : null)}</ErrorText>
        <PrimaryButton type="submit" className="sm:w-auto sm:px-8" disabled={!kan}>
          {bytt.isPending ? "Bytter …" : "Bytt passord"}
        </PrimaryButton>
      </form>
    </Card>
  );
}
