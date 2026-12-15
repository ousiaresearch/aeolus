class Aeolus < Formula
  desc "Hermes-inspired first-party Antigravity OpenTUI cockpit, guardrail plugin & 24/7 remote hub"
  homepage "https://github.com/ousiaresearch/aeolus"
  version "0.1.0-rc3"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-arm64.tar.gz"
      sha256 "b2d0f4e585690f88281598184c5ac0920ba69850b3db9b65a364f2d0792fde80"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-x64.tar.gz"
      sha256 "6b890b5eeefe60cbf2dd10e0baee5573ccfec2bcefab79fbf857aae120693fa8"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-arm64.tar.gz"
      sha256 "d510aefe60091a4f9bd1a0c4d6139db65ce69a231fe4612e2375bc7baf2f40bd"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-x64.tar.gz"
      sha256 "62545ca81ce6174076eb602874d34b8187cf6799aa6b3f4866aa97c07b9b8eda"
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
