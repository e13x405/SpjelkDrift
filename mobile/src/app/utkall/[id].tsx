// Et utkall. Sjåføren svarer når hen er klar, og svaret går i køen, så det kommer fram selv med dårlig dekning.
// Lederen ser rute for rute hvem som kommer, og kan ringe, gi ruten til en annen eller avlyse.
import { boKontaktes, utkallOverskrift, utkallRader, utkallSms, type Schemas, type UtkallRad } from "@spjelkdrift/api";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../../components/Ikon";
import { Knapp } from "../../components/Knapp";
import { Gruppe, GruppeTittel, Rad } from "../../components/Liste";
import { Profilbilde } from "../../components/Profilbilde";
import { Tilbake } from "../../components/Tilbake";
import { UtkallSvar } from "../../components/UtkallSvar";
import * as lager from "../../lib/lager";
import { meld } from "../../lib/melding";
import { ring, sms } from "../../lib/ring";
import { hent, IkkeKontakt } from "../../lib/sesongdrift";
import { api } from "../../lib/session";
import { useTheme } from "../../lib/theme";
import { useMeg } from "../../lib/useMeg";
import { minDel } from "../../lib/useStart";
import { useAdkomst } from "../../lib/useAdkomst";
import { useTur } from "../../lib/tur";
import { harSvart, hentSjaforer, meldSett, mittSvar, svarPaaUtkall } from "../../lib/utkall";
import { klokke } from "../../lib/klokke";

type Utkall = Schemas["Callout"];

export default function UtkallSkjerm() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c, radius } = useTheme();
  const { me, leder } = useMeg();
  const meg = me?.user.id;
  const [u, setU] = useState<Utkall | null>(null);
  const [lokalt, setLokalt] = useState<"nei" | null>(null);
  const [feil, setFeil] = useState<string | null>(null);
  /** Uten dekning kan man svare likevel, for svaret går i køen. */
  const [utenDekning, setUtenDekning] = useState(false);
  const [endrer, setEndrer] = useState(false);

  const les = useCallback(
    () =>
      hent(({ signal, header }) => api.GET("/api/utkall/{id}", { params: { header, path: { id } }, signal }))
        .then((svar) => {
          setU(svar);
          setFeil(null);
          setUtenDekning(false);
        })
        .catch((e: Error) => {
          setFeil(e.message);
          setUtenDekning(e instanceof IkkeKontakt);
        }),
    [id],
  );
  // Lederen følger med på svarene her.
  useFocusEffect(
    useCallback(() => {
      void les();
      const t = setInterval(() => void les(), 10_000);
      return () => clearInterval(t);
    }, [les]),
  );

  const mitt = u ? mittSvar(u, meg) : undefined;
  useEffect(() => {
    if (mitt) meldSett(id);
  }, [!!mitt, id]);

  function svar(answer: "ja" | "nei", klar?: Date) {
    void svarPaaUtkall(u ? minDel(u, meg) : { id }, meg, answer, klar);
    setEndrer(false);
    // Ja: rett til kartet, med ruten valgt.
    if (answer === "ja") return router.dismissTo("/");
    setLokalt("nei");
  }

  const mine = u ? minDel(u, meg) : null;
  const rader = u && leder ? utkallRader(u) : [];
  const svart = lokalt ?? (mitt && mitt.answer !== "venter" ? mitt.answer : null);
  const kanSvare = u ? !!mitt && !mitt.trip && u.active : utenDekning;
  const maSvare = kanSvare && (endrer || (u ? !lokalt && !harSvart(u, meg) : !lokalt));
  // En leder med flere sjåfører ute kommer hit for å se svarene. Rutenavnet hører bare til hens egen del.
  const tittel = leder && u ? utkallOverskrift(rader) : (mine?.route_name ?? "Utkall");

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Tilbake tittel={tittel} />
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderCurve: "continuous", borderRadius: radius.control }]}>{feil}</Text>}
        {!u && !feil && <ActivityIndicator color={c.muted} style={{ marginTop: 40 }} />}
        {u && (
          <>
            <Text style={{ color: c.text, fontSize: 17, marginTop: 4 }}>{u.title}</Text>
            {!!u.note && <Text style={{ color: c.text, fontSize: 17 }}>{u.note}</Text>}
            {u.site_names.length > 0 && <Text style={{ color: c.muted, fontSize: 16 }}>{u.site_names.join(", ")}</Text>}
            <Text style={{ color: c.muted, fontSize: 15 }}>
              {[u.created_by_name, `sendt ${klokke(u.created_at)}`, u.cancelled_at && `avlyst ${klokke(u.cancelled_at)}`].filter(Boolean).join(" · ")}
            </Text>
            {u.cancelled_at && !leder && <Text style={[styles.merknad, { color: c.text, backgroundColor: c.surface, borderCurve: "continuous", borderRadius: radius.control }]}>Utkallet er avlyst. Du trenger ikke å kjøre.</Text>}
            {svart && !endrer && !mitt?.trip && !u.cancelled_at && (
              <Text style={{ color: c.text, fontSize: 17, marginTop: 12 }}>
                {svart === "nei" ? "Du svarte at du ikke kan." : mitt?.ready_at ? `Du er klar ${klokke(mitt.ready_at)}.` : "Du svarte at du kommer."}
              </Text>
            )}
            {leder && <Svarene u={u} rader={rader} meg={meg} onEndret={setU} />}
          </>
        )}
      </ScrollView>

      {kanSvare && (
        <View style={styles.bunn}>
          {maSvare ? (
            <UtkallSvar u={u} onSvar={svar} />
          ) : (
            <>
              {svart === "ja" && <Knapp tekst="Vis kartet" onPress={() => router.dismissTo("/")} />}
              <Knapp variant="sekundar" tekst={svart === "nei" ? "Jeg kan likevel" : "Endre svaret"} onPress={() => { setLokalt(null); setEndrer(true); }} />
            </>
          )}
        </View>
      )}
    </SafeAreaView>
  );
}

