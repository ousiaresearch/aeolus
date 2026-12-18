class Aeolus < Formula
  desc "Open-source workbench for Google Antigravity CLI — Built by Ousia Research"
  homepage "https://github.com/ousiaresearch/aeolus"
  version "0.2.2"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-arm64.tar.gz"
      sha256 "b5610762e7908388948aa090f19832456ad451f0c537290736c537803ca31227"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-x64.tar.gz"
      sha256 "16c72a1cf605d844976ba3a1a607c701c272ab6fd5be5464c098baee5331011d"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-arm64.tar.gz"
      sha256 "0c74d368be4242eb7fd18e6ccf04292da4b481d2c4a085507534813e775460ee"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-x64.tar.gz"
      sha256 "dd73214cc3698cb781b884690f1f3c09abc2bd24c8f02a6813c19acfd8c61503"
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
