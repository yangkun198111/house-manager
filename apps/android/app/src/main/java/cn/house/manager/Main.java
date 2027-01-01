package cn.house.manager;
import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.os.*;
import android.security.keystore.*;
import android.util.Base64;
import android.util.Base64InputStream;
import android.webkit.*;
import android.view.WindowInsets;
import android.widget.Toast;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

public class Main extends Activity {
 private WebView web;
 private boolean backPending;
 private static class BackApi33 {
  static void register(Main activity){
   activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,activity::handleBack);
  }
 }
 @Override public void onBackPressed(){handleBack();}
 private void handleBack(){
  if(backPending || isFinishing() || isDestroyed())return;
  backPending=true;
  web.evaluateJavascript("typeof houseBack==='function' && houseBack()",result->{
   backPending=false;
   if("false".equals(result) && !isFinishing() && !isDestroyed())moveTaskToBack(true);
  });
 }
 private SQLiteDatabase db;
 private ValueCallback<Uri[]> picker;
 private volatile String exportBody;
 private boolean exportWorkbook;
 private static final String HOST="appassets.androidplatform.net";
 private boolean supportsWelcome(){
  ActivityManager manager=getSystemService(ActivityManager.class);
  if(manager==null || manager.isLowRamDevice())return false;
  ActivityManager.MemoryInfo info=new ActivityManager.MemoryInfo();
  manager.getMemoryInfo(info);
  if(info.lowMemory)return false;
  if(Build.VERSION.SDK_INT>=34 && info.advertisedMem>0)
   return info.advertisedMem>=8_000_000_000L;
  // Older devices exclude hardware reservations from totalMem.
  return info.totalMem>=7L*1024*1024*1024;
 }
 @Override public void onCreate(Bundle saved){
  super.onCreate(saved);
  db=openOrCreateDatabase("house.db",MODE_PRIVATE,null);
  db.execSQL("CREATE TABLE IF NOT EXISTS partitions(account_id TEXT,workspace_id TEXT,kind TEXT,body TEXT,PRIMARY KEY(account_id,workspace_id,kind))");
  web=new WebView(this);
  if(Build.VERSION.SDK_INT>=33) BackApi33.register(this);
  // Size the browser viewport itself. WebView content can draw through
  // its own padding, including fixed-position web elements and dialogs.
  android.widget.FrameLayout frame=new android.widget.FrameLayout(this);
  frame.setBackgroundColor(0xfff5f7fa);
  frame.addView(web, new android.widget.FrameLayout.LayoutParams(-1,-1));
  if(Build.VERSION.SDK_INT>=30){
   getWindow().setDecorFitsSystemWindows(false);
   getWindow().setStatusBarColor(android.graphics.Color.TRANSPARENT);
   getWindow().setNavigationBarColor(android.graphics.Color.TRANSPARENT);
   frame.setOnApplyWindowInsetsListener((view,insets)->{
    android.graphics.Insets safe=insets.getInsetsIgnoringVisibility(
      WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
    int keyboard=insets.getInsets(WindowInsets.Type.ime()).bottom;
    view.setPadding(safe.left,safe.top,safe.right,Math.max(safe.bottom,keyboard));
    return WindowInsets.CONSUMED;
   });
  }
  // On API 26–29 leave fitting and adjustResize to the window decor.
  setContentView(frame);
  if(Build.VERSION.SDK_INT>=30){
   android.view.WindowInsetsController controller=getWindow().getInsetsController();
   int light=android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
     android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
   if(controller!=null) controller.setSystemBarsAppearance(light,light);
   frame.requestApplyInsets();
  }
  web.getSettings().setJavaScriptEnabled(true);
  web.getSettings().setDomStorageEnabled(true);
  web.getSettings().setAllowFileAccess(false);
  web.getSettings().setAllowContentAccess(false);
  web.addJavascriptInterface(new Bridge(saved==null && android.animation.ValueAnimator.areAnimatorsEnabled() && supportsWelcome()),"HouseBridge");
  web.setWebViewClient(new WebViewClient(){
   @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
   @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
    Uri url=r.getUrl();
    if(!HOST.equals(url.getHost()))return null;
    String path=url.getPath();
    if(path!=null&&path.matches("/(index\\.html|style\\.css|app\\.js)")){
     String type=path.endsWith(".js")?"text/javascript":path.endsWith(".css")?"text/css":"text/html";
     try{return new WebResourceResponse(type,"UTF-8",getAssets().open(path.substring(1)));}catch(IOException ignored){}
    }
    return new WebResourceResponse("text/plain","UTF-8",null);
   }
  });
  web.setWebChromeClient(new WebChromeClient(){
   @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams params){
    if(picker!=null)picker.onReceiveValue(null);
    picker=cb;
    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),1);
    return true;
   }
  });

  web.loadUrl("https://"+HOST+"/index.html");
 }
 @Override protected void onResume(){
  super.onResume();
  // Reapply persisted dates after settings changes or a system stop. No network sync.
  Reminder.schedule(this,null);
 }
 private void openReminderSettings(String action){
  Uri app=Uri.parse("package:"+getPackageName());
  Intent details=new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,app);
  Intent target=details;
  if(action.equals("alarmSettingsSystem"))
   target=new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName());
  else if(action.equals("alarmStartup"))
   target=new Intent(android.provider.Settings.ACTION_SETTINGS);
  else if(action.equals("alarmExact")&&Build.VERSION.SDK_INT>=31)
   target=new Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,app);
  try{startActivity(target);}
  catch(ActivityNotFoundException|SecurityException unavailable){
   try{startActivity(details);}
   catch(ActivityNotFoundException|SecurityException ignored){
    Toast.makeText(this,"请在系统设置的应用管理中找到房管家",Toast.LENGTH_LONG).show();
   }
  }
 }
 @Override protected void onActivityResult(int request,int result,Intent data){
  super.onActivityResult(request,result,data);
  Uri uri=result==RESULT_OK&&data!=null?data.getData():null;
  if(request==1&&picker!=null){picker.onReceiveValue(uri==null?null:new Uri[]{uri});picker=null;}
  if(request==2&&uri!=null&&exportBody!=null){
   try(OutputStream out=getContentResolver().openOutputStream(uri,"wt")){
    if(exportWorkbook){
     try(InputStream input=new Base64InputStream(new ByteArrayInputStream(exportBody.getBytes(StandardCharsets.US_ASCII)),Base64.DEFAULT)){
      byte[] chunk=new byte[32768];
      int n;
      while((n=input.read(chunk))!=-1)out.write(chunk,0,n);
     }
    }else out.write(exportBody.getBytes(StandardCharsets.UTF_8));
   }catch(Exception e){Toast.makeText(this,"导出失败",Toast.LENGTH_LONG).show();}
  }
  if(request==2)exportBody=null;
 }
 private SecretKey secret() throws Exception {
  KeyStore ks=KeyStore.getInstance("AndroidKeyStore");
  ks.load(null);
  if(ks.containsAlias("house"))return (SecretKey)ks.getKey("house",null);
  KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
  gen.init(new KeyGenParameterSpec.Builder("house",KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
    .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
  return gen.generateKey();
 }
 private String crypt(String value,boolean encrypt,String key) throws Exception {
  Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
  if(encrypt){
   c.init(Cipher.ENCRYPT_MODE,secret());
   c.updateAAD(key.getBytes(StandardCharsets.UTF_8));
   return Base64.encodeToString(c.getIV(),2)+"."+Base64.encodeToString(c.doFinal(value.getBytes(StandardCharsets.UTF_8)),2);
  }
  String[] parts=value.split("[.]");
  c.init(Cipher.DECRYPT_MODE,secret(),new GCMParameterSpec(128,Base64.decode(parts[0],2)));
  c.updateAAD(key.getBytes(StandardCharsets.UTF_8));
  return new String(c.doFinal(Base64.decode(parts[1],2)),StandardCharsets.UTF_8);
 }
 private class Bridge {
  private boolean welcomePending;
  Bridge(boolean welcome){welcomePending=welcome;}
  @JavascriptInterface public synchronized boolean takeWelcome(){
   boolean show=welcomePending;
   welcomePending=false;
   return show;
  }
  @JavascriptInterface public boolean supportsAlarmSound(){return true;}
  @JavascriptInterface public boolean metered(){
   android.net.ConnectivityManager net=getSystemService(android.net.ConnectivityManager.class);
   return net==null || net.isActiveNetworkMetered();
  }
  @JavascriptInterface public boolean powerSaving(){
   return getSystemService(PowerManager.class).isPowerSaveMode();
  }
  @JavascriptInterface public synchronized String call(String action,String key,String value){
   try{
    if(action.equals("accountBooks")||action.equals("purgeAccount")){
     if(!key.matches("[a-f0-9-]{36}"))return "error";
     if(action.equals("accountBooks")){
      org.json.JSONArray books=new org.json.JSONArray();
      try(Cursor c=db.rawQuery("SELECT DISTINCT workspace_id FROM partitions WHERE account_id=?",new String[]{key})){
       while(c.moveToNext())books.put(c.getString(0));
      }
      return books.toString();
     }
     db.beginTransaction();
     try{
      String current=call("get","session","");
      if(!key.equals(new org.json.JSONObject(current).optString("account_id")))return "error";
      // Legacy split ledgers use a random part id instead of an owner prefix.
      try(Cursor c=db.rawQuery("SELECT workspace_id,kind,body FROM partitions WHERE account_id=?",new String[]{key})){
       while(c.moveToNext()){
        String name=("backup".equals(c.getString(1))?"backup_":"")+key+"_"+c.getString(0);
        String raw=crypt(c.getString(2),false,name);
        if(!raw.startsWith("{\"hmParts\":1,"))continue;
        org.json.JSONObject manifest=new org.json.JSONObject(raw);
        String id=manifest.getString("id");
        if(!manifest.has("owner")&&id.matches("[a-f0-9-]{36}"))
         db.delete("partitions","account_id=?",new String[]{"hmPart"+id});
       }
      }
      db.delete("partitions","account_id=? OR (account_id='lastBook' AND workspace_id=?) OR kind='session'",new String[]{key,key});
      for(String prefix:new String[]{key+"_", "backup_"+key+"_"}){
       db.execSQL("DELETE FROM partitions WHERE account_id GLOB ('hmPart' || lower(hex(?)) || '*')",new Object[]{prefix});
      }
      db.setTransactionSuccessful();
     }finally{db.endTransaction();}
     return "ok";
    }
    if(action.equals("schedule")||action.equals("scheduleAlarm")){
     Reminder.schedule(Main.this,value,key,action.equals("scheduleAlarm"));return "ok";
    }
    if(action.equals("alarmSettingsSystem")||action.equals("alarmBackground")||action.equals("alarmStartup")){
     runOnUiThread(()->openReminderSettings(action));
     return "ok";
    }
    if(action.equals("alarmStatus")||action.equals("alarmPreview")){
     boolean sound="alarm".equals(key);
     if(action.equals("alarmPreview")&&getSystemService(NotificationManager.class).areNotificationsEnabled())
      Reminder.deliver(Main.this,sound,true);
     return Reminder.status(Main.this,sound);
    }
    if(action.equals("permissions")){
     boolean needNotification=Build.VERSION.SDK_INT>=33&&!getSystemService(NotificationManager.class).areNotificationsEnabled();
     if(needNotification)
      runOnUiThread(()->requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},3));
     boolean exact=Build.VERSION.SDK_INT<31||getSystemService(AlarmManager.class).canScheduleExactAlarms();
     if(!needNotification&&!exact)runOnUiThread(()->openReminderSettings("alarmExact"));
     return Reminder.status(Main.this,"alarm".equals(key));
    }
    if(action.equals("export")){
     if(exportBody!=null)return "error";
     exportWorkbook=key.endsWith(".xlsx");
     exportBody=value;
     runOnUiThread(()->startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
       .setType(exportWorkbook?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":key.endsWith(".csv")?"text/csv":"application/json").putExtra(Intent.EXTRA_TITLE,key),2));
     return "ok";
    }
    String[] parts=key.replaceFirst("^backup_","").split("_");
    String[] args=key.equals("session")?new String[]{"","","session"}:new String[]{parts[0],parts[1],key.startsWith("backup_")?"backup":"ledger"};
    String where="account_id=? AND workspace_id=? AND kind=?";
    if(action.equals("get")){
     try(Cursor cursor=db.rawQuery("SELECT body FROM partitions WHERE "+where,args)){
      return cursor.moveToFirst()?crypt(cursor.getString(0),false,key):"";
     }
    }
    if(action.equals("set"))db.execSQL("INSERT OR REPLACE INTO partitions VALUES(?,?,?,?)",new Object[]{args[0],args[1],args[2],crypt(value,true,key)});
    else if(action.equals("remove"))db.delete("partitions",where,args);
    return "ok";
   }catch(Exception e){return "error";}
  }
 }
}
