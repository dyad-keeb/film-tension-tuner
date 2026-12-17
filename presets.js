// presets.js - printer & film presets. status: 'validated' (measured/fit) or 'approx' (estimate; edit to your vat).
export const TARGET_BANDS = {
  tilting: { lo: 0.85, hi: 1.15, nominal: 1.00, alphaNominal: 1.00, label: 'Tilting vat', note: 'T_short 0.85-1.15 N/mm (nominal 1.00), healthy alpha 0.85-1.05.' },
  nontilting: { lo: 0.17, hi: 0.27, nominal: 0.22, alphaNominal: 0.38, label: 'Non-tilting vat', note: 'T0 0.17-0.27 N/mm (nominal 0.22; factory Form Studio 1 0.189 inside), healthy alpha 0.25-0.55.' },
};
export const PRINTERS = [
  { id: 's4u12k', name: 'Elegoo Saturn 4 Ultra 12K', kind: 'tilting', Lx_mm: 240, Ly_mm: 150, wall_mm: 35, film: 'pfa', status: 'validated',
    source: 'Validated on 240x150 mm Saturn 4 Ultra vat, 35 mm walls, 0.127 mm PFA.' },
  { id: 's4u16k', name: 'Elegoo Saturn 4 Ultra 16K', kind: 'tilting', Lx_mm: 240, Ly_mm: 150, wall_mm: 35, film: 'pfa', status: 'validated',
    source: 'Validated on 240x150 mm Saturn 4 Ultra vat, 35 mm walls, 0.127 mm PFA.' },
  { id: 'm5u', name: 'Elegoo Mars 5 Ultra', kind: 'tilting', Lx_mm: 165, Ly_mm: 95, wall_mm: 30, film: 'pfa', status: 'approx',
    source: 'Approximate estimate, not measured. Measure your free film window edge to edge and edit.' },
  { id: 'fs1', name: 'Formlabs Form Studio 1', kind: 'nontilting', Lx_mm: 202, Ly_mm: 130, wall_mm: 25, film: 'pfa', status: 'validated',
    source: 'Validated on 202x130 mm Form Studio 1 vat (StuffMadeHere teardown with Formlabs), 0.127 mm PFA.' },
  { id: 'form4', name: 'Formlabs Form 4', kind: 'nontilting', Lx_mm: 210, Ly_mm: 130, wall_mm: 25, film: 'pfa', status: 'approx',
    source: 'Approximate estimate, not measured. Measure and edit.' },
  { id: 'm7pro', name: 'Anycubic Photon Mono M7 Pro', kind: 'nontilting', Lx_mm: 235, Ly_mm: 140, wall_mm: 30, film: 'pfa', status: 'approx',
    source: 'Approximate estimate, not measured. Measure and edit.' },
  { id: 'custom', name: 'Custom vat', kind: 'tilting', Lx_mm: 200, Ly_mm: 125, wall_mm: 30, film: 'pfa', status: 'custom',
    source: 'Enter your own free-window span, wall height, vat type and target band.' },
];
export const FILMS = [
  { id: 'pfa', name: 'PFA', thickness_mm: 0.127, rho: 2150, status: 'validated', source: 'Chemours PFA, density per ASTM D1505 (2150 kg/m³); 0.127 mm (5 mil)' },
  { id: 'fep', name: 'FEP', thickness_mm: 0.150, rho: 2150, status: 'approx', source: 'Typical FEP vat film; check your film thickness' },
  { id: 'acf', name: 'ACF', thickness_mm: 0.300, rho: 2150, status: 'approx', source: 'Composite film: thickness and effective density are rough; measure if possible' },
  { id: 'custom', name: 'Custom film', thickness_mm: 0.127, rho: 2150, status: 'custom', source: 'Enter thickness and density' },
];
