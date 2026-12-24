# Decision Inbox: LinkMedic

Open decisions for the maintainer. Steps and drafts are in [`docs/LAUNCH_PACK.md`](docs/LAUNCH_PACK.md). Nothing is posted, submitted or tagged without a yes here.

## Open
- [ ] **Tag `v0.3.0`?** No tag exists. People pin versions, and directory waiting times start at the first one. The Go module needs a second tag, `daemon/v0.3.0`.
- [ ] **Publish a Homebrew tap?** The formula in `packaging/homebrew/linkmedicd.rb` is a draft and needs the tag first.
- [ ] **Open a public TestFlight link, or submit the app for review?** Today it is by invitation, so no text may say "download".
- [ ] **Confirm the outage story:** date, length and modem. "43 minutes" is a constant in the simulator, not a measurement.
- [ ] **Launch date:** the launch pack says to hold Show HN and Product Hunt until 5 January 2027 or later. The Show HN text has to be written by hand.
- [ ] **List the Action on GitHub Marketplace?** It needs the tag and the developer agreement.

## Done
- [x] The site lives at `https://linkmedic.iglustar.io`.
- [x] `GET /api/health` added to the website's Worker (24 December 2026).
