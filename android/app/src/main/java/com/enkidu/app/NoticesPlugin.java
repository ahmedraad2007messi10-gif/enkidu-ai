package com.enkidu.app;

import android.Manifest;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.WorkManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** ما يستدعيه الموقع (app.js) من داخل التطبيق: Capacitor.Plugins.Notices */
@CapacitorPlugin(name = "Notices", permissions = @Permission(alias = "notices", strings = { Manifest.permission.POST_NOTIFICATIONS }))
public class NoticesPlugin extends Plugin {

    private boolean allowed() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    private JSObject view() {
        boolean on = NoticesWorker.saved(getContext()).getBoolean("on", false);
        return new JSObject().put("on", on && allowed());
    }

    @PluginMethod
    public void state(PluginCall call) {
        call.resolve(view());
    }

    /** words: نصوص الإشعارات، now: وقت السيرفر، فلا يظهر ما وصل قبل التفعيل */
    @PluginMethod
    public void start(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notices") != PermissionState.GRANTED) {
            requestPermissionForAlias("notices", call, "asked");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        begin(call);
    }

    private void begin(PluginCall call) {
        JSObject words = call.getObject("words", new JSObject());
        Long now = call.getLong("now");
        String site = bridge.getServerUrl();
        if (now == null || site == null) {
            call.reject("bad data");
            return;
        }
        if (allowed()) {
            NoticesWorker.saved(getContext())
                .edit()
                .putBoolean("on", true)
                .putString("site", site)
                .putLong("last", now)
                .putString("words", words.toString())
                .apply();
            NoticesWorker.schedule(getContext());
            NoticesWorker.post(getContext(), words, "hello", "Enkidu AI", words.optString("hello"), "#notices");
        }
        call.resolve(view());
    }

    /** بعد تغيير لغة التطبيق */
    @PluginMethod
    public void words(PluginCall call) {
        NoticesWorker.saved(getContext()).edit().putString("words", call.getObject("words", new JSObject()).toString()).apply();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        NoticesWorker.saved(getContext()).edit().putBoolean("on", false).apply();
        WorkManager.getInstance(getContext()).cancelUniqueWork(NoticesWorker.JOB);
        call.resolve(view());
    }

    /** الصفحة المطلوبة من آخر إشعار ضُغط عليه، مرة واحدة */
    @PluginMethod
    public void opened(PluginCall call) {
        call.resolve(new JSObject().put("link", MainActivity.takeLink()));
    }
}
