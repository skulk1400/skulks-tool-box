package ke.skulks.toolbox;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Local Capacitor plugins must be registered before super.onCreate().
        registerPlugin(StbMusicPlugin.class);
        registerPlugin(StbDevicePlugin.class);
        registerPlugin(StbDownloaderPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        StbDevicePlugin.enqueueSharedIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        StbDevicePlugin.enqueueSharedIntent(intent);
    }
}
