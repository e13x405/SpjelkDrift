// Valgene på turen, ett emne om gangen i bunnarket: snarveiene, aktiviteten og stedene. Kartet synes over hele tiden.
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { AKTIVITETER, GRUNNER, type Aktivitet, type Stopp } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { Ikon, type IkonNavn } from "./Ikon";
import { Skuff } from "./Skuff";

export const AKTIVITETSIKON: Record<Aktivitet, IkonNavn> = {
  broyting: "plog",
  stroing: "stro",
  hovling: "hovel",
  bortkjoring: "maskin",
  annet: "mer",
};

export const STATUSTEKST: Record<Stopp["status"], string> = {
  venter: "Venter",
  besokt: "Besøkt",
  ferdig: "Ferdig",
  hoppet_over: "Hoppet over",
};

export type Snarvei = { ikon: IkonNavn; navn: string; etikett: string; gjor: () => void };

/** Høyst fire store knapper på rad, med ikon og ett kort ord. */
export function Snarveier({ valg }: { valg: Snarvei[] }) {
  const { c, radius, size } = useTheme();
  return (
    <View style={styles.snarveier}>
      {valg.map((v) => (
        <Pressable
          key={v.navn}
          accessibilityRole="button"
          accessibilityLabel={v.etikett}
          onPress={v.gjor}
          style={({ pressed }) => [styles.snarvei, { backgroundColor: c.raised, borderRadius: radius.control, minHeight: size.gloveButton + 8, opacity: pressed ? 0.7 : 1 }]}
        >
          <Ikon navn={v.ikon} farge={c.text} str={28} />
          <Text style={{ color: c.text, fontSize: 15, fontWeight: "600" }} numberOfLines={1}>{v.navn}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Overskrift med lukkeknapp. Arket kan også dras ned. */
function Tittel({ tekst, under, onLukk }: { tekst: string; under?: string; onLukk: () => void }) {
  const { c, size } = useTheme();
  return (
    <View style={styles.tittelRad}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>{tekst}</Text>
        {!!under && <Text style={{ color: c.muted, fontSize: 15 }} numberOfLines={1}>{under}</Text>}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Lukk"
        onPress={onLukk}
        style={[styles.lukk, { width: size.touchTarget, height: size.touchTarget, borderRadius: size.touchTarget / 2, backgroundColor: c.raised }]}
      >
        <Ikon navn="kryss" farge={c.text} str={22} />
      </Pressable>
    </View>
  );
}

export function AktivitetArk({ valgt, onVelg, onLukk }: { valgt: Aktivitet; onVelg: (a: Aktivitet) => void; onLukk: () => void }) {
  const { c, radius, size } = useTheme();
  return (
    <Skuff apen onApen={onLukk} topp={<Tittel tekst="Hva gjør du nå?" onLukk={onLukk} />}>
      <View style={[styles.gruppe, { backgroundColor: c.raised, borderRadius: radius.card }]}>
        {AKTIVITETER.map((a, i) => (
          <Pressable
            key={a.verdi}
            accessibilityRole="radio"
            accessibilityState={{ selected: a.verdi === valgt }}
            onPress={() => onVelg(a.verdi)}
            style={({ pressed }) => [styles.aktivitet, { minHeight: size.glove, opacity: pressed ? 0.6 : 1 }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}
          >
            <Ikon navn={AKTIVITETSIKON[a.verdi]} farge={c.text} str={28} />
            <Text style={{ flex: 1, color: c.text, fontSize: 20, fontWeight: a.verdi === valgt ? "700" : "500" }}>{a.navn}</Text>
            {a.verdi === valgt && <Ikon navn="hake" farge={c.link} str={26} />}
          </Pressable>
        ))}
      </View>
    </Skuff>
  );
}

type StederProps = {
  stops: Stopp[];
  under: string;
  nesteId?: string;
  portkoder: Record<string, string>;
  /** Høyeste høyde på listen, så kartet fortsatt synes. */
  maksHoyde: number;
  onVelg: (s: Stopp) => void;
  onHoppOver: (s: Stopp) => void;
  onAngre: (s: Stopp) => void;
  onFinn: () => void;
  onNytt: () => void;
  onLukk: () => void;
};

export function StederArk({ stops, under, nesteId, portkoder, maksHoyde, onVelg, onHoppOver, onAngre, onFinn, onNytt, onLukk }: StederProps) {
  const { c, radius, size } = useTheme();
  return (
    <Skuff apen onApen={onLukk} topp={<Tittel tekst="Steder" under={under} onLukk={onLukk} />}>
      <ScrollView style={[styles.gruppe, { maxHeight: maksHoyde, backgroundColor: c.raised, borderRadius: radius.card }]}>
        {stops.map((s, i) => {
          const gjort = s.status === "ferdig" || s.status === "hoppet_over";
          const erNeste = s.site_id === nesteId;
          return (
            <View key={s.site_id} style={[styles.sted, { minHeight: size.glove }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }]}>
              <Ikon navn={s.status === "ferdig" ? "hake" : s.status === "hoppet_over" ? "hopp" : erNeste ? "kjor" : "sirkel"} farge={s.status === "ferdig" ? c.ok : erNeste ? c.link : c.muted} str={24} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gjort ? s.name : `Kjør til ${s.name}`}
                disabled={gjort}
                onPress={() => onVelg(s)}
                style={{ flex: 1, minWidth: 0, minHeight: size.glove, justifyContent: "center" }}
              >
                <Text style={{ color: gjort ? c.muted : c.text, fontSize: 18, fontWeight: "600" }} numberOfLines={1}>{s.name}</Text>
                <Text style={{ color: c.muted, fontSize: 14 }} numberOfLines={1}>
                  {erNeste ? "Neste" : STATUSTEKST[s.status]}
                  {s.colleague ? ` av ${s.colleague}` : ""}
                  {s.skip_reason ? ` · ${GRUNNER.find((g) => g.verdi === s.skip_reason)?.navn}` : ""}
                  {!gjort && portkoder[s.site_id] ? ` · Portkode ${portkoder[s.site_id]}` : ""}
                </Text>
              </Pressable>
              {/* Det kollegaen har markert, kan bare hen angre. */}
              {!s.colleague && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${gjort ? "Angre" : "Hopp over"} ${s.name}`}
                  onPress={() => (gjort ? onAngre(s) : onHoppOver(s))}
                  style={[styles.sideknapp, { minHeight: size.glove }]}
                >
                  <Text style={{ color: c.link, fontSize: 16, fontWeight: "600" }}>{gjort ? "Angre" : "Hopp over"}</Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </ScrollView>
      <View style={[styles.snarveier, { marginTop: 10 }]}>
        {([["sok", "Finn annet sted", onFinn], ["pluss", "Nytt sted her", onNytt]] as const).map(([ikon, navn, gjor]) => (
          <Pressable key={navn} accessibilityRole="button" onPress={gjor} style={[styles.bunnknapp, { minHeight: size.primaryButton, borderRadius: radius.control, backgroundColor: c.raised }]}>
            <Ikon navn={ikon} farge={c.text} str={20} />
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{navn}</Text>
          </Pressable>
        ))}
      </View>
    </Skuff>
  );
}

const styles = StyleSheet.create({
  snarveier: { flexDirection: "row", gap: 10 },
  snarvei: { flex: 1, alignItems: "center", justifyContent: "center", gap: 6 },
  tittelRad: { flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 12 },
  tittel: { fontSize: 24, fontWeight: "700", letterSpacing: -0.4 },
  lukk: { alignItems: "center", justifyContent: "center" },
  gruppe: { overflow: "hidden" },
  aktivitet: { flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 16 },
  sted: { flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 14 },
  sideknapp: { justifyContent: "center", paddingHorizontal: 14 },
  bunnknapp: { flex: 1, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
});
