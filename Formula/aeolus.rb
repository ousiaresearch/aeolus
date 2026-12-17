class Aeolus < Formula
  desc "Open-source workbench for Google Antigravity CLI — Built by Ousia Research"
  homepage "https://github.com/ousiaresearch/aeolus"
  version "0.2.1"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-arm64.tar.gz"
      sha256 "198726940677e0175de60280f0446175857dd92c621426ebab02031b74469f8f"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-darwin-x64.tar.gz"
      sha256 "58d4fa1e93c3467be9783b836a86f8f08b7128184aa6c6cddd37a8947d1156b3"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-arm64.tar.gz"
      sha256 "1c7db67d7e36fddbd71f0e4748c947d518f6d0f411f581f8b795841833fe20db"
    end
    on_intel do
      url "https://github.com/ousiaresearch/aeolus/releases/download/v#{version}/aeolus-linux-x64.tar.gz"
      sha256 "ad8c59a8acd320df5fe893f737e95490243f3a26a257abf1d47cbc08b99b50dc"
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
