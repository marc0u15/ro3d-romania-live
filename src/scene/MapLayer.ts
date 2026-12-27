/**
 * Uniform modular interface for all 3D map overlay layers
 * (CityBeacons, future WeatherFX, Seismic, Traffic layers).
 */
export interface MapLayer {
  setVisible(visible: boolean): void;
  update(dt: number, elapsedSec: number): void;
  dispose(): void;
}
