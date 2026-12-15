class Aeolus < Formula
  desc "Hermes-inspired first-party Antigravity OpenTUI cockpit, guardrail plugin & 24/7 remote hub"
  homepage "https://github.com/ousiaresearch/aeolus"
  version "0.2.0-rc1"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-arm64.tar.gz"
      sha256 "b9420f3729cf128ed6356f73dbfb5753b3b5b012cb132a179c8993b716f7d27c"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-x64.tar.gz"
      sha256 "b42c63820d011495e3375a0c6c359598354c00df9d72ecc02c9d8a9fa5b2535a"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-arm64.tar.gz"
      sha256 "03da667d72921fbf54cdd0c3fbd6f0e7f1fc93d7fd95cac1d467aec906853671"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-x64.tar.gz"
      sha256 "3412b328ec9c08a6a18fa29a64710edee5d83d181120cc7cdd222191f8222aeb"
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
