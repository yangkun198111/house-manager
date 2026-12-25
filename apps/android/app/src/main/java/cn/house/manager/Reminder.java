package cn.house.manager;
import android.app.*;
import android.content.*;
import android.os.Build;
import org.json.JSONArray;
import java.time.*;

public class Reminder extends BroadcastReceiver {
 static final String FIRE="cn.house.manager.FIRE";
 static void schedule(Context c,String update){schedule(c,update,null);}
 static synchronized void schedule(Context c,String update,String clock){
  SharedPreferences p=c.getSharedPreferences("dates",0);
  AlarmManager alarms=c.getSystemService(AlarmManager.class);
  NotificationManager nm=c.getSystemService(NotificationManager.class);
  NotificationChannel due=new NotificationChannel("due","到期提醒",NotificationManager.IMPORTANCE_DEFAULT);
  due.setSound(null,null);
  nm.createNotificationChannel(due);
  nm.createNotificationChannel(new NotificationChannel("bell","响铃控制",NotificationManager.IMPORTANCE_HIGH));
  PendingIntent pi=PendingIntent.getBroadcast(c,0,new Intent(c,Reminder.class).setAction(FIRE),PendingIntent.FLAG_IMMUTABLE);
  alarms.cancel(pi);
  if(update!=null){
   SharedPreferences.Editor editor=p.edit().putString("dates",update);
   if(clock!=null&&clock.matches("([01][0-9]|2[0-3]):[0-5][0-9]"))editor.putString("clock",clock);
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
    if(Build.VERSION.SDK_INT<31||alarms.canScheduleExactAlarms())alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
    else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pi);
    break;
   }
  }catch(Exception ignored){}
 }
 @Override public void onReceive(Context c,Intent intent){
  SharedPreferences p=c.getSharedPreferences("dates",0);
  String today=LocalDate.now().toString();
  if(FIRE.equals(intent.getAction())&&p.getString("dates","").contains(today)&&!today.equals(p.getString("last",""))){
   NotificationManager nm=c.getSystemService(NotificationManager.class);
   if(nm.areNotificationsEnabled()){
    p.edit().putString("last",today).apply();
    for(String channel:new String[]{"due","bell"}){
     Notification.Builder b=new Notification.Builder(c,channel).setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle("房管家").setContentText("有待处理事项，请打开应用查看").setVisibility(Notification.VISIBILITY_PUBLIC)
      .setAutoCancel(true).setContentIntent(PendingIntent.getActivity(c,0,new Intent(c,Main.class),PendingIntent.FLAG_IMMUTABLE));
     if(channel.equals("bell"))b.setTimeoutAfter(30000);
     nm.notify(channel,1,b.build());
    }
   }
  }
  schedule(c,null);
 }
}
