// Behov øverst i Plan: det vaktmestere og andre har meldt inn som bør gjøres, med anslag hvis de la det inn.
// Lederen trykker på et behov og velger Godkjenn (blir et tiltak i planen), Utsett eller Avslå. Det er noe annet
// enn et avvik: et avvik er noe som er galt nå, et behov er noe som koster penger og kan planlegges.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { dato } from "../../lib/kjerne";
import { visKroner } from "../../lib/tekst";
import { avgjorBehov, behovQuery, kronerTilOre, oreTilKroner, prioritetValg, type Behov } from "../../lib/vedlikehold";
import { Bilder } from "./Bilder";
import { Badge, ErrorText, Field, PrimaryButton, SecondaryButton, TextButton } from "../../ui";

const haster = (b: Behov) => prioritetValg.find((p) => p.verdi === String(b.urgency)) ?? prioritetValg[1];
const hasteNavn: Record<string, string> = { "1": "Haster", "2": "Bør gjøres", "3": "Kan vente" };

export function BehovKo() {
  const behov = useQuery(behovQuery("ny"));
  const [apen, setApen] = useState<string | null>(null);
  const liste = behov.data ?? [];
  if (liste.length === 0) return null;
  return (
    <section aria-label="Meldt inn" className="rounded-card bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="font-semibold">
          Meldt inn <span className="tall text-muted">{liste.length}</span>
        </h2>
        <p className="text-sm text-muted">Behov fra vaktmestere og andre som venter på svar.</p>
      </div>
      <ul className="divide-y divide-line">
        {liste.map((b) => (
          <li key={b.id}>
            <button
              type="button"
              aria-expanded={apen === b.id}
              onClick={() => setApen(apen === b.id ? null : b.id)}
              className="flex min-h-14 w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-raised"
            >
              <span className="w-24 shrink-0">
                <Badge tone={haster(b).tone}>{hasteNavn[String(b.urgency)]}</Badge>
              </span>
              <span className="min-w-0 flex-1 basis-56 font-semibold">{b.title}</span>
              <span className="w-48 shrink-0 truncate text-sm text-muted">{b.site_name}</span>
              <span className="tall w-28 shrink-0 text-right text-sm text-muted">{b.estimated_cost_ore != null ? visKroner(b.estimated_cost_ore) : "Uten anslag"}</span>
            </button>
            {apen === b.id && <Avgjor behov={b} ferdig={() => setApen(null)} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Avgjor({ behov, ferdig }: { behov: Behov; ferdig: () => void }) {
  const qc = useQueryClient();
  const iAr = new Date().getFullYear();
  const [ar, setAr] = useState(String(iAr));
  const [kroner, setKroner] = useState(oreTilKroner(behov.estimated_cost_ore));
  const [merknad, setMerknad] = useState("");
  const gjor = useMutation({
    mutationFn: (avgjorelse: "godkjent" | "utsatt" | "avslatt") => {
      const ore = kronerTilOre(kroner);
      if (avgjorelse === "godkjent" && Number.isNaN(ore)) throw new Error("Skriv kostnaden som et tall");
      return avgjorBehov(behov.id, {
        decision: avgjorelse,
        note: merknad.trim() || null,
        ...(avgjorelse === "godkjent" ? { planned_year: Number(ar) || iAr, estimated_cost_ore: ore } : {}),
      });
    },
    meta: { melding: "Lagret" },
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ["behov"] }), qc.invalidateQueries({ queryKey: ["vedlikehold"] })]);
      ferdig();
    },
  });
  return (
    <div className="space-y-3 border-t border-line bg-bg px-4 py-4">
      {behov.description && <p className="max-w-2xl whitespace-pre-line text-sm">{behov.description}</p>}
      {behov.image_ids.length > 0 && <Bilder ider={behov.image_ids} />}
      <p className="text-sm text-muted">
        Meldt {dato(behov.created_at)}
        {behov.reported_by_name ? ` av ${behov.reported_by_name}` : ""}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-28">
          <Field label="Planlagt år" inputMode="numeric" value={ar} onChange={(e) => setAr(e.target.value)} />
        </div>
        <div className="w-40">
          <Field label="Kostnad (kr)" inputMode="decimal" value={kroner} onChange={(e) => setKroner(e.target.value)} placeholder="Valgfritt" />
        </div>
        <div className="min-w-56 flex-[1_1_240px]">
          <Field label="Merknad" value={merknad} onChange={(e) => setMerknad(e.target.value)} placeholder="Valgfritt" />
        </div>
      </div>
      <ErrorText>{gjor.error?.message}</ErrorText>
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton className="sm:w-auto" disabled={gjor.isPending} onClick={() => gjor.mutate("godkjent")}>
          Godkjenn
        </PrimaryButton>
        <SecondaryButton disabled={gjor.isPending} onClick={() => gjor.mutate("utsatt")}>
          Utsett
        </SecondaryButton>
        <TextButton disabled={gjor.isPending} onClick={() => gjor.mutate("avslatt")}>
          Avslå
        </TextButton>
      </div>
    </div>
  );
}
