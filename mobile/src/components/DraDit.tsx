// Hovedhandlingen for et sted utenfor ruta: under tur blir det neste stopp og kartet viser veien dit, ellers starter en tur dit.
import { router } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";
import { klarTilStart } from "../lib/posisjonstilgang";
import type { Sted } from "../lib/sesongdrift";
import { useTheme } from "../lib/theme";
import { useTur } from "../lib/tur";
import { useMeg } from "../lib/useMeg";
import { AktivitetValg } from "./AktivitetValg";
import { Knapp } from "./Knapp";

export function DraDit({ sted }: { sted: Sted }) {
  const { c } = useTheme();
  const { klar, tur, start, taSted } = useTur();
  const { kanKjore, turskjerm } = useMeg();
  const [opptatt, setOpptatt] = useState(false);
  const [feil, setFeil] = useState<string | null>(null);
  if (!kanKjore) return null;

  async function dra() {
    if (!tur && !(await klarTilStart())) return;
    setOpptatt(true);
    setFeil(null);
    const melding = tur ? await taSted(sted).then(() => null) : await start(null, sted);
    setOpptatt(false);
    if (melding) setFeil(melding);
    else router.dismissTo(turskjerm);
  }

  return (
    <View style={{ gap: 12 }}>
      {!tur && <AktivitetValg />}
      {feil && <Text style={{ color: c.crit, fontSize: 15 }}>{feil}</Text>}
      <Knapp tekst={tur ? "Kjør hit" : "Start tur hit"} ikon={tur ? "kjor" : "spill"} onPress={() => void dra()} opptatt={opptatt} disabled={!klar} />
    </View>
  );
}
