package fr.younote.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

/** Activité principale : enregistre le petit plugin qui reçoit les partages d'autres applications. */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareReceiverPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
