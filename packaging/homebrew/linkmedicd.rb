# Draft: not published to any tap. Builds from main until a release is tagged;
# then add `url` and `sha256` for the tag. Steps: docs/LAUNCH_PACK.md, "Homebrew".
class Linkmedicd < Formula
  desc "Catches frozen modems and tells you if it is the site or your line"
  homepage "https://linkmedic.iglustar.io"
  license "MIT"
  head "https://github.com/eeschimosu/linkmedic.git", branch: "main"

  depends_on "go" => :build

  def install
    cd "daemon" do
      system "go", "build", *std_go_args(ldflags: "-s -w"), "./cmd/linkmedicd"
    end
  end

  service do
    run [opt_bin/"linkmedicd", "--sim-mode", "--dry-run", "--listen", "127.0.0.1:8742"]
    keep_alive true
    log_path var/"log/linkmedicd.log"
    error_log_path var/"log/linkmedicd.log"
  end

  test do
    assert_match "Is it the site, or your line?", shell_output("#{bin}/linkmedicd check --help 2>&1")
    assert_match "wrong usage", shell_output("#{bin}/linkmedicd check 2>&1", 2)
  end
end
