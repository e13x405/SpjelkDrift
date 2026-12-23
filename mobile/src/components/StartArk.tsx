// Arket på kartet når ingen tur er i gang. Det sier én ting om gangen: et utkall som haster, turen som nettopp ble
// ferdig, eller ruten du skal kjøre. Dratt opp viser det stedene på ruten, eller det du bytter.
import type { Schemas } from "@spjelkdrift/api";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { AKTIVITETER, sesongdrift, type Aktivitet, type Kollega, type Sted } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { useMeg } from "../lib/useMeg";
import { mittSvar } from "../lib/utkall";
import { antallSteder, naar, omRuten, ruteMerke, tildeling, type useStart } from "../lib/useStart";
import { ANDRE, VANLIGE } from "./AktivitetValg";
import { Avviste } from "./Avviste";
import { Ikon } from "./Ikon";
import { Knapp } from "./Knapp";
import { Segment } from "./Segment";
import { Skuff } from "./Skuff";
import { UtkallSvar } from "./UtkallSvar";
import { klokke } from "../lib/klokke";

/** Turen som nettopp ble avsluttet. */
export type FerdigTur = { navn: string; tall: { verdi: string; navn: string }[]; usendt: boolean };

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
          <View style={styles.ferdigTopp}>
            <View style={[styles.hake, { backgroundColor: c.ok }]}>
              <Ikon navn="hake" farge={c.surface} str={14} tykk />
            </View>
            <Text style={[styles.over, { color: c.ok }]}>Turen er avsluttet</Text>
          </View>
          <Text style={[styles.navn, { color: c.text }]} numberOfLines={2}>{ferdig.navn}</Text>
          <View style={styles.tall}>
            {ferdig.tall.map((t) => (
              <View key={t.navn} accessible accessibilityLabel={`${t.navn}: ${t.verdi}`} style={{ gap: 1 }}>
                <Text style={[styles.verdi, { color: c.text }]}>{t.verdi}</Text>
                <Text style={{ color: c.muted, fontSize: 14 }}>{t.navn}</Text>
              </View>
            ))}
          </View>
          {ferdig.usendt && <Text style={{ color: c.muted, fontSize: 15, marginTop: 4 }}>Sendes når du har dekning.</Text>}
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
  const annen = ANDRE.find((a) => a.verdi === aktivitet);
  const jobb = AKTIVITETER.find((a) => a.verdi === aktivitet)?.navn;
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
        <View style={{ gap: 3 }}>
          <View style={styles.rad}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: apen }} accessibilityHint="Viser stedene på ruten" onPress={() => onApen(!apen)} style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.navn, { color: c.text }]} numberOfLines={2}>{rute?.name ?? "Uten rute"}</Text>
            </Pressable>
            {/* Står ved navnet på ruten, så det er tydelig hva som byttes. */}
            {ruter.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={rute ? "Bytt rute" : "Velg rute"}
                accessibilityState={{ expanded: apen && vist === "ruter" }}
                onPress={() => vis("ruter")}
                hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
                style={({ pressed }) => [styles.pille, { backgroundColor: c.raised, opacity: pressed ? 0.6 : 1 }]}
              >
                <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{rute ? "Bytt rute" : "Velg rute"}</Text>
              </Pressable>
            )}
          </View>
          <Text style={{ color: c.muted, fontSize: 16 }} numberOfLines={1}>
            {rute ? [omRuten(rute), maskin].filter(Boolean).join(" · ") : "Kjør fritt, eller velg en rute"}
          </Text>
        </View>
      }
      fast={
        <View style={{ gap: 14, paddingTop: 14 }}>
          {/* Alle valgene synes, så sjåføren ser hva turen blir uten å åpne noe. */}
          <Segment<Aktivitet | "andre">
            valg={[
              ...AKTIVITETER.filter((a) => VANLIGE.includes(a.verdi)),
              { verdi: "andre", navn: annen?.navn ?? "Annet …", etikett: "Andre typer jobb" },
            ]}
            valgt={annen ? "andre" : aktivitet}
            onVelg={(v) => {
              if (v === "andre") return vis("aktivitet");
              void velgAktivitet(v);
              if (vist === "aktivitet") onApen(false);
            }}
          />
          {lovet && (
            <Pressable accessibilityRole="button" accessibilityHint="Åpner utkallet" onPress={() => router.push({ pathname: "/utkall/[id]", params: { id: lovet.id } })} style={[styles.lenke, { minHeight: size.touchTarget }]}>
              <Text style={{ color: c.muted, fontSize: 16 }}>{lovetTekst(lovet, me?.user.id)}</Text>
              <Ikon navn="neste" farge={c.muted} str={16} />
            </Pressable>
          )}
          {feil && <Text style={[styles.feil, { color: c.crit, backgroundColor: c.critBg, borderRadius: radius.control }]}>{feil}</Text>}
          <Avviste maks={2} />
          {ventende > 0 && <Text style={{ color: c.muted, fontSize: 15 }}>{ventende} punkter fra forrige tur venter på å bli sendt.</Text>}
          <Knapp tekst={starter ? "Starter …" : jobb && aktivitet !== "annet" ? `Start ${jobb.toLocaleLowerCase("nb")}` : "Start tur"} onPress={() => void startTur()} opptatt={starter} disabled={!klar} />
        </View>
      }
    >
      <View style={{ paddingTop: 16, gap: 10 }}>
        <Text accessibilityRole="header" style={[styles.over, { color: c.muted }]}>
          {vist === "ruter" ? "Velg rute" : vist === "aktivitet" ? "Velg type jobb" : "Steder på ruten"}
        </Text>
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
        <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: maksHoyde }}>
          {vist === "aktivitet" && ANDRE.map((a, i) => valgrad(a.verdi, i, a.navn, null, a.verdi === aktivitet, () => void velgAktivitet(a.verdi)))}
          {vist === "ruter" &&
            [...sorterteRuter.filter((r) => ord.every((o) => r.name.toLocaleLowerCase("nb").includes(o))), null].map((r, i) =>
              valgrad(r?.id ?? "uten", i, r?.name ?? "Uten rute", r && `${antallSteder(r)}${ruteMerke(r, dineRuter.includes(r), sistRute)}`, r?.id === rute?.id, () => setValgtRute(r?.id ?? null)),
            )}
          {vist === "steder" &&
            stederIRuten.map((s, i) => (
              <Pressable
                key={s.id}
                accessibilityRole="button"
                onPress={() => router.push({ pathname: "/sted/[id]", params: { id: s.id } })}
                style={({ pressed }) => [styles.stopp, { minHeight: size.primaryButton + 4, opacity: pressed ? 0.5 : 1 }]}
              >
                {/* Streken binder stedene sammen i den rekkefølgen de kjøres, med samme nummer som på kartet. */}
                <View style={styles.spor}>
                  <View style={[styles.sporstrek, { backgroundColor: i > 0 ? c.line : "transparent" }]} />
                  <View style={[styles.nummer, { borderColor: c.ok }]}>
                    <Text allowFontScaling={false} style={[styles.nummerTekst, { color: c.text }]}>{i + 1}</Text>
                  </View>
                  <View style={[styles.sporstrek, { backgroundColor: i < stederIRuten.length - 1 ? c.line : "transparent" }]} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 1, paddingVertical: 8 }}>
                  <Text style={{ color: c.text, fontSize: 17, fontWeight: "500" }} numberOfLines={1}>{s.name}</Text>
                  {!!s.last_done_at && <Text style={{ color: c.muted, fontSize: 14 }} numberOfLines={1}>Sist brøytet {naar(s.last_done_at)}</Text>}
                </View>
                <Ikon navn="neste" farge={c.muted} str={16} />
              </Pressable>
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
  navn: { fontSize: 26, fontWeight: "700", letterSpacing: -0.6 },
  rad: { flexDirection: "row", alignItems: "center", gap: 12 },
  pille: { justifyContent: "center", minHeight: 40, paddingHorizontal: 16, borderRadius: 20 },
  lenke: { flexDirection: "row", alignItems: "center", gap: 4 },
  feil: { padding: 12, fontSize: 15 },
  valg: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
  stopp: { flexDirection: "row", alignItems: "center", gap: 14 },
  spor: { alignSelf: "stretch", alignItems: "center", width: 28 },
  sporstrek: { flex: 1, width: 2 },
  nummer: { minWidth: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: "center", justifyContent: "center", paddingHorizontal: 3 },
  nummerTekst: { fontSize: 13, fontWeight: "700", fontVariant: ["tabular-nums"] },
  ferdigTopp: { flexDirection: "row", alignItems: "center", gap: 8 },
  hake: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  tall: { flexDirection: "row", flexWrap: "wrap", columnGap: 28, rowGap: 8, marginTop: 10, marginBottom: 4 },
  verdi: { fontSize: 22, fontWeight: "600", letterSpacing: -0.4, fontVariant: ["tabular-nums"] },
});
