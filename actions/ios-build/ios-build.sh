#!/usr/bin/env bash
# ios-build.sh check | sign | upload, see action.yml. Run from the root of the repository, on a GitHub runner.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "${APP_DIRECTORY:-app}/ios"
mode=${1:-check}
case "$mode" in check | sign | upload) ;; *) echo "::error::Unknown mode $mode"; exit 1 ;; esac
platform=${PLATFORM:-ios}
case "$platform" in ios) destination=iOS ;; tvos) destination=tvOS ;; *) echo "::error::Unknown platform $platform"; exit 1 ;; esac

workspace=$(ls -d *.xcworkspace | head -1)
scheme=${workspace%.xcworkspace}
if [ -n "${BUILD_NUMBER:-}" ]; then
  # Extensions (folders next to the app with an Info.plist of their own) need the number of the app.
  for plist in */Info.plist; do
    case "$plist" in Pods/* | build/*) continue ;; esac
    /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$plist"
  done
fi
build=(-workspace "$workspace" -scheme "$scheme" -configuration Release -destination "generic/platform=$destination" -quiet)

if [ "$mode" = check ]; then
  xcodebuild "${build[@]}" CODE_SIGNING_ALLOWED=NO build
  exit
fi

for name in APPLE_TEAM_ID ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_P8 IOS_DIST_P12 IOS_DIST_PASSWORD; do
  [ -n "${!name:-}" ] || { echo "::error::$name is missing in the repository secrets"; exit 1; }
done
# The runner empties RUNNER_TEMP after every job. Keys are emptied right after use anyway.
tmp=$(mktemp -d "$RUNNER_TEMP/ios-build.XXXXXX")
keychain="$tmp/signing.keychain-db"
key="$tmp/AuthKey_$ASC_KEY_ID.p8"
searched=$(security list-keychains -d user | tr -d '"')
cleanup() {
  # shellcheck disable=SC2086
  security list-keychains -d user -s $searched || true
  security delete-keychain "$keychain" 2>/dev/null || true
  : > "$key"
}
trap cleanup EXIT

# The certificate goes into a throwaway keychain, so Xcode signs with it instead of creating a new one.
password=$(openssl rand -hex 16)
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
printf '%s' "$IOS_DIST_P12" | tr -d '\r\n ' | base64 --decode > "$tmp/dist.p12"
import() { security import "$1" -k "$keychain" -P "$IOS_DIST_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security -f pkcs12; }
if ! import "$tmp/dist.p12"; then
  # macOS only reads the legacy PKCS12 format, OpenSSL 3 exports AES/SHA-256 by default. Repack it.
  openssl=$(brew --prefix openssl@3)/bin/openssl
  if ! "$openssl" pkcs12 -in "$tmp/dist.p12" -passin env:IOS_DIST_PASSWORD -nodes -out "$tmp/dist.pem"; then
    echo "::error::The distribution certificate cannot be opened with its password"
    exit 1
  fi
  "$openssl" pkcs12 -export -legacy -in "$tmp/dist.pem" -passout env:IOS_DIST_PASSWORD -out "$tmp/legacy.p12"
  import "$tmp/legacy.p12"
  : > "$tmp/dist.pem"
  : > "$tmp/legacy.p12"
fi
: > "$tmp/dist.p12"
security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" > /dev/null
# shellcheck disable=SC2086
security list-keychains -d user -s "$keychain" $searched

case "$ASC_KEY_P8" in
  *BEGIN*) printf '%s\n' "$ASC_KEY_P8" > "$key" ;;
  *) printf '%s' "$ASC_KEY_P8" | base64 --decode > "$key" ;;
esac
archive="$tmp/$scheme.xcarchive"

# Signed while it is archived, with the App Store profile of every target: an unsigned archive would lose its entitlements
# (push, app groups), and automatic signing would want a development profile, which needs a registered device.
ASC_KEY_P8=$(cat "$key")
export ASC_KEY_P8
profiles=$(node "$here/profiles.mjs" "$scheme.xcodeproj" "$platform")
xcodebuild "${build[@]}" -archivePath "$archive" archive

[ "$mode" = upload ] && deliver=upload || deliver=export
cat > "$tmp/export.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$deliver</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>Apple Distribution</string>
  <key>provisioningProfiles</key><dict>$profiles</dict>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
EOF
xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$tmp/export.plist" -exportPath "$tmp/export" \
  -allowProvisioningUpdates -authenticationKeyPath "$key" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID"
build_number=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$scheme/Info.plist")
if [ "$mode" = sign ]; then
  unzip -q "$tmp"/export/*.ipa -d "$tmp/ipa"
  codesign --verify --deep --strict "$tmp"/ipa/Payload/*.app
  codesign -d --entitlements - --xml "$tmp"/ipa/Payload/*.app 2> /dev/null | plutil -p -
  echo "Build $build_number is signed for App Store Connect. Nothing was uploaded."
else
  echo "Build $build_number uploaded. It shows up in TestFlight once Apple has processed it."
fi
