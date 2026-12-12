# Dragonhearth

**Hatch a free soulbound dragon at the Gnome Tavern hearth, train and feed
it daily, win wild dragons on adventure, and evolve or merge it from
Hatchling to Mythic — a GRC721 dragon-progression game that lives entirely
in one Gno realm.**

Built for the **Gnome Tavern Hackathon** (Gno.land) on DoraHacks.

Every wallet hatches one free soulbound Hatchling (a canonical
GRC721 `DRGN` token), names it, and rolls a trait from block height. The
daily loop is the hearth ritual: train three times a day, claim daily
forage and feed, and adventure up to three times a day across four tiers —
Easy, Normal, Hard (consumable equipment allowed), and Mystery (tier rolled
at entry, the only source of Mystery Shards). Adventure wins capture the
wild dragon, so the collection grows by playing, never by buying.
Progression has two earned paths: **Evolve** (guaranteed once Level +
shard cost is paid; no evolve without adventuring) and **Merge** (burn two
same-rarity wild dragons into one of the next rarity). No dragon ever
dies — losing costs Hunger and time, never the pet.

Everything is deterministic and on-chain: hatch stats, wild strength,
Mystery rolls and duel outcomes derive from block height + caller address,
because Gno has no true randomness. Play it in the browser with an Adena
wallet, or directly through the realm's `Render()` + Actions on gnoweb —
no backend, no off-chain game state.

## Play it live (Gno.land mainnet)

- **Web play (Adena wallet):** https://velt89.github.io/dragonhearth/
- **Realm:** `gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth`
- **On gnoweb:** https://gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth
  (dragon sheets at `:dragon/<id>`, hearths at `:wallet/<address>`)
- **Network:** Gno.land mainnet, chain ID `gnoland-1`, RPC
  `https://rpc.gno.land:443`. Mainnet deploy TX
  `L8V4r3R9TLeMsXB7E8nrNjdRbqwlLhVJIb7RufJ80UI=` (height 2216064),
  GPAS-enabled and play-proven live (Hatch/ClaimFood/Feed/Train/
  Adventure-capture/Duel) on 2026-12-12.
