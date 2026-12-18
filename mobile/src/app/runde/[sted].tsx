// Runden: kontroll av utstyret i bygget, etasje for etasje. Listen viser enhetene i etasjen i rekkefølgen
// man går, og den neste står nederst med store knapper: ett trykk på OK, så går runden videre. «Avvik» åpner
// punktene for enheten (bare feilene merkes), og «Endret?» melder flyttet, byttet, fjernet eller finnes ikke
// med ett trykk til. Runden ligger på telefonen til den avsluttes, så den kan fortsettes senere.
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AvvikDetaljer } from "../../components/AvvikDetaljer";
import { Ikon } from "../../components/Ikon";
import { Knapp } from "../../components/Knapp";
import { RundeTegning } from "../../components/RundeTegning";
import { Tilbake } from "../../components/Tilbake";
import {
  angre,
  avsluttRunde,
  enheter as alleEnheter,
  ferdigIRunden,
  hentBygget,
  kontroller,
  lagreRunde,
  lesRunde,
  meldEndring,
  nyEnhet,
  startRunde,
  type Bygget,
  type Endring,
  type Enhet,
  type LokalRunde,
  type PunktAvvik,
} from "../../lib/runde";
import { apnePdf } from "../../lib/pdf";
import { synkNa } from "../../lib/synk";
import { useTheme } from "../../lib/theme";
import { useTur } from "../../lib/tur";

const ENDRINGER: { kind: Endring; tekst: string; under: string }[] = [
  { kind: "flyttet", tekst: "Flyttet", under: "Står et annet sted" },
  { kind: "byttet", tekst: "Byttet", under: "Ny enhet på samme plass" },
  { kind: "fjernet", tekst: "Fjernet", under: "Skal ikke være her lenger" },
  { kind: "finnes_ikke", tekst: "Finnes ikke", under: "Mangler, blir et avvik" },
];

const dato = (s: string) => new Date(s).toLocaleDateString("nb-NO", { day: "numeric", month: "short" });

