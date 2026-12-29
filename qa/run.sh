set -euo pipefail
cd "$RUNNER_TEMP/hm"
test "$(adb -e shell getprop ro.build.version.sdk|tr -d '\r')" = 35
adb -e shell input keyevent WAKEUP
adb -e shell wm dismiss-keyguard
adb -e install 302.apk
adb -e install probe.apk
probe(){
 adb -e shell am force-stop cn.house.manager
 adb -e shell am instrument -w -e phase "$1" cn.hm.qa/.Probe | tee result
 grep -F "PASS_$1" result
}
probe seed
adb -e install -r 303.apk
probe upgrade
adb -e shell am force-stop cn.house.manager
adb -e shell am start -W -n cn.house.manager/.Main | tee launch
grep -F 'Status: ok' launch
sleep 6
adb -e shell pidof cn.house.manager
adb -e shell uiautomator dump /sdcard/window.xml
adb -e exec-out cat /sdcard/window.xml >ui.xml
grep -q 'android.webkit.WebView' ui.xml
grep -q '登录' ui.xml
echo PASS_cold_start
adb -e uninstall cn.house.manager
adb -e install 303.apk
probe fresh