- **Origin (Onyx testnet v3):**
  `gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth/v3` —
  https://onyx.testnets.gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth/v3
  (chain ID `onyx-1`; free test GNOT from
  [faucet.gno.land](https://faucet.gno.land)).
- **Deployment evidence:** v3 deploy TX
  `jjcqToPoavCWyPJqk873h70HSm9HOqR99KGYaRxm+rs=` (height 1554701). v3 is
  the balance-fix release from live playtesting (see below); v2
  (`nTqDAkVdRvKTS/hQp3cTB31FibwIb69/Yq8Fu1ssErs=`, height 1553338) stays
  live as legacy. The v1 deployment and its GPAS enablement story are
  recorded in [BUILD-LOG.md](BUILD-LOG.md).

### v3 balance fix (live playtest, 2026-12-02)

End-to-end playtesting on v2 — every crossing function exercised live,
including Merge, Transfer, cross-player Duel, Mystery/Normal/Hard
adventures and equipment burn — found a progression deadlock: wild
dragons received both a 130–150% stat boost *and* the rarity multiplier,
making Hard adventures mathematically unwinnable until Ancient rarity,
while Ancient evolution needs Storm shards that only drop from Hard wins.
v3 scores wild dragons on stats alone (rarity is the capture reward tier,
not extra strength), so a geared Wyrm can farm Storm shards and Ancient is
reachable; Hard stays hard for fresh Hatchlings. v3 also names the +2
Mystery shards in Mystery win messages and reports the real stat delta
when training at the rarity cap. Three regression tests cover the fixes
(22/22 pass).

### How to play (gnokey)

```sh
REALM=gno.land/r/g1cduf2hpkm8tu5gmz8t53u9l980w697m3af4j75/dragonhearth/v3
REMOTE=https://rpc.onyx.testnets.gno.land:443

# 1. Hatch your free soulbound dragon (name + element: Ember/Frost/Storm/Stone)
gnokey maketx call -pkgpath $REALM -func Hatch -args "Ember" -args "Ember" \
  -gas-fee 500000ugnot -gas-wanted 20000000 -max-deposit 1000000ugnot \
  -chainid onyx-1 -remote $REMOTE yourkey

# 2. Train a stat (3/day, +2 stat, +10 XP, costs 10 Hunger)
gnokey maketx call -pkgpath $REALM -func Train -args 0 -args "Power" \
  -gas-fee 500000ugnot -gas-wanted 20000000 -max-deposit 1000000ugnot \
  -chainid onyx-1 -remote $REMOTE yourkey

# 3. Claim daily forage, then feed (+15 XP, +1 Growth, +30 Hunger)
gnokey maketx call -pkgpath $REALM -func ClaimFood \
  -gas-fee 500000ugnot -gas-wanted 20000000 -max-deposit 1000000ugnot \
  -chainid onyx-1 -remote $REMOTE yourkey
gnokey maketx call -pkgpath $REALM -func Feed -args 0 \
  -gas-fee 500000ugnot -gas-wanted 20000000 -max-deposit 1000000ugnot \
  -chainid onyx-1 -remote $REMOTE yourkey

# 4. Adventure (3/day): Easy / Normal / Hard / Mystery — win captures the wild dragon
#    (a winning adventure mints the captured dragon, so give it 60M gas-wanted
#    and deposit headroom; at 20M the capture mint can run out of gas)
gnokey maketx call -pkgpath $REALM -func Adventure -args 0 -args "Easy" \
  -gas-fee 500000ugnot -gas-wanted 60000000 -max-deposit 3000000ugnot \
  -chainid onyx-1 -remote $REMOTE yourkey

# 5. Evolve at Level 5 + 5 Ember Shards; Merge, Duel, UseEquipment, Transfer
#    work the same way — see the realm README in r/dragonhearth/.
```

## The game at a glance

- **Dragons:** GRC721 `DRGN` (`gno.land/p/nt/grc721/v0`). Starter
  soulbound (1 per wallet); wild dragons tradeable; max 5 per wallet.
  Rarities Hatchling → Drake → Wyrm → Ancient → Mythic; max Level 30
  (Mythic at 20); XP to next level = 50 × Level. Elements
  Ember/Frost/Storm/Stone are identity/flavour; traits Brave/Swift/Hardy/
  Stubborn roll at hatch.
- **Daily loops (block-height cooldowns, 1 day = 17,280 blocks):**
  Train 3/day (+2 stat, +10 XP, +5 bonus on element stat, 50-block
  cooldown, 10 Hunger); Feed (+15 XP, +1 Growth, +30 Hunger; below 30
  Hunger: half training XP, −20% Power); Duel 3/day vs a realm-picked
  opponent near your level; Adventure 3/day.
- **Adventure tiers:** Easy wild ~50% of your Power, Normal 90–100%,
  Hard 130–150%, Mystery rolls a tier at entry (30/40/30) at ×1.5 reward.
  Wins capture the wild dragon + shards + XP + Food.
- **Equipment:** Hard-only, consumable, 1 per run, burned win or lose:
  Ember Blade / Frost Shield / Swift Charm at +(15 + 2 × Level) — gear
  scales so it stays relevant instead of fading as dragons level.
- **Evolve (guaranteed):** Lv5 + 5 Ember → Drake; Lv10 + 8 Frost → Wyrm;
  Lv15 + 12 Storm → Ancient; Lv20 + 10 Mystery → Mythic.
- **Merge:** 2 same-rarity wild dragons → 1 next rarity, stats average +5.
- **Bond streaks:** feed the same dragon 7 days straight → +1 Bond,
  +2 Growth; missing a day resets the streak.

## Architecture

```
gnowork.toml                  workspace root
r/dragonhearth/
  dragonhearth.gno            the realm: state, game rules, GRC721 ledger, Render()
  dragonhearth_test.gno       22 tests (hatch/train/feed/adventure/evolve/merge/duel/gear/bond/render + regressions)
  gnomod.toml                 module gno.land/r/g1cduf2.../dragonhearth/v3
  README.md                   realm-level rules reference
BUILD-LOG.md                  build diary: facts, test output, deployment evidence
DEMO.md                       demo video script
```

The realm holds dragons and wallets in `avl.Tree`s and owns the canonical
GRC721 private ledger — mutating token methods exist only on the
unexported ledger, and no Teller is ever handed to untrusted code. Every
crossing function checks dragon ownership before mutating. There are no
cross-realm writes. Food, shards and gear are realm balances, not tokens,
keeping storage small and the submission simple.

**Demo video:** https://youtu.be/0ECKimduzs0 (117s, recorded live on
Onyx — Hatch → Train → Feed → Adventure WIN → Duel WIN → evolve path);
script in [DEMO.md](DEMO.md).

## Run the tests

Requires the Gno toolchain (v1.8.0 was used for this project).

```sh
export GNOROOT=$HOME/.gno/src PATH="$HOME/.gno/bin:$PATH"
cd r/dragonhearth
gno fmt ./... && gno lint ./... && gno test ./...
# ok  .  (22/22 tests pass)
```

## Run it locally

```sh
gnodev ./r/dragonhearth   # local devnet + gnoweb on :8888, pre-funded keys
```

## A note on deploying

On the Onyx testnet, newly added packages start **inert** and are enabled
by the chain's automatic package approver (GPAS) after a review pass.
Dragonhearth v1 passed GPAS review on 2026-11-29 but its enable never
landed: the deploy had capped the storage deposit at 4,000,000ugnot while
the 44,396-byte package needs ~4.44M ugnot at 100ugnot/byte. v2 redeploys
the identical game at a `/v2` path with a 20,000,000ugnot ceiling. Full
evidence in [BUILD-LOG.md](BUILD-LOG.md).

## Retention plan

Monthly seasons by top-dragon Power + adventures won, Season Badges for
the top 10, a live first-Mythic race (Mystery Shards only from the Mystery
tier), and a Tavern Keeper agent client ("feed my dragon", "what's my
next evolve?") calling the realm through gnomcp.

## License

MIT — see [LICENSE](LICENSE).
