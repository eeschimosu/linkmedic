export const SITE_URL = (
  import.meta.env.SITE_URL ||
  import.meta.env.PUBLIC_SITE_URL ||
  "https://linkmedic.iglustar.io"
).replace(/\/$/, "");

export const TESTFLIGHT_APP_ID = "6850350380";
export const GITHUB_REPO_URL = "https://github.com/eeschimosu/linkmedic";
export const DAEMON_VERSION = "0.2.0";

// Repo is now public (set PUBLIC_REPO_OPEN=false to hide). TestFlight stays hidden until a public link is set.
export const REPO_IS_PUBLIC = import.meta.env.PUBLIC_REPO_OPEN !== "false";
export const TESTFLIGHT_URL: string = import.meta.env.PUBLIC_TESTFLIGHT_URL || "";
