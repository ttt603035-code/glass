#!/usr/bin/env bash
# Runs on the macOS runner right after `npx cap add ios`.
# Applies app name, bundle id, icon, splash and Info.plist settings. No Swift code is touched.
set -euo pipefail

APP_ID=$(node -p "require('./capacitor.config.json').appId")
APP_NAME=$(node -p "require('./capacitor.config.json').appName")
PLIST="ios/App/App/Info.plist"
PBX="ios/App/App.xcodeproj/project.pbxproj"

echo "== App name: $APP_NAME | Bundle ID: $APP_ID"

plist_set() { # key type value
  /usr/libexec/PlistBuddy -c "Delete :$1" "$PLIST" >/dev/null 2>&1 || true
  /usr/libexec/PlistBuddy -c "Add :$1 $2 $3" "$PLIST"
}

# --- Info.plist ---------------------------------------------------------------
plist_set CFBundleDisplayName string "\"$APP_NAME\""
plist_set ITSAppUsesNonExemptEncryption bool false
# Lets the Files app show the app's Documents folder (localStorage backup lives there)
plist_set UIFileSharingEnabled bool true
plist_set LSSupportsOpeningDocumentsInPlace bool true

# --- Bundle identifier --------------------------------------------------------
sed -i '' -E "s/PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/PRODUCT_BUNDLE_IDENTIFIER = ${APP_ID};/g" "$PBX"
grep -q "PRODUCT_BUNDLE_IDENTIFIER = ${APP_ID};" "$PBX" || { echo "Bundle ID patch failed"; exit 1; }

# --- App icon (single 1024x1024, no alpha) ------------------------------------
ICONSET="ios/App/App/Assets.xcassets/AppIcon.appiconset"
mkdir -p "$ICONSET"
rm -f "$ICONSET"/*.png
cp resources/icon-1024.png "$ICONSET/AppIcon-512@2x.png"
cat > "$ICONSET/Contents.json" <<'JSON'
{
  "images" : [
    {
      "filename" : "AppIcon-512@2x.png",
      "idiom" : "universal",
      "platform" : "ios",
      "size" : "1024x1024"
    }
  ],
  "info" : {
    "author" : "xcode",
    "version" : 1
  }
}
JSON

# --- Splash screen (replace Capacitor's default logo) -------------------------
SPLASH="ios/App/App/Assets.xcassets/Splash.imageset"
if [ -d "$SPLASH" ]; then
  for f in "$SPLASH"/*.png; do cp resources/splash-2732.png "$f"; done
else
  echo "warning: $SPLASH not found, splash left as default"
fi

echo "== Info.plist after patch"
/usr/libexec/PlistBuddy -c "Print" "$PLIST"
