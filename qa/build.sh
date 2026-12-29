set -euo pipefail
export API_ORIGIN=https://house-manager-v2-api.leechen317.workers.dev
sdk="$ANDROID_HOME/platforms/android-35/android.jar"
tools="$ANDROID_HOME/build-tools/35.0.0"
test -f "$sdk"
root=$PWD
out="$RUNNER_TEMP/hm"
mkdir -p "$out/classes" "$out/dex"
keytool -genkeypair -storetype PKCS12 -keystore "$out/temp.p12" -alias emulator -keyalg RSA -keysize 2048 -validity 2 -dname CN=DisposableQA -storepass ephemeral -keypass ephemeral
sign() {
 "$tools/apksigner" sign --ks "$out/temp.p12" --ks-pass pass:ephemeral --out "$out/$1.apk" "$2"
 "$tools/apksigner" verify "$out/$1.apk"
}
for n in 302 303;do
 if [ "$n" = 302 ];then
   git worktree add --detach "$out/old" 2f2a77a382dc79d3b08559997e09c7e55c8f851c
   cd "$out/old"
 else cd "$root";fi
 node scripts/build.js
 gradle -p apps/android assembleRelease --console=plain
 sign "$n" apps/android/app/build/outputs/apk/release/app-release-unsigned.apk
done
javac -source 8 -target 8 -classpath "$sdk" -d "$out/classes" qa/Probe.java
"$tools/d8" --min-api 26 --lib "$sdk" --output "$out/dex" "$out"/classes/cn/hm/qa/*.class
"$tools/aapt2" link -I "$sdk" --manifest qa/AndroidManifest.xml -o "$out/probe-raw.apk"
(cd "$out/dex" && zip -q "$out/probe-raw.apk" classes.dex)
sign probe "$out/probe-raw.apk"
rm "$out/temp.p12"
