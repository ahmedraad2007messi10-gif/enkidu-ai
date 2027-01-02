package com.enkidu.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * يسأل السيرفر عن الإشعارات الجديدة كل 15 دقيقة (أقل مدة يسمح بها أندرويد)، حتى والتطبيق مغلق.
 * يستخدم جلسة الدخول المحفوظة في التطبيق نفسه، فيتوقف وحده بعد تسجيل الخروج.
 */
public class NoticesWorker extends Worker {

    static final String JOB = "notices";
    static final String CHANNEL = "notices";
    static final String LINK = "link";
    private static final int MAX_SHOWN = 8;

    public NoticesWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    /** on: مفعّلة، site: عنوان الموقع، last: وقت السيرفر عند آخر فحص، words: النصوص بلغة التطبيق */
    static SharedPreferences saved(Context context) {
        return context.getSharedPreferences("notices", Context.MODE_PRIVATE);
    }

    static void schedule(Context context) {
        PeriodicWorkRequest job = new PeriodicWorkRequest.Builder(NoticesWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setInitialDelay(15, TimeUnit.MINUTES)
            .build();
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(JOB, ExistingPeriodicWorkPolicy.KEEP, job);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        SharedPreferences saved = saved(context);
        if (!saved.getBoolean("on", false)) return Result.success();
        try {
            JSONObject answer = ask(saved.getString("site", ""));
            if (answer == null) return Result.success();
            long last = saved.getLong("last", 0);
            saved.edit().putLong("last", answer.getLong("now")).apply();
            // التطبيق أمام المستخدم: الجرس داخله يكفي
            if (MainActivity.visible) return Result.success();
            JSONObject words = new JSONObject(saved.getString("words", "{}"));
            JSONArray list = answer.getJSONArray("notices");
            int shown = 0;
            for (int i = 0; i < list.length() && shown < MAX_SHOWN; i++) {
                JSONObject notice = list.getJSONObject(i);
                if (notice.getLong("time") > last && show(context, words, notice)) shown++;
            }
        } catch (Exception e) {
            // انقطاع أو رد غير مفهوم: نحاول في الموعد القادم، و last لم يتغير إلا بعد رد صحيح
            android.util.Log.w("Notices", e.getClass().getSimpleName());
        }
        return Result.success();
    }

    private static JSONObject ask(String site) throws Exception {
        String cookie = CookieManager.getInstance().getCookie(site);
        if (site.isEmpty() || cookie == null) return null;
        HttpURLConnection http = (HttpURLConnection) new URL(site + "/api/notices").openConnection();
        try {
            http.setInstanceFollowRedirects(false); // لا تُرسل الجلسة إلى عنوان آخر
            http.setConnectTimeout(15000);
            http.setReadTimeout(15000);
            http.setRequestProperty("Cookie", cookie);
            if (http.getResponseCode() != 200) return null; // مثل 401 بعد تسجيل الخروج
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = http.getInputStream()) {
                byte[] part = new byte[8192];
                for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
            }
            return new JSONObject(out.toString("UTF-8"));
        } finally {
            http.disconnect();
        }
    }

    /** الإعجابات والنسخ المطوّرة تبقى في الجرس فقط، مثل إشعارات الموقع */
    private static boolean show(Context context, JSONObject words, JSONObject notice) throws Exception {
        JSONObject who = notice.getJSONObject("who");
        String kind = notice.getString("kind");
        String person = who.optString("public_id");
        String target = notice.optString("target");
        String text = notice.isNull("text") ? "" : notice.getString("text");
        String body = words.optString(kind).replace("{title}", notice.optString("title"));
        String link;
        switch (kind) {
            case "message":
                body = text;
                link = "#chat/" + person;
                break;
            case "comment":
                body += "\n" + text;
                link = "#post/" + target;
                break;
            case "request":
                link = "#friends";
                break;
            case "invite":
                link = "#servers";
                break;
            default:
                return false;
        }
        String name = who.isNull("display_name") ? "" : who.getString("display_name");
        return post(context, words, kind + person + ("comment".equals(kind) ? target : ""), name.isEmpty() ? words.optString("noName") : name, body, link);
    }

    static boolean post(Context context, JSONObject words, String tag, String title, String body, String link) {
        NotificationManagerCompat manager = NotificationManagerCompat.from(context);
        if (!manager.areNotificationsEnabled()) return false;
        NotificationManager system = context.getSystemService(NotificationManager.class);
        system.createNotificationChannel(new NotificationChannel(CHANNEL, words.optString("channel", "Enkidu AI"), NotificationManager.IMPORTANCE_HIGH));
        Intent open = new Intent(context, MainActivity.class).putExtra(LINK, link).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        system.notify(
            tag,
            1,
            new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_notice)
                .setColor(0xFF2563EB)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(
                    PendingIntent.getActivity(context, tag.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                )
                .build()
        );
        return true;
    }
}
