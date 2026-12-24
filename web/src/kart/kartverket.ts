// Adressen til kartflisene. Står for seg selv, så arbeidstråden slipper å ta med resten av kartet.
export const kartverketFlis = (lag: string, z: number | string, x: number | string, y: number | string, rutenett = "webmercator") =>
  `https://cache.kartverket.no/v1/wmts/1.0.0/${lag}/default/${rutenett}/${z}/${y}/${x}.png`;
