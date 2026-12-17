// presets.js - printer & film presets. status: 'validated' (measured/fit) or 'approx' (estimate; edit to your vat).
export const TARGET_BANDS = {
  tilting: { lo: 0.50, hi: 0.90, nominal: 0.70, alphaNominal: 0.80, label: 'Tilting vat', note: 'T_short 0.50-0.90 N/mm (nominal 0.70), placeholder alpha 0.60-1.05 (nominal 0.80).' },
  nontilting: { lo: 0.17, hi: 0.27, nominal: 0.22, alphaNominal: 0.38, label: 'Non-tilting vat', note: 'T0 0.17-0.27 N/mm (nominal 0.22; factory Form Studio 1 0.189 inside), healthy alpha 0.25-0.55.' },
};
const approx = (note) => 'Approximate estimate, not measured (' + note + '). Measure your free film window edge to edge and edit.';
export const PRINTERS = [
  { id: 's4u', name: 'Elegoo Saturn 4 Ultra (12K / 16K)', kind: 'tilting', Lx_mm: 240, Ly_mm: 150, wall_mm: 35, film: 'pfa', status: 'validated',
    source: 'Validated on 240x150 mm Saturn 4 Ultra vat (same vat on 12K and 16K), 35 mm walls, 0.127 mm PFA.' },
  { id: 'm5u', name: 'Elegoo Mars 5 Ultra', kind: 'tilting', Lx_mm: 165, Ly_mm: 95, wall_mm: 30, film: 'pfa', status: 'approx',
    source: 'Approximate estimate, not measured. Measure your free film window edge to edge and edit.' },
  { id: 's4', name: 'Elegoo Saturn 4', kind: 'nontilting', Lx_mm: 240, Ly_mm: 150, wall_mm: 35, film: 'pfa', status: 'approx',
    source: approx('10-inch Saturn 4 vat without tilt release') },
  { id: 's3', name: 'Elegoo Saturn 3 / 3 Ultra', kind: 'nontilting', Lx_mm: 235, Ly_mm: 140, wall_mm: 32, film: 'pfa', status: 'approx',
    source: approx('estimate from 219x123 mm build area') },
  { id: 'm5', name: 'Elegoo Mars 5', kind: 'nontilting', Lx_mm: 160, Ly_mm: 105, wall_mm: 30, film: 'pfa', status: 'approx',
    source: approx('estimate from 143x90 mm build area') },
  { id: 'm4', name: 'Elegoo Mars 4 / 4 Ultra', kind: 'nontilting', Lx_mm: 165, Ly_mm: 95, wall_mm: 30, film: 'pfa', status: 'approx',
    source: approx('estimate from 153x78 mm build area') },
  { id: 'j2', name: 'Elegoo Jupiter 2', kind: 'nontilting', Lx_mm: 320, Ly_mm: 180, wall_mm: 40, film: 'pfa', status: 'approx',
    source: approx('estimate from 302x162 mm build area') },
  { id: 'm7', name: 'Anycubic Photon Mono M7 / M7 Pro', kind: 'nontilting', Lx_mm: 235, Ly_mm: 140, wall_mm: 30, film: 'pfa', status: 'approx',
    source: approx('estimate from 223x126 mm build area') },
  { id: 'm7max', name: 'Anycubic Photon Mono M7 Max', kind: 'nontilting', Lx_mm: 315, Ly_mm: 180, wall_mm: 38, film: 'pfa', status: 'approx',
    source: approx('estimate from 298x164 mm build area') },
  { id: 'm5s', name: 'Anycubic Photon Mono M5s / M5s Pro', kind: 'nontilting', Lx_mm: 235, Ly_mm: 140, wall_mm: 30, film: 'pfa', status: 'approx',
    source: approx('estimate from 218x123 mm build area') },
  { id: 'mono4', name: 'Anycubic Photon Mono 4 / 4 Ultra', kind: 'nontilting', Lx_mm: 168, Ly_mm: 102, wall_mm: 28, film: 'pfa', status: 'approx',
    source: approx('estimate from 153x87 mm build area') },
  { id: 'custom', name: 'Custom vat', kind: 'tilting', Lx_mm: 200, Ly_mm: 125, wall_mm: 30, film: 'pfa', status: 'custom',
    source: 'Enter your own free-window span, wall height, vat type and target band.' },
];
export const FILMS = [
  { id: 'pfa', name: 'PFA', thickness_mm: 0.127, rho: 2150, status: 'validated', source: 'Chemours PFA, density per ASTM D1505 (2150 kg/m³); 0.127 mm (5 mil)' },
  { id: 'fep', name: 'FEP', thickness_mm: 0.150, rho: 2150, status: 'approx', source: 'Typical FEP vat film; check your film thickness' },
  { id: 'acf', name: 'ACF', thickness_mm: 0.300, rho: 2150, status: 'approx', source: 'Composite film: thickness and effective density are rough; measure if possible' },
  { id: 'custom', name: 'Custom film', thickness_mm: 0.127, rho: 2150, status: 'custom', source: 'Enter thickness and density' },
];
