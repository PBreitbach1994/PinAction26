/** Unit helpers. The simulation works in SI units (metres, kilograms, seconds). */
export const IN = 0.0254;
export const FT = 0.3048;
export const LB = 0.45359237;
export const MPH = 0.44704;
export const RPM = (2 * Math.PI) / 60;
export const G = 9.81;
export const DEG = Math.PI / 180;

export const toMph = (ms: number) => ms / MPH;
export const toRpm = (rads: number) => rads / RPM;
