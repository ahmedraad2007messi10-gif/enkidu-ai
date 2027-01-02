package com.enkidu.app;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.CookieManager;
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
