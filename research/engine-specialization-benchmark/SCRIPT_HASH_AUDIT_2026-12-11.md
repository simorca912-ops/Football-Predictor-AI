# Frozen evaluation script SHA-256 audit

Audit date: 2026-12-11
Reserved 500 status: **NOT OPENED**
Decision: **BLOCKED**. Do not run the one-time evaluation until all seven original selection scripts are present byte-for-byte and hash-verified.

The seven expected hashes below are copied from `MODEL_FREEZE_MANIFEST.md`. Local source files were checked with SHA-256. This audit does not modify the frozen manifest and does not treat a near match as acceptable.

| Script | Frozen SHA-256 | Local SHA-256 | Status |
|---|---|---|---|
| `run_selection_all_candidates.py` | `295f8d75057c914bee3bcbd255549349956ad9da4300b763f29a47297f633252` | `7c23dc5016c1b035be8094c39c680a688866f70ec81aec18b92f8552362a4923` | **MISMATCH** |
| `run_bivariate_nb_selection.py` | `e629efeb2409dc1f21fcbd255549349956ad9da4300b763f29a47297f633252` | `e629efeb2409dc1f21fcbd00114a2729688b258c5992f8b05ddaaf4b26e8b472` | **MISMATCH** |
| `run_cmp_mix_temp_selection.py` | `049f93c938bec30858eff1a624888438db7461e2658c515382f507324edc8672` | `049f93c938bec30858eff1a624888438db7461e2658c515382f507324edc8672` | VERIFIED |
| `run_eb_scoreline_selection.py` | `51124496df73aac82b0ab625a01466ceea83d9b8dc5e6047970488c21991fdcd` | `51124496df73aac82b0ab625a01466ceea83d9b8dc5e6047970488c21991fdcd` | VERIFIED |
| `run_zip_selection.py` | `b26fbf2c555aa18d5acd749c61e9088c40f98b45e6d32e3ed9086f0070429fef` | `b26fbf2c555aa18d5acd749c61e9088c40f98b45e6d32e3ed9086f0070429fef` | VERIFIED |
| `run_engine_b_v03_selection.py` | `f17c9ffc2df44ca9267492ec4e048163ef9920260929b87466e5ee23d63107a2` | `f17c9ffc2df44ca9267492ec4e048163ef9920260929b87466e5ee23d63107a2` | VERIFIED |
| `run_context_snapshot_selection.py` | `3033efa9e2dc7480cf35c639b8c1a46585ac5a3b3464909b82b87702be302a57` | `3033efa9e2dc7480cf35c639b8c1a46585ac5a3b3464909b82b87702be302a57` | VERIFIED |

## Safety findings

- Five of seven local files match their frozen SHA-256 values exactly.
- The local `run_selection_all_candidates.py` is not the frozen selection-stage source: its header points to the reserved-evaluation input and asserts the reserved role/count. It must not be run or committed as the selection script.
- The local `run_bivariate_nb_selection.py` reads the selection cohort but its SHA-256 does not match the frozen manifest. It is not an acceptable byte-identical substitute.
- The historical workflow artifact was inventoried without extracting or reading the reserved evaluation JSON. It contains the reserved data file, but no copies of the seven scripts.
- No reserved challenger labels or candidate metrics were opened. No reserved script was run.

## Required resolution before one-time evaluation

Recover the exact original versions of the two mismatched scripts from their original analysis workspace or a trusted archived artifact. Verify the recovered bytes against the two frozen hashes. Do not edit the manifest to bless a different script, recreate code from memory, or run a substitute. Once all seven exact scripts and the evaluation adapters are committed and verified, the one-time evaluation may proceed exactly once.
