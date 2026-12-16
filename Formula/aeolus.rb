class Aeolus < Formula
  desc "Hermes-inspired first-party Antigravity OpenTUI cockpit, guardrail plugin & 24/7 remote hub"
  homepage "https://github.com/ousiaresearch/aeolus"
  version "0.2.0-rc2"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-arm64.tar.gz"
      sha256 "b1385def21d6cf1d4165281d485df05b242cef0ef48760336d18ad67e256d3c6"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-x64.tar.gz"
      sha256 "cdda618a7b33561340331a35feca8caca79dc4ef44de017b5b73fb140a74d186"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-arm64.tar.gz"
      sha256 "b83bda238f62b2104910b9c1945e85d9d8dcfc8cf380ab39477a7c5833dfbf1e"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-x64.tar.gz"
      sha256 "fdd7c2ddc88e3ae52ba24601c7748c5f8340271a25d90ed47da90d4c62aed668"
    end
  end

  def install
    bin.install "aeolus"
  end

  def caveats
    <<~EOS
      Install the bundled native Antigravity guardrail plugin (requires `agy` on PATH):
        aeolus plugin install

      Launch Aeolus:
        aeolus
    EOS
  end

  test do
    assert_match "aeolus #{version}", shell_output("#{bin}/aeolus --version")
  end
end
