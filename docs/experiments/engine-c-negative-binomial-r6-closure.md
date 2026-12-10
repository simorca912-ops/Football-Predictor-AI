# Engine C Negative Binomial r=6: Research Closure

**Status:** Closed as a research-only experiment. No production adoption, merge, or activation.

## Provenance

- Repository: `simorca912-ops/Football-Predictor-AI`
- Research branch: `research/engine-c-negative-binomial-r6-20261210`
- Workflow run #3: [48450559691](https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/48450559691)
- Workflow artifact: `engine-c-negative-binomial-r6-600-report.zip` (artifact ID `16356456279`), containing `engine-c-comparison.json`.
- Sample: 600 pinned unique fixtures; A, B, and C evaluated on the same fixtures.
- Historical cutoff: 6 hours; `persist: false`; `noProductionStoreWrites: true`; production writes disabled.
- Engine C: independent Negative Binomial scoreline distribution, fixed `r=6`, exact Engine A `lambdaHome` and `lambdaAway`; no fitting or post-hoc parameter selection.
- Engine A remains frozen. Engine B remains unchanged. `bestBet.ts` and Manifest were not changed by this experiment.

## Full-sample Top-5 result

| Metric | Engine A | Engine B | Engine C |
|---|---:|---:|---:|
| Top-5 hits | 251/600 | 251/600 | 254/600 |
| Top-5 accuracy | 41.83% | 41.83% | 42.33% |
| Net difference C vs A/B | | | +3 hits (+0.50 percentage points) |

A and B had identical Top-5 hit outcomes in this artifact. The 34 gains and 31 losses below are therefore paired against the shared A/B outcome.

## Paired Top-5 discordant cases

- C-only hits: 34 fixtures.
- A/B-only hits: 31 fixtures.
- Both hit: 220 fixtures.
- Neither hit: 315 fixtures.
- Discordant total: 65 fixtures.

### C-only hits (34)

| Date | Home | Away | Actual score | Fixture ID |
|---|---|---|---:|---|
| 2025-09-13 | St. Gallen | FC Lugano | 1-0 | `743166` |
| 2025-09-28 | FC Sion | Lausanne Sports | 0-0 | `743174` |
| 2026-11-07 | Auckland FC | Wellington Phoenix | 0-0 | `401892143` |
| 2026-11-21 | Brisbane Roar FC | Sydney FC | 0-0 | `401892135` |
| 2026-11-21 | WSG Swarovski Tirol | Austria Lustenau | 0-1 | `401881744` |
| 2026-11-22 | SC Rheindorf Altach | SK Sturm Graz | 1-0 | `401881745` |
| 2026-11-22 | Go Ahead Eagles | Fortuna Sittard | 0-1 | `401875542` |
| 2026-11-22 | Trabzonspor | Eyupspor | 1-0 | `401888249` |
| 2026-11-22 | Guadalajara | Cruz Azul | 1-0 | `401877047` |
| 2026-11-25 | Atlético Madrid | Viking FK | 2-0 | `401915291` |
| 2026-11-25 | Internazionale | VfB Stuttgart | 2-0 | `401915376` |
| 2026-11-26 | Al Fateh | Al Riyadh | 1-0 | `401900874` |
| 2026-11-27 | FC Groningen | Willem II | 1-1 | `401875536` |
| 2026-11-27 | Venezia | Bologna | 0-0 | `401875004` |
| 2026-11-28 | Columbus Crew | Inter Miami CF | 1-0 | `401933727` |
| 2026-11-28 | Shimizu S-Pulse | Urawa Red Diamonds | 1-0 | `401877539` |
| 2026-11-28 | Al Hazem | Al Nassr | 0-1 | `401900442` |
| 2026-11-28 | Volos NFC | Asteras Tripoli | 0-0 | `401896723` |
| 2026-11-28 | FC Cincinnati | Nashville SC | 1-0 | `401933722` |
| 2026-11-29 | SpVgg Greuther Fürth | Arminia Bielefeld | 0-0 | `401885040` |
| 2026-11-29 | Mallorca | Castellón | 0-0 | `401882295` |
| 2026-11-29 | Fenerbahce | Erzurum BB | 3-0 | `401888238` |
| 2026-11-29 | NEC Nijmegen | FC Twente | 0-1 | `401875533` |
| 2026-12-01 | Oldham Athletic | Bristol Rovers | 0-0 | `401881231` |
| 2026-12-04 | Al Nassr | Al Qadsiah | 1-0 | `401900441` |
| 2026-12-05 | Urawa Red Diamonds | Nagoya Grampus | 0-0 | `401877515` |
| 2026-12-05 | Amed SFK | Alanyaspor | 1-1 | `401888365` |
| 2026-12-05 | FC Augsburg | FC Cologne | 2-0 | `401884713` |
| 2026-12-05 | Paris FC | Le Mans | 0-0 | `401876381` |
| 2026-12-05 | Fortuna Sittard | PEC Zwolle | 0-0 | `401875526` |
| 2026-12-06 | Gamba Osaka | Yokohama F. Marinos | 0-0 | `401877511` |
| 2026-12-06 | Osasuna | Elche | 2-0 | `401882781` |
| 2026-12-06 | Castellón | Almería | 2-0 | `401883099` |
| 2026-12-08 | West Bromwich Albion | Cardiff City | 1-1 | `401880107` |

### A/B-only hits (31)

