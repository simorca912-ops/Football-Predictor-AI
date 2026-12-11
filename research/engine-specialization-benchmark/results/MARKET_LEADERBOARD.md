# Market leader board: point-estimate leaders only

All figures come from the same 501-match selection cohort. These are **screening leaders**, not approved winners. No challenger survives Holm correction across 56 market comparisons.

| Market / metric | Best point estimate | Result | Next closest | Status |
|---|---|---:|---|---|
| Home win probability | Scoreline B | Brier 0.229615 | Empirical Bayes 0.229878 | Not statistically confirmed |
| Away win probability | Empirical Bayes | Brier 0.198640 | Scoreline C 0.198822 | Not statistically confirmed |
| Over 2.5 / Under 2.5 | Engine C NB r=6 | Brier 0.243856 | Fitted NB 0.246190 | Not statistically confirmed after 56-test correction |
| BTTS | Engine C NB r=6 | Brier 0.249678 | Fitted NB 0.251698 | Not statistically confirmed |
| 1X2 distribution | Scoreline C | Brier 0.597767 | Scoreline B 0.597779 | Not statistically confirmed |
| Exact Score Top-1 | COM-Poisson / Zero-Inflated Poisson | 57/501 (11.38%) | Poisson 56/501 (11.18%) | Paired interval crosses zero |
| Exact Score Top-5 | Fitted NB / COM-Poisson | 244/501 (48.70%) | Engine C 243/501 (48.50%) | Paired interval crosses zero |
| Exact Score MRR | COM-Poisson | 0.24032 | Poisson 0.23912 | Paired interval crosses zero |

## What this means

- Engine C is the strongest numerical candidate for Over/Under and BTTS in this selection screen.
- Scoreline B/C are the strongest numerical candidates for 1X2 Brier.
- COM-Poisson and fitted NB lead the Top-5 exact-score count, while COM-Poisson also leads MRR.
- These are not stable enough to route separate markets in the app. The sample is a selection stage, and multiple-comparison correction removes the apparent advantages.
- The four Competition Context snapshot adaptations did not produce a clear market leader. They are not exact full-history replays.

The next validation gate is the reserved 500-match challenger evaluation, after candidate definitions and scoring code are frozen. A fresh prospective cohort is still required for independent confirmation because Poisson was already assessed across the historical 2,500.