/** Lederens del: én rad per rute. Et trykk gir nummeret og hvem ruten kan gis til. */
function Svarene({ u, rader, meg, onEndret }: { u: Utkall; rader: UtkallRad[]; meg?: string; onEndret: (u: Utkall) => void }) {
  const { c } = useTheme();
  const { ruter } = useTur();
  const tilgang = useAdkomst();
  const [apen, setApen] = useState<string | null>(null);
  const [folk, setFolk] = useState<Schemas["Member"][]>([]);
  const [numre, setNumre] = useState<Schemas["OrgColleague"][]>([]);
  const [hentet, setHentet] = useState(false);
  const [opptatt, setOpptatt] = useState(false);

  useEffect(() => {
    hentSjaforer().then(setFolk).catch(() => {});
    void lager.lesNokkel<Schemas["OrgColleague"][]>("kolleger_telefon").then((k) => k && setNumre(k));
    hent(({ signal, header }) => api.GET("/api/org/kolleger", { params: { header }, signal }))
      .then((k) => {
        setNumre(k);
        setHentet(true);
      })
      .catch(() => {});
  }, []);

  async function gjor(kall: () => Promise<Utkall>, tekst: string) {
    setOpptatt(true);
    try {
      onEndret(await kall());
      setApen(null);
      meld({ tekst });
    } catch (e) {
      Alert.alert("Det gikk ikke", (e as Error).message);
    } finally {
      setOpptatt(false);
    }
  }
  const giTil = (route_id: string, p: Schemas["Member"]) =>
    gjor(
      () => hent(({ signal, header }) => api.PUT("/api/utkall/{id}/rute/{route_id}", { params: { header, path: { id: u.id, route_id } }, body: { user_id: p.id }, signal })),
      `${p.name.split(" ")[0]} er spurt`,
    );
  const avlys = () =>
    Alert.alert("Avlyse utkallet?", "De som ikke har begynt å kjøre, får beskjed om at de slipper.", [
      { text: "Nei", style: "cancel" },
      {
        text: "Avlys",
        style: "destructive",
        onPress: () => void gjor(() => hent(({ signal, header }) => api.POST("/api/utkall/{id}/avlys", { params: { header, path: { id: u.id } }, signal })), "Utkallet er avlyst"),
      },
    ]);

  return (
    <View style={{ marginTop: 16, gap: 16 }}>
      <Gruppe>
        {rader.map((r) => {
          const nr = numre.find((k) => k.id === r.sjaforId)?.phone;
          const kanBytte = u.active && !!r.ruteId && r.tilstand !== "ute" && r.tilstand !== "ferdig";
          const kanRinge = !!nr && r.sjaforId !== meg && r.tilstand !== "ferdig";
          const farge = r.tilstand === "nei" || r.tilstand === "mangler" ? c.crit : r.haster ? c.warn : r.tilstand === "venter" ? c.muted : c.ok;
          const vis = apen === r.id;
          const steder = ruter.find((x) => x.id === r.ruteId)?.site_ids ?? [];
          const mangler = kanBytte && r.sjafor ? tilgang.tekst(steder, r.sjaforId, r.sjafor) : null;
          // Haster det å få tak i sjåføren, står knappene framme uten et ekstra trykk.
          const framme = kanRinge && u.active && boKontaktes(r);
          const apnes = kanBytte || (kanRinge && !framme);
          return (
            <View key={r.id}>
              <Rad
                ikon={<Profilbilde brukerId={r.sjaforId ?? undefined} navn={r.sjafor ?? "?"} str={40} />}
                tittel={r.rute ?? r.sjafor ?? ""}
                under={
                  <>
                    {!!r.rute && !!r.sjafor && <Text style={{ color: c.muted, fontSize: 15 }}>{r.sjafor}</Text>}
                    <Text style={{ color: farge, fontSize: 15 }}>{r.tekst}</Text>
                    {mangler && <Text style={{ color: c.warn, fontSize: 15 }}>{mangler}</Text>}
                    {hentet && !nr && boKontaktes(r) && r.sjaforId !== meg && <Text style={{ color: c.muted, fontSize: 15 }}>Mangler telefonnummer</Text>}
                  </>
                }
                onPress={apnes ? () => setApen(vis ? null : r.id) : undefined}
                tillegg={apnes ? <Ikon navn={vis ? "opp" : "ned"} farge={c.muted} str={18} /> : undefined}
              />
              {(vis || framme) && (
                <View style={styles.valg}>
                  {kanRinge && (
                    <View style={styles.kontakt}>
                      <View style={{ flex: 1 }}>
                        <Knapp variant="sekundar" ikon="telefon" tekst="Ring" etikett={`Ring ${r.sjafor}`} onPress={() => ring(nr)} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Knapp variant="sekundar" tekst="SMS" etikett={`Send SMS til ${r.sjafor}`} onPress={() => sms(nr, utkallSms(u, r))} />
                      </View>
                    </View>
                  )}
                  {vis && kanBytte && (
                    <View>
                      <GruppeTittel>Gi ruten til</GruppeTittel>
                      {folk
                        .filter((p) => p.id !== r.sjaforId)
                        .map((p) => ({ p, rute: u.routes.find((x) => x.user_id === p.id)?.name, nei: u.answers.some((a) => a.user_id === p.id && a.answer === "nei") }))
                        // De ledige først, og de som alt har sagt nei, sist.
                        .sort((a, b) => Number(a.nei) - Number(b.nei) || Number(!!a.rute) - Number(!!b.rute))
                        .map(({ p, rute, nei }) => {
                          return <Rad key={p.id} tittel={p.name} under={[nei ? "Kan ikke" : rute, tilgang.kort(steder, p.id)].filter(Boolean).join(" · ") || undefined} onPress={opptatt ? undefined : () => void giTil(r.ruteId!, p)} />;
                        })}
                    </View>
                  )}
                </View>
              )}
            </View>
          );
        })}
      </Gruppe>
      {u.active && <Knapp variant="tekst" tekst="Avlys utkallet" onPress={avlys} disabled={opptatt} />}
    </View>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, paddingBottom: 24, gap: 4 },
  merknad: { padding: 12, fontSize: 15, marginTop: 8 },
  bunn: { padding: 16, paddingBottom: 8, gap: 12 },
  valg: { paddingHorizontal: 12, paddingBottom: 12, gap: 4 },
  kontakt: { flexDirection: "row", gap: 8 },
});
