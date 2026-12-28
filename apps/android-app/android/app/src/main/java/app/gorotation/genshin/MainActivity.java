package app.gorotation.genshin;

import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void load() {
        // Without these a WebView does not honour the page's viewport meta tag the way
        // Chrome does (index.html asks for a ~65% scale on phones), so pages open
        // wider than the screen. Set before the first page load.
        WebView webView = findViewById(com.getcapacitor.android.R.id.webview);
        WebSettings settings = webView.getSettings();
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        super.load();
    }
}
