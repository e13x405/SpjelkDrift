// Ett sted utenfor tur: adresse og merknad, kart eller flyfoto, objekter og åpne oppgaver, og «Meld avvik».
// Stedet kommer fra mellomlageret; objektene hentes og huskes til neste gang det ikke er dekning.
import type { Schemas } from "@spjelkdrift/api";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { DraDit } from "../../components/DraDit";
import { RuteKart } from "../../components/RuteKart";
import { Ikon } from "../../components/Ikon";
import * as lager from "../../lib/lager";
import { hent } from "../../lib/sesongdrift";
import { api } from "../../lib/session";
import { useTheme } from "../../lib/theme";
import { useTur } from "../../lib/tur";
import { frist, useOppgaver } from "../../lib/useOppgaver";
import { Tilbake } from "../../components/Tilbake";
import { PunktIkon } from "../../components/StedPunkter";
import { punkterPaa, punktType } from "../../lib/stedsinfo";
import { ring, somKontakt } from "../../lib/ring";
import { Segment } from "../../components/Segment";
import { utenTilgang } from "../../components/Adkomst";
import { Knapp } from "../../components/Knapp";
import * as runde from "../../lib/runde";
import { useMeg } from "../../lib/useMeg";
import { HAR_SATELLITT, useKartvalg } from "../../lib/kartvalg";

type Objekt = Schemas["Objekt"];

