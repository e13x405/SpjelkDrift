// Avvikene sjåføren har tatt bilde av på turen, der nålen ble satt. Da ser hen at det er lagret, og hvor.
import { memo, useEffect, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Marker } from "react-native-maps";
import type { LagretAvvik } from "../lib/kjerne";
import { avvikNavn } from "../lib/sesongdrift";
import { paaFoto, useTheme } from "../lib/theme";
import { Ikon } from "./Ikon";

const Merke = memo(function Merke({ avvik: a }: { avvik: LagretAvvik }) {
  const { flis } = useTheme();
  // Android tar et bilde av markøren. Ikonet må være tegnet først, ellers blir det borte.
  const [tegnet, setTegnet] = useState(Platform.OS !== "android");
  useEffect(() => {
    const id = setTimeout(() => setTegnet(true), 500);
    return () => clearTimeout(id);
  }, []);
  return (
    <Marker coordinate={{ latitude: a.lat, longitude: a.lon }} title={avvikNavn(a.kind)} description="Bilde tatt på turen" anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={!tegnet} zIndex={6}>
      <View style={[styles.merke, { backgroundColor: flis.rod, borderColor: paaFoto.kant }]}>
        <Ikon navn="kamera" farge={flis.ikon} str={15} />
      </View>
    </Marker>
  );
});

export function AvvikMerker({ avvik }: { avvik: LagretAvvik[] }) {
  return avvik.map((a) => <Merke key={a.id} avvik={a} />);
}

const styles = StyleSheet.create({
  merke: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: "center", justifyContent: "center" },
});
