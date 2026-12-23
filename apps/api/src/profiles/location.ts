import type { City } from "@twiggy/contracts";

// Approximate synthetic delivery origins in WGS84 for profiles without geocoded addresses.
export const CITY_CENTERS: Record<
  City,
  { latitude: number; longitude: number }
> = {
  Bengaluru: { latitude: 12.9716, longitude: 77.5946 },
  Chennai: { latitude: 13.0827, longitude: 80.2707 },
  Delhi: { latitude: 28.6139, longitude: 77.209 },
  Hyderabad: { latitude: 17.385, longitude: 78.4867 },
  Mumbai: { latitude: 19.076, longitude: 72.8777 },
  Pune: { latitude: 18.5204, longitude: 73.8567 },
};
