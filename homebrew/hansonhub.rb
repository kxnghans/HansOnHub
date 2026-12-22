# Homebrew formula template for HansOnHub CLI (zero Bun/Node prerequisites).
# Placeholders are auto-filled by `.github/workflows/release.yml` on each tagged release.
class Hansonhub < Formula
  desc "Local browser MCP gateway for policy-scoped access to authenticated browser sessions"
  homepage "https://hansonhub.dev"
  license "MIT"
  version "VERSION_PLACEHOLDER"

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/kxnghans/HansOnHub/releases/download/vVERSION_PLACEHOLDER/hansonhub-macos-arm64"
      sha256 "SHA256_DARWIN_ARM64"

      def install
        bin.install "hansonhub-macos-arm64" => "hansonhub"
      end
    else
      url "https://github.com/kxnghans/HansOnHub/releases/download/vVERSION_PLACEHOLDER/hansonhub-macos-x64"
      sha256 "SHA256_DARWIN_X64"

      def install
        bin.install "hansonhub-macos-x64" => "hansonhub"
      end
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/kxnghans/HansOnHub/releases/download/vVERSION_PLACEHOLDER/hansonhub-linux-arm64"
      sha256 "SHA256_LINUX_ARM64"

      def install
        bin.install "hansonhub-linux-arm64" => "hansonhub"
      end
    else
      url "https://github.com/kxnghans/HansOnHub/releases/download/vVERSION_PLACEHOLDER/hansonhub-linux-x64"
      sha256 "SHA256_LINUX_X64"

      def install
        bin.install "hansonhub-linux-x64" => "hansonhub"
      end
    end
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/hansonhub --version").strip
    assert_match "hansonhub", shell_output("#{bin}/hansonhub --help")
  end
end
