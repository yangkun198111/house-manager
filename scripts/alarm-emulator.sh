#!/usr/bin/env bash
set -eu
pkg=cn.house.manager
test "$(adb -e shell getprop ro.kernel.qemu | tr -d '\r')" = 1
adb -e install -g apps/android/app/build/outputs/apk/debug/app-debug.apk
d(){ adb -e shell "$@" | tr -d '\r'; }
now(){ d date +%s; }
d input keyevent WAKEUP
d wm dismiss-keyguard
d locksettings set-disabled false
d settings put system screen_off_timeout 600000
d settings put secure lock_screen_lock_after_timeout 0
sleep 4
fail=0
for mode in swipe; do
 echo "=== $mode ==="
 d input keyevent WAKEUP
 d wm dismiss-keyguard
 d pm clear "$pkg"
 d pm grant "$pkg" android.permission.POST_NOTIFICATIONS
 d appops set "$pkg" SCHEDULE_EXACT_ALARM allow
 d am start -W -n "$pkg/.Main"
 clock=""
 for n in {1..30};do
   clock=$(d run-as "$pkg" cat shared_prefs/dates.xml 2>/dev/null | sed -n 's/.*name="clock">\([0-9:]*\)<.*/\1/p')
   if [ -n "$clock" ];then break;fi
   sleep 1
 done
 if [ -z "$clock" ];then adb -e logcat -d -t 300 | grep -Ei 'chromium|FATAL|house.manager' | tail -30;exit 1;fi
 echo "clock=$clock $(d date)"
 d dumpsys alarm | grep -F "$pkg" | head -8 || true
 current=$(now)
 hhmm=$(d date +%H:%M)
 delta=$(( (10#${clock%:*}*60+10#${clock#*:}-10#${hhmm%:*}*60-10#${hhmm#*:}+1440)%1440 ))
 due=$((current-current%60+delta*60))
 if (( due-current<12 || due-current>90 )); then echo 'bad trial time';exit 1;fi
 case "$mode" in
 switch|killed|force)
 d am start -W -a android.settings.SETTINGS
 sleep 3
 if [ "$mode" = killed ];then d am kill "$pkg";sleep 2;fi
 if [ "$mode" = force ];then d am force-stop "$pkg";fi;;
 lock)
 d input keyevent 223
 sleep 4
 d dumpsys window policy | grep -Ei 'keyguard|showing=|mAwake|lockscreen' | head -14 || true;;
 swipe)
 task=$(d dumpsys activity recents | sed -n '/Recent .*cn.house.manager/s/.*Task{[^ ]* #\([0-9]*\) .*/\1/p' | head -1)
 test -n "$task"
 echo "before remove id=$task"
 d dumpsys activity recents | grep -F "$pkg" | head -2
 d input keyevent 187
 sleep 4
 d wm size
 d dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -3 || true
 d uiautomator dump /sdcard/tasks.xml
 d cat /sdcard/tasks.xml | sed 's/></>\n</g' | grep -Ei 'task_view|overview|snapshot|house.manager|房管家' | cut -c1-210 | head -8 || true
 size=$(d wm size | head -1 | awk '{print $NF}')
 x=$((${size%x*}/2))
 y=$((${size#*x}/2))
 d input swipe "$x" "$y" "$x" 30 400
 sleep 3
 if d dumpsys activity recents | grep 'Recent .*cn.house.manager';then
 echo "task still present, removing exact app task via activity manager"
 d am stack remove "$task"
 sleep 2
 else echo "gesture removed task"; fi
 d input keyevent KEYCODE_HOME
 sleep 1
 if d dumpsys activity recents | grep 'Recent .*cn.house.manager';then echo "Not removed";exit 2;fi
 echo "Confirmed task removed"
 ;;
 esac
 echo "$mode pid=$(d pidof "$pkg")"
 d dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity' | head -2 || true
 d dumpsys activity recents | grep -F "$pkg" | head -2 || true
 d dumpsys power | grep 'mWakefulness=' | head -1 || true
 delay=$((due-$(now)-3));if ((delay>0));then sleep "$delay";fi
 echo "$mode before trigger pid=$(d pidof "$pkg")"
 delivered=0
 for n in {1..28};do
   ids=$(d cmd notification list | grep -F "$pkg" || true)
   if [[ "$ids" == *'|due|'* && "$ids" == *'|bell|'* ]];then delivered=1;break;fi
   sleep 0.5
 done
 echo "$mode scheduled=$due observed=$(now) delta=$(($(now)-due))s delivered=$delivered"
 echo "$ids"
 d dumpsys power | grep 'mWakefulness=' | head -1 || true
 adb -e logcat -d -b events -t 300 | grep -E 'notification_alert|notification_enqueue.*cn.house.manager' | tail -5 || true
 if [ "$mode" = force ];then test "$delivered" = 0 || fail=1;else test "$delivered" = 1 || fail=1;fi
done
exit "$fail"