| Date | Home | Away | Actual score | Fixture ID |
|---|---|---|---:|---|
| 2026-11-21 | Zulte-Waregem | Antwerp | 2-2 | `401878938` |
| 2026-11-22 | Kristiansund BK | Sandefjord | 2-2 | `401843487` |
| 2026-11-23 | Instituto (Córdoba) | Huracán | 2-1 | `401933762` |
| 2026-11-25 | Paris Saint-Germain | AS Roma | 2-2 | `401915374` |
| 2026-11-26 | Egnatia | Lincoln Red Imps | 2-1 | `401915810` |
| 2026-11-26 | Crystal Palace | Real Sociedad | 2-1 | `401915504` |
| 2026-11-27 | Pachuca | Guadalajara | 2-1 | `401931982` |
| 2026-11-27 | Maritimo | C.D. Nacional | 1-2 | `401885389` |
| 2026-11-28 | Al Ettifaq | Al Hilal | 1-3 | `401900875` |
| 2026-11-28 | Colchester United | York City | 2-1 | `401881251` |
| 2026-11-28 | Al Ahli | Al Taawoun | 3-1 | `401900876` |
| 2026-11-28 | Le Havre AC | Strasbourg | 1-3 | `401876391` |
| 2026-11-29 | Botafogo | Bahia | 1-2 | `401841336` |
| 2026-11-29 | Atlas | Toluca | 2-2 | `401931997` |
| 2026-11-29 | Portland Timbers | FC Dallas | 2-2 | `401933721` |
| 2026-11-29 | Granada | Ceuta | 3-1 | `401883103` |
| 2026-11-29 | SK Sturm Graz | WSG Swarovski Tirol | 1-2 | `401881743` |
| 2026-11-29 | SC Freiburg | RB Leipzig | 2-2 | `401884724` |
| 2026-11-29 | Celta Vigo | Villarreal | 1-2 | `401882795` |
| 2026-11-29 | Borussia Dortmund | Bayer Leverkusen | 1-2 | `401884727` |
| 2026-11-29 | FC Porto | Sporting CP | 2-0 | `401885387` |
| 2026-11-29 | Internacional | Red Bull Bragantino | 1-0 | `401841331` |
| 2026-12-01 | Cheltenham Town | Rochdale | 1-2 | `401881238` |
| 2026-12-02 | Liverpool | Sunderland | 2-1 | `401879219` |
| 2026-12-02 | Dundee | Celtic | 1-3 | `401878326` |
| 2026-12-02 | Aston Villa | Everton | 2-1 | `401878751` |
| 2026-12-03 | New England Revolution | Philadelphia Union | 2-1 | `401933719` |
| 2026-12-03 | Al Taawoun | Abha | 2-1 | `401900864` |
| 2026-12-05 | Rayo Vallecano | Levante | 2-1 | `401882779` |
| 2026-12-06 | FC Midtjylland | Silkeborg IF | 3-1 | `401874733` |
| 2026-12-07 | Panetolikos | Atromitos | 2-1 | `401896715` |

## Actual-score distribution

### C-only hits

| Score | Count |
|---|---:|
| 0-0 | 12 |
| 1-0 | 9 |
| 2-0 | 5 |
| 0-1 | 4 |
| 1-1 | 3 |
| 3-0 | 1 |

### A/B-only hits

| Score | Count |
|---|---:|
| 2-1 | 11 |
| 2-2 | 6 |
| 1-2 | 6 |
| 1-3 | 3 |
| 3-1 | 3 |
| 2-0 | 1 |
| 1-0 | 1 |

## Lambda comparison

Lambda values below are the exact Engine A lambdas reused by C.

| Statistic | C-only hits (n=34) | A/B-only hits (n=31) |
|---|---:|---:|
| Home mean | 1.699 | 1.607 |
| Home median | 1.430 | 1.440 |
| Away mean | 1.522 | 1.457 |
| Away median | 1.545 | 1.320 |
| Total mean | 3.220 | 3.065 |
| Total median | 3.150 | 3.120 |
| Home-Away mean | 0.177 | 0.150 |
| Home-Away median | 0.050 | 0.060 |

Welch tests comparing the group means: Home lambda `p=0.5203`; Away lambda `p=0.5854`. Neither comparison indicates a statistically clear difference.

## Paired statistical test and confidence interval

- Exact two-sided binomial sign test on discordant pairs: `34/65` C wins, `31/65` A/B wins; `p = 0.804317`.
- Exact 95% Clopper-Pearson interval for C share among discordant pairs: `39.54% to 64.85%`.
- Corresponding interval for paired net difference (2p-1): approximately `-20.91 to +29.71` percentage points among discordant pairs.
- Full-sample observed net Top-5 accuracy difference: `+0.50` percentage points (3/600).
- Welch tests for group lambda means: Home `p=0.5203`; Away `p=0.5854`. No statistically clear mean difference detected.

## Conclusion and closure decision

The observed +3 Top-5 hits do not provide evidence of a reliable improvement: the paired test is non-significant and its confidence interval includes no difference. C-only gains cluster in low-score outcomes, while A/B-only gains are more concentrated in 2-1, 2-2, and 1-2 outcomes. The two discordant groups do not show statistically clear differences in mean Engine A lambdas.

**Decision:** close Engine C `Negative Binomial r=6` as research-only. Keep Engine A as the reference and Engine B unchanged. Do not merge, activate, tune `r`, or run further score-distribution experiments on this sample. Any future research in this area is deferred until raw pre-match odds are available with verifiable timestamps satisfying `T_odds <= T_kickoff - 6h`.

## Reproducibility / safety invariants

- This closure document is a report-only addition on the research branch.
- No workflow rerun was performed to produce this closure.
- No production files, Engine A, Engine B, `bestBet.ts`, or Manifest were edited.
- No database or production-store writes were performed.
- Workflow #3 artifact remains the underlying raw 600-fixture result source.
