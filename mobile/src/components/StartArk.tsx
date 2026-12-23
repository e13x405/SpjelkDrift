// Arket på kartet når ingen tur er i gang. Det sier én ting om gangen: et utkall som haster, turen som nettopp ble
// ferdig, eller ruten du skal kjøre. Dratt opp viser det stedene på ruten, eller det du bytter.
import type { Schemas } from "@spjelkdrift/api";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { AKTIVITETER, sesongdrift, type Kollega, type Sted } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { useMeg } from "../lib/useMeg";
import { mittSvar } from "../lib/utkall";
import { antallSteder, naar, omRuten, ruteMerke, tildeling, type useStart } from "../lib/useStart";
import { Avviste } from "./Avviste";
import { Ikon } from "./Ikon";
import { Knapp } from "./Knapp";
import { Rad } from "./Liste";
import { Profilbilde } from "./Profilbilde";
import { Skuff } from "./Skuff";
import { UtkallSvar } from "./UtkallSvar";
import { klokke } from "../lib/klokke";

/** Turen som nettopp ble avsluttet. */
export type FerdigTur = { navn: string; om: string };

type Props = {
  valg: ReturnType<typeof useStart>;
  ferdig: FerdigTur | null;
  onSettFerdig: () => void;
  apen: boolean;
  onApen: (apen: boolean) => void;
  /** Høyeste høyde på listene, så kartet fortsatt synes. */
  maksHoyde: number;
};

type Liste = "steder" | "ruter" | "aktivitet";

