package com.motoband.gps;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(LanRelayPlugin.class);
        registerPlugin(ScreenAwakePlugin.class);
        registerPlugin(FileSaverPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdgeShell.attach(this, getBridge().getWebView());
    }
}