export default function Sted() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius, size, scheme } = useTheme();
  const { steder, adkomst } = useTur();
  const { oppgaver } = useOppgaver();
  // Oppgaver, objekter, kontroll og avvik hører til appen Bygg. Med bare Sesong er stedet adresse, merknad og vei dit.
  const { org, modul, kanKjore } = useMeg();
  const [lag, setLag] = useKartvalg();
  const foto = HAR_SATELLITT && lag === "satellitt";
  const harBygg = !!org && modul("bygg");
  const [objekter, setObjekter] = useState<Objekt[] | null>(null);
  const [bygget, setBygget] = useState<runde.Bygget | null>(null);
  const [paagar, setPaagar] = useState<runde.LokalRunde | null>(null);
  const sted = steder.find((s) => s.id === id);
  const inngang = adkomst[id];
  const kontakt = somKontakt(sted);
  // Kartet viser også fartshumpene fra Vegvesenet. Listen har det noen har lagt inn eller sett over.
  const merket = punkterPaa(sted).filter((p) => p.confirmed !== false);
  const paaKartet = punkterPaa(sted).filter((p) => p.confirmed !== false || p.kind !== "kum");
  const nokkel = `sted_objekter_${id}`;

  useEffect(() => {
    if (!harBygg) return;
    hent(({ signal, header }) => api.GET("/api/objekter", { params: { header, query: { site_id: id } }, signal }))
      .then((svar) => {
        setObjekter(svar);
        void lager.skrivMellomlager(nokkel, svar);
      })
      .catch(async () => setObjekter((await lager.lesNokkel<Objekt[]>(nokkel)) ?? []));
    void runde.hentBygget(id).then(setBygget).catch(() => {});
    const les = () => void runde.lesRunde(id).then(setPaagar);
    les();
    return lager.vedEndring(les);
  }, [id, harBygg]);

  // Utstyr til kontroll: en runde gjennom bygget, etasje for etasje.
  const iDag = new Date().toISOString().slice(0, 10);
  const forfaller = bygget?.units.filter((u) => !u.next_due || u.next_due <= iDag).length ?? 0;
  const kontrollert = paagar ? Object.keys(paagar.kontrollert).length : 0;
  // Utstyret i bygget vises i runden, ikke i listen over objekter.
  const iBygget = new Set(bygget?.units.map((u) => u.id));
  const andreObjekter = objekter?.filter((o) => !iBygget.has(o.id)) ?? null;

  const apne = oppgaver.filter((o) => o.site_id === id && (o.status === "apen" || o.status === "pagar"));

  const kort = [styles.kort, { backgroundColor: c.surface, borderColor: c.line, borderCurve: "continuous" as const, borderRadius: radius.card }];
  const rad = [styles.rad, { backgroundColor: c.surface, borderColor: c.line, borderCurve: "continuous" as const, borderRadius: radius.card, minHeight: size.touchTarget }];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Tilbake tittel={sted?.name ?? "Sted"} />
        {!sted && <Text style={{ color: c.muted, fontSize: 16 }}>Fant ikke stedet på telefonen. Prøv igjen med dekning.</Text>}
        {sted && (
          <View style={[kort, { padding: 0, overflow: "hidden" }]}>
            <View>
              <RuteKart id={sted.id} siteIds={[sted.id]} steder={steder} merket={paaKartet} foto={foto} />
              {HAR_SATELLITT && (
                <View style={styles.velger}>
                  <Segment
                    paaKart
                    valg={[{ verdi: "kart", navn: "Kart" }, { verdi: "satellitt", navn: "Satellitt" }]}
                    valgt={foto ? "satellitt" : "kart"}
                    // Kartet her følger lys og mørk modus, så turen får det samme.
                    onVelg={(k) => setLag(k === "kart" && scheme === "dark" ? "apple" : k)}
                  />
                </View>
              )}
            </View>
            {(!!sted.customer_name || !!sted.address || !!sted.note) && <View style={{ padding: 16, gap: 2 }}>
            {!!sted.customer_name && sted.customer_name !== sted.name && <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{sted.customer_name}</Text>}
            {!!sted.address && <Text style={{ color: c.text, fontSize: 16 }}>{sted.address}</Text>}
            {!!sted.note && <Text style={{ color: c.text, fontSize: 16, marginTop: 6 }}>{sted.note}</Text>}
            </View>}
          </View>
        )}

        {kontakt && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Ring ${kontakt.navn}`} onPress={() => ring(kontakt.nr)} style={rad}>
            <Ikon navn="telefon" farge={c.muted} str={22} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{kontakt.navn}</Text>
              <Text style={{ color: c.muted, fontSize: 15 }}>{kontakt.nr}</Text>
            </View>
            <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Ring</Text>
          </Pressable>
        )}

        {!!inngang?.code && (
          <View style={rad}>
            <Ikon navn="lås" farge={c.muted} str={22} />
            <Text style={{ color: c.text, fontSize: 17, flex: 1 }}>Portkode</Text>
            <Text selectable style={{ color: c.text, fontSize: 20, fontWeight: "600", fontVariant: ["tabular-nums"] }}>{inngang.code}</Text>
          </View>
        )}
        {!!inngang?.card && (
          <View style={rad}>
            <Ikon navn="lås" farge={c.muted} str={22} />
            <Text style={{ color: c.text, fontSize: 17 }}>Kort</Text>
            <Text selectable style={{ color: c.text, fontSize: 17, fontWeight: "600", flex: 1, textAlign: "right" }}>{inngang.card}</Text>
          </View>
        )}
        {!!inngang?.phone && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Ring ${inngang.phone} for å åpne`} onPress={() => ring(inngang.phone!)} style={rad}>
            <Ikon navn="telefon" farge={c.muted} str={22} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Ring for å åpne</Text>
              <Text style={{ color: c.muted, fontSize: 15 }}>{inngang.phone}</Text>
            </View>
            <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>Ring</Text>
          </Pressable>
        )}
        {inngang && utenTilgang(inngang) && (
          <Text style={{ color: c.warn, fontSize: 15, paddingHorizontal: 4 }}>Du står ikke på listen over dem som har tilgang. Snakk med lederen før du kjører.</Text>
        )}

        {merket.length > 0 && (
          <View style={[kort, { gap: 12 }]}>
            {merket.map((p) => (
              <View key={p.id} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <PunktIkon punkt={p} str={34} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{punktType(p.kind).navn}</Text>
                  {!!p.note && <Text style={{ color: c.text, fontSize: 15 }}>{p.note}</Text>}
                </View>
              </View>
            ))}
          </View>
        )}

        {harBygg && <Text style={[styles.overskrift, { color: c.muted, marginTop: 12 }]}>Åpne oppgaver</Text>}
        {harBygg && apne.length === 0 && <Text style={{ color: c.muted, fontSize: 16 }}>Ingen åpne oppgaver her.</Text>}
        {harBygg && apne.map((t) => {
          const f = frist(t.due_date);
          return (
            <Pressable key={t.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/oppgave/[id]", params: { id: t.id } })} style={rad}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{t.title}</Text>
                {f && <Text style={{ color: f.over ? c.crit : c.muted, fontSize: 14 }}>{f.tekst}</Text>}
              </View>
              <Ikon navn="neste" farge={c.muted} str={18} />
            </Pressable>
          );
        })}

        {!!bygget && bygget.total > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted, marginTop: 12 }]}>Kontroll av utstyret</Text>
            <View style={kort}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>
                {bygget.total} enheter i {bygget.floors.length} {bygget.floors.length === 1 ? "etasje" : "etasjer"}
              </Text>
              <Text style={{ color: paagar ? c.link : forfaller ? c.crit : c.muted, fontSize: 15 }}>
                {paagar ? `Runde i gang · ${kontrollert} kontrollert` : forfaller ? `${forfaller} skal kontrolleres nå` : "Alt er kontrollert"}
              </Text>
            </View>
          </>
        )}

        {andreObjekter && andreObjekter.length > 0 && (
          <>
            <Text style={[styles.overskrift, { color: c.muted, marginTop: 12 }]}>Objekter</Text>
            {andreObjekter.map((o) => (
              <Pressable key={o.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/objekt/[id]", params: { id: o.id } })} style={rad}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{o.name}</Text>
                  {(o.location || o.category) && (
                    <Text style={{ color: c.muted, fontSize: 14 }}>{[o.location, o.category].filter(Boolean).join(" · ")}</Text>
                  )}
                </View>
                <Ikon navn="neste" farge={c.muted} str={18} />
              </Pressable>
            ))}
          </>
        )}
      </ScrollView>

      {((!!sted && kanKjore) || harBygg) && <View style={[styles.bunn, { borderColor: c.line, gap: 8 }]}>
        {sted && <DraDit sted={sted} />}
        {!!bygget && bygget.total > 0 && (
          <Knapp
            tekst={paagar ? "Fortsett kontrollen" : "Start kontroll"}
            ikon="liste"
            onPress={() => router.push({ pathname: "/runde/[sted]", params: { sted: id } })}
          />
        )}
        {harBygg && (
          <Knapp variant="sekundar" ikon="avvik" tekst="Meld avvik her" onPress={() => router.push({ pathname: "/avvik", params: { sted: id, navn: sted?.name ?? "" } })} />
        )}
      </View>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 8 },
  overskrift: { fontSize: 14, fontWeight: "500" },
  kort: { padding: 16, gap: 2, marginTop: 8 },
  rad: { padding: 16, flexDirection: "row", alignItems: "center", gap: 12 },
  velger: { position: "absolute", top: 10, right: 10 },
  bunn: { padding: 16 },
});
