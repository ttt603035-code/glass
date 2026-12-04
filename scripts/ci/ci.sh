#!/usr/bin/env bash
# One entry point for the iOS CI steps.
#   ci.sh install-native      wire the native SwiftUI TabView shell into the generated Xcode project
#   ci.sh build native|web    build an unsigned IPA (native = system iOS 26 Liquid Glass tab bar, web = HTML bar)
#   ci.sh verify              install + launch the native build on an iOS 26 simulator and collect evidence
set -euo pipefail

cmd_install_native() {
  # Wires the native SwiftUI TabView shell into the Capacitor-generated iOS project.
  # Runs on the macOS runner after `npx cap add ios`. Fails loudly (so CI can fall back) if anything does not match.

  APP_DIR="ios/App/App"
  SD="$APP_DIR/SceneDelegate.swift"

  test -f native/ios/LGNativeShell.swift || { echo "native/ios/LGNativeShell.swift missing"; exit 1; }

  # 1) the Swift source
  cp native/ios/LGNativeShell.swift "$APP_DIR/LGNativeShell.swift"

  # 2) root view controller: CAPBridgeViewController -> LGRootViewController.
  #    Capacitor 8 creates the root view controller in code in SceneDelegate
  #    (window?.rootViewController = CAPBridgeViewController()) and that window replaces the one UIKit may have
  #    created from Main.storyboard, so editing the storyboard alone never reaches the screen.
  #    The storyboard is left untouched on purpose: a second LGRootViewController created from it would start a
  #    second diagnostics/self-test run on the shared singletons.
  if ! grep -q 'rootViewController = CAPBridgeViewController()' "$SD"; then
    echo "SceneDelegate.swift does not create CAPBridgeViewController in code; its contents:"; cat "$SD" 2>/dev/null || echo "(not found: $SD)"; exit 1
  fi
  sed -i '' 's/rootViewController = CAPBridgeViewController()/rootViewController = LGRootViewController()/' "$SD"
  grep -q 'rootViewController = LGRootViewController()' "$SD" || { echo "SceneDelegate patch failed"; exit 1; }
  echo "SceneDelegate now uses:"; grep -n 'rootViewController' "$SD" || true

  # 3) make sure the Xcode target compiles the new file
  gem list -i xcodeproj >/dev/null 2>&1 || sudo gem install xcodeproj --no-document
  ruby - <<'RUBY'
# Adds App/LGNativeShell.swift to the "App" target unless Xcode already picks it up (synchronized folders).
require 'xcodeproj'

proj_path = 'ios/App/App.xcodeproj'
raw = File.read("#{proj_path}/project.pbxproj")
if raw.include?('PBXFileSystemSynchronizedRootGroup')
  puts 'Project uses synchronized folders: LGNativeShell.swift is compiled automatically.'
  exit 0
end

proj = Xcodeproj::Project.open(proj_path)
target = proj.targets.find { |t| t.name == 'App' } or abort('target "App" not found')
group = proj.main_group['App'] or abort('group "App" not found')
name = 'LGNativeShell.swift'
if group.files.any? { |f| f.path == name }
  puts "#{name} already referenced"
else
  ref = group.new_file(name)
  target.source_build_phase.add_file_reference(ref)
  proj.save
  puts "added #{name} to target App"
end
RUBY

  echo "native tab bar shell installed"
}

cmd_build() {
  VARIANT="${1:?usage: ci.sh build native|web}"
  # Usage: build-variant.sh native|web
  #   native : SwiftUI TabView = system iOS 26 Liquid Glass tab bar (HTML bar hidden at runtime on iOS 26+)
  #   web    : previous behaviour, HTML tab bar only (used as automatic fallback)

  OUT="ci-out"; mkdir -p "$OUT"

  rm -rf ios build ipa
  npx cap add ios
  bash scripts/patch-ios.sh
  if [ "$VARIANT" = "native" ]; then
    cmd_install_native
  fi
  npx cap sync ios

  xcodebuild -version | tee "$OUT/xcode-version.txt"

  xcodebuild \
    -project ios/App/App.xcodeproj \
    -scheme App \
    -configuration Release \
    -sdk iphoneos \
    -destination 'generic/platform=iOS' \
    -derivedDataPath build \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
    ONLY_ACTIVE_ARCH=NO SWIFT_VERSION=5.0 SWIFT_STRICT_CONCURRENCY=minimal \
    build 2>&1 | tee "$OUT/build-$VARIANT-device.log" | tail -n 40

  APP_PATH=$(find build/Build/Products/Release-iphoneos -maxdepth 1 -name "*.app" | head -n 1)
  test -d "$APP_PATH" || { echo "No .app produced"; exit 1; }
  EXEC="$APP_PATH/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP_PATH/Info.plist")"

  # bundle sanity checks
  for f in index.html native-shim.js vendor/supabase.js; do
    test -f "$APP_PATH/public/$f" || { echo "$f missing from bundle"; exit 1; }
  done
  grep -q 'nav-shell' "$APP_PATH/public/index.html" || { echo "nav shell missing from index.html"; exit 1; }
  if [ "$VARIANT" = "native" ]; then
    grep -aq 'LGRootViewController' "$EXEC" || { echo "LGRootViewController is not in the binary"; exit 1; }
    grep -aq 'LGTabRoot' "$EXEC" || { echo "SwiftUI tab root is not in the binary"; exit 1; }
    echo "native shell present in binary: OK"
  fi
  /usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$APP_PATH/Info.plist"
  file "$EXEC"

  NAME="StudyDashboard-native-tabs-unsigned.ipa"
  [ "$VARIANT" = "web" ] && NAME="StudyDashboard-web-nav-unsigned.ipa"
  mkdir -p ipa/Payload
  cp -R "$APP_PATH" ipa/Payload/
  (cd ipa && zip -qry "../$NAME" Payload)
  ls -lh "$NAME"
  echo "$NAME" > "$OUT/ipa-name-$VARIANT.txt"
}

