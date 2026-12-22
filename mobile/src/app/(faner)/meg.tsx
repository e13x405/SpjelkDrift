// Fanen «Meg»: hjelp til og utkall av kolleger, timer, verktøy som trengs av og til (steder, maskiner, skann, brannøvelse), ledervalg og konto.
// Det som ikke gjelder rollen eller bedriftens moduler, vises ikke.
import { router, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { IkonNavn } from "../../components/Ikon";
import { Gruppe, GruppeTittel, IkonFlis, Rad } from "../../components/Liste";
import { Tilbake } from "../../components/Tilbake";
import { biometriNavn, biometriPa, lasOpp, settBiometri } from "../../lib/biometri";
import { stoppGps } from "../../lib/gps";
import { tomAlt } from "../../lib/lager";
import { useSession } from "../../lib/session";
import { useTheme } from "../../lib/theme";
import { useTur } from "../../lib/tur";
import { useMaskiner } from "../../lib/useMaskiner";
import { useByttBedrift } from "../../lib/useByttBedrift";
import { useMeg } from "../../lib/useMeg";

type Valg = { til: Href; navn: string; under?: string; ikon: IkonNavn };

export default function Meg() {
  const { signOut } = useSession();
  const { c, size } = useTheme();
  const { me, org, rolle, leder, modul, kanKjore, kanKalleUt, ettKart } = useMeg();
  const byttBedrift = useByttBedrift();
  const { maskiner } = useMaskiner();
  const maskinerMedVarsel = maskiner.filter((m) => m.service_status !== "ok" || m.eu_status !== "ok").length;
  // Punkter fra forrige tur som ikke er sendt, går tapt ved utlogging.
  const { ventende } = useTur();

  // Lås med Face ID / Touch ID. Vises bare når telefonen har det satt opp.
  const [bioNavn, setBioNavn] = useState<string | null>(null);
  const [bioPa, setBioPa] = useState(false);
  useEffect(() => {
    void biometriNavn().then(setBioNavn);
    void biometriPa().then(setBioPa);
  }, []);
  async function byttBiometri(pa: boolean) {
    // Å slå på krever at den virker nå, så ingen låser seg ute.
    if (pa && !(await lasOpp())) return;
    await settBiometri(pa);
    setBioPa(pa);
  }

  // Ingen tur- eller GPS-data skal ligge igjen på telefonen for neste bruker.
  async function loggUt() {
    await stoppGps();
    await tomAlt();
    await signOut();
  }

  const grupper: { tittel: string; valg: Valg[] }[] = [
    {
      tittel: "Brøyting",
      valg: [
        ...(kanKjore ? [{ til: "/kolleger" as Href, navn: "Hjelp en kollega", ikon: "person" as const }] : []),
        // Innleide ser ikke numrene til de ansatte, men kan legge inn sitt eget.
        ...(rolle && rolle !== "leser" && rolle !== "kunde"
          ? [{ til: "/ring" as Href, navn: rolle === "leverandor" ? "Nummeret ditt" : "Ring en kollega", ikon: "telefon" as const }]
          : []),
        ...(kanKjore && kanKalleUt ? [{ til: "/ny-utkall" as Href, navn: "Kall ut sjåfører", ikon: "megafon" as const }] : []),
      ],
    },
    {
      tittel: "Timer",
      valg: modul("timer") && modul("penger")
        ? [
            { til: "/timer", navn: "Mine timer", ikon: "klokke" as const, under: "Uka, før timer og meld fravær" },
            ...(leder ? [{ til: "/godkjenn-timer" as Href, navn: "Godkjenn timer", ikon: "hake" as const }] : []),
          ]
        : [],
    },
    {
      tittel: "Verktøy",
      valg: [
        // Sjåfører har søket øverst på Nå, så her trengs stedene bare for dem som ikke kjører.
        ...(rolle !== "leser" && !kanKjore ? [{ til: "/steder" as Href, navn: "Steder", ikon: "sted" as const, under: modul("bygg") ? "Adresse, objekter og avvik uten tur" : "Adresse og kart" }] : []),
        ...(maskiner.length > 0 && modul("mannskap")
          ? [{ til: "/maskiner" as Href, navn: "Maskiner", ikon: "maskin" as const, under: maskinerMedVarsel ? `${maskinerMedVarsel} trenger oppfølging` : undefined }]
          : []),
        ...(modul("bygg") ? [{ til: "/skann" as Href, navn: "Skann etikett", ikon: "qr" as const, under: "QR-kode på brannslukker, sluk og lignende" }] : []),
        ...(modul("bygg") && modul("brannvern") && (leder || rolle === "brannvernleder") ? [{ til: "/ovelse" as Href, navn: "Før brannøvelse", ikon: "flamme" as const }] : []),
      ],
    },
  ];

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        {ettKart && <Tilbake onPress={() => router.navigate("/")} />}
        <Text accessibilityRole="header" style={[styles.tittel, { color: c.text }]}>Meg</Text>
        {/* Navnet øverst åpner kontoen, som i Innstillinger på iPhone. */}
        <Gruppe>
          <Rad
            ikon={
              <View style={[styles.avatar, { backgroundColor: c.accentBg }]}>
                <Text style={{ color: c.link, fontSize: 22, fontWeight: "600" }}>{initialer(me?.user.name)}</Text>
              </View>
            }
            tittel={me?.user.name ?? " "}
            under={[org?.name, modul("bygg") ? "Konto, passord og kalender" : "Konto og passord"].filter(Boolean).join("\n")}
            onPress={() => router.push("/konto")}
          />
          {byttBedrift && <Rad tittel="Bytt bedrift" onPress={byttBedrift} />}
        </Gruppe>
        {grupper
          .filter((g) => g.valg.length > 0)
          .map((g) => (
            <View key={g.tittel}>
              <GruppeTittel>{g.tittel}</GruppeTittel>
              <Gruppe>
                {g.valg.map((v) => (
                  <Rad key={v.navn} ikon={<IkonFlis navn={v.ikon} />} tittel={v.navn} under={v.under} onPress={() => router.push(v.til)} />
                ))}
              </Gruppe>
            </View>
          ))}
        {bioNavn && (
          <View>
            <GruppeTittel>Sikkerhet</GruppeTittel>
            <Gruppe>
              <Rad
                ikon={<IkonFlis navn="lås" />}
                tittel={`Lås med ${bioNavn}`}
                under="Låses ikke under tur"
                tillegg={<Switch value={bioPa} onValueChange={byttBiometri} trackColor={{ true: c.action }} accessibilityLabel={`Lås med ${bioNavn}`} />}
              />
            </Gruppe>
          </View>
        )}
        <View style={{ marginTop: 24 }}>
          <Gruppe>
            <Pressable
              accessibilityRole="button"
              onPress={loggUt}
              disabled={ventende > 0}
              style={({ pressed }) => [styles.loggUt, { minHeight: size.touchTarget + 8, backgroundColor: pressed ? c.raised : "transparent" }]}
            >
              <Text style={{ color: ventende > 0 ? c.muted : c.crit, fontSize: 17, fontWeight: "600" }}>
                {ventende > 0 ? "Logg ut (venter på at telefonen sender)" : "Logg ut"}
              </Text>
            </Pressable>
          </Gruppe>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function initialer(navn?: string) {
  if (!navn) return "";
  const deler = navn.trim().split(/\s+/);
  return ((deler[0]?.[0] ?? "") + (deler.length > 1 ? deler[deler.length - 1][0] : "")).toUpperCase();
}

const styles = StyleSheet.create({
  avatar: { width: 60, height: 60, borderRadius: 30, alignItems: "center", justifyContent: "center" },
  innhold: { padding: 16, paddingTop: 8, gap: 2 },
  tittel: { fontSize: 34, fontWeight: "700", letterSpacing: -0.8, paddingHorizontal: 4, marginBottom: 12 },
  loggUt: { alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
});
