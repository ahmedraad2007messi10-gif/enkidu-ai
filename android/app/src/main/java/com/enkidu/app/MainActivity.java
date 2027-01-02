package com.enkidu.app;

import android.app.DownloadManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    static volatile boolean visible = false;
    private static String link = "";

    static synchronized String takeLink() {
        String taken = link;
        link = "";
        return taken;
    }

    // رابط الإشعار المضغوط. يقرأه الموقع بعد أن يفتح، ويتحقق من شكله
    private static synchronized void keepLink(Intent intent) {
        String asked = intent == null ? null : intent.getStringExtra(NoticesWorker.LINK);
        if (asked == null) return;
        link = asked;
        intent.removeExtra(NoticesWorker.LINK);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NoticesPlugin.class);
        if (savedInstanceState == null) keepLink(getIntent());
        super.onCreate(savedInstanceState);
        if (bridge != null) bridge.getWebView().setDownloadListener((url, agent, disposition, mime, size) -> download(url, disposition, mime));

        // زر الرجوع: يرجع صفحة داخل الموقع، وإذا لم توجد صفحة سابقة يخرج من التطبيق
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView view = bridge == null ? null : bridge.getWebView();
                if (view != null && view.canGoBack()) {
                    view.goBack();
                } else {
                    moveTaskToBack(true);
                }
            }
        });
    }

    // ملفات الرسائل: WebView لا يحمّل وحده. الجلسة تُرسل لموقعنا فقط
    private void download(String url, String disposition, String mime) {
        Uri file = Uri.parse(url);
        Uri site = Uri.parse(bridge.getServerUrl());
        if (!"https".equals(file.getScheme()) || !site.getAuthority().equals(file.getAuthority()) || !"/api/media".equals(file.getPath())) return;
        String name = URLUtil.guessFileName(url, disposition, mime);
        DownloadManager.Request request = new DownloadManager.Request(file)
            .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url))
            .setMimeType(mime)
            .setTitle(name)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        // قبل أندرويد 10 يحتاج مجلد التنزيلات العام صلاحية، فنحفظ في مجلد التطبيق
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
        else request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
        getSystemService(DownloadManager.class).enqueue(request);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        keepLink(intent);
        super.onNewIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        visible = true;
    }

    @Override
    public void onPause() {
        visible = false;
        CookieManager.getInstance().flush(); // حتى يجد الفحص في الخلفية جلسة الدخول محفوظة
        super.onPause();
    }
}
