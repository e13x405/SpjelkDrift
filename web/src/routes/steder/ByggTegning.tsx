// Tegningene i bygget: vis enhetene på etasjens tegning («Status»), plasser dem med et klikk per enhet
// («Plasser»), last opp en ny tegning og bind den til den gamle med to ankerpunkter, og se endringene fra
// runden med «Angre» («Endringer»). Enhetene står i meter, så en ny tegning flytter ingenting.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState, type MouseEvent } from "react";
import {
  angre,
  bildeFraFil,
  endringerQuery,
  HENDELSE,
  lastOppTegning,
  plasser,
  settTegning,
  tegningQuery,
  tilMeter,
  tilPiksel,
  type Bygget as ByggetData,
  type Enhet,
  type Tegning,
} from "../../lib/bygget";
import { Empty, ErrorText, Laster, PrimaryButton, SecondaryButton, TextButton } from "../../ui";

type Etasje = ByggetData["floors"][number];

/** Fargen på en enhet etter siste kontroll: grønn OK, rød avvik, hul ring ikke kontrollert. */
export function statusFarge(u: Enhet): "ok" | "avvik" | "ukjent" {
  if (u.open_deviations > 0 || u.last_ok === false) return "avvik";
  if (u.last_ok) return "ok";
  return "ukjent";
}

type Prikk = { id: string; px: number; py: number; tone: "ok" | "avvik" | "ukjent" | "valgt" | "anker"; tittel: string; merke?: boolean };

