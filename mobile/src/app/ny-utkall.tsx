// Kall ut fra telefonen: rutene som er satt opp den dagen er valgt med sjåførene sine, så «alle ut nå» er ett trykk.
// Ruter noen alt kjører, eller som er i et utkall fra før, er ikke valgt. Krever dekning, siden push skal ut nå.
import type { Schemas } from "@spjelkdrift/api";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../components/Ikon";
import { Knapp } from "../components/Knapp";
import { Gruppe, GruppeTittel } from "../components/Liste";
import { Segment } from "../components/Segment";
import { Tilbake } from "../components/Tilbake";
import { hent, type Aktivitet, type Rute } from "../lib/sesongdrift";
import { api } from "../lib/session";
import { useTheme } from "../lib/theme";
import { antallSteder, tildeling } from "../lib/useStart";
import { useAdkomst } from "../lib/useAdkomst";
import { hentSjaforer } from "../lib/utkall";
import { klokke } from "../lib/klokke";

type Person = Schemas["Member"];
const HALVTIME = 30 * 60_000;
/** Så lenge uten et livstegn er turen trolig glemt, ikke i gang. */
const GLEMT_MS = 4 * 60 * 60_000;
const isoDag = (d: Date) => d.toLocaleDateString("sv-SE");

/** Kl. 04 neste gang, det vanligste når man planlegger om kvelden. */
function klFire(): Date {
  const d = new Date();
  d.setHours(4, 0, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d;
}

export default function NyttUtkall() {
  const { c, radius, size } = useTheme();
  const [aktivitet, setAktivitet] = useState<Aktivitet>("broyting");
  const [start, setStart] = useState<Date | null>(null);
  const [beskjed, setBeskjed] = useState("");
  const [ruter, setRuter] = useState<Rute[] | null>(null);
  const [folk, setFolk] = useState<Person[] | null>(null);
  /** Ruter som ikke trenger noen: hvorfor. */
  const [dekket, setDekket] = useState<Record<string, string>>({});
  // Bare det lederen har endret. Resten følger oppsettet for dagen.
  const [endret, setEndret] = useState<Record<string, { pa?: boolean; sjafor?: string }>>({});
  const [ekstra, setEkstra] = useState<string[]>([]);
  /** Ruten det velges sjåfør på, eller «ekstra». */
  const [apen, setApen] = useState<string | null>(null);
  const [sender, setSender] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  // Samme id ved nytt forsøk, så ingen blir kalt ut to ganger.
  const id = useRef(Crypto.randomUUID()).current;

  const tilgang = useAdkomst();

  const dato = isoDag(start ?? new Date());
  useEffect(() => {
    let aktiv = true;
    hent(({ signal, header }) => api.GET("/api/sesongdrift/ruter", { params: { header, query: { dato } }, signal }))
      .then((r) => aktiv && setRuter(r.filter((x) => !x.archived)))
      .catch((e: Error) => aktiv && setFeil(e.message));
    return () => {
      aktiv = false;
    };
  }, [dato]);
  useEffect(() => {
    hentSjaforer().then(setFolk).catch((e: Error) => setFeil(e.message));
    void Promise.all([
      hent(({ signal, header }) => api.GET("/api/utkall", { params: { header }, signal })).catch(() => []),
      hent(({ signal, header }) => api.GET("/api/sesongdrift/live", { params: { header }, signal })).catch(() => []),
    ]).then(([utkall, live]) => {
      const d: Record<string, string> = {};
      for (const u of utkall) if (u.active) for (const r of u.routes) d[r.route_id] = "Kalt ut";
      for (const t of live)
        if (t.route_id && Date.now() - new Date(t.position_at ?? t.started_at).getTime() < GLEMT_MS) d[t.route_id] = `${t.user_name.split(" ")[0]} kjører nå`;
      setDekket(d);
    });
  }, []);

  const rader = (ruter ?? []).map((r) => {
    const sjafor = endret[r.id]?.sjafor ?? tildeling(r)?.user_id ?? null;
    return { r, sjafor, pa: endret[r.id]?.pa ?? (!!sjafor && !dekket[r.id]) };
  });
  const valgte = rader.flatMap((x) => (x.pa && x.sjafor ? [{ route_id: x.r.id, user_id: x.sjafor }] : []));
  const antall = new Set([...valgte.map((v) => v.user_id), ...ekstra]).size;
  const navn = (pid: string | null) => folk?.find((p) => p.id === pid)?.name;
  const sett = (rid: string, e: { pa?: boolean; sjafor?: string }) => setEndret((f) => ({ ...f, [rid]: { ...f[rid], ...e } }));

  async function send() {
    const mangler = rader.find((x) => x.pa && !x.sjafor);
    if (mangler) return setFeil(`Velg sjåfør på ${mangler.r.name}`);
    setSender(true);
    setFeil(null);
    try {
      const u = await hent(({ signal, header }) =>
        api.POST("/api/utkall", {
          params: { header },
          body: { id, activity: aktivitet, message: beskjed.trim(), start_at: start?.toISOString() ?? null, routes: valgte, user_ids: ekstra },
          signal,
        }),
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace({ pathname: "/utkall/[id]", params: { id: u.id } });
    } catch (e) {
      setFeil((e as Error).message);
      setSender(false);
    }
  }

  const strek = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line };
  /** Navnene under en rute, eller under «Flere sjåfører». Haken er til høyre, som i lister på iPhone. */
  const personer = (valgt: (pid: string) => boolean, velg: (pid: string) => void, flere: boolean, steder: string[] = []) =>
    (folk ?? []).map((p) => (
      <Pressable
        key={p.id}
        accessibilityRole={flere ? "checkbox" : "radio"}
        accessibilityState={flere ? { checked: valgt(p.id) } : { selected: valgt(p.id) }}
        onPress={() => velg(p.id)}
        style={({ pressed }) => [styles.person, strek, { minHeight: size.touchTarget, backgroundColor: pressed ? c.raised : "transparent" }]}
      >
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 17 }}>{p.name}</Text>
          {tilgang.kort(steder, p.id) && <Text style={{ color: c.muted, fontSize: 14 }} numberOfLines={1}>{tilgang.kort(steder, p.id)}</Text>}
        </View>
        {valgt(p.id) && <Ikon navn="hake" farge={c.link} str={20} />}
      </Pressable>
    ));
  const flytt = (ms: number) => setStart((s) => (s && s.getTime() + ms > Date.now() ? new Date(s.getTime() + ms) : s));
  const tidsknapp = (tegn: string, etikett: string, ms: number) => (
    <Pressable accessibilityRole="button" accessibilityLabel={etikett} onPress={() => flytt(ms)} style={({ pressed }) => [styles.tidsknapp, { width: size.primaryButton, minHeight: size.touchTarget, borderCurve: "continuous", borderRadius: radius.control, backgroundColor: c.raised, opacity: pressed ? 0.7 : 1 }]}>
      <Text style={{ color: c.text, fontSize: 24 }}>{tegn}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <Tilbake tittel="Kall ut" />
        <Segment<Aktivitet>
          valg={[
            { verdi: "broyting", navn: "Brøyting" },
            { verdi: "stroing", navn: "Strøing" },
            { verdi: "annet", navn: "Annet" },
          ]}
          valgt={aktivitet}
          onVelg={setAktivitet}
        />
        <Segment
          valg={[
            { verdi: "na", navn: "Nå" },
            { verdi: "senere", navn: "Senere" },
          ]}
          valgt={start ? "senere" : "na"}
          onVelg={(v) => setStart(v === "na" ? null : (s) => s ?? klFire())}
        />
        {start && (
          <View style={styles.tid}>
            {tidsknapp("−", "En halvtime før", -HALVTIME)}
            <Text style={[styles.klokke, { color: c.text }]}>
              {klokke(start)}
              <Text style={{ color: c.muted, fontSize: 16, fontWeight: "400" }}> {isoDag(start) === isoDag(new Date()) ? "i dag" : "i morgen"}</Text>
            </Text>
            {tidsknapp("+", "En halvtime senere", HALVTIME)}
          </View>
        )}

        {(!ruter || !folk) && !feil && <ActivityIndicator color={c.muted} style={{ marginTop: 20 }} />}
        {folk && rader.length > 0 && (
          <View>
            <GruppeTittel>Ruter</GruppeTittel>
            <Gruppe>
              {rader.map(({ r, sjafor, pa }) => (
                <View key={r.id}>
                  <View style={styles.rute}>
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: pa }}
                      accessibilityLabel={r.name}
                      onPress={() => sett(r.id, { pa: !pa })}
                      style={[styles.ruteNavn, { minHeight: size.glove }]}
                    >
                      <View style={[styles.boks, { borderColor: pa ? c.action : c.muted, backgroundColor: pa ? c.action : "transparent" }]}>{pa && <Ikon navn="hake" farge={c.onAction} str={16} />}</View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: pa ? c.text : c.muted, fontSize: 17 }} numberOfLines={2}>{r.name}</Text>
                        <Text style={{ color: c.muted, fontSize: 15 }} numberOfLines={1}>{dekket[r.id] ?? antallSteder(r)}</Text>
                      </View>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Sjåfør på ${r.name}: ${navn(sjafor) ?? "ingen"}`}
                      accessibilityState={{ expanded: apen === r.id }}
                      onPress={() => setApen(apen === r.id ? null : r.id)}
                      style={[styles.sjafor, { minHeight: size.glove }]}
                    >
                      <Text style={{ color: navn(sjafor) ? c.link : c.crit, fontSize: 16, flexShrink: 1 }} numberOfLines={1}>{navn(sjafor) ?? "Velg sjåfør"}</Text>
                      <Ikon navn={apen === r.id ? "opp" : "ned"} farge={navn(sjafor) ? c.link : c.crit} str={16} />
                    </Pressable>
                  </View>
                  {pa && tilgang.tekst(r.site_ids, sjafor, navn(sjafor)) && (
                    <Text style={{ color: c.warn, fontSize: 15, paddingLeft: 52, paddingRight: 16, paddingBottom: 12 }}>{tilgang.tekst(r.site_ids, sjafor, navn(sjafor))}.</Text>
                  )}
                  {apen === r.id &&
                    personer(
                      (p) => p === sjafor,
                      (p) => {
                        sett(r.id, { sjafor: p, pa: true });
                        setApen(null);
                      },
                      false,
                      r.site_ids,
                    )}
                </View>
              ))}
            </Gruppe>
          </View>
        )}
        {folk && ruter && (
          <Gruppe>
            <View>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: apen === "ekstra" || rader.length === 0 }} onPress={() => setApen(apen === "ekstra" ? null : "ekstra")} style={[styles.person, { minHeight: size.primaryButton }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: c.text, fontSize: 17 }}>{rader.length > 0 ? "Flere sjåfører, uten rute" : "Hvem skal ut"}</Text>
                  {ekstra.length > 0 && <Text style={{ color: c.muted, fontSize: 15 }}>{ekstra.map(navn).join(", ")}</Text>}
                </View>
                {rader.length > 0 && <Ikon navn={apen === "ekstra" ? "opp" : "ned"} farge={c.muted} str={18} />}
              </Pressable>
              {(apen === "ekstra" || rader.length === 0) &&
                personer((p) => ekstra.includes(p), (p) => setEkstra((e) => (e.includes(p) ? e.filter((x) => x !== p) : [...e, p])), true)}
            </View>
          </Gruppe>
        )}
        <TextInput
          value={beskjed}
          onChangeText={setBeskjed}
          multiline
          maxLength={500}
          placeholder="Beskjed (valgfritt)"
          placeholderTextColor={c.muted}
          accessibilityLabel="Beskjed"
          style={[styles.felt, { color: c.text, backgroundColor: c.surface, borderCurve: "continuous", borderRadius: radius.card, minHeight: size.primaryButton }]}
        />
      </ScrollView>

      <View style={[styles.bunn, { borderColor: c.line }]}>
        {feil && <Text style={[styles.merknad, { color: c.crit, backgroundColor: c.critBg, borderCurve: "continuous", borderRadius: radius.control }]}>{feil}</Text>}
        <Knapp tekst={sender ? "Sender …" : antall === 0 ? "Kall ut" : `Kall ut ${antall} ${antall === 1 ? "sjåfør" : "sjåfører"}`} onPress={() => void send()} opptatt={sender} disabled={antall === 0} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 16, paddingTop: 4, gap: 12 },
  felt: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 16, fontSize: 17 },
  rute: { flexDirection: "row", alignItems: "center" },
  ruteNavn: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 16, paddingVertical: 8 },
  boks: { width: 24, height: 24, borderRadius: 7, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  sjafor: { maxWidth: "46%", flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 12, paddingRight: 16 },
  person: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  tid: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  tidsknapp: { alignItems: "center", justifyContent: "center" },
  klokke: { fontSize: 28, fontWeight: "600", fontVariant: ["tabular-nums"] },
  merknad: { padding: 12, fontSize: 15 },
  bunn: { padding: 16, paddingBottom: 8, gap: 8 },
});
