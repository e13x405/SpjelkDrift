// Veibeskrivelse i telefonens kartapp (Apple Kart på iPhone, Google Maps på Android).
import { Linking, Platform } from "react-native";

export function kjorHit(sted: { lat: number; lon: number; name: string }) {
  const url =
    Platform.OS === "ios"
      ? `maps:?daddr=${sted.lat},${sted.lon}&dirflg=d`
      : `google.navigation:q=${sted.lat},${sted.lon}`;
  // Uten Google Maps på Android: vis stedet i den kartappen telefonen har.
  void Linking.openURL(url).catch(() =>
    Linking.openURL(`geo:${sted.lat},${sted.lon}?q=${sted.lat},${sted.lon}(${encodeURIComponent(sted.name)})`).catch(() => {}),
  );
}