/** Tegningen med prikker. `klikk` får pikslene på tegningen der det ble klikket. */
export function TegningVisning({
  bilde,
  bredde,
  hoyde,
  prikker,
  klikk,
  velg,
  markor = false,
}: {
  bilde: string;
  bredde: number;
  hoyde: number;
  prikker: Prikk[];
  klikk?: (px: number, py: number) => void;
  velg?: (id: string) => void;
  markor?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  function vedKlikk(e: MouseEvent<HTMLDivElement>) {
    if (!klikk || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    klikk(((e.clientX - r.left) / r.width) * bredde, ((e.clientY - r.top) / r.height) * hoyde);
  }
  return (
    <div
      ref={ref}
      onClick={vedKlikk}
      className={"relative w-full select-none overflow-hidden rounded-card border border-line bg-bg " + (markor ? "cursor-crosshair" : "")}
      style={{ aspectRatio: `${bredde} / ${hoyde}` }}
    >
      <img src={bilde} alt="Tegning av etasjen" className="absolute inset-0 h-full w-full" draggable={false} />
      {prikker.map((p) => {
        const inne = p.px >= 0 && p.py >= 0 && p.px <= bredde && p.py <= hoyde;
        if (!inne) return null;
        const farge =
          p.tone === "ok"
            ? "bg-ok border-ok"
            : p.tone === "avvik"
              ? "bg-crit border-crit"
              : p.tone === "valgt"
                ? "bg-link border-link ring-4 ring-accent-bg"
                : p.tone === "anker"
                  ? "bg-text border-text"
                  : "bg-bg border-muted";
        return (
          <div key={p.id} className="contents">
          {p.merke && (
            <span
              className="pointer-events-none absolute -translate-y-1/2 whitespace-nowrap rounded bg-bg/85 px-1 text-[11px] leading-4 text-text"
              style={{ left: `calc(${(p.px / bredde) * 100}% + 10px)`, top: `${(p.py / hoyde) * 100}%` }}
            >
              {p.tittel}
            </span>
          )}
          <button
            type="button"
            title={p.tittel}
            aria-label={p.tittel}
            onClick={(e) => {
              if (!velg) return;
              e.stopPropagation();
              velg(p.id);
            }}
            className={"absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 " + farge}
            style={{ left: `${(p.px / bredde) * 100}%`, top: `${(p.py / hoyde) * 100}%` }}
          />
          </div>
        );
      })}
    </div>
  );
}

/** Etasjens tegning hentet fra serveren, med enhetene som prikker. */
export function EtasjeTegning({
  etasje,
  enheter,
  tone,
  klikk,
  velg,
  markor,
  merke = true,
}: {
  etasje: Etasje & { drawing: Tegning };
  enheter: Enhet[];
  tone: (u: Enhet) => Prikk["tone"];
  klikk?: (px: number, py: number) => void;
  velg?: (id: string) => void;
  markor?: boolean;
  /** Navnet ved prikkene. */
  merke?: boolean | ((u: Enhet) => boolean);
}) {
  const d = etasje.drawing;
  const bilde = useQuery(tegningQuery(etasje.id, d.file_id));
  const prikker = enheter
    .filter((u) => u.pos_x_m != null && u.pos_y_m != null)
    .map((u) => {
      const [px, py] = tilPiksel(d, u.pos_x_m!, u.pos_y_m!);
      return { id: u.id, px, py, tone: tone(u), tittel: u.name, merke: typeof merke === "function" ? merke(u) : merke };
    });
  if (bilde.error) return <ErrorText>{bilde.error.message}</ErrorText>;
  if (!bilde.data) return <Laster rader={4} />;
  return <TegningVisning bilde={bilde.data} bredde={d.width_px} hoyde={d.height_px} prikker={prikker} klikk={klikk} velg={velg} markor={markor} />;
}

// ---------- Plasser ----------

type NyTegning = { bilde: Blob; url: string; bredde: number; hoyde: number; filId: string; gammel?: Tegning };
type Anker = { enhet: Enhet; px?: number; py?: number };

export function Plasser({ bygget }: { bygget: ByggetData }) {
  const qc = useQueryClient();
  const [etasjeId, setEtasjeId] = useState<string>(bygget.floors[0]?.id ?? "");
  const etasje = bygget.floors.find((f) => f.id === etasjeId) ?? bygget.floors[0];
  const enheter = useMemo(() => bygget.units.filter((u) => u.floor_id === etasje?.id), [bygget.units, etasje?.id]);
  const plassert = enheter.filter((u) => u.pos_x_m != null);
  const ikkePlassert = enheter.filter((u) => u.pos_x_m == null);
  const typer = bygget.types
    .map((t) => ({ type: t, igjen: ikkePlassert.filter((u) => u.type_id === t.id) }))
    .filter((g) => enheter.some((u) => u.type_id === g.type.id));
  const [typeId, setTypeId] = useState<string | null>(null);
  const aktivType = typer.find((g) => g.type.id === typeId && g.igjen.length > 0) ?? typer.find((g) => g.igjen.length > 0) ?? null;
  const [valgt, setValgt] = useState<string | null>(null);
  const [ny, setNy] = useState<NyTegning | null>(null);
  const [ankre, setAnkre] = useState<Anker[] | null>(null);
  const [sjekk, setSjekk] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  const fil = useRef<HTMLInputElement>(null);

  const oppdater = () => qc.invalidateQueries({ queryKey: ["bygget", bygget.site_id] });

  // Hele etasjen sendes i rekkefølge, så klikkrekkefølgen blir rekkefølgen i runden.
  const lagre = useMutation({
    mutationFn: (liste: { id: string; pos_x_m: number | null; pos_y_m: number | null }[]) =>
      plasser(bygget.site_id, { set_order: true, units: liste }),
    onSuccess: (b) => qc.setQueryData(["bygget", bygget.site_id], b),
  });
  function sendEtasje(endret: Enhet, x: number | null, y: number | null) {
    const ny = { ...endret, pos_x_m: x, pos_y_m: y };
    const rest = enheter.filter((u) => u.id !== endret.id);
    const ferdig = [...rest.filter((u) => u.pos_x_m != null), ...(x != null ? [ny] : []), ...rest.filter((u) => u.pos_x_m == null), ...(x == null ? [ny] : [])];
    lagre.mutate(ferdig.map((u) => ({ id: u.id, pos_x_m: u.pos_x_m ?? null, pos_y_m: u.pos_y_m ?? null })));
  }
  function klikk(px: number, py: number) {
    if (!etasje?.drawing) return;
    const [x, y] = tilMeter(etasje.drawing, px, py);
    const flytt = valgt ? enheter.find((u) => u.id === valgt) : null;
    if (flytt) {
      sendEtasje(flytt, x, y);
      setValgt(null);
      return;
    }
    const neste = aktivType?.igjen[0];
    if (neste) sendEtasje(neste, x, y);
  }

  const lastOpp = useMutation({
    mutationFn: async (f: File) => {
      setFeil(null);
      const { bilde, bredde, hoyde } = await bildeFraFil(f);
      const filId = await lastOppTegning(etasje!.id, bilde);
      return { bilde, url: URL.createObjectURL(bilde), bredde, hoyde, filId };
    },
    onSuccess: async (t) => {
      // Med to plasserte enheter bindes den nye tegningen til den gamle. Ellers tas den i bruk med en gang.
      if (etasje?.drawing && plassert.length >= 2) {
        const a = plassert[0];
        const b = plassert.reduce((best, u) => (avstand(u, a) > avstand(best, a) ? u : best), plassert[1]);
        setNy({ ...t, gammel: etasje.drawing });
        setAnkre([{ enhet: a }, { enhet: b }]);
        return;
      }
      await settTegning(etasje!.id, { file_id: t.filId, width_px: t.bredde, height_px: t.hoyde, anchors: [] });
      URL.revokeObjectURL(t.url);
      await oppdater();
    },
    onError: (e) => setFeil(e instanceof Error ? e.message : String(e)),
  });

  const bind = useMutation({
    mutationFn: (a: Required<Anker>[]) =>
      settTegning(etasje!.id, {
        file_id: ny!.filId,
        width_px: ny!.bredde,
        height_px: ny!.hoyde,
        anchors: a.map((x) => ({ px: x.px, py: x.py, x_m: x.enhet.pos_x_m!, y_m: x.enhet.pos_y_m! })),
      }),
    onSuccess: async () => {
      await oppdater();
      setSjekk(true);
    },
    onError: (e) => setFeil(e instanceof Error ? e.message : String(e)),
  });

  function ankerKlikk(px: number, py: number) {
    if (!ankre) return;
    const i = ankre.findIndex((a) => a.px == null);
    const nye = ankre.map((a, j) => (j === i ? { ...a, px, py } : a));
    setAnkre(nye);
    if (i === ankre.length - 1) bind.mutate(nye as Required<Anker>[]);
  }
  function avbrytNy() {
    if (ny) URL.revokeObjectURL(ny.url);
    setNy(null);
    setAnkre(null);
    setSjekk(false);
  }

  if (!etasje) return <Empty>Legg inn etasjene under «Antall» først.</Empty>;
  const ankerNa = ankre?.find((a) => a.px == null);
  const flytter = valgt ? enheter.find((u) => u.id === valgt) : null;

  return (
    <div className="flex flex-wrap items-start gap-5">
      <aside className="flex-[1_1_200px] space-y-2 lg:max-w-[220px]">
        <h2 className="font-semibold">Etasjer</h2>
        {bygget.floors.map((f) => {
          const her = bygget.units.filter((u) => u.floor_id === f.id);
          const pa = f.id === etasje.id;
          return (
            <button
              key={f.id}
              type="button"
              disabled={!!ny}
              onClick={() => {
                setEtasjeId(f.id);
                setValgt(null);
              }}
              className={"flex min-h-12 w-full items-center justify-between rounded-control px-3.5 py-2.5 text-left " + (pa ? "bg-accent-bg font-semibold" : "bg-surface hover:bg-raised")}
            >
              <span>{f.name}</span>
              <span className="tall text-[13px] font-normal text-muted">
                {f.drawing ? `${her.filter((u) => u.pos_x_m != null).length}/${her.length}` : "Ingen tegning"}
              </span>
            </button>
          );
        })}
      </aside>

      <div className="min-w-0 flex-[999_1_480px] space-y-3">
        <input
          ref={fil}
          type="file"
          accept="application/pdf,image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) lastOpp.mutate(f);
          }}
        />
        <ErrorText>{feil ?? lagre.error?.message}</ErrorText>

        {ny && ankre ? (
          sjekk ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold">Sjekk plasseringen</h3>
                  <p className="text-sm text-muted">Står enhetene der de skal på den nye tegningen?</p>
                </div>
                <div className="flex gap-2">
                  <SecondaryButton onClick={() => { setAnkre(ankre.map((a) => ({ enhet: a.enhet }))); setSjekk(false); }}>
                    <span className="whitespace-nowrap">Prøv igjen</span>
                  </SecondaryButton>
                  <PrimaryButton onClick={avbrytNy}>
                    <span className="whitespace-nowrap">Ser riktig ut</span>
                  </PrimaryButton>
                </div>
              </div>
              {etasje.drawing && <EtasjeTegning etasje={{ ...etasje, drawing: etasje.drawing }} enheter={enheter} tone={statusFarge} />}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold">Ny tegning for {etasje.name}</h3>
                  <p className="text-sm text-muted">
                    {ankerNa ? (
                      <>
                        Klikk der <strong className="text-text">{ankerNa.enhet.name}</strong> står på den nye tegningen ({ankre.indexOf(ankerNa) + 1} av 2).
                      </>
                    ) : (
                      "Plasserer tegningen …"
                    )}
                  </p>
                </div>
                <TextButton onClick={avbrytNy}>Avbryt</TextButton>
              </div>
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <TegningVisning
                bilde={ny.url}
                bredde={ny.bredde}
                hoyde={ny.hoyde}
                markor
                klikk={ankerNa ? ankerKlikk : undefined}
                prikker={ankre.filter((a) => a.px != null).map((a) => ({ id: a.enhet.id, px: a.px!, py: a.py!, tone: "anker" as const, tittel: a.enhet.name, merke: true }))}
              />
              {ankerNa && ny.gammel && (
                <div className="max-w-md space-y-1 xl:order-last">
                  <p className="text-sm text-muted">Her står {ankerNa.enhet.name} på den gamle tegningen:</p>
                  <EtasjeTegning
                    etasje={{ ...etasje, drawing: ny.gammel }}
                    enheter={enheter}
                    tone={(u) => (u.id === ankerNa.enhet.id ? "anker" : "ukjent")}
                    merke={(u) => u.id === ankerNa.enhet.id}
                  />
                </div>
              )}
              </div>
            </>
          )
        ) : !etasje.drawing ? (
          <div className="space-y-3 rounded-card bg-surface p-6">
            <p>{etasje.name} har ingen tegning ennå. Last opp en plantegning som PDF eller bilde, så kan du plassere utstyret på den.</p>
            <PrimaryButton disabled={lastOpp.isPending} onClick={() => fil.current?.click()}>
              {lastOpp.isPending ? "Laster opp …" : "Last opp tegning"}
            </PrimaryButton>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {typer.map((g) => (
                <button
                  key={g.type.id}
                  type="button"
                  disabled={g.igjen.length === 0}
                  onClick={() => {
                    setTypeId(g.type.id);
                    setValgt(null);
                  }}
                  className={
                    "min-h-12 rounded-control border px-3.5 text-[15px] disabled:opacity-50 " +
                    (aktivType?.type.id === g.type.id && !flytter ? "border-link bg-accent-bg text-link" : "border-line bg-bg hover:bg-raised")
                  }
                >
                  {g.type.equipment_type} <span className="tall text-muted">{g.igjen.length} igjen</span>
                </button>
              ))}
              <span className="flex-1" />
              <TextButton disabled={lastOpp.isPending} onClick={() => fil.current?.click()}>
                {lastOpp.isPending ? "Laster opp …" : "Last opp ny tegning"}
              </TextButton>
            </div>
            <p className="text-sm text-muted">
              {flytter ? (
                <>
                  Klikk der <strong className="text-text">{flytter.name}</strong> skal stå.{" "}
                  <button type="button" className="text-link hover:underline" onClick={() => { sendEtasje(flytter, null, null); setValgt(null); }}>
                    Ta den av tegningen
                  </button>{" "}
                  ·{" "}
                  <button type="button" className="text-link hover:underline" onClick={() => setValgt(null)}>
                    Avbryt
                  </button>
                </>
              ) : aktivType ? (
                <>
                  Klikk der <strong className="text-text">{aktivType.igjen[0].name}</strong> står. Rekkefølgen du klikker i blir rekkefølgen i runden. Klikk på en prikk for å flytte den.
                </>
              ) : (
                "Alt utstyret i etasjen er plassert. Klikk på en prikk for å flytte den."
              )}
            </p>
            <EtasjeTegning
              etasje={{ ...etasje, drawing: etasje.drawing }}
              enheter={enheter}
              tone={(u) => (u.id === valgt ? "valgt" : "ukjent")}
              klikk={klikk}
              velg={setValgt}
              markor
            />
          </>
        )}
      </div>
    </div>
  );
}

