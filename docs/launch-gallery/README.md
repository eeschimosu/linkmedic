# Link inspector gallery

Draft material for Product Hunt and Show HN. Nothing here has been posted. Slides are 1270×760 WebP.

| # | File | Alt text | Data |
|---|---|---|---|
| 1 | `01-find-the-broken-link.webp` | A steel chain with one snapped link, and a blue cable that takes a detour to a web page | Illustration, generated with Gemini |
| 2 | `02-paste-your-links.webp` | Four pasted links with their results; one page answers 404 | Live check, 24 December 2026 |
| 3 | `03-redirect-chain.webp` | Three permanent redirects in a row and the address to use instead | Example data |
| 4 | `04-loops-and-dead-pages.webp` | A redirect loop, back at step 1, in the dark theme | Example data |
| 5 | `05-full-report.webp` | Full report for a site whose certificate belongs to another name | Live check, 24 December 2026 |

Slides 2 to 5 show the real interface. The example links use domains reserved for examples and are judged by the same rules as a live check. Slides 2 and 5 replay answers saved from the public API that day.

## Video

[`web/public/samples/demo.mp4`](../../web/public/samples/demo.mp4): 15 seconds, 1920×1080, H.264 and AAC, under 5 MB. On the site it plays only when the visitor presses play. It shows the real interface with example data; waiting times are shortened.

Product Hunt takes a YouTube link for video, so uploading it there is a separate step that needs approval. Hacker News takes no images: link to `https://linkmedic.iglustar.io/#links` instead.

## Before posting

- [ ] Get approval for the post and for any upload
- [ ] Deploy the site, so that `/#links` shows the video
- [ ] If the interface has changed since the capture date, take new captures
- [ ] Convert to PNG if a form refuses WebP: `dwebp 01-find-the-broken-link.webp -o 01.png`
