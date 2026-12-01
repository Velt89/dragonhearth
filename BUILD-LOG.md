# Dragonhearth — Build Log

Facts, test output, and deployment evidence. All hashes and heights below
were read back from the chain or the test runner, not estimated.

## 2026-11-28 — design locked, realm built, audited

- Design locked with the builder: hatch → train → feed → adventure
  (Easy/Normal/Hard/Mystery, win captures the wild dragon) → evolve
  (Level + adventure shards, guaranteed) → merge (2→1 rarity) → duel.
  Equipment Hard-only and consumable; scaling formula +(15 + 2 × Level)
  applied the same day after balance review found flat +15 made Hard
  harder as dragons levelled (inverted difficulty).
- Competitor scan (DoraHacks builds list, 41 builds at the time): no
  dragon/pet/evolution game. Lane clear.
- Realm written from scratch in Gno: `dragonhearth.gno` (~1,050 lines),
  canonical GRC721 (`gno.land/p/nt/grc721/v0`, token `DRGN`), dragons and
  wallets in `avl.Tree`s, `Render()` pages for home, dragon sheets
  (`:dragon/<id>`) and hearths (`:wallet/<address>`).
- Local verification: `gno fmt` clean, `gno lint` exit 0, `gno test`
  12/12 pass; live `gnodev` run — Hatch, Train, ClaimFood, Feed,
  Adventure Easy WIN (captured wild Hatchling + Ember shard), Render
  pages correct.
- Audit (rules + bugs): naming rule PASS (no "Gno" prefix), genuine Gno
  component PASS, ownership checks on every crossing function PASS, no
  Teller exposure PASS, no cross-realm writes PASS. Three bugs found and
  fixed with regression tests: (1) Transfer bypassed the recipient's
  5-dragon cap; (2) Duel opponent pool included the caller's own dragons;
  (3) dragon sheet showed "XP to next" at Max Level 30. After fixes:
  15/15 tests pass, live re-run verified (including a Duel WIN vs the
  sparring phantom, proving the own-dragon exclusion).
- Equipment scaling applied: 18/18 tests pass (3 new scaling tests);
  live re-run: Hatch + Train + 3 Normal Adventure WINs (captured wild
  Drake + 2 Hatchlings, +6 Frost shards, dragon Lv2).

## 2026-11-28 — Onyx v1 deploy (parked)

- Wallet `dragonhearth-onyx2`
  (`g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75`), faucet-funded testnet
  only, balance 100 GNOT before deploy.
- Deploy TX `z5w+0jnWaMmfbzlti/72QdIk4Wm4tt+NJ8do4iMYglM=` at height
  1458434, gas used 56,022,439, max-deposit 4,000,000ugnot, path
  `gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth`.
- Status: parked under Onyx's inert code-submission policy;
  `vm/qpkgmeta_json` reads `inert`, "waiting for a package approver to
  enable it"; gnoweb shows "Not Yet Enabled".

## 2026-11-29 — GPAS verdict: passed, enable never landed

- GPAS status page for the v1 path: verdict **passed** at
  2026-11-29T16:27:50Z, "On chain" column blank (checked again
  2026-12-02; last GPAS pass 2026-12-01T17:10:02Z).
- Diagnosis: package files total 44,396 bytes; storage deposit at
  100ugnot/byte is ~4.44M ugnot, above the 4,000,000ugnot max-deposit
  declared at deploy. The deposit is charged to the creator at enable
  time, so the enable transaction cannot complete under the declared
  ceiling. Review passed; execution is the blocker.

## 2026-12-01 — competition re-scan, tests re-verified

- Live DoraHacks re-scan: 139 builds, 352 hackers; still no
  dragon/pet/creature/evolution/hatch game in the public list (closest:
  Tavern Brawl, Tavern Quest, Torchbeat). Dragonhearth not yet submitted.
- Prize pool $40,000 in GNOT ($10,000 upfront across 16 projects + up to
  $30,000 Builder Retention); judging Technical 40% / User appeal 20% /
  Creativity 20% / Docs & demo 20%; deadline Dec 18, 2026 08:00 WIB.
