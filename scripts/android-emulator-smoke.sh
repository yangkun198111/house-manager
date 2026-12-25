#!/usr/bin/env bash
set -Eeuo pipefail
mkdir -p emulator-evidence
APK="apps/android/app/build/outputs/apk/debug/app-debug.apk"
test -s "$APK"
adb wait-for-device
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb install -r "$APK"
adb shell am force-stop cn.house.manager || true
adb logcat -c
adb shell am start -W -n cn.house.manager/.Main | tee emulator-evidence/launch.txt
sleep 12
adb shell screencap -p /sdcard/house-launch.png
adb pull /sdcard/house-launch.png emulator-evidence/launch.png
adb shell uiautomator dump /sdcard/house-ui.xml >/dev/null
adb pull /sdcard/house-ui.xml emulator-evidence/ui.xml
adb logcat -d -v time > emulator-evidence/logcat.txt
adb shell dumpsys activity activities > emulator-evidence/activities.txt
grep -Eq 'cn.house.manager/.Main|cn.house.manager.Main' emulator-evidence/activities.txt || {
  echo "FAIL: app is not foreground"; exit 1;
}
if grep -E 'FATAL EXCEPTION|Process: cn.house.manager,|Fatal signal.*cn.house.manager' emulator-evidence/logcat.txt; then
  echo "FAIL: app crashed"; exit 1
fi
test -s emulator-evidence/launch.png
echo "PASS: APK installed, activity launched, no detected crash, screenshot captured"