function avstand(a: Enhet, b: Enhet) {
  return Math.hypot((a.pos_x_m ?? 0) - (b.pos_x_m ?? 0), (a.pos_y_m ?? 0) - (b.pos_y_m ?? 0));
}

// ---------- Endringer ----------

export function Endringer({ stedId }: { stedId: string }) {
  const qc = useQueryClient();
  const liste = useQuery(endringerQuery(stedId));
  const angreM = useMutation({
    mutationFn: angre,
    meta: { melding: "Endringen er angret" },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["bygget-endringer", stedId] });
      void qc.invalidateQueries({ queryKey: ["bygget", stedId] });
    },
  });
  if (liste.error) return <ErrorText>{liste.error.message}</ErrorText>;
  if (!liste.data) return <Laster rader={5} />;
  if (liste.data.length === 0) return <Empty>Ingen endringer ennå. Det som meldes i runden («Endret?») kommer her.</Empty>;
  return (
    <div className="space-y-2">
      <ErrorText>{angreM.error?.message}</ErrorText>
      <div className="overflow-hidden rounded-card bg-surface">
        {liste.data.map((e, i) => (
          <div key={e.id} className={"flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 " + (i > 0 ? "border-t border-line" : "")}>
            <div className="w-28 text-sm text-muted">
              {new Date(e.created_at).toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" })}
            </div>
            <div className={"min-w-0 flex-1 " + (e.undone_at ? "text-muted line-through" : "")}>
              <span className="font-semibold">{e.object_name}</span> · {HENDELSE[e.kind]}
              {e.kind === "flyttet" && e.floor_name && e.prev_floor_name && e.floor_name !== e.prev_floor_name
                ? ` fra ${e.prev_floor_name} til ${e.floor_name}`
                : ""}
              {e.note ? ` · ${e.note}` : ""}
            </div>
            <div className="text-sm text-muted">{e.created_by_name ?? ""}</div>
            <div className="w-20 text-right">
              {e.undone_at ? (
                <span className="text-sm text-muted">Angret</span>
              ) : (
                <TextButton disabled={angreM.isPending} onClick={() => angreM.mutate(e.id)}>
                  Angre
                </TextButton>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
