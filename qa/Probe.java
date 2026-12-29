package cn.hm.qa;
import android.app.*;
import android.content.*;
import android.os.*;
import android.view.*;
import android.webkit.WebView;
import java.util.concurrent.*;
public class Probe extends Instrumentation {
 String phase;
 public void onCreate(Bundle args){super.onCreate(args);phase=args.getString("phase");start();}
 WebView find(View v){
  if(v instanceof WebView)return (WebView)v;
  if(v instanceof ViewGroup){ViewGroup g=(ViewGroup)v;for(int i=0;i<g.getChildCount();i++){WebView w=find(g.getChildAt(i));if(w!=null)return w;}}
  return null;
 }
 WebView w;
 String eval(String s)throws Exception{
  ArrayBlockingQueue<String> q=new ArrayBlockingQueue<>(1);
  runOnMainSync(()->w.evaluateJavascript(s,x->q.offer(String.valueOf(x))));
  return q.poll(10,TimeUnit.SECONDS);
 }
 void ok(boolean x,String msg){if(!x)throw new AssertionError(msg);}
 public void onStart(){
  Bundle b=new Bundle();
  try{
   Context ctx=getTargetContext();String v=ctx.getPackageManager().getPackageInfo("cn.house.manager",0).versionName;
   ok(v.equals(phase.equals("seed")?"3.0.2":"3.0.3"),"version");
   ok((ctx.getApplicationInfo().flags&2)==0,"debuggable");
   Activity a=startActivitySync(new Intent().setClassName("cn.house.manager","cn.house.manager.Main").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
   runOnMainSync(()->w=find(a.getWindow().getDecorView()));
   ok(w!=null,"webview");
   String ready="false";
   for(int i=0;i<45;i++){
    ready=eval("!!document.querySelector('#auth input[type=password]') && typeof HouseBridge.call==='function' && document.styleSheets.length>0");
    if("true".equals(ready))break;Thread.sleep(500);
   }
   ok("true".equals(ready),"login not ready");
   String init="(()=>{const get=k=>HouseBridge.call('get',k,''),set=(k,v)=>HouseBridge.call('set',k,v),a='fixtureA_book1',b='fixtureB_book1',c='fixtureA_book2';";
   String read="get(a)==='房管家-A' && get(b)==='B' && get(c)==='C' && get('backup_'+a)==='copy'";
   String put="set(a,'房管家-A')==='ok' && set(b,'B')==='ok' && set(c,'C')==='ok' && set('backup_'+a,'copy')==='ok'";
   ok("true".equals(eval(init+"return "+(phase.equals("upgrade")?read:put+" && "+read)+"})()")),"cache or upgrade");
   ok("true".equals(eval(init+"return HouseBridge.call('remove',b,'')==='ok' && get(b)==='' && get(a)==='房管家-A' && set(b,'B')==='ok'})()")),"remove isolation");
   ok("true".equals(eval("document.querySelector('[data-a=register]').click();true")),"click");
   Thread.sleep(700);
   ok("true".equals(eval("!!document.querySelector('#auth[data-register=true]')")),"registration UI");
   b.putString("result","PASS_"+phase+"_"+v);
   finish(Activity.RESULT_OK,b);
  }catch(Throwable e){b.putString("failure",e.toString());finish(Activity.RESULT_CANCELED,b);}
 }
}
