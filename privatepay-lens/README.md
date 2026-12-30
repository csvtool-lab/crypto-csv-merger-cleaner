# PrivatePay Lens — BNB Chain Privacy Hackathon (AnomaPay track)

Interactive privacy explainer / checkout UX prototype. It compares what a public
BNB Chain transfer reveals vs what a shielded AnomaPay payment hides, and
generates a selective-disclosure receipt for accounting.

**Rule: privacy by default, disclosure by choice.**

## Demo
Open `index.html` in any browser. No build step, no dependencies, no wallet,
no funds move, nothing is tracked or uploaded. All logic runs locally.

Features:
- Amount / recipient / memo inputs
- Side-by-side public vs shielded disclosure comparison with privacy score
- Selective-disclosure receipt generator (discloses amount, recipient label and
  memo only — never sender wallet, balance or history)
- Animated, mobile-responsive dark-glass UI

## Codebase
- `index.html` — single-file app (HTML/CSS/JS, zero dependencies)
- `X-POST-DRAFT.md` — X post draft (not posted, awaiting owner approval)
- `VIDEO-PITCH-SCRIPT.md` — 60-second video pitch script
- `SUBMISSION.md` — HackQuest submission fields, ready to paste

## Honest scope
Educational UX prototype for the AnomaPay track (technical / LLM-assisted /
non-code entries accepted). It does not connect a wallet, move funds, or call
AnomaPay contracts. The next step after the hackathon would be wiring the
shielded flow to real AnomaPay intents.

## Hackathon
- BNB Chain Privacy Hackathon, AnomaPay track ($10,000)
- Deadline: 2027-01-15 23:59 UTC
- Official: https://www.bnbchain.org/en/blog/introducing-the-bnb-chain-privacy-hackathon-with-65-000-in-base-prizes
- HackQuest: https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon
