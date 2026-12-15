// Fanen «Meg»: timer, verktøy som trengs av og til (steder, maskiner, skann, brannøvelse), ledervalg og konto.
// Det som ikke gjelder rollen eller bedriftens moduler, vises ikke.
import { router, type Href } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ikon } from "../../components/Ikon";
import { biometriNavn, biometriPa, lasOpp, settBiometri } from "../../lib/biometri";
import { tomAlt } from "../../lib/lager";
import { useSession } from "../../lib/session";
import { useTheme } from "../../lib/theme";
import { useTur } from "../../lib/tur";
import { useMaskiner } from "../../lib/useMaskiner";
import { useMeg } from "../../lib/useMeg";

type Valg = { til: Href; navn: string; under?: string };

export default function Meg() {
  const { signOut } = useSession();
  const { c, radius, size } = useTheme();
  const { me, org, rolle, leder, modul, kanKalleUt } = useMeg();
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
    await tomAlt();
    await signOut();
  }

  const grupper: { tittel: string; valg: Valg[] }[] = [
    {
      tittel: "Timer",
      valg: modul("timer")
        ? [
            { til: "/timer", navn: "Mine timer", under: "Uka, før timer og meld fravær" },
            ...(leder ? [{ til: "/godkjenn-timer" as Href, navn: "Godkjenn timer" }] : []),
          ]
        : [],
    },
    {
      tittel: "Verktøy",
      valg: [
        ...(rolle !== "leser" ? [{ til: "/steder" as Href, navn: "Steder", under: "Adresse, objekter og avvik uten tur" }] : []),
        ...(maskiner.length > 0
          ? [{ til: "/maskiner" as Href, navn: "Maskiner", under: maskinerMedVarsel ? `${maskinerMedVarsel} trenger oppfølging` : undefined }]
          : []),
        { til: "/skann", navn: "Skann etikett", under: "QR-kode på brannslukker, sluk og lignende" },
        ...(modul("brannvern") && (leder || rolle === "brannvernleder") ? [{ til: "/ovelse" as Href, navn: "Før brannøvelse" }] : []),
        ...(kanKalleUt ? [{ til: "/ny-utkall" as Href, navn: "Kall ut sjåfører" }] : []),
      ],
    },
    { tittel: "Konto", valg: [{ til: "/konto", navn: "Konto og kalender", under: "Passord, kalenderabonnement og slett konto" }] },
  ];

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={styles.innhold}>
        <Text style={[styles.tittel, { color: c.text }]}>{me?.user.name ?? " "}</Text>
        <Text style={{ color: c.muted, fontSize: 15 }}>{org?.name ?? " "}</Text>
        {grupper
          .filter((g) => g.valg.length > 0)
          .map((g) => (
            <View key={g.tittel} style={{ gap: 0, marginTop: 16 }}>
              <Text style={[styles.overskrift, { color: c.muted }]}>{g.tittel}</Text>
              <View style={[styles.gruppe, { backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card }]}>
                {g.valg.map((v, i) => (
                  <Pressable
                    key={v.navn}
                    accessibilityRole="button"
                    onPress={() => router.push(v.til)}
                    style={[styles.rad, { minHeight: size.touchTarget + 8, borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth, borderColor: c.line }]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>{v.navn}</Text>
                      {v.under && <Text style={{ color: c.muted, fontSize: 14 }}>{v.under}</Text>}
                    </View>
                    <Ikon navn="hopp" farge={c.muted} str={18} />
                  </Pressable>
                ))}
              </View>
            </View>
          ))}
        {bioNavn && (
          <View style={[styles.gruppe, styles.rad, { marginTop: 16, backgroundColor: c.surface, borderColor: c.line, borderRadius: radius.card, minHeight: size.touchTarget + 8 }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>Lås med {bioNavn}</Text>
              <Text style={{ color: c.muted, fontSize: 14 }}>Ikke under tur</Text>
            </View>
            <Switch value={bioPa} onValueChange={byttBiometri} trackColor={{ true: c.action }} accessibilityLabel={`Lås med ${bioNavn}`} />
          </View>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={loggUt}
          disabled={ventende > 0}
          style={{ minHeight: size.touchTarget, justifyContent: "center", marginTop: 16 }}
        >
          <Text style={{ color: ventende > 0 ? c.muted : c.link, fontSize: 17, fontWeight: "600" }}>
            {ventende > 0 ? "Logg ut (venter på at telefonen sender)" : "Logg ut"}
          </Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  innhold: { padding: 20, paddingTop: 12, gap: 2 },
  tittel: { fontSize: 26, fontWeight: "800" },
  overskrift: { fontSize: 14, fontWeight: "600", marginBottom: 6 },
  gruppe: { borderWidth: 1, overflow: "hidden" },
  rad: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
});
