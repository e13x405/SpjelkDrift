// Fakturagrunnlag for en periode, gruppert per kunde, med CSV til regnskapet.
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { fakturagrunnlagQuery, lastNedFakturagrunnlag } from "../../lib/drift";
import { visKroner } from "../../lib/tekst";
import { fakturagrunnlagCsv, fakturagrunnlagPdf, lagre, send, sendtTekst } from "../../lib/verdi";
import { Badge, Empty, ErrorText, Field, PageHeader, PrimaryButton, SecondaryButton } from "../../ui";
import { Segmenter } from "../../Velger";
import { SideFilter } from "../Toppmeny";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

type Snarvei = "forrige" | "denne" | "sesong" | "egen";

/** Ferdige perioder. Brøytesesongen regnes fra 1. oktober. */
function periode(v: Exclude<Snarvei, "egen">) {
  const n = new Date();
  const [a, m] = [n.getFullYear(), n.getMonth()];
  if (v === "forrige") return { fra: iso(new Date(a, m - 1, 1)), til: iso(new Date(a, m, 0)) };
  if (v === "denne") return { fra: iso(new Date(a, m, 1)), til: iso(new Date(a, m + 1, 0)) };
  return { fra: iso(new Date(m >= 9 ? a : a - 1, 9, 1)), til: iso(n) };
}

const maanedNavn = (forskyv: number) => {
  const n = new Date();
  const t = new Intl.DateTimeFormat("nb-NO", { month: "long" }).format(new Date(n.getFullYear(), n.getMonth() + forskyv, 1));
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const snarveier: { verdi: Snarvei; navn: string }[] = [
  { verdi: "forrige", navn: maanedNavn(-1) },
  { verdi: "denne", navn: maanedNavn(0) },
  { verdi: "sesong", navn: "Sesongen" },
];

const antall = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 2 });

