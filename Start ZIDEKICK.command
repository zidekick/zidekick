#!/bin/zsh
set -e
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
# Before Node starts, use the Terminal language without opening the app's data folder.
localeName="${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}"
case "$localeName" in
  ''|C|C.*|POSIX) localeName=$(/usr/bin/defaults read -g AppleLocale 2>/dev/null || echo en) ;;
esac
lang=${localeName%%[_.-]*}
case "$lang" in
  de|en|es|fr|it) ;;
  *) lang=en ;;
esac
message() {
  /usr/bin/plutil -extract "$1" raw -o - "packaging/macos/$lang.lproj/Localizable.strings"
}

if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  message nodeRequired
  message pressEnter
  read -r
  exit 1
fi
DATA="$HOME/Library/Application Support/ZIDEKICK"
umask 077
message starting
exec node src/server.mjs --daten "$DATA" --port 8787 --mac-open
