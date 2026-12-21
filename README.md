# Support Studio Film Tension Tuner

A client-side acoustic tuner for resin-vat film tension. It works with tilting and non-tilting resin printers. Everything runs in the browser, and audio never leaves your device.

Live site: https://dyad-keeb.github.io/film-tension-tuner/

## Community dataset

`community_dataset.json` is served with the site. It is the community record. Audio is never stored.

Each entry has an `id`, printer id and name, `vat_type` (`tilting` or `nontilting`), `source_type` (`factory` or `user-adjusted`), film material and thickness, `L_long_mm`, `L_short_mm`, `wall_mm`, `T0_N_per_mm`, `T_long_N_per_mm`, `T_short_N_per_mm`, `alpha` (`T_long / T_short`), `modes_hz`, `data_fit_quality`, `submitted_at`, and `status`.

To edit an entry, change it in that file on GitHub or locally. `status` controls how it is used:

- `approved`: shown on the plots and included in statistics
- `outlier`: shown faintly, and left out of medians
- `excluded`: hidden, and left out of statistics

Delete a row, or set `status` to `excluded`, to drop it. Do not add estimated or third-party bench measurements.

The Community Data tab compares datasets. Each printer in the legend can be turned on or off on its own. A turned-on printer draws its points, its Tension Strength curve, and its target zone in one color. Measure and Match stay the tuning pages. How it works explains the taps, the air-loaded model, and the two quality readings.

In the app, Share this measurement sends the extracted numbers through the submission service, or copies them. Qualifying submissions are checked by a workflow and added to community_dataset.json automatically. Pull requests that touch the dataset are checked too.

## License

[PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0/). Personal and non-commercial use is free. Commercial use requires permission from dyad-keeb. See [LICENSE](LICENSE).
