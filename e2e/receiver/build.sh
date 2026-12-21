#!/usr/bin/env bash
# Builds the test receiver app (see AndroidManifest.xml) with the Android SDK's own tools: no Gradle,
# no downloaded packages. Used only by the device-tests workflow; the app never ships.
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:?ANDROID_HOME must point to the Android SDK}"
bt="$(ls -d "$sdk"/build-tools/* | sort -V | tail -1)"
jar="$(ls -d "$sdk"/platforms/android-* | sort -V | tail -1)/android.jar"
rm -rf build && mkdir -p build/classes
javac -source 8 -target 8 -nowarn -Xlint:-options -bootclasspath "$jar" -d build/classes $(find src -name '*.java')
"$bt/d8" --min-api 30 --lib "$jar" --output build $(find build/classes -name '*.class')
"$bt/aapt2" link -o build/unsigned.apk --manifest AndroidManifest.xml -I "$jar" \
  --min-sdk-version 30 --target-sdk-version 35
(cd build && zip -q -j unsigned.apk classes.dex)
"$bt/zipalign" -f 4 build/unsigned.apk build/aligned.apk
keytool -genkeypair -keystore build/test.keystore -storepass testonly -keypass testonly -alias test \
  -keyalg RSA -keysize 2048 -validity 1 -dname "CN=Tyst test receiver" >/dev/null 2>&1
"$bt/apksigner" sign --ks build/test.keystore --ks-pass pass:testonly --out build/receiver.apk build/aligned.apk
echo "built $(pwd)/build/receiver.apk"