export function StartArk({ valg, ferdig, onSettFerdig, apen, onApen, maksHoyde }: Props) {
  const { c, radius, size } = useTheme();
  const { klar, steder, ruter, ventende, aktivitet, velgAktivitet } = useTur();
  const { me } = useMeg();
  const { rute, setValgtRute, dineRuter, sorterteRuter, sistRute, startTur, starter, feil, ubesvarteUtkall, lovet, svar } = valg;
  const [liste, setListe] = useState<Liste>("steder");
  const [sok, setSok] = useState("");
  // Dras arket opp for hånd, vises stedene. Listen byttes først når arket er nede.
  useEffect(() => {
    if (apen) return;
    const id = setTimeout(() => {
      setListe("steder");
      setSok("");
    }, 300);
    return () => clearTimeout(id);
  }, [apen]);

  // Er du ferdig, sier appen hvem som fortsatt er ute. Krever dekning.
  const [ute, setUte] = useState<Kollega[]>([]);
  useFocusEffect(
    useCallback(() => {
      if (ferdig) sesongdrift.hjelp().then((h) => setUte(h.colleagues.filter((k) => k.remaining > 0))).catch(() => {});
    }, [ferdig]),
  );

  const utkall = ubesvarteUtkall[0];
  if (utkall) {
    const r = ruter.find((x) => x.id === utkall.route_id);
    return (
      <View style={styles.enkelt}>
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/utkall/[id]", params: { id: utkall.id } })} style={{ gap: 4 }}>
          <Text style={[styles.over, { color: c.warn }]}>Utkall{utkall.created_by_name ? ` fra ${utkall.created_by_name.split(" ")[0]}` : ""}</Text>
          {!!utkall.route_name && <Text style={[styles.navn, { color: c.text }]} numberOfLines={2}>{utkall.route_name}</Text>}
          <Text style={{ color: c.text, fontSize: 17, lineHeight: 23 }}>{utkall.title}</Text>
          {!!utkall.note && <Text style={{ color: c.text, fontSize: 17, lineHeight: 23 }} numberOfLines={3}>{utkall.note}</Text>}
          {r && utkall.routes.length < 2 && <Text style={{ color: c.muted, fontSize: 15 }}>{omRuten(r)}</Text>}
        </Pressable>
        <UtkallSvar key={utkall.id} u={utkall} onSvar={(s, klar) => void svar(utkall, s, klar)} />
      </View>
    );
  }

  if (ferdig) {
    const kollega = ute[0];
    const fornavn = kollega?.user_name.split(" ")[0];
    return (
      <View style={styles.enkelt}>
        <View style={{ gap: 4 }}>
          <Text style={[styles.over, { color: c.ok }]}>Turen er avsluttet</Text>
          <Text style={[styles.navn, { color: c.text }]} numberOfLines={2}>{ferdig.navn}</Text>
          <Text style={{ color: c.muted, fontSize: 16 }}>{ferdig.om}</Text>
          {kollega && (
            <Text style={{ color: c.text, fontSize: 17, marginTop: 6 }}>
              {fornavn} har {kollega.remaining} {kollega.remaining === 1 ? "sted" : "steder"} igjen.
            </Text>
          )}
        </View>
        {kollega && <Knapp tekst={`Tilby ${fornavn} hjelp`} onPress={() => router.push({ pathname: "/kolleger", params: { tilby: kollega.trip_id } })} />}
        <Knapp variant={kollega ? "sekundar" : "hoved"} tekst="Lukk" onPress={onSettFerdig} />
      </View>
    );
  }

  /** Trykkes det samme en gang til, lukkes arket. */
  function vis(l: Liste) {
    if (apen && liste === l) return onApen(false);
    setListe(l);
    onApen(true);
  }
  const vist: Liste = liste === "steder" && !rute ? "ruter" : liste;
  const ord = sok.toLocaleLowerCase("nb").split(/\s+/).filter(Boolean);
  const stederIRuten = (rute?.site_ids ?? []).map((id) => steder.find((s) => s.id === id)).filter((s): s is Sted => !!s);
  const maskin = rute && tildeling(rute)?.equipment_name;
  const lenke = (tekst: string, l: Liste, etikett: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={etikett} accessibilityState={{ expanded: apen && vist === l }} onPress={() => vis(l)} style={[styles.lenke, { minHeight: size.touchTarget }]}>
      <Text style={{ color: c.link, fontSize: 17, fontWeight: "500" }}>{tekst}</Text>
      <Ikon navn={apen && vist === l ? "opp" : "ned"} farge={c.link} str={16} />
    </Pressable>
  );
  const strek = (i: number) => i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line };
  const valgrad = (key: string, i: number, tekst: string, under: string | null, valgt: boolean, velg: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityState={{ selected: valgt }}
      onPress={() => {
        velg();
        onApen(false);
      }}
      style={({ pressed }) => [styles.valg, { minHeight: size.primaryButton }, strek(i), pressed && { opacity: 0.6 }]}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: c.text, fontSize: 17 }}>{tekst}</Text>
        {!!under && <Text style={{ color: c.muted, fontSize: 14 }}>{under}</Text>}
      </View>
      {valgt && <Ikon navn="hake" farge={c.link} str={22} />}
    </Pressable>
  );

  return (
    <Skuff
      apen={apen}
      onApen={onApen}
      topp={
        <View style={styles.rad}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: apen }} accessibilityHint="Viser stedene på ruten" onPress={() => onApen(!apen)} style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={[styles.navn, { color: c.text }]} numberOfLines={2}>{rute?.name ?? "Uten rute"}</Text>
            <Text style={{ color: c.muted, fontSize: 16 }} numberOfLines={1}>
              {rute ? [omRuten(rute), maskin].filter(Boolean).join(" · ") : "Kjør fritt, eller velg en rute"}
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Meg" onPress={() => router.navigate("/meg")} hitSlop={8}>
            <Profilbilde brukerId={me?.user.id} navn={me?.user.name} str={size.touchTarget} />
          </Pressable>
        </View>
      }
      fast={
        <View style={{ gap: 4 }}>
          <View style={styles.lenker}>
            {lenke(AKTIVITETER.find((a) => a.verdi === aktivitet)?.navn ?? "Brøyting", "aktivitet", "Velg brøyting, strøing eller annet")}
            {ruter.length > 0 && lenke(rute ? "Bytt rute" : "Velg rute", "ruter", "Velg en annen rute")}
          </View>
          {lovet && (
            <Pressable accessibilityRole="button" accessibilityHint="Åpner utkallet" onPress={() => router.push({ pathname: "/utkall/[id]", params: { id: lovet.id } })} style={[styles.lenke, { minHeight: size.touchTarget }]}>
              <Text style={{ color: c.muted, fontSize: 16 }}>{lovetTekst(lovet, me?.user.id)}</Text>
              <Ikon navn="neste" farge={c.muted} str={16} />
            </Pressable>
          )}
          {feil && <Text style={[styles.feil, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
          <Avviste maks={2} />
          {ventende > 0 && <Text style={{ color: c.muted, fontSize: 15, marginBottom: 6 }}>{ventende} punkter fra forrige tur venter på å bli sendt.</Text>}
          <Knapp tekst={starter ? "Starter …" : "Start tur"} onPress={() => void startTur()} opptatt={starter} disabled={!klar} />
        </View>
      }
    >
      <View style={{ paddingTop: 12, gap: 10 }}>
        {vist === "ruter" && ruter.length > 5 && (
          <TextInput
            value={sok}
            onChangeText={setSok}
            placeholder="Søk rute"
            placeholderTextColor={c.muted}
            autoCorrect={false}
            clearButtonMode="while-editing"
            style={{ color: c.text, fontSize: 17, paddingHorizontal: 14, backgroundColor: c.raised, borderRadius: radius.control, minHeight: size.touchTarget }}
          />
        )}
        <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: maksHoyde, backgroundColor: c.raised, borderRadius: radius.card }}>
          {vist === "aktivitet" && AKTIVITETER.map((a, i) => valgrad(a.verdi, i, a.navn, null, a.verdi === aktivitet, () => void velgAktivitet(a.verdi)))}
          {vist === "ruter" &&
            [...sorterteRuter.filter((r) => ord.every((o) => r.name.toLocaleLowerCase("nb").includes(o))), null].map((r, i) =>
              valgrad(r?.id ?? "uten", i, r?.name ?? "Uten rute", r && `${antallSteder(r)}${ruteMerke(r, dineRuter.includes(r), sistRute)}`, r?.id === rute?.id, () => setValgtRute(r?.id ?? null)),
            )}
          {vist === "steder" &&
            stederIRuten.map((s, i) => (
              <View key={s.id} style={strek(i)}>
                <Rad
                  ikon={<Text style={[styles.nummer, { color: c.muted }]}>{i + 1}</Text>}
                  tittel={s.name}
                  under={s.last_done_at ? `Sist brøytet ${naar(s.last_done_at)}` : undefined}
                  onPress={() => router.push({ pathname: "/sted/[id]", params: { id: s.id } })}
                />
              </View>
            ))}
        </ScrollView>
      </View>
    </Skuff>
  );
}

function lovetTekst(u: Schemas["Callout"], meg: string | undefined) {
  const klar = mittSvar(u, meg)?.ready_at ?? u.start_at;
  return klar ? `Du er kalt ut, klar ${klokke(klar)}` : "Du er kalt ut";
}

const styles = StyleSheet.create({
  enkelt: { paddingTop: 20, gap: 12 },
  over: { fontSize: 15, fontWeight: "600" },
  navn: { fontSize: 24, fontWeight: "600", letterSpacing: -0.4 },
  rad: { flexDirection: "row", alignItems: "center", gap: 12 },
  lenker: { flexDirection: "row", gap: 24 },
  lenke: { flexDirection: "row", alignItems: "center", gap: 4 },
  feil: { padding: 12, fontSize: 15, marginBottom: 8 },
  valg: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  nummer: { width: 24, fontSize: 17, textAlign: "center", fontVariant: ["tabular-nums"] },
});
