class Aeolus < Formula
  desc "Open-source workbench for Google Antigravity CLI — Built by Ousia Research"
  homepage "https://github.com/ousiaresearch/aeolus-agent"
  version "0.3.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus-agent/releases/download/v#{version}/aeolus-darwin-arm64.tar.gz"
      sha256 "752111653d42ab165e9940cc42bd3fb599c747d60735d1e2a554202173fc01fc"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus-agent/releases/download/v#{version}/aeolus-darwin-x64.tar.gz"
      sha256 "e258b3c201d296343b2a7592c6afb777d2406f5ae62e5bf87bf4d1d0dd26b481"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus-agent/releases/download/v#{version}/aeolus-linux-arm64.tar.gz"
      sha256 "24de236bc02c5f71085b3f68c2adc1f54851a4832f560e6d8f69f5285ef60b88"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus-agent/releases/download/v#{version}/aeolus-linux-x64.tar.gz"
      sha256 "74295959adf9c20cacac300c137d82fe2ae4a697a9685cd1ce6be25ea96044aa"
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
