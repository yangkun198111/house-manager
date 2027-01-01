package cn.house.manager;
import android.app.*;
import android.content.*;
import android.os.Build;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.RingtoneManager;
import org.json.JSONArray;
import java.time.*;

public class Reminder extends BroadcastReceiver {
 static final String FIRE="cn.house.manager.FIRE";
 static final String ALARM="due_alarm_v1";
 static String channel(Context c,boolean sound){
  NotificationManager nm=c.getSystemService(NotificationManager.class);
  String id=sound?ALARM:"bell";
  if(nm.getNotificationChannel(id)==null){
   NotificationChannel ch=new NotificationChannel(id,sound?"到期提醒 · 闹钟铃声":"响铃控制",NotificationManager.IMPORTANCE_HIGH);
   if(sound)ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
    new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
     .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
   nm.createNotificationChannel(ch);
  }
  return id;
 }
 static String status(Context c,boolean sound){
  NotificationManager nm=c.getSystemService(NotificationManager.class);
  NotificationChannel ch=nm.getNotificationChannel(channel(c,sound));
  boolean exact=Build.VERSION.SDK_INT<31||c.getSystemService(AlarmManager.class).canScheduleExactAlarms();
  String notice=!nm.areNotificationsEnabled()?"通知未开启":ch.getImportance()==0?"提醒通道已关闭":
   ch.getImportance()<3||ch.getSound()==null?"通知已开启，铃声未开启或受限":"通知已开启";
  AudioManager am=c.getSystemService(AudioManager.class);
  String volume=sound?" · 闹钟音量 "+am.getStreamVolume(AudioManager.STREAM_ALARM)+"/"+am.getStreamMaxVolume(AudioManager.STREAM_ALARM):"";
  boolean exempt=c.getSystemService(android.os.PowerManager.class).isIgnoringBatteryOptimizations(c.getPackageName());
  String background=exempt?" · 已免电池优化":" · 后台可能受限，请检查耗电管理";
  if(sound&&am.getStreamVolume(AudioManager.STREAM_ALARM)==0)volume+="（静音）";
  return notice+(exact?" · 精确闹钟可用":" · 未授权精确闹钟，可能延迟")+volume+background;
 }
 static void deliver(Context c,boolean sound,boolean test){
  NotificationManager nm=c.getSystemService(NotificationManager.class);
  String id=channel(c,sound);
  Notification.Builder b=new Notification.Builder(c,id).setSmallIcon(android.R.drawable.ic_dialog_info)
   .setCategory(sound?Notification.CATEGORY_ALARM:Notification.CATEGORY_REMINDER)
   .setContentTitle(test?"房管家 · 试听":"房管家")
   .setContentText(test?"到期提醒声音测试":"有待处理事项，请打开应用查看")
   .setVisibility(Notification.VISIBILITY_PUBLIC).setAutoCancel(true)
   .setContentIntent(PendingIntent.getActivity(c,0,new Intent(c,Main.class),PendingIntent.FLAG_IMMUTABLE))
   .setTimeoutAfter(test?5000:30000);
  nm.notify(test?"preview":"bell",test?2:1,b.build());
 }
 static void schedule(Context c,String update){schedule(c,update,null);}
 static synchronized void schedule(Context c,String update,String clock){
  schedule(c,update,clock,false);
 }
 static synchronized void schedule(Context c,String update,String clock,boolean sound){
  SharedPreferences p=c.getSharedPreferences("dates",0);
  AlarmManager alarms=c.getSystemService(AlarmManager.class);
  NotificationManager nm=c.getSystemService(NotificationManager.class);
  channel(c,update==null?p.getBoolean("alarmSound",false):sound);
  PendingIntent pi=PendingIntent.getBroadcast(c,0,new Intent(c,Reminder.class).setAction(FIRE),PendingIntent.FLAG_IMMUTABLE);

  if(update!=null){
   SharedPreferences.Editor editor=p.edit().putString("dates",update).putBoolean("alarmSound",sound);
   if(clock!=null&&clock.matches("([01][0-9]|2[0-3]):[0-5][0-9]"))editor.putString("clock",clock);
   // Only the logout/book-switch sentinel has both empty dates and an empty clock.
   // Keep same-day deduplication for routine syncs with no upcoming dates.
   if("[]".equals(update)&&"".equals(clock))editor.remove("last").remove("clock");
   editor.apply();
   if(update.equals("[]"))nm.cancelAll();
  }
  try{
   JSONArray days=new JSONArray(p.getString("dates","[]"));
   for(int i=0;i<days.length();i++){
    LocalDate date=LocalDate.parse(days.getString(i));
    if(date.isBefore(LocalDate.now())||date.toString().equals(p.getString("last","")))continue;
    long at=date.atTime(LocalTime.parse(p.getString("clock","09:00"))).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
    if(at<=System.currentTimeMillis())continue;
    try{
     if(Build.VERSION.SDK_INT>=31&&!alarms.canScheduleExactAlarms()){
      alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
     }else if(p.getBoolean("alarmSound",false)){
      PendingIntent show=PendingIntent.getActivity(c,3,new Intent(c,Main.class),PendingIntent.FLAG_IMMUTABLE);
      alarms.setAlarmClock(new AlarmManager.AlarmClockInfo(at,show),pi);
     }else alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
    }catch(SecurityException revoked){alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);}
    return;
   }
   alarms.cancel(pi);
  }catch(Exception failure){
   if(update!=null)throw new IllegalStateException("Cannot schedule reminder",failure);
  }
 }
 @Override public void onReceive(Context c,Intent intent){
  SharedPreferences p=c.getSharedPreferences("dates",0);
  LocalDateTime now=LocalDateTime.now();
  String today=now.toLocalDate().toString();
  if(FIRE.equals(intent.getAction())&&!now.toLocalTime().isBefore(LocalTime.parse(p.getString("clock","09:00")))&&p.getString("dates","").contains(today)&&!today.equals(p.getString("last",""))){
   NotificationManager nm=c.getSystemService(NotificationManager.class);
   boolean sound=p.getBoolean("alarmSound",false);
   if(nm.areNotificationsEnabled()&&nm.getNotificationChannel(channel(c,sound)).getImportance()>0){
    try{
     deliver(c,sound,false);
     p.edit().putString("last",today).apply();
    }catch(SecurityException revoked){ /* Notifications disabled during delivery. */ }
   }
  }
  schedule(c,null);
 }
}
