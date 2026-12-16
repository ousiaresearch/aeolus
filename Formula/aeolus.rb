class Aeolus < Formula
  desc "Hermes-inspired first-party Antigravity OpenTUI cockpit, guardrail plugin & 24/7 remote hub"
  homepage "https://github.com/ousiaresearch/aeolus"
  version "0.2.0-rc3"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-arm64.tar.gz"
      sha256 "4a7b9b039867512d0a856067e37a6736e6255867a6ddc3451e8bcddcfc15807f"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-x64.tar.gz"
      sha256 "f67f3141e3eff0bec11c7f77c9a77ec0d73d44655ea7f63206fec217b8dcdff2"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-arm64.tar.gz"
      sha256 "8983956c812a752c49399a3dd25fcdd4817f633864ab4ad34391f0936c02f492"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-x64.tar.gz"
      sha256 "c9629f1ba3bc1ec3a30f3c18795cc3fac7c74b06050a4d8e85a7fe191d2d5d69"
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
