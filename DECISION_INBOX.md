# Decision Inbox: LinkMedic

Open decisions for the maintainer. Steps and drafts are in [`docs/LAUNCH_PACK.md`](docs/LAUNCH_PACK.md). Nothing is posted, submitted or tagged without a yes here.

## Open
- [ ] **Open the Pro sale?** The site shows Free and Pro with prices, and says Pro is not on sale. Before opening: build what the Pro rows promise, publish signed builds, confirm the VAT treatment and that `support@iglustar.io` receives mail. Then create an Ed25519 key pair and set `STRIPE_SECRET_KEY`, `PRO_SIGNING_KEY` (private key, PKCS#8, base64) and `PRO_SALES=open` on the Worker (`web/worker`). `PRO_SALES=test` with a Stripe test key tries it without real money. On the day it opens, send the one email we promised to the addresses in table `pro_waitlist` of the D1 database `linkmedic-waitlist`, then delete them.
- [ ] **Sell Pro in the app too?** The app shows nothing about Pro until this is done. On iPhone and iPad: create the non-consumable `be.ichim.linkmedic.pro` in App Store Connect. On the Mac: put the public half of the signing key in `SuitePro.publicKey` (`apple/LinkMedicKit/Sources/LinkMedicKit/SuitePro.swift`). App Store rules do not let a key bought on the website unlock the iPhone app, so buyers of the All-Access pass need an answer: a second purchase, or an account they sign in to.
- [ ] **Tag `v0.3.0`?** No tag exists. People pin versions, and directory waiting times start at the first one. The Go module needs a second tag, `daemon/v0.3.0`.
- [ ] **Publish a Homebrew tap?** The formula in `packaging/homebrew/linkmedicd.rb` is a draft and needs the tag first.
- [ ] **Open a public TestFlight link, or submit the app for review?** Today it is by invitation, so no text may say "download".
- [ ] **Confirm the outage story:** date, length and modem. "43 minutes" is a constant in the simulator, not a measurement.
- [ ] **Launch date:** the launch pack says to hold Show HN and Product Hunt until 5 January 2027 or later. The Show HN text has to be written by hand.
- [ ] **List the Action on GitHub Marketplace?** It needs the tag and the developer agreement.

## Done
- [x] The site lives at `https://linkmedic.iglustar.io`.
- [x] `GET /api/health` added to the website's Worker (24 December 2026).
