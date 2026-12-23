# Forensic Review: 40 Misses in the First 1,000 Raw-Max Picks

Date: 2026-12-23  
Scope: PR #155 research branch only. Reproduced from the frozen 5,000-match ESPN archive using the exact exploratory script and chronological rules. No production code or original Poisson source changed.

## Reproduction

- Evaluated fixtures: 1,000 (2026-02-14 through 2026-08-30 UTC), 20 competitions.
- Correct: 960; incorrect: 40.
- All 40 misses were reproduced by the same raw-max selection and outcome logic.
- Mean stated probability on the 40 misses: 97.55%.
- Range of stated probability on misses: 94.63% to 99.75%.

## Error anatomy

| Selected market | Picks | Misses | Miss rate among picks | What made it lose |
|---|---:|---:|---:|---|
| Away team Under 3.5 | 516 | 25 | 4.84% | Away team scored 4 or more |
| Match Over 0.5 | 270 | 9 | 3.33% | Match ended 0-0 |
| Home team Under 3.5 | 214 | 6 | 2.80% | Home team scored 4 or more |
| **Total** | **1,000** | **40** | **4.00%** | |

The errors are not random across outcome types. They are concentrated in two tails:
1. **31 team-total tail events:** one team scored at least four goals, breaking a team Under 3.5 selection.
2. **9 scoreless matches:** 0-0 broke Match Over 0.5.

Thus every failed pick was a specific extreme relative to the selected market: a four-plus team score or no goal at all.

## Competition distribution of the 40 misses

| Competition | Misses |
|---|---:|
| Austrian Bundesliga | 6 |
| Belgian Pro League | 5 |
| Norwegian Eliteserien | 5 |
| Scottish Premiership | 4 |
| UEFA Europa League | 3 |
| Danish Superliga | 3 |
| Saudi Pro League | 3 |
| German 2. Bundesliga | 3 |
| French Ligue 2 | 2 |
| French Ligue 1 | 2 |
| UEFA Champions League | 1 |
| German Bundesliga | 1 |
| Portuguese Primeira Liga | 1 |
| Spanish LALIGA | 1 |

These counts are descriptive only. They do not establish that any competition is intrinsically unreliable; exposure by competition differs.

## All 40 failed picks

| Date (UTC) | Competition | Fixture | FT | Selected side | Model probability |
|---|---|---|---:|---|---:|
| 2026-02-17 | UEFA Champions League | Galatasaray vs Juventus | 5-2 | Home Under 3.5 | 99.72% |
| 2026-02-22 | Austrian Bundesliga | LASK Linz vs RB Salzburg | 1-5 | Away Under 3.5 | 99.20% |
| 2026-02-24 | Scottish Premiership | Dundee United vs Aberdeen | 0-0 | Match Over 0.5 | 97.00% |
| 2026-03-15 | Austrian Bundesliga | Austria Vienna vs SK Sturm Graz | 2-5 | Away Under 3.5 | 98.40% |
| 2026-03-19 | UEFA Europa League | SC Freiburg vs Racing Genk | 5-1 | Home Under 3.5 | 98.81% |
| 2026-03-19 | UEFA Europa League | AS Roma vs Bologna | 3-4 | Away Under 3.5 | 98.48% |
| 2026-03-21 | Austrian Bundesliga | WSG Swarovski Tirol vs Grazer AK | 1-5 | Away Under 3.5 | 97.43% |
| 2026-04-16 | UEFA Europa League | Real Betis vs Braga | 2-4 | Away Under 3.5 | 98.22% |
| 2026-04-17 | Danish Superliga | Brøndby IF vs Sønderjyske Fodbold | 6-0 | Home Under 3.5 | 98.72% |
| 2026-04-17 | French Ligue 2 | AS Nancy Lorraine vs Annecy | 1-5 | Away Under 3.5 | 99.51% |
| 2026-04-25 | German Bundesliga | VfL Wolfsburg vs Borussia Mönchengladbach | 0-0 | Match Over 0.5 | 97.20% |
| 2026-04-25 | Belgian Pro League | KVC Westerlo vs Antwerp | 2-4 | Away Under 3.5 | 96.00% |
| 2026-04-26 | Austrian Bundesliga | TSV Hartberg vs LASK Linz | 1-5 | Away Under 3.5 | 98.22% |
| 2026-04-26 | French Ligue 1 | Le Havre AC vs Metz | 4-4 | Away Under 3.5 | 98.97% |
| 2026-04-27 | French Ligue 2 | Boulogne vs Dunkerque | 2-6 | Away Under 3.5 | 99.75% |
| 2026-05-03 | Belgian Pro League | Antwerp vs Standard Liege | 0-5 | Away Under 3.5 | 95.72% |
| 2026-05-04 | Austrian Bundesliga | SC Rheindorf Altach vs Wolfsberger | 1-4 | Away Under 3.5 | 98.90% |
| 2026-05-04 | Portuguese Primeira Liga | Sporting CP vs Vitória de Guimaraes | 5-1 | Home Under 3.5 | 97.81% |
| 2026-05-09 | Belgian Pro League | RAAL La Louvière vs Cercle Brugge KSV | 4-1 | Home Under 3.5 | 99.26% |
| 2026-05-09 | Saudi Pro League | Al Khaleej vs Al Ettifaq | 0-5 | Away Under 3.5 | 97.81% |
| 2026-05-10 | French Ligue 1 | Metz vs Lorient | 0-4 | Away Under 3.5 | 94.78% |
| 2026-05-17 | Scottish Premiership | Livingston vs Kilmarnock | 1-4 | Away Under 3.5 | 95.66% |
| 2026-07-18 | Norwegian Eliteserien | Hamarkameratene vs Tromso | 1-4 | Away Under 3.5 | 99.12% |
| 2026-07-26 | Norwegian Eliteserien | KFUM Oslo vs Molde | 2-4 | Away Under 3.5 | 97.47% |
| 2026-08-02 | Norwegian Eliteserien | Aalesund vs Tromso | 2-6 | Away Under 3.5 | 95.21% |
| 2026-08-07 | Danish Superliga | Sønderjyske Fodbold vs Viborg FF | 0-0 | Match Over 0.5 | 94.63% |
| 2026-08-08 | German 2. Bundesliga | 1. FC Magdeburg vs TSV Eintracht Braunschweig | 1-6 | Away Under 3.5 | 98.79% |
| 2026-08-09 | Scottish Premiership | Motherwell vs Falkirk | 0-0 | Match Over 0.5 | 97.03% |
| 2026-08-15 | German 2. Bundesliga | SpVgg Greuther Fürth vs 1. FC Nürnberg | 2-4 | Away Under 3.5 | 96.97% |
| 2026-08-15 | Belgian Pro League | Union St.-Gilloise vs Zulte-Waregem | 0-0 | Match Over 0.5 | 95.25% |
| 2026-08-15 | Saudi Pro League | Al Taawoun vs Al Khaleej | 0-0 | Match Over 0.5 | 96.10% |
| 2026-08-22 | Saudi Pro League | Al Khaleej vs Al Shabab | 0-0 | Match Over 0.5 | 96.51% |
| 2026-08-22 | Belgian Pro League | Antwerp vs Racing Genk | 4-4 | Away Under 3.5 | 97.16% |
| 2026-08-23 | Danish Superliga | Viborg FF vs F.C. København | 4-0 | Home Under 3.5 | 97.69% |
| 2026-08-23 | Spanish LALIGA | Elche vs Barcelona | 0-5 | Away Under 3.5 | 99.37% |
| 2026-08-28 | German 2. Bundesliga | TSV Eintracht Braunschweig vs Hertha Berlin | 3-5 | Away Under 3.5 | 97.83% |
| 2026-08-28 | Austrian Bundesliga | Austria Lustenau vs WSG Swarovski Tirol | 0-4 | Away Under 3.5 | 99.04% |
| 2026-08-29 | Scottish Premiership | Kilmarnock vs Dundee United | 0-4 | Away Under 3.5 | 96.93% |
| 2026-08-30 | Norwegian Eliteserien | Sandefjord vs SK Brann | 0-0 | Match Over 0.5 | 95.13% |
| 2026-08-30 | Norwegian Eliteserien | Tromso vs Sarpsborg FK | 0-0 | Match Over 0.5 | 96.23% |

## Preliminary diagnosis (hypotheses, not proven causes)

### A. The team-goal upper tail is underrepresented
The current exploratory model uses a simple independent Poisson score grid, only recent score averages (up to 10 prior matches), 50% shrinkage toward the competition mean, and lambda clipping. This can understate the chance of a four-plus team score when team strength, opponent weakness, tactical state, or competition scoring dispersion changes quickly. The model's very high Under 3.5 probabilities were not sufficiently conservative.

### B. The zero-goal probability is underrepresented
For the nine Over 0.5 misses, the model assigned 94.63%-97.20% despite 0-0 outcomes. The model's expected-goals inputs imply too little probability mass at exactly zero. Potential contributors include low-scoring team states, lineup/absence uncertainty, and model misspecification. These causes cannot be identified from this score-only archive.

### C. The selector amplifies model overconfidence
The selector chose only three market sides across all 1,000 fixtures. It repeatedly preferred high-base-rate markets and did not account for uncertainty in the estimated tail probabilities. The 40 misses had a mean stated probability of 97.55%, higher than the overall 97.43% mean, so simply raising a confidence threshold on these raw probabilities is not a defensible fix.

## Next research steps

1. Add per-fixture diagnostics: predicted lambda for each team, probability mass for 0 goals and 4+ goals, selected-side margin over the next candidate, recent score dispersion, and history sample size.
2. Test tail-aware alternatives only in shadow research: over-dispersed count models / negative-binomial team goals, Dixon-Coles low-score dependence, and conservative empirical tail shrinkage. Keep each model separate from the production Poisson.
3. Re-run walk-forward on the same development period and compare calibration, Brier, LogLoss and selected-side baseline lift, not raw accuracy alone.
4. Use a later untouched chronological cohort for confirmation after model and selector are frozen.
5. Do not infer missing lineups, injuries, or tactical causes from this archive; obtain verified pre-kickoff data before testing those factors.

## Limitations

This archive contains final scores, teams, competition and dates, but not verified lineups, injuries, tactical context, match-state events or complete corners/cards. Therefore this forensic review identifies the exact failure patterns, but not definitive causal explanations. It is exploratory and must not be treated as approval evidence.

## Safety

Research-only. No odds inputs. No production Poisson, production predictions, UI, slips, database or activation paths changed. PR remains Draft and unmerged.
