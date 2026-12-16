class Aeolus < Formula
  desc "Hermes-inspired first-party Antigravity OpenTUI cockpit, guardrail plugin & 24/7 remote hub"
  homepage "https://github.com/ousiaresearch/aeolus"
  version "0.2.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-arm64.tar.gz"
      sha256 "59a50e5b282aa9fc11a0ccbb7540c52bf213a373dc768d38a9e322dac1a36ed8"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-x64.tar.gz"
      sha256 "2a174a1f66bb85cafed1a7e37da89ff706b3d3126368e3a8f883c92b52b3d564"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-arm64.tar.gz"
      sha256 "567d768b1a4b0b8038674dbe5930404ecbb153b35992b71af0f1b2dab678e22a"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-x64.tar.gz"
      sha256 "a60841f778a103b03316f05c4e3f3e2ab638ee12adb99fbc9ae8e90cc295a32a"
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