- `gno test` re-run on the submission code: 18/18 pass.

## 2026-12-02 — Onyx v2 deploy (deposit ceiling fixed)

- Identical game code redeployed at
  `gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth/v2`
  with `-max-deposit 20000000ugnot` (package paths are immutable once
  live and only `private` packages are re-uploadable, so `/v2` is the
  standard versioning move; v1 stays as evidence).
- Simulation first: `OK! GAS USED 56,085,830` (suggested with margin
  58,890,122; gas fee 58,890ugnot at 1ugnot/1000gas).
- Broadcast TX `nTqDAkVdRvKTS/hQp3cTB31FibwIb69/Yq8Fu1ssErs=` at height
  1553338, gas used 56,085,820, gas wanted 65,000,000. Wallet after
  deploy: 98,000,000ugnot (98 GNOT), sequence 2.
- `vm/qpkgmeta_json` for v2: `inert`, pending, max_deposit
  `20000000ugnot`, height 1553338 — awaiting the next GPAS pass.

## 2026-12-02 — v2 LIVE, live play proof

- GPAS verdict for v2: **passed** 2026-12-01T17:16:20Z, and this time
  the enable landed: `vm/qpkgmeta_json` reads `"status":"live"` for
  `.../dragonhearth/v2`. The deposit-ceiling diagnosis is confirmed —
  same code, higher ceiling, enabled within minutes.
- Live play on Onyx (wallet `dragonhearth-onyx2`, full custody chain):
  - Hatch("Ember","Ember"): TX `C1fLhPpj17ueO4Lt1xrT6k03ebLZGqY8a+HpGLC6GSA=`
    h1553383 → DRGN #0 (Stubborn, P27/S23/V20).
  - Train(0,"Power"): TX `u5mli9/DtlG8kVJLovi818Syf6f1uz6YSX7p0OTybzE=`
    h1553392 → Power 29, +15 XP.
  - ClaimFood(): TX `Q4EW2wU65NHlrpZs3B9cgxm6qwkI6oQLmCiRk5TMwvQ=` h1553401.
  - Feed(0): TX `XNw2waFXXu3GrOJtmmaMXhPtEobl5Dc0sGmo7FLKPaQ=` h1553403 →
    +20 XP, streak 1.
  - Adventure(0,"Easy"): TX `uJFbJxNKeVhJ7mgA/m0VvRmo25Zvl9e4JCzLmFSlj34=`
    h1553412 → WIN first attempt, captured Wild Storm #1.
  - Duel(0): TX `6ZC9LT1H8s5WBdkcSBN38Bd0+MgRaLdxnmOJY9y8sfw=` h1553422 →
    WIN vs Sparring Phantom, Ember → Level 2.
  - Feed(0) again: TX `1mTV5GmfX+hyoyQ3eA88soGagijjVD8z4vXmXM8z9OA=`
    h1553425 — "Fed Ember (+20 XP, Hunger 100, streak 1 days)".
  - Adventure Easy again: TX `xjU4/QcKvCBIKoubnBv73NTO63on88Khvu25qzC8hI8=`
    h1553428 — "WIN in Easy adventure! +10 XP, +1 Ember shards, +1 Food.
    Captured a wild Hatchling!" (DRGN tokenId 2, Wild Stone).
  - The first six calls were recorded for the demo video (live gnoweb
    footage + tx receipt cards, 117s, 1280×720, captioned).
- Live state read from gnoweb (HTTP 200): "Dragons hatched: 3 | Total
  supply (DRGN): 3" — Ember (#0, Hatchling Ember, Stubborn, Lv2,
  P29/S23/V20, XP 45/100, Hunger 90, Growth 2, next evolve Drake at
  Level 5 + 5 Ember shards, holding 2), Wild Storm #1 (Brave, Lv1),
  Wild Stone #2 (Swift, Lv1). Dragon sheet and owner inventory render
  correctly at `:dragon/0`.
- Live link:
  https://onyx.testnets.gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth/v2