export function Fakturagrunnlag() {
  const start = periode("forrige");
  const [snarvei, setSnarvei] = useState<Snarvei>("forrige");
  const [fra, setFra] = useState(start.fra);
  const [til, setTil] = useState(start.til);
  const velg = (v: Snarvei) => {
    setSnarvei(v);
    if (v === "egen") return;
    const p = periode(v);
    setFra(p.fra);
    setTil(p.til);
  };
  const gyldig = !!fra && !!til && fra <= til;
  const grunnlag = useQuery({ ...fakturagrunnlagQuery(fra, til), enabled: gyldig });
  const csv = useMutation({ mutationFn: () => lastNedFakturagrunnlag(fra, til) });
  const pdf = useMutation({ mutationFn: async () => lagre(await fakturagrunnlagPdf(fra, til)) });
  const [info, setInfo] = useState<string | null>(null);
  // Sender CSV-filen til regnskapet: delingsark på telefon, e-post med emne og tekst klare på datamaskin.
  const sendRegnskap = useMutation({
    mutationFn: async () => {
      const fil = await fakturagrunnlagCsv(fra, til);
      const d = (x: string) => new Date(x).toLocaleDateString("nb-NO", { day: "numeric", month: "long" });
      return sendtTekst(
        await send(fil, {
          emne: `Fakturagrunnlag ${d(fra)} – ${d(til)}`,
          tekst: `Hei,\n\nHer er fakturagrunnlaget for ${d(fra)} til ${d(til)}${grunnlag.data ? `, totalt ${visKroner(grunnlag.data.total_ore)} eks. mva` : ""}.\n\nMed vennlig hilsen`,
        }),
        fil.navn,
      );
    },
    onMutate: () => setInfo(null),
    onSuccess: setInfo,
  });

  const perKunde = useMemo(() => {
    const m = new Map<string, { id: string; navn: string; nummer: string | null | undefined; linjer: NonNullable<typeof grunnlag.data>["lines"]; sum: number }>();
    for (const l of grunnlag.data?.lines ?? []) {
      const k = m.get(l.customer_id) ?? { id: l.customer_id, navn: l.customer_name, nummer: l.customer_number, linjer: [], sum: 0 };
      k.linjer.push(l);
      k.sum += l.amount_ore;
      m.set(l.customer_id, k);
    }
    return [...m.values()].sort((a, b) => a.navn.localeCompare(b.navn, "nb"));
  }, [grunnlag.data]);

  const advarsler = [...new Set(grunnlag.data?.warnings ?? [])];
  const utenNummer = perKunde.filter((k) => !k.nummer).length;

  return (
    <div className="max-w-5xl space-y-5">
      <PageHeader title="Fakturagrunnlag">
        <SideFilter />
      </PageHeader>
      <Segmenter etikett="Periode" valg={snarveier} verdi={snarvei} onVelg={velg} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-[calc(50%-6px)] sm:w-44">
          <Field label="Fra" type="date" value={fra} onChange={(e) => { setFra(e.target.value); setSnarvei("egen"); }} />
        </div>
        <div className="w-[calc(50%-6px)] sm:w-44">
          <Field label="Til" type="date" value={til} onChange={(e) => { setTil(e.target.value); setSnarvei("egen"); }} />
        </div>
      </div>
      <ErrorText>{grunnlag.error?.message ?? csv.error?.message ?? pdf.error?.message ?? sendRegnskap.error?.message ?? (gyldig ? null : "Fra-datoen må være før til-datoen.")}</ErrorText>
      {info && <p className="rounded-control bg-accent-bg px-4 py-3 text-sm">{info}</p>}
      {grunnlag.data && grunnlag.data.warnings.length > 0 && (
        <div className="rounded-card bg-warn-bg px-4 py-3 text-warn">
          <div className="font-semibold">Sjekk før du fakturerer</div>
          <ul className="mt-1 list-disc pl-5 text-sm">
            {/* Like advarsler (f.eks. to avtaler med samme navn) vises én gang. */}
            {advarsler.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {grunnlag.data && perKunde.length > 0 && (
        <section className="space-y-4 rounded-card bg-surface px-5 py-4">
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
            <div>
              <div className="text-sm text-muted">Totalt eks. mva</div>
              <div className="tall text-3xl font-semibold tracking-tight">{visKroner(grunnlag.data.total_ore)}</div>
            </div>
            <div className="tall text-sm text-muted">
              {perKunde.length} {perKunde.length === 1 ? "kunde" : "kunder"} · {grunnlag.data.lines.length} {grunnlag.data.lines.length === 1 ? "linje" : "linjer"}
            </div>
            <div className="sm:ml-auto">
              {advarsler.length > 0 || utenNummer > 0 ? (
                <Badge tone="warn">{advarsler.length + (utenNummer > 0 ? 1 : 0)} å sjekke før du sender</Badge>
              ) : (
                <Badge tone="ok">Klart til å sende</Badge>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <PrimaryButton className="px-6 sm:w-auto" disabled={sendRegnskap.isPending} onClick={() => sendRegnskap.mutate()}>
              {sendRegnskap.isPending ? "Lager …" : "Send til regnskapet"}
            </PrimaryButton>
            <SecondaryButton disabled={pdf.isPending} onClick={() => pdf.mutate()}>
              {pdf.isPending ? "Lager …" : "Last ned PDF"}
            </SecondaryButton>
            <SecondaryButton disabled={csv.isPending} onClick={() => csv.mutate()}>
              Last ned CSV
            </SecondaryButton>
          </div>
        </section>
      )}
      {perKunde.map((k) => (
        <section key={k.id} className="overflow-x-auto rounded-card bg-surface">
          <div className="flex items-baseline justify-between gap-3 border-b border-line px-4 py-3">
            <h2 className="font-semibold">
              {k.navn}
              {k.nummer ? <span className="font-normal text-muted"> · kundenr. {k.nummer}</span> : <span className="font-normal text-warn"> · mangler kundenummer</span>}
            </h2>
            <span className="tall font-semibold">{visKroner(k.sum)}</span>
          </div>
          <table className="w-full border-collapse">
            <tbody>
              {k.linjer.map((l, i) => (
                <tr key={i} className="border-t border-line first:border-t-0">
                  <td className="px-4 py-2.5">
                    <div>{l.description}</div>
                    <div className="text-sm text-muted">{[l.description.includes(l.agreement_name) ? null : l.agreement_name, l.site_name].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td className="tall px-4 py-2.5 text-right whitespace-nowrap text-muted">
                    {antall.format(l.quantity)} {l.unit} × {visKroner(l.unit_price_ore)}
                  </td>
                  <td className="tall px-4 py-2.5 text-right font-semibold whitespace-nowrap">{visKroner(l.amount_ore)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      {grunnlag.isSuccess && perKunde.length === 0 && <Empty>Ingenting å fakturere i perioden.</Empty>}
    </div>
  );
}