export default function Runde() {
  const { sted } = useLocalSearchParams<{ sted: string }>();
  const { c, radius, size } = useTheme();
  const { steder } = useTur();
  const stedNavn = steder.find((s) => s.id === sted)?.name ?? "Kontroll av utstyret";
  const [bygget, setBygget] = useState<Bygget | null | undefined>(undefined);
  const [runde, setRunde] = useState<LokalRunde | null>(null);
  const [valgt, setValgt] = useState<string | null>(null);
  const [ark, setArk] = useState<"avvik" | "endret" | "ny" | null>(null);
  const [avvik, setAvvik] = useState<PunktAvvik[]>([]);
  const [flyttTil, setFlyttTil] = useState(false);
  const [avsluttet, setAvsluttet] = useState<{ id: string; kontrollert: number; avvik: number } | null>(null);
  const [henterRapport, setHenterRapport] = useState(false);
  // Tegningen er standard der etasjen har en. Listen er alltid et trykk unna.
  const [visning, setVisning] = useState<"tegning" | "liste">("tegning");
  // Hvor radene står i listen, så den neste alltid rulles fram.
  const rulle = useRef<ScrollViewInstance>(null);
  const radY = useRef<Record<string, number>>({});

  useEffect(() => {
    void (async () => {
      const b = await hentBygget(sted).catch(() => null);
      setBygget(b);
      if (!b) return;
      setRunde((await lesRunde(sted)) ?? (await startRunde(sted, b.floors[0]?.id ?? null)));
    })();
  }, [sted]);

  const liste = useMemo(() => (bygget && runde ? alleEnheter(bygget, runde) : []), [bygget, runde]);
  const nesteId = (() => {
    if (!bygget || !runde) return null;
    const et = runde.etasje ?? bygget.floors[0]?.id;
    const igjen = liste.filter((u) => u.floor_id === et && !ferdigIRunden(runde, u.id));
    return ((valgt && igjen.find((u) => u.id === valgt)) || igjen[0])?.id ?? null;
  })();
  useEffect(() => {
    const y = nesteId ? radY.current[nesteId] : undefined;
    if (y !== undefined) rulle.current?.scrollTo({ y: Math.max(0, y - 120), animated: true });
  }, [nesteId]);

  if (bygget === undefined || (bygget && !runde)) return <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} />;
  if (!bygget || !runde || bygget.floors.length === 0) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg, padding: 16 }}>
        <Tilbake />
        <Text style={{ color: c.muted, fontSize: 16, marginTop: 12 }}>
          {bygget ? "Bygget har ikke utstyr ennå. Det legges inn på web under stedet › Bygget." : "Fant ikke bygget på telefonen. Prøv igjen med dekning."}
        </Text>
      </SafeAreaView>
    );
  }

  const etasjeId = runde.etasje ?? bygget.floors[0].id;
  const etasje = bygget.floors.find((f) => f.id === etasjeId) ?? bygget.floors[0];
  const iEtasjen = liste.filter((u) => u.floor_id === etasje.id);
  const typeNavn = (u: Enhet) => bygget.types.find((t) => t.id === u.type_id);
  const gjenstar = iEtasjen.filter((u) => !ferdigIRunden(runde, u.id));
  const neste = (valgt && gjenstar.find((u) => u.id === valgt)) || gjenstar[0] || null;
  const totalt = liste.filter((u) => runde.endret[u.id] !== "fjernet" && runde.endret[u.id] !== "finnes_ikke").length;
  const antallKontrollert = Object.keys(runde.kontrollert).length;
  const etasjeIndeks = bygget.floors.findIndex((f) => f.id === etasje.id);
  const nesteEtasje = bygget.floors.slice(etasjeIndeks + 1).find((f) => liste.some((u) => u.floor_id === f.id && !ferdigIRunden(runde, u.id)))
    ?? bygget.floors.find((f) => liste.some((u) => u.floor_id === f.id && !ferdigIRunden(runde, u.id)));

  async function bytt(r: LokalRunde) {
    setRunde(r);
    void synkNa();
  }
  async function velgEtasje(id: string) {
    setValgt(null);
    const r = { ...runde!, etasje: id };
    setRunde(r);
    await lagreRunde(r);
  }
  async function ok() {
    if (!neste) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setValgt(null);
    await bytt(await kontroller(runde!, neste, []));
  }
  async function lagreAvvik() {
    if (!neste) return;
    const merket = avvik.filter((a) => a.item_id);
    if (merket.length === 0) return;
    setArk(null);
    setValgt(null);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    await bytt(await kontroller(runde!, neste, merket));
    setAvvik([]);
  }
  async function endre(kind: Endring, tilEtasje?: string) {
    if (!neste) return;
    if (kind === "flyttet" && !tilEtasje) {
      setFlyttTil(true);
      return;
    }
    setArk(null);
    setFlyttTil(false);
    void Haptics.selectionAsync();
    // Byttet: den nye enheten kontrolleres som vanlig, så den blir stående som neste.
    const r = await meldEndring(runde!, neste, kind, tilEtasje ?? null);
    if (kind !== "byttet") setValgt(null);
    await bytt(r);
  }
  async function leggTil(typeId: string) {
    const type = bygget!.types.find((t) => t.id === typeId);
    if (!type) return;
    setArk(null);
    const { runde: r, enhet } = await nyEnhet(runde!, bygget!, etasje.id, type);
    setValgt(enhet.id);
    await bytt(r);
  }
  async function avslutt() {
    const ferdige = Object.values(runde!.kontrollert);
    await avsluttRunde(runde!);
    void synkNa();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (ferdige.length === 0) return router.back();
    setAvsluttet({ id: runde!.id, kontrollert: ferdige.length, avvik: ferdige.reduce((n, k) => n + k.avvik, 0) });
  }
  async function rapport() {
    if (!avsluttet) return;
    setHenterRapport(true);
    try {
      // Rapporten lages av det serveren har fått, så alt i køen sendes først.
      if (!(await synkNa())) throw new Error("ikke sendt");
      await apnePdf(`/api/runder/${avsluttet.id}/rapport`, `kontrollrapport-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch {
      Alert.alert("Rapporten er ikke klar ennå", "Den lages når runden er sendt. Prøv igjen når du har dekning, eller hent den under Bygget på stedet.");
    } finally {
      setHenterRapport(false);
    }
  }

  const punkter = neste ? (typeNavn(neste)?.items ?? []).filter((p) => p.kind === "sjekk") : [];
  const avvikFor = (id: string) => avvik.find((a) => a.item_id === id);
  const settAvvik = (id: string, del: Partial<PunktAvvik> | null) =>
    setAvvik((l) => {
      const resten = l.filter((a) => a.item_id !== id);
      if (del === null) return resten;
      return [...resten, { item_id: id, note: "", fixed: false, bilder: [], ...avvikFor(id), ...del }];
    });

  const iEtasjeFerdig = iEtasjen.filter((u) => runde.kontrollert[u.id]);
  const medTegning = visning === "tegning" && !!etasje.drawing;
  const vises = medTegning ? iEtasjen.filter((u) => u.pos_x_m == null) : iEtasjen;
  const etasjeAvvik = iEtasjeFerdig.reduce((n, u) => n + runde.kontrollert[u.id].avvik, 0);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ paddingHorizontal: 16 }}>
        <Tilbake />
        <Text style={[styles.tittel, { color: c.text }]}>{stedNavn}</Text>
        <Text style={{ color: c.muted, fontSize: 15 }}>
          {antallKontrollert} av {totalt} kontrollert
        </Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={styles.etasjer}>
        {bygget.floors.map((f) => {
          const her = liste.filter((u) => u.floor_id === f.id);
          const ferdige = her.filter((u) => ferdigIRunden(runde, u.id)).length;
          const aktiv = f.id === etasje.id;
          return (
            <Pressable
              key={f.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: aktiv }}
              onPress={() => void velgEtasje(f.id)}
              style={[styles.etasje, { borderRadius: radius.control, minHeight: size.touchTarget, backgroundColor: aktiv ? c.raised : c.bg, borderColor: c.line }]}
            >
              {her.length > 0 && ferdige === her.length && <Ikon navn="hake" farge={c.ok} str={16} />}
              <Text style={{ color: c.text, fontSize: 15, fontWeight: aktiv ? "600" : "500" }}>{f.name}</Text>
              <Text style={{ color: c.muted, fontSize: 14 }}>{ferdige}/{her.length}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView ref={rulle} contentContainerStyle={styles.innhold}>
        {etasje.drawing && (
          <View style={[styles.bytt, { backgroundColor: c.raised, borderRadius: radius.control }]}>
            {(["tegning", "liste"] as const).map((v) => (
              <Pressable
                key={v}
                accessibilityRole="tab"
                accessibilityState={{ selected: medTegning === (v === "tegning") }}
                onPress={() => setVisning(v)}
                style={[styles.byttValg, { borderRadius: radius.control - 2, backgroundColor: medTegning === (v === "tegning") ? c.bg : "transparent" }]}
              >
                <Text style={{ color: c.text, fontSize: 15, fontWeight: "600" }}>{v === "tegning" ? "Tegning" : "Liste"}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {medTegning && etasje.drawing && (
          <RundeTegning etasjeId={etasje.id} tegning={etasje.drawing} enheter={iEtasjen} runde={runde} nesteId={neste?.id ?? null} velg={setValgt} />
        )}
        {medTegning && vises.length > 0 && <Text style={{ color: c.muted, fontSize: 14, marginTop: 4 }}>Ikke på tegningen</Text>}
        <View style={[styles.gruppe, { backgroundColor: c.surface, borderRadius: radius.card }]}>
          {iEtasjen.length === 0 && <Text style={{ color: c.muted, fontSize: 16, padding: 14 }}>Ingen enheter i {etasje.name}.</Text>}
          {vises.map((u, i) => {
            const k = runde.kontrollert[u.id];
            const borte = runde.endret[u.id] === "fjernet" || runde.endret[u.id] === "finnes_ikke";
            const erNeste = neste?.id === u.id;
            const ring = k ? (k.ok ? c.ok : c.crit) : erNeste ? c.link : c.muted;
            const under = borte
              ? runde.endret[u.id] === "fjernet" ? "Fjernet" : "Finnes ikke · avvik meldt"
              : k
                ? k.ok ? (k.fikset ? `OK · ${k.fikset} fikset på stedet` : "OK") : `${k.avvik} avvik`
                : u.last_checked_at
                  ? `Sist ${u.last_ok ? "OK" : "avvik"} ${dato(u.last_checked_at)}${u.open_deviations ? ` · ${u.open_deviations} åpne avvik` : ""}`
                  : "Ikke kontrollert før";
            return (
              <View key={u.id} onLayout={(e) => { radY.current[u.id] = e.nativeEvent.layout.y; }}>
                {i > 0 && <View style={[styles.skille, { backgroundColor: c.line }]} />}
                <Pressable
                  accessibilityRole="button"
                  disabled={!!k || borte}
                  onPress={() => setValgt(u.id)}
                  style={[styles.rad, { minHeight: size.touchTarget, backgroundColor: erNeste ? c.accentBg : undefined }]}
                >
                  <View style={[styles.prikk, { borderColor: ring, backgroundColor: k ? ring : "transparent" }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: borte ? c.muted : c.text, fontSize: 17, fontWeight: erNeste ? "600" : "500", textDecorationLine: borte ? "line-through" : "none" }}>
                      {u.name}
                    </Text>
                    <Text style={{ color: k && !k.ok ? c.crit : c.muted, fontSize: 14 }}>
                      {runde.endret[u.id] === "flyttet" ? "Flyttet hit · " : runde.endret[u.id] === "byttet" ? "Byttet · " : ""}
                      {under}
                    </Text>
                  </View>
                  {borte && (
                    <Pressable accessibilityRole="button" hitSlop={12} onPress={async () => bytt(await angre(runde, u))} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
                      <Text style={{ color: c.link, fontSize: 15, fontWeight: "600" }}>Angre</Text>
                    </Pressable>
                  )}
                </Pressable>
              </View>
            );
          })}
        </View>
        {bygget.types.length > 0 && (
          <Pressable accessibilityRole="button" onPress={() => setArk("ny")} style={[styles.lenke, { minHeight: size.touchTarget }]}>
            <Ikon navn="pluss" farge={c.link} str={18} />
            <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Ny enhet i {etasje.name}</Text>
          </Pressable>
        )}
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line, backgroundColor: c.bg }]}>
        {avsluttet ? (
          <>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: "600" }}>
              Runden er avsluttet · {avsluttet.kontrollert} kontrollert{avsluttet.avvik ? `, ${avsluttet.avvik} avvik` : ""}
            </Text>
            <Text style={{ color: c.muted, fontSize: 15 }}>Kontrollrapporten ligger klar for eieren på kundesiden.</Text>
            <Knapp tekst={henterRapport ? "Henter rapporten …" : "Vis eller del rapporten"} variant="sekundar" opptatt={henterRapport} onPress={() => void rapport()} />
            <Knapp tekst="Ferdig" ikon="hake" onPress={() => router.back()} />
          </>
        ) : neste ? (
          <>
            <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
              <Text style={{ color: c.text, fontSize: 20, fontWeight: "600" }}>{neste.name}</Text>
              <Pressable accessibilityRole="button" hitSlop={12} onPress={() => setArk("endret")} style={{ minHeight: 32, justifyContent: "center" }}>
                <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Endret?</Text>
              </Pressable>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Knapp tekst="Avvik" ikon="avvik" variant="sekundar" onPress={() => { setAvvik([]); setArk("avvik"); }} />
              </View>
              <View style={{ flex: 2 }}>
                <Knapp tekst="OK" ikon="hake" onPress={() => void ok()} />
              </View>
            </View>
          </>
        ) : (
          <>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: "600" }}>
              {etasje.name} er ferdig · {iEtasjeFerdig.length} kontrollert{etasjeAvvik ? `, ${etasjeAvvik} avvik` : ""}
            </Text>
            {nesteEtasje ? (
              <>
                <Knapp tekst={`Neste: ${nesteEtasje.name}`} ikon="neste" onPress={() => void velgEtasje(nesteEtasje.id)} />
                <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: size.touchTarget, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Fortsett senere</Text>
                </Pressable>
              </>
            ) : (
              <Knapp tekst="Avslutt runden" ikon="hake" onPress={() => void avslutt()} />
            )}
          </>
        )}
      </View>

      <Modal visible={ark !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { setArk(null); setFlyttTil(false); }}>
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <View style={styles.arkTopp}>
            <Text style={[styles.arkTittel, { color: c.text }]}>
              {ark === "avvik" ? `Avvik på ${neste?.name ?? ""}` : ark === "endret" ? `Hva er endret med ${neste?.name ?? ""}?` : `Ny enhet i ${etasje.name}`}
            </Text>
            <Pressable accessibilityRole="button" hitSlop={12} onPress={() => { setArk(null); setFlyttTil(false); }} style={{ minHeight: size.touchTarget, justifyContent: "center" }}>
              <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Avbryt</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled">
            {ark === "avvik" && (
              <>
                <Text style={{ color: c.muted, fontSize: 15 }}>Trykk på det som er feil. Resten regnes som OK.</Text>
                {punkter.map((p) => {
                  const a = avvikFor(p.id);
                  return (
                    <View key={p.id} style={[styles.punkt, { backgroundColor: a ? c.critBg : c.surface, borderRadius: radius.card }]}>
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: !!a }}
                        onPress={() => settAvvik(p.id, a ? null : {})}
                        style={{ flexDirection: "row", gap: 10, alignItems: "center", minHeight: size.touchTarget }}
                      >
                        <Ikon navn={a ? "avvik" : "sirkel"} farge={a ? c.crit : c.muted} str={22} />
                        <Text style={{ color: c.text, fontSize: 17, flex: 1 }}>{p.text}</Text>
                      </Pressable>
                      {a && (
                        <>
                          <AvvikDetaljer
                            notat={a.note}
                            settNotat={(note) => settAvvik(p.id, { note })}
                            bilder={a.bilder}
                            settBilder={(bilder) => settAvvik(p.id, { bilder })}
                            fikset={a.fixed}
                            settFikset={(fixed) => settAvvik(p.id, { fixed })}
                          />
                        </>
                      )}
                    </View>
                  );
                })}
              </>
            )}
            {ark === "endret" && !flyttTil &&
              ENDRINGER.map((e) => (
                <Pressable
                  key={e.kind}
                  accessibilityRole="button"
                  onPress={() => void endre(e.kind)}
                  style={[styles.punkt, { backgroundColor: c.surface, borderRadius: radius.card, minHeight: size.touchTarget }]}
                >
                  <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{e.tekst}</Text>
                  <Text style={{ color: c.muted, fontSize: 14 }}>{e.under}</Text>
                </Pressable>
              ))}
            {ark === "endret" && flyttTil && (
              <>
                <Text style={{ color: c.muted, fontSize: 15 }}>Hvor står den nå?</Text>
                {bygget.floors.map((f) => (
                  <Pressable
                    key={f.id}
                    accessibilityRole="button"
                    onPress={() => void endre("flyttet", f.id)}
                    style={[styles.punkt, { backgroundColor: c.surface, borderRadius: radius.card, minHeight: size.touchTarget }]}
                  >
                    <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>
                      {f.id === etasje.id ? `${f.name} (samme etasje, annen plass)` : f.name}
                    </Text>
                  </Pressable>
                ))}
              </>
            )}
            {ark === "ny" &&
              bygget.types.map((t) => (
                <Pressable
                  key={t.id}
                  accessibilityRole="button"
                  onPress={() => void leggTil(t.id)}
                  style={[styles.punkt, { backgroundColor: c.surface, borderRadius: radius.card, minHeight: size.touchTarget }]}
                >
                  <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{t.equipment_type}</Text>
                  <Text style={{ color: c.muted, fontSize: 14 }}>{t.name}</Text>
                </Pressable>
              ))}
          </ScrollView>
          {ark === "avvik" && (
            <View style={[styles.bunn, { borderColor: c.line }]}>
              <Knapp
                tekst={avvik.length === 0 ? "Merk minst ett punkt" : `Lagre ${avvik.length} avvik`}
                ikon="avvik"
                disabled={avvik.length === 0}
                onPress={() => void lagreAvvik()}
              />
            </View>
          )}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  tittel: { fontSize: 24, fontWeight: "600", letterSpacing: -0.3 },
  etasjer: { paddingHorizontal: 16, paddingVertical: 12, gap: 8, alignItems: "center" },
  etasje: { borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6 },
  innhold: { padding: 16, paddingTop: 0, gap: 8 },
  gruppe: { overflow: "hidden" },
  skille: { height: StyleSheet.hairlineWidth, marginLeft: 44 },
  rad: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 14, paddingVertical: 10 },
  prikk: { width: 16, height: 16, borderRadius: 8, borderWidth: 2 },
  bytt: { flexDirection: "row", padding: 2, alignSelf: "flex-start" },
  byttValg: { minHeight: 48, paddingHorizontal: 18, justifyContent: "center" },
  lenke: { flexDirection: "row", gap: 8, alignItems: "center" },
  bunn: { padding: 16, paddingBottom: 8, gap: 10, borderTopWidth: StyleSheet.hairlineWidth },
  arkTopp: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, padding: 16 },
  arkTittel: { fontSize: 20, fontWeight: "600", flex: 1 },
  punkt: { padding: 14, gap: 10 },
  felt: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10, fontSize: 17 },
  valg: { flex: 1, borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
