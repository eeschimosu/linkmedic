export const SITE_URL = (
  import.meta.env.SITE_URL ||
  import.meta.env.PUBLIC_SITE_URL ||
  "https://linkmedic.iglustar.io"
).replace(/\/$/, "");

export const TESTFLIGHT_APP_ID = "6850350380";
export const GITHUB_REPO_URL = "https://github.com/eeschimosu/linkmedic";
export const DAEMON_VERSION = "0.3.0";

// Repo is now public (set PUBLIC_REPO_OPEN=false to hide). TestFlight stays hidden until a public link is set.
export const REPO_IS_PUBLIC = import.meta.env.PUBLIC_REPO_OPEN !== "false";
// Set once the formula is published, for example "eeschimosu/tap". Empty hides the Homebrew tab.
export const HOMEBREW_TAP: string = import.meta.env.PUBLIC_HOMEBREW_TAP || "";
export const TESTFLIGHT_URL: string = import.meta.env.PUBLIC_TESTFLIGHT_URL || "";