cmd_verify() {
  set +e
  set -uo pipefail
  # Builds the NATIVE variant for the iOS 26 simulator, installs and launches it, lets the app inspect itself
  # (-lgDiag -lgSelfTest) and collects: report JSON, screenshots, logs. Verifies on a SIMULATOR, not on your device.
  OUT="ci-out"; mkdir -p "$OUT"
  BUNDLE_ID=$(node -p "require('./capacitor.config.json').appId")

  echo "== simulator build"
  xcodebuild \
    -project ios/App/App.xcodeproj -scheme App -configuration Release \
    -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath build-sim ARCHS=arm64 ONLY_ACTIVE_ARCH=NO \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
    SWIFT_VERSION=5.0 SWIFT_STRICT_CONCURRENCY=minimal \
    build 2>&1 | tee "$OUT/build-native-simulator.log" | tail -n 15 || { echo "SIM_BUILD_FAILED" > "$OUT/verify-status.txt"; exit 1; }

  APP=$(find build-sim/Build/Products -maxdepth 2 -name "*.app" | head -n 1)
  test -d "$APP" || { echo "SIM_APP_MISSING" > "$OUT/verify-status.txt"; exit 1; }

  echo "== pick an iOS 26 simulator"
  python3 scripts/ci/ci_tools.py pick-simulator > "$OUT/sim.env" 2>"$OUT/pick-sim.err" || { cat "$OUT/sim.env" "$OUT/pick-sim.err"; echo "NO_IOS26_SIMULATOR" > "$OUT/verify-status.txt"; exit 2; }
  cat "$OUT/sim.env"
  # shellcheck disable=SC1090
  source "$OUT/sim.env"

  xcrun simctl boot "$UDID" 2>/dev/null || true
  xcrun simctl bootstatus "$UDID" -b
  xcrun simctl install "$UDID" "$APP"
  xcrun simctl launch "$UDID" "$BUNDLE_ID" -lgDiag -lgSelfTest | tee "$OUT/launch.txt"

  DATA=$(xcrun simctl get_app_container "$UDID" "$BUNDLE_ID" data)
  REPORT="$DATA/Documents/lg-native-report.json"
  sleep 6
  xcrun simctl io "$UDID" screenshot "$OUT/screenshot-1-after-launch.png" || true
  for i in $(seq 1 60); do
    [ -f "$REPORT" ] && break
    sleep 2
  done
  sleep 1
  xcrun simctl io "$UDID" screenshot "$OUT/screenshot-2-after-selftest.png" || true
  xcrun simctl spawn "$UDID" log show --last 3m --style compact --predicate 'eventMessage CONTAINS "LG-NATIVE-REPORT"' > "$OUT/app-log.txt" 2>&1 || true

  if [ -f "$REPORT" ]; then
    cp "$REPORT" "$OUT/native-report.json"
    echo "REPORT_OK" > "$OUT/verify-status.txt"
  else
    echo "NO_REPORT" > "$OUT/verify-status.txt"
    echo "The app did not write a report (it may have crashed on launch)."
    xcrun simctl spawn "$UDID" log show --last 3m --style compact --predicate 'process == "App"' > "$OUT/app-process-log.txt" 2>&1 || true
    exit 3
  fi
  python3 scripts/ci/ci_tools.py check-report "$OUT/native-report.json" | tee "$OUT/verify-result.md"
  exit "${PIPESTATUS[0]}"
}

case "${1:-}" in
  install-native) cmd_install_native ;;
  build) shift; cmd_build "$@" ;;
  verify) cmd_verify ;;
  *) echo "usage: ci.sh install-native | build native|web | verify"; exit 2 ;;
esac
