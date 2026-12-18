class Aeolus < Formula
  desc "Open-source workbench for Google Antigravity CLI — Built by Ousia Research"
  homepage "https://github.com/ousiaresearch/aeolus"
  version "0.2.3"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-arm64.tar.gz"
      sha256 "8b837645107e91cfad900588cbd6c390d4549140438c09e8d6c017064b172d2b"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-x64.tar.gz"
      sha256 "6322c03b4ca5c4c3d6d5cc1dcf64398534285e7b769165050162b8926cc5e21b"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-arm64.tar.gz"
      sha256 "b409db9dd44e4bce1a59dbd6cc89c7591e21a86258ba8e56d35af52cecc96429"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-x64.tar.gz"
      sha256 "8c026d1fcaebe24d71395a20bd3c3db6490691aeadc658fd6ce2d898d1384852"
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
